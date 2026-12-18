from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid4

from django.core.files.base import ContentFile
from django.core.files.storage import FileSystemStorage
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from companies.models import CompanyProfile
from companies.tests import grant_staff_permissions, make_account
from dealers.models import TradeWorkerContact
from quotations.models import Estimate, EstimateLine
from .models import (
    Brand, BrandCategory, CatalogueAudit, CatalogueDocument, Category, DraftCatalogueItem, Product, ProductMedia, SubCategory,
)


class VaultDeletionTests(TestCase):
    def test_pdf_cleanup_removes_catalogue_items_and_preserves_saved_estimate(self):
        folder = self.enterContext(TemporaryDirectory())
        files = FileSystemStorage(location=folder)
        self.enterContext(override_settings(CATALOGUE_MEDIA_ROOT=folder))
        for model, field in ((CatalogueDocument, 'file'), (DraftCatalogueItem, 'image')):
            self.enterContext(patch.object(model._meta.get_field(field), 'storage', files))
        company = CompanyProfile.objects.create(owner_account=make_account('+919800009171', 'COMPANY'),
                                                legal_name='Pipe company', company_email='pipes@example.test',
                                                verification_state='VERIFIED')
        brand = Brand.objects.create(company=company, name='Pipe brand')
        link = BrandCategory.objects.create(brand=brand, category=Category.objects.get(name='Pipes & Fittings'))
        curated = SubCategory.objects.create(brand=brand, name='Pipes')

        def product(code, name):
            return Product.objects.create(brand_category=link, curated_sub_category=curated, name=name, code=code,
                                          unit='each', state='PUBLISHED', catalogue_price='50', currency='INR')

        removable = product('REM', 'Scopepipe removable')
        historical = product('HIST', 'Scopepipe historical')
        unrelated = product('OTHER', 'Unrelated pipe')
        document = CatalogueDocument.objects.create(title='Scopepipe', brand_name=brand.name, business_type='PLUMBING',
            content_type='application/pdf', filename='fixture.pdf', file_size_bytes=4,
            file=ContentFile(b'%PDF', name='fixture.pdf'))
        paths = [Path(document.file.path)]
        pending = document.draft_items.create(page=1, name='Pending', product_code='PEND')
        pending.image.save('draft.png', ContentFile(b'draft'))
        paths.append(Path(pending.image.path))
        staff = make_account('+919800009172', 'STAFF')
        grant_staff_permissions(staff, ['MODERATE_PRODUCTS'])
        for item in (removable, historical):
            document.draft_items.create(page=1, name=item.name, product_code=item.code, product=item, status='APPROVED')
            attachment = ProductMedia.objects.create(product=item, key=uuid4(), kind='image', filename='fixture.png',
                                                      content_type='image/png', size=3)
            files.save(attachment.storage_name, ContentFile(b'PNG'))
            paths.append(Path(files.path(attachment.storage_name)))
        audit = CatalogueAudit.objects.create(actor=staff, product=historical, action='PRODUCT_CREATED',
                                              snapshot={'id': historical.pk})

        dealer = make_account('+919800009173', 'BUSINESS')
        profile = dealer.business_profile
        profile.contacts_submitted_at = timezone.now()
        profile.save(update_fields=['contacts_submitted_at'])
        TradeWorkerContact.objects.bulk_create([
            TradeWorkerContact(business=profile, name=f'Worker {i}', trade='Plumber',
                               mobile_e164=f'+9198110091{i:02}', consent_confirmed_at=profile.contacts_submitted_at)
            for i in range(10)
        ])
        estimate = Estimate.objects.create(dealer=profile, customer_name='Historical customer', status='SHARED',
            discount_percentage=0, gst_type='CGST_SGST', gst_rate_percentage=0, sub_total=50, discount_amount=0,
            taxable_amount=50, cgst_amount=0, sgst_amount=0, igst_amount=0, total_amount=50)
        EstimateLine.objects.create(estimate=estimate, product=historical, product_name=historical.name,
                                    product_code=historical.code, unit_price=50, quantity=1, line_total=50)
        staff_api, dealer_api, public = APIClient(), APIClient(), APIClient()
        staff_api.force_authenticate(staff)
        dealer_api.force_authenticate(dealer)
        route = f'/api/v1/admin/catalogues/{document.key}/delete/'
        self.assertEqual(staff_api.get(route).data, {
            'draft_rows': 3, 'pending_drafts': 1, 'linked_items': 2, 'published_items': 2, 'cleanup_required': True,
        })
        self.assertEqual(staff_api.delete(route).status_code, 409)
        self.assertEqual(staff_api.delete(route + '?delete_items=true&expected_linked_items=1').status_code, 409)
        items = '/api/v1/catalogue/items/'
        self.assertEqual(dealer_api.get(items, {'search': 'Scopepipe'}).data['count'], 2)
        with self.captureOnCommitCallbacks(execute=True):
            response = staff_api.delete(route + '?delete_items=true&expected_linked_items=2&expected_draft_rows=3')
            self.assertEqual(response.status_code, 204, getattr(response, 'data', None))
            self.assertTrue(all(path.exists() for path in paths))
        self.assertTrue(all(not path.exists() for path in paths))
        self.assertFalse(CatalogueDocument.objects.filter(pk=document.pk).exists())
        self.assertFalse(document.draft_items.exists())
        self.assertFalse(Product.objects.filter(pk=removable.pk).exists())
        self.assertTrue(Product.objects.filter(pk=unrelated.pk, state='PUBLISHED').exists())
        historical.refresh_from_db()
        self.assertEqual(historical.state, 'ARCHIVED')
        audit.refresh_from_db()
        self.assertEqual(audit.product_id, historical.pk)
        for client in (staff_api, dealer_api, public):
            self.assertEqual(client.get(items, {'search': 'Scopepipe'}).data['count'], 0)
        self.assertEqual(public.get('/api/v1/catalogue/products', {'search': 'Scopepipe'}).data['count'], 0)
        response = dealer_api.get('/api/v1/dealers/estimates/')
        self.assertEqual(response.status_code, 200, response.data)
        saved = next(row for row in response.data['results'] if row['id'] == estimate.pk)
        self.assertEqual(saved['items'][0]['product_name'], historical.name)
        self.assertEqual(saved['items'][0]['line_total'], '50.00')
