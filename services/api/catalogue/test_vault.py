from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from django.core.files.base import ContentFile
from django.core.files.storage import FileSystemStorage
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from PIL import Image
from reportlab.pdfgen.canvas import Canvas
from rest_framework.test import APIClient

from companies.tests import grant_staff_permissions, make_account
from .limits import MAX_CATALOGUE_PDF_BYTES
from .models import CatalogueAudit, CatalogueDocument, DraftCatalogueItem


class CatalogueVaultTests(TestCase):
    public = '/api/v1/catalogues/'
    staff = '/api/v1/admin/catalogues/'

    def setUp(self):
        self.client = APIClient()
        self.temp = self.enterContext(TemporaryDirectory())
        for model, field in [(CatalogueDocument, 'file'), (DraftCatalogueItem, 'image')]:
            self.enterContext(patch.object(model._meta.get_field(field), 'storage',
                                           FileSystemStorage(location=self.temp)))
        self.moderator = make_account('+919800000081', 'STAFF')

    def upload(self, file, business_type='NETWORKING', **fields):
        return self.client.post(self.staff, {'file': file, 'business_type': business_type,
                                             'brand_name': 'Disposable brand', 'title': 'Catalogue sheet', **fields})

    def test_dealer_list_and_download_require_verified_business_and_active_pdf(self):
        dealer = make_account('+919800000082', 'BUSINESS')
        route = '/api/v1/catalogue/dealer/documents/'
        pdf = CatalogueDocument.objects.create(
            business_type='ELECTRICAL', sub_category='LIGHTING', brand_name='Sample Brand',
            title='Lighting list', filename='Lighting.pdf', content_type='application/pdf',
            page_count=5, file_size_bytes=8,
            file=ContentFile(b'%PDF-1.4', name='Lighting.pdf'),
        )
        for mime, active in [('application/pdf', False), ('image/png', True)]:
            CatalogueDocument.objects.create(
                business_type='ELECTRICAL', title='Excluded', brand_name='Sample Brand',
                filename='Excluded.pdf', content_type=mime, is_active=active, file_size_bytes=8,
                file=ContentFile(b'%PDF-1.4', name='Excluded.pdf'),
            )
        download = f'{route}{pdf.key}/file/'
        self.assertEqual(self.client.get(route).status_code, 401)
        self.assertEqual(self.client.get(download).status_code, 401)
        for account in (self.moderator, dealer):
            self.client.force_authenticate(account)
            self.assertEqual(self.client.get(route).status_code, 403)
            self.assertEqual(self.client.get(download).status_code, 403)
        dealer.business_profile.verification_state = 'VERIFIED'
        dealer.business_profile.save()
        result = self.client.get(route, {'brand': ' sample BRAND '})
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.data['count'], 1)
        row = result.data['results'][0]
        self.assertEqual((row['id'], row['category_name'], row['file_size'], row['page_count'], row['download_url']),
                         (str(pdf.key), 'Lighting', 8, 5, download))
        self.assertTrue(row['updated_at'])
        response = self.client.get(download)
        self.assertEqual(response.headers['Content-Type'], 'application/pdf')
        self.assertEqual(b''.join(response.streaming_content), b'%PDF-1.4')
        for excluded in CatalogueDocument.objects.exclude(pk=pdf.pk):
            self.assertEqual(self.client.get(f'{route}{excluded.key}/file/').status_code, 404)

    def test_document_search_composes_with_taxonomy_before_pagination(self):
        for name, brand, business_type, sub_category, is_active in (
            ('General.pdf', 'Skipper', 'ELECTRICAL', 'LIGHTING', True),
            ('Q2-Prices.pdf', 'Ashirvad', 'ELECTRICAL', 'LIGHTING', True),
            ('Q2-Prices.pdf', 'Ashirvad', 'NETWORKING', '', True),
            ('Old-Prices.pdf', 'Ashirvad', 'ELECTRICAL', 'LIGHTING', False),
        ):
            CatalogueDocument.objects.create(
                business_type=business_type, sub_category=sub_category, brand_name=brand, title='Master catalogue',
                filename=name, content_type='application/pdf', file_size_bytes=1, is_active=is_active,
            )
        filters = {'search': ' ASHIRVAD  prices ', 'business_type': 'ELECTRICAL',
                   'sub_category': 'LIGHTING', 'page_size': 1}
        result = self.client.get(self.public, filters)
        self.assertEqual(result.data['count'], 1)
        self.assertEqual(result.data['results'][0]['filename'], 'Q2-Prices.pdf')
        grant_staff_permissions(self.moderator, ['MODERATE_PRODUCTS'])
        self.client.force_authenticate(self.moderator)
        self.assertEqual(self.client.get(self.staff, filters).data['count'], 2)
        self.assertEqual(self.client.get(self.public, filters | {'search': ' '}).data['count'], 2)

    def test_pdf_filter_download_and_soft_delete(self):
        buffer = BytesIO()
        pdf = Canvas(buffer)
        pdf.drawString(20, 100, 'Disposable PDF')
        pdf.save()
        content = buffer.getvalue()
        file = SimpleUploadedFile('example.pdf', content, content_type='application/pdf')
        self.assertEqual(self.upload(file).status_code, 401)
        self.client.force_authenticate(self.moderator)
        self.assertEqual(self.upload(file).status_code, 403)
        grant_staff_permissions(self.moderator, ['MODERATE_PRODUCTS'])
        file.seek(0)
        response = self.upload(file)
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data['file_size_bytes'], len(content))
        item = CatalogueDocument.objects.get()
        self.assertTrue((Path(self.temp) / item.file.name).is_file())
        anonymous = APIClient()
        self.assertEqual(anonymous.get(self.public + '?business_type=ELECTRICAL').data['count'], 0)
        self.assertEqual(anonymous.get(self.public + '?business_type=INVALID').status_code, 400)
        result = anonymous.get(self.public + '?business_type=NETWORKING').data['results'][0]
        served = anonymous.get(result['download_url'])
        self.assertEqual(b''.join(served.streaming_content), content)
        self.assertIn('attachment', served['Content-Disposition'])
        self.assertEqual(anonymous.get(response.data['download_url']).status_code, 401)
        self.assertEqual(self.client.delete(f'{self.staff}{item.key}/').status_code, 204)
        retained = self.client.get(response.data['download_url'])
        self.assertEqual(retained.status_code, 200)
        self.assertEqual(b''.join(retained.streaming_content), content)
        self.assertFalse(self.client.get(self.staff).data['results'][0]['is_active'])
        self.assertEqual(anonymous.get(result['download_url']).status_code, 404)
        self.assertEqual(anonymous.get(self.public).data['count'], 0)

    def test_accepts_validated_images_and_rejects_unrecognized_content(self):
        grant_staff_permissions(self.moderator, ['MODERATE_PRODUCTS'])
        self.client.force_authenticate(self.moderator)
        self.assertEqual(self.upload(SimpleUploadedFile('bad.png', b'not an image', 'image/png')).status_code, 400)
        self.assertEqual(self.upload(SimpleUploadedFile('bad.pdf', b'%PDF-1.7', 'application/pdf')).status_code, 400)
        buffer = BytesIO()
        Image.new('RGB', (64, 64), 'green').save(buffer, format='PNG')
        response = self.upload(SimpleUploadedFile('valid.png', buffer.getvalue(), 'image/png'))
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data['content_type'], 'image/png')

    def test_multipart_upload_enforces_pdf_and_image_size_limits(self):
        grant_staff_permissions(self.moderator, ['MODERATE_PRODUCTS'])
        self.client.force_authenticate(self.moderator)
        buffer = BytesIO()
        pdf = Canvas(buffer)
        pdf.drawString(20, 100, 'Large catalogue fixture')
        pdf.save()
        prefix = buffer.getvalue().rsplit(b'%%EOF', 1)[0]
        content = prefix.ljust(150 * 1024 * 1024 - 5) + b'%%EOF'
        uploaded = self.upload(SimpleUploadedFile('large.pdf', content, 'application/pdf'))
        self.assertEqual(uploaded.status_code, 201, uploaded.data)
        self.assertEqual(uploaded.data['file_size_bytes'], len(content))
        del content
        self.assertEqual(MAX_CATALOGUE_PDF_BYTES, 209715200)

        for name, mime, size, limit in (
            ('oversized.pdf', 'application/pdf', MAX_CATALOGUE_PDF_BYTES + 1, 200),
            ('oversized.png', 'image/png', 2 * 1024 * 1024 + 1, 2),
        ):
            with self.subTest(name=name):
                rejected = self.upload(SimpleUploadedFile(name, b'x' * size, mime))
                self.assertEqual(rejected.status_code, 400, rejected.data)
                self.assertContains(rejected, f'File size exceeds the {limit} MB limit.', status_code=400)
        self.assertEqual(CatalogueDocument.objects.count(), 1)

    def test_permanent_pdf_deletion_checks_permissions_and_cleans_drafts_and_files(self):
        buffer = BytesIO()
        pdf = Canvas(buffer)
        pdf.drawString(20, 100, 'Disposable PDF')
        pdf.save()
        document = CatalogueDocument.objects.create(business_type='OTHER', title='Disposable PDF',
            brand_name='Fixture', filename='fixture.pdf', content_type='application/pdf',
            file_size_bytes=len(buffer.getvalue()), file=ContentFile(buffer.getvalue(), name='fixture.pdf'))
        paths = [Path(document.file.path)]
        for status in [DraftCatalogueItem.Status.DRAFT, DraftCatalogueItem.Status.DISCARDED]:
            draft = document.draft_items.create(page=1, status=status, name='Fixture', product_code=status)
            draft.image.save('fixture.png', ContentFile(b'image placeholder'))
            paths.append(Path(draft.image.path))
        url = f'{self.staff}{document.key}/delete/'
        self.assertEqual(self.client.delete(url).status_code, 401)
        self.client.force_authenticate(self.moderator)
        self.assertEqual(self.client.delete(url).status_code, 403)
        grant_staff_permissions(self.moderator, ['MODERATE_PRODUCTS'])
        self.assertTrue(all(file.is_file() for file in paths))
        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(self.client.delete(url).status_code, 204)
            self.assertTrue(all(file.is_file() for file in paths))
        self.assertTrue(all(not file.exists() for file in paths))
        self.assertFalse(CatalogueDocument.objects.filter(key=document.key).exists())
        self.assertFalse(DraftCatalogueItem.objects.exists())
        event = CatalogueAudit.objects.get(action='CATALOGUE_PDF_DELETED')
        self.assertEqual(event.actor, self.moderator)
        self.assertEqual(event.snapshot['key'], str(document.key))
        self.assertEqual(event.snapshot['deleted_drafts'], 2)
        self.assertEqual(self.client.delete(url).status_code, 404)

    def test_sub_category_upload_validation_and_public_and_staff_filters(self):
        grant_staff_permissions(self.moderator, ['MODERATE_PRODUCTS'])
        self.client.force_authenticate(self.moderator)
        buffer = BytesIO()
        Image.new('RGB', (64, 64), 'green').save(buffer, format='PNG')

        def upload(business, **fields):
            return self.upload(SimpleUploadedFile('valid.png', buffer.getvalue(), 'image/png'), business, **fields)

        self.assertEqual(upload('ELECTRICAL', sub_category='PIPES_FITTINGS').status_code, 400)
        self.assertEqual(upload('ELECTRICAL').data['sub_category'], '')
        response = upload('ELECTRICAL', sub_category='WIRES_CABLES')
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data['sub_category'], 'WIRES_CABLES')
        self.assertEqual(upload('CONSTRUCTION_STEEL', sub_category='TMT_REBARS').status_code, 201)
        filters = '?business_type=ELECTRICAL&sub_category=WIRES_CABLES'
        anonymous = APIClient()
        for client, url in [(anonymous, self.public), (self.client, self.staff)]:
            rows = client.get(url + filters).data['results']
            self.assertEqual([row['key'] for row in rows], [response.data['key']])
            self.assertEqual(client.get(url + '?business_type=PLUMBING&sub_category=WIRES_CABLES').status_code, 400)
        self.assertEqual(anonymous.get(self.public + '?sub_category=TMT_REBARS').data['count'], 1)

    def test_staff_edit_moves_public_document_without_replacing_file(self):
        grant_staff_permissions(self.moderator, ['MODERATE_PRODUCTS'])
        self.client.force_authenticate(self.moderator)
        buffer = BytesIO()
        Image.new('RGB', (64, 64), 'green').save(buffer, format='PNG')
        uploaded = self.upload(SimpleUploadedFile('valid.png', buffer.getvalue(), 'image/png'),
                               'PLUMBING', sub_category='PIPES_FITTINGS')
        self.assertEqual(uploaded.status_code, 201, uploaded.data)
        item = CatalogueDocument.objects.get()
        file_name = item.file.name
        url = f'{self.staff}{item.key}/'
        data = {'business_type': 'ELECTRICAL', 'sub_category': 'WIRES_CABLES', 'title': 'Updated catalogue',
                'brand_name': 'Updated brand'}
        anonymous = APIClient()
        self.assertEqual(anonymous.patch(url, data, format='json').status_code, 401)
        self.assertEqual(self.client.patch(url, {'file': 'replacement'}, format='json').status_code, 400)
        self.assertEqual(self.client.patch(url, {'sub_category': 'WIRES_CABLES'}, format='json').status_code, 400)
        edited = self.client.patch(url, data, format='json')
        self.assertEqual(edited.status_code, 200, edited.data)
        for field, value in data.items():
            self.assertEqual(edited.data[field], value)
        self.assertEqual(anonymous.get(self.public + '?business_type=PLUMBING').data['count'], 0)
        results = anonymous.get(self.public + '?business_type=ELECTRICAL&sub_category=WIRES_CABLES').data['results']
        self.assertEqual([row['key'] for row in results], [edited.data['key']])
        served = anonymous.get(results[0]['download_url'])
        self.assertEqual(b''.join(served.streaming_content), buffer.getvalue())
        item.refresh_from_db()
        self.assertEqual(item.file.name, file_name)
        self.assertEqual(self.client.patch(url, {'title': 'Title only'}, format='json').data['sub_category'], 'WIRES_CABLES')
        self.assertEqual(self.client.patch(url, {'business_type': 'OTHER'}, format='json').data['sub_category'], '')
