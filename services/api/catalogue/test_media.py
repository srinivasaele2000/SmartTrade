from datetime import timedelta
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from PIL import Image, ImageCms
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from django.utils import timezone
from reportlab.pdfgen import canvas
from rest_framework.test import APIClient

from accounts.models import AccountType
from companies.models import CompanyProfile
from companies.tests import grant_staff_permissions, make_account
from dealers.models import AuthorizedDealerGrant, DealerLocation, DealerProductListing
from .models import Brand, BrandCategory, CatalogueAudit, Category, Product, ProductMedia, ProductVariant


def png(color='red'):
    target = BytesIO()
    Image.new('RGB', (10, 10), color).save(target, format='PNG')
    return target.getvalue()


def pdf(text):
    target = BytesIO()
    document = canvas.Canvas(target)
    document.drawString(20, 20, text)
    document.save()
    return target.getvalue()


@override_settings(DEBUG=True)
class ProductMediaTests(TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        override = override_settings(CATALOGUE_MEDIA_ROOT=self.root)
        override.enable()
        self.addCleanup(override.disable)
        self.owner = make_account('+919800000081', AccountType.COMPANY)
        self.company = CompanyProfile.objects.create(
            owner_account=self.owner, legal_name='Media fixture', company_email='fixture@example.test',
            verification_state='VERIFIED',
        )
        self.brand = Brand.objects.create(company=self.company, name='Fixture brand')
        self.category = Category.objects.create(name='Media fixture')
        self.product = Product.objects.create(
            brand_category=BrandCategory.objects.create(brand=self.brand, category=self.category),
            name='Fixture product', code='MEDIA', unit='each', state='PUBLISHED',
        )
        self.staff = make_account('+919800000082', AccountType.STAFF)
        grant_staff_permissions(self.staff, ['MODERATE_PRODUCTS'])
        self.client = APIClient()
        self.client.force_authenticate(self.staff)
        self.public = APIClient()
        self.route = f'/api/v1/staff/catalogue/products/{self.product.pk}'

    def test_business_types_scope_brands_categories_counts_and_items(self):
        from .models import CatalogueDocument, DraftCatalogueItem, SubCategory

        shared = Category.objects.create(name='Conduits, Piping & Installation Accessories')
        plumbing_brand = Brand.objects.create(company=self.company, name='Skipper')
        mixed_brand = self.brand

        def item(brand, category, code, name, **fields):
            link, _ = BrandCategory.objects.get_or_create(brand=brand, category=category)
            group, _ = SubCategory.objects.get_or_create(brand=brand, name='Fittings',
                                                         defaults={'normalized_name': 'fittings'})
            return Product.objects.create(brand_category=link, curated_sub_category=group,
                                          code=code, name=name, state='PUBLISHED', currency='INR',
                                          unit='each', catalogue_price='25', **fields)

        conduit = item(mixed_brand, shared, 'E-1', 'Electrical conduit', specifications={'HSN': '3917'})
        pipe = item(plumbing_brand, shared, 'P-1', 'CPVC pipe')
        document_item = item(mixed_brand, self.category, 'P-2', 'Generic fitting', is_starred=True)
        document = CatalogueDocument.objects.create(
            business_type='PLUMBING', brand_name=mixed_brand.name, title='Plumbing list',
            file='folder/test.pdf', filename='test.pdf', content_type='application/pdf', file_size_bytes=100,
        )
        DraftCatalogueItem.objects.create(source_document=document, page=1, name=document_item.name,
                                           product_code=document_item.code, price_per_unit='25',
                                           product=document_item, status='APPROVED')

        route = '/api/v1/catalogue/items/'
        scope = {'scope': 'dealer_priced'}
        summary = self.public.get(route, scope | {'facets': 'business_types'}).data['business_types']
        self.assertCountEqual(summary, [
            {'id': 'ELECTRICAL', 'brand_count': 1, 'item_count': 1},
            {'id': 'PLUMBING', 'brand_count': 2, 'item_count': 2},
        ])
        for business_type, expected, brands, categories in (
            (' electrical ', [conduit], [mixed_brand], [shared]),
            ('PLUMBING', [document_item, pipe], [mixed_brand, plumbing_brand], [self.category, shared]),
        ):
            filters = scope | {'business_type': business_type}
            self.assertEqual([row['id'] for row in self.public.get(route, filters).data['results']],
                             [product.pk for product in expected])
            self.assertCountEqual([row['id'] for row in self.public.get('/api/v1/catalogue/brands', filters).data['results']],
                                  [brand.pk for brand in brands])
            self.assertCountEqual([row['id'] for row in self.public.get('/api/v1/catalogue/categories', filters).data['results']],
                                  [category.pk for category in categories])
        filters = scope | {'business_type': 'PLUMBING', 'brand': mixed_brand.pk, 'facets': 'sub_categories'}
        self.assertEqual(self.public.get(route, filters).data['count'], 1)
        self.assertEqual(self.public.get(route, scope | {'search': 'pipe'}).data['count'], 1)

    def test_numbered_priority_orders_starred_items_before_pagination(self):
        from .models import SubCategory

        group = SubCategory.objects.create(brand=self.brand, name='Switches')
        rows = [
            Product.objects.create(brand_category=self.product.brand_category, name=f'Fixture {index}',
                                   code=f'P-{index}', unit='each', state='PUBLISHED', catalogue_price='25',
                                   currency='INR', curated_sub_category=group)
            for index in range(5)
        ]
        unstarred, third, second, unranked, first = rows
        route = '/api/v1/catalogue/items/'
        for item in rows[1:]:
            self.assertEqual(self.client.patch(f'{route}{item.pk}/star/', {'is_starred': True}, format='json').status_code, 200)
        first_route = f'{route}{first.pk}/priority/'
        self.assertIn(self.public.patch(first_route, {'priority_order': 1}, format='json').status_code, (401, 403))
        for bad in (0, -1, 1.25, True):
            self.assertEqual(self.client.patch(first_route, {'priority_order': bad}, format='json').status_code, 400)
        self.assertEqual(self.client.patch(first_route, {'priority_order': 1}, format='json').data['priority_order'], 1)
        changes = [{'id': second.pk, 'priority_order': 2}, {'id': third.pk, 'priority_order': 3}]
        invalid = self.client.patch(route + 'priority/', {'items': [*changes, {'id': unstarred.pk, 'priority_order': 4}]},
                                    format='json')
        self.assertEqual(invalid.status_code, 400)
        second.refresh_from_db()
        self.assertIsNone(second.priority_order)
        result = self.client.patch(route + 'priority/', {'items': changes}, format='json')
        self.assertEqual(result.status_code, 200, result.data)
        expected = [first.pk, second.pk, third.pk, unranked.pk, unstarred.pk]
        for endpoint, filters in (
            (route, {'scope': 'dealer_priced', 'brand': self.brand.pk, 'sub_category': group.pk}),
            (route, {}),
            ('/api/v1/catalogue/products', {'search': 'P-'}),
        ):
            ids = []
            for page in (1, 2, 3):
                response = self.public.get(endpoint, filters | {'page': page, 'page_size': 2})
                self.assertEqual(response.status_code, 200, response.data)
                ids.extend(row['id'] for row in response.data['results'])
            self.assertEqual(ids, expected)
        admin = self.client.get(route, {'starred': 'true', 'ordering': 'newest'}).data['results']
        self.assertEqual([row['priority_order'] for row in admin], [1, 2, 3, None])
        Product.objects.filter(pk=unranked.pk).update(state='ARCHIVED')
        admin = self.client.get(route, {'starred': 'true', 'ordering': 'priority'}).data['results']
        self.assertEqual([row['id'] for row in admin], expected[:-1])
        self.assertNotIn(unranked.pk, [row['id'] for row in self.public.get(route).data['results']])
        self.assertIsNone(self.client.patch(first_route, {'priority_order': None}, format='json').data['priority_order'])
        self.client.patch(f'{route}{second.pk}/star/', {'is_starred': False}, format='json')
        second.refresh_from_db()
        self.assertIsNone(second.priority_order)

    def test_star_priority_is_staff_managed_and_applies_to_public_catalogue_order(self):
        from .models import SubCategory

        group = SubCategory.objects.create(brand=self.brand, name='Switches')
        self.product.catalogue_price = '25'
        self.product.currency = 'INR'
        self.product.curated_sub_category = group
        self.product.save()
        featured = Product.objects.create(
            brand_category=self.product.brand_category, name='Fixture alternate',
            code='ALTERNATE', unit='each', state='PUBLISHED', catalogue_price='25', currency='INR',
            curated_sub_category=group,
        )
        route = '/api/v1/catalogue/items/'
        star = f'{route}{featured.pk}/star/'
        self.assertEqual(self.public.patch(star, {'is_starred': True}, format='json').status_code, 401)
        self.assertEqual(self.client.patch(star, {}, format='json').status_code, 400)
        self.assertTrue(self.client.patch(star, {'is_starred': True}, format='json').data['is_starred'])
        featured.refresh_from_db()
        timestamp = featured.starred_at
        self.assertIsNotNone(timestamp)
        self.client.patch(star, {'is_starred': True}, format='json')
        featured.refresh_from_db()
        self.assertEqual(featured.starred_at, timestamp)
        self.assertTrue(self.client.get(f'{route}{featured.pk}/').data['is_starred'])
        starred = self.client.get(route, {'starred': 'true'}).data['results']
        self.assertEqual([(row['id'], row['is_starred']) for row in starred], [(featured.pk, True)])
        self.assertIn(self.public.get(route, {'starred': 'true'}).status_code, (401, 403))
        for endpoint in (route, '/api/v1/catalogue/products'):
            for filters in ({}, {'search': 'Fixture'}, {'sub_category': group.pk, 'brand': self.brand.pk},
                            {'category': self.category.pk, 'search': 'Fixture'}):
                response = self.public.get(endpoint, {'scope': 'dealer_priced', **filters})
                self.assertEqual(response.status_code, 200)
                rows = response.data['results']
                self.assertEqual([row['id'] for row in rows], [featured.pk, self.product.pk])
                self.assertNotIn('is_starred', rows[0])
        self.assertEqual([row['id'] for row in self.public.get(route).data['results']], [featured.pk, self.product.pk])
        self.assertFalse(self.client.patch(star, {'is_starred': False}, format='json').data['is_starred'])
        featured.refresh_from_db()
        self.assertIsNone(featured.starred_at)

    def test_dealer_browse_prioritizes_starred_groups_and_products_before_pagination(self):
        from .models import SubCategory

        self.brand.name = 'Anchor'
        self.brand.save(update_fields=['name'])
        plain_group = SubCategory.objects.create(brand=self.brand, name='Accessories', display_order=1)
        starred_group = SubCategory.objects.create(brand=self.brand, name='Penta Modular', display_order=9)
        second_starred_group = SubCategory.objects.create(brand=self.brand, name='Sockets', display_order=5)
        now = timezone.now()

        def add(code, group, age=None, **fields):
            data = dict(
                brand_category=self.product.brand_category, name=f'Fixture {code}', code=code,
                unit='each', state='PUBLISHED', catalogue_price='25', currency='INR',
                curated_sub_category=group, is_starred=age is not None,
                starred_at=now - timedelta(days=age) if age is not None else None,
            )
            return Product.objects.create(**(data | fields))

        plain = add('P-0', plain_group)
        unstarred = add('P-1', starred_group)
        older = add('P-2', starred_group, 3)
        newest = add('P-3', starred_group, 1)
        other = add('P-4', second_starred_group, 2)
        hidden = add('P-5', plain_group, 0, moderation_state='HIDDEN')
        uncurated = add('P-6', None, 0)

        route = '/api/v1/catalogue/items/'
        scope = {'scope': 'dealer_priced'}
        for item, expected in ((plain, [plain.pk]), (hidden, []), (uncurated, [])):
            response = self.public.get(route, scope | {'item': item.pk})
            self.assertEqual([row['id'] for row in response.data['results']], expected)
        self.assertEqual(self.public.get(route, scope | {'item': 'invalid'}).status_code, 400)
        brand = {'brand': self.brand.pk}
        groups = self.public.get(route, scope | brand | {'facets': 'sub_categories'}).data
        self.assertEqual(groups, {'count': 5, 'sub_categories': [
            {'id': str(starred_group.pk), 'name': 'Penta Modular', 'count': 3},
            {'id': str(second_starred_group.pk), 'name': 'Sockets', 'count': 1},
            {'id': str(plain_group.pk), 'name': 'Accessories', 'count': 1},
        ]})

        for endpoint in (route, '/api/v1/catalogue/products'):
            for filters, expected in (
                ({}, [newest, other, older, plain, unstarred]),
                (brand, [newest, other, older, plain, unstarred]),
                ({'category': self.category.pk}, [newest, other, older, plain, unstarred]),
                (brand | {'sub_category': starred_group.pk}, [newest, older, unstarred]),
            ):
                with self.subTest(endpoint=endpoint, filters=filters):
                    first = self.public.get(endpoint, scope | filters | {'page_size': 2}).data
                    second = self.public.get(endpoint, scope | filters | {'page_size': 2, 'page': 2}).data
                    self.assertEqual(first['count'], len(expected))
                    self.assertEqual([row['id'] for row in first['results'] + second['results']],
                                     [item.pk for item in expected[:4]])
                    self.assertNotIn('is_starred', first['results'][0])
                    self.assertNotIn('starred_at', first['results'][0])

    def test_priced_catalogue_search_ranks_matches_before_pagination(self):
        self.brand.name = 'Ziva 1 Way Switch 68001'
        self.brand.save(update_fields=['name'])
        link = self.product.brand_category
        for code, name in (
            ('BRAND-ONLY', 'Socket'),
            ('PREFIX-68001', 'Cable'),
            ('68001B', 'Black switch'),
            ('68002', 'Premium Ziva 1 Way Switch'),
            ('68001', 'Ziva 6A, 1 Way Switch'),
        ):
            Product.objects.create(brand_category=link, code=code, name=name, unit='each',
                                   state='PUBLISHED', catalogue_price='39', currency='INR')

        def codes(**filters):
            response = self.public.get('/api/v1/catalogue/items/', filters)
            self.assertEqual(response.status_code, 200, response.data)
            return [row['product_code'] for row in response.data['results']]

        self.assertEqual(codes(search=' 68001 ', page_size=2), ['68001', '68001B'])
        self.assertEqual(codes(search='68001', page_size=2, page=2), ['PREFIX-68001', 'BRAND-ONLY'])
        self.assertEqual(codes(search='680')[:4], ['68001B', '68002', '68001', 'PREFIX-68001'])
        self.assertEqual(codes(search=' ZIVA   1 WAY ')[:2], ['68001', '68002'])
        self.assertEqual(codes(search='1 way switch')[:2], ['68002', '68001'])
        self.assertEqual(codes(search='ziva 6a'), ['68001'])
        self.assertEqual(codes(search='  '), ['BRAND-ONLY', 'PREFIX-68001', '68001B', '68002', '68001'])

    def test_search_matches_brand_hsn_size_and_active_variant_sku_with_filters(self):
        self.brand.name = 'Ashirvad'
        self.brand.save(update_fields=['name'])
        self.product.catalogue_price = '39'
        self.product.currency = 'INR'
        self.product.specifications = {'HSN': '3917', 'Size': '25 mm'}
        self.product.save()
        ProductVariant.objects.create(product=self.product, name='Standard', sku='CPVC-25')
        ProductVariant.objects.create(product=self.product, name='Retired', sku='RETIRED', active=False)
        for route in ('/api/v1/catalogue/items/', '/api/v1/catalogue/products'):
            filters = {'search': ' ASHIRVAD   3917  25 mm cpvc-25 ', 'brand': self.brand.pk,
                       'category': self.category.pk, 'page_size': 1}
            found = self.public.get(route, filters)
            self.assertEqual(found.status_code, 200, found.data)
            self.assertEqual(found.data['count'], 1)
            self.assertEqual(found.data['results'][0]['id'], self.product.pk)
            self.assertEqual(self.public.get(route, filters | {'search': 'Retired'}).data['count'], 0)
            self.assertEqual(self.public.get(route, filters | {'category': self.category.pk + 1}).data['count'], 0)
        self.assertEqual(self.client.get('/api/v1/staff/catalogue/products',
                                        {'search': 'ASHIRVAD CPVC-25'}).data['count'], 1)

    def test_pdf_filter_counts_matches_before_pagination(self):
        Product.objects.create(brand_category=self.product.brand_category, name='Fixture price list',
                               code='PDF', unit='each', state='PUBLISHED')
        pdf_product = Product.objects.get(code='PDF')
        ProductMedia.objects.create(product=pdf_product, kind=ProductMedia.Kind.PDF,
                                    filename='fixture.pdf', content_type='application/pdf', size=12,
                                    key='78840df0-c407-43bc-85cd-6efdc2c11ea5')
        result = self.public.get('/api/v1/catalogue/products',
                                 {'availability': 'pdf', 'search': 'fixture', 'page_size': 1})
        self.assertEqual(result.data['count'], 1)
        self.assertEqual(result.data['results'][0]['id'], pdf_product.pk)
        self.assertIsNone(result.data['next'])

    def test_item_edit_replaces_image_and_archive_removes_discovery(self):
        self.product.catalogue_price = '10.00'
        self.product.currency = 'INR'
        self.product.specifications = {'HSN': '8544', 'voltage': '240V'}
        self.product.save()
        category = Category.objects.create(name='New category')
        association = BrandCategory.objects.create(brand=self.brand, category=category)
        endpoint = f'/api/v1/catalogue/items/{self.product.pk}/'
        self.assertEqual(self.public.patch(endpoint, {'name': 'Unauthorized'}, format='json').status_code, 401)
        self.assertEqual(self.public.delete(endpoint).status_code, 401)
        self.assertEqual(self.client.patch(endpoint, {'price_per_unit': '-1'}, format='json').status_code, 400)
        self.assertEqual(self.client.patch(endpoint, {'hsn_sac_code': 'text'}, format='json').status_code, 400)
        self.assertEqual(self.upload('image', 'old.png', png(), 'image/png').status_code, 201)
        old = self.product.official_media.get().storage_name
        with self.captureOnCommitCallbacks(execute=True):
            updated = self.client.patch(endpoint, {
                'name': 'Updated fixture', 'product_code': 'MEDIA-UPDATED', 'hsn_sac_code': '8536',
                'price_per_unit': '12.25', 'brand_category': association.pk,
                'image': SimpleUploadedFile('new.png', png('blue'), 'image/png'),
            }, format='multipart')
        self.assertEqual(updated.status_code, 200, updated.data)
        self.assertEqual(updated.data['category_name'], 'New category')
        self.product.refresh_from_db()
        self.assertEqual(self.product.specifications, {'HSN': '8536', 'voltage': '240V'})
        self.assertFalse((self.root / old).exists())
        self.assertEqual((self.root / self.product.official_media.get().storage_name).read_bytes(), png('blue'))
        self.assertEqual(self.public.get('/api/v1/catalogue/items/').data['count'], 1)
        self.assertEqual(self.public.get('/api/v1/catalogue/items/', {
            'search': '8536', 'brand': self.brand.pk, 'category': category.pk,
        }).data['results'][0]['product_code'], 'MEDIA-UPDATED')
        self.assertEqual(self.public.get('/api/v1/catalogue/items/', {
            'search': '8536', 'category': self.category.pk,
        }).data['count'], 0)
        self.assertEqual(self.client.delete(endpoint).status_code, 204)
        self.assertEqual(self.client.delete(endpoint).status_code, 204)
        self.assertEqual(self.public.get('/api/v1/catalogue/items/').data['count'], 0)
        self.product.refresh_from_db()
        self.assertEqual(self.product.state, 'ARCHIVED')
        self.assertEqual(CatalogueAudit.objects.filter(product=self.product, action='PRODUCT_ARCHIVED').count(), 1)

    def upload(self, kind, filename, content, mime, client=None):
        return (client or self.client).post(
            f'{self.route}/{kind}', {'file': SimpleUploadedFile(filename, content, mime)}, format='multipart',
        )

    def detail(self):
        return self.public.get(f'/api/v1/catalogue/products/{self.product.pk}').data

    @override_settings(DEBUG=False, SMARTTRADE_SERVE_PUBLIC_CATALOGUE_MEDIA=True)
    def test_production_serves_only_visible_catalogue_media(self):
        self.assertEqual(self.upload('image', 'fixture.png', png(), 'image/png').status_code, 201)
        url = urlsplit(self.detail()['primary_image_url']).path
        response = self.public.get(url)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(b''.join(response.streaming_content), png())
        self.product.state = 'ARCHIVED'
        self.product.save(update_fields=['state'])
        self.assertEqual(self.public.get(url).status_code, 404)

    def test_upload_replace_remove_both_slots_and_stream_current_bytes(self):
        self.assertIsNone(self.detail()['primary_image_url'])
        self.assertIsNone(self.detail()['catalogue_pdf_url'])
        for kind, name, mime, first, second, field in [
            ('image', 'fixture.png', 'image/png', png(), png('blue'), 'primary_image_url'),
            ('catalogue-pdf', 'fixture.pdf', 'application/pdf', pdf('Old'), pdf('New'), 'catalogue_pdf_url'),
        ]:
            with self.subTest(kind=kind):
                result = self.upload(kind, name, first, mime)
                self.assertEqual(result.status_code, 201, result.data)
                self.assertEqual(result.data['size'], len(first))
                self.assertTrue(result.data['uploaded_at'])
                initial = self.detail()[field]
                self.assertTrue(initial.startswith('http://testserver/media/catalogue/'))
                initial_path = self.root / ProductMedia.objects.get(product=self.product, kind=kind).storage_name
                self.assertTrue(initial_path.is_file())
                with self.captureOnCommitCallbacks(execute=True):
                    replaced = self.upload(kind, name, second, mime)
                    self.assertEqual(replaced.status_code, 200, replaced.data)
                self.assertFalse(initial_path.exists())
                current = self.detail()[field]
                self.assertNotEqual(current, initial)
                self.assertEqual(self.public.get(urlsplit(initial).path).status_code, 404)
                stream = self.public.get(urlsplit(current).path)
                self.assertTrue(stream.streaming)
                self.assertEqual(stream['Content-Type'], mime)
                self.assertEqual(b''.join(stream.streaming_content), second)
                staff_response = self.client.get(self.route + '/' + kind)
                self.assertEqual(b''.join(staff_response.streaming_content), second)
                with self.captureOnCommitCallbacks(execute=True):
                    self.assertEqual(self.client.delete(self.route + '/' + kind).status_code, 204)
                self.assertIsNone(self.detail()[field])
                self.assertEqual(self.public.get(urlsplit(current).path).status_code, 404)
        self.assertEqual(CatalogueAudit.objects.filter(action='PRODUCT_MEDIA_UPLOADED').count(), 4)
        self.assertEqual(CatalogueAudit.objects.filter(action='PRODUCT_MEDIA_REMOVED').count(), 2)
        self.assertEqual(list((self.root / 'catalogue').iterdir()), [])

    def test_mime_size_and_content_rejection(self):
        for kind, mime, content in [
            ('image', 'image/png', b'x' * (2 * 1024 * 1024 + 1)),
            ('image', 'image/svg+xml', b'<svg/>'),
            ('image', 'image/jpeg', png()),
            ('image', 'image/png', b'not an image'),
            ('catalogue-pdf', 'application/pdf', b'x' * (20 * 1024 * 1024 + 1)),
            ('catalogue-pdf', 'text/plain', pdf('Wrong type')),
            ('catalogue-pdf', 'application/pdf', b'%PDF-1.4 incomplete'),
        ]:
            with self.subTest(kind=kind, mime=mime, length=len(content)):
                self.assertEqual(self.upload(kind, 'fixture', content, mime).status_code, 400)
        self.assertFalse(ProductMedia.objects.exists())
        self.assertFalse((self.root / 'catalogue').exists())

    def test_upload_high_resolution_images_preserves_original_bytes(self):
        profile = ImageCms.ImageCmsProfile(ImageCms.createProfile('sRGB')).tobytes()
        for image_format, mime, mode, dimensions in [
            ('PNG', 'image/png', 'RGBA', (4096, 4096)),
            ('JPEG', 'image/jpeg', 'RGB', (3840, 2160)),
            ('WEBP', 'image/webp', 'RGB', (1920, 1080)),
        ]:
            with self.subTest(image_format=image_format):
                target = BytesIO()
                with Image.new(mode, dimensions) as image:
                    image.save(target, format=image_format, icc_profile=profile)
                contents = target.getvalue()
                with self.captureOnCommitCallbacks(execute=True):
                    result = self.upload('image', f'fixture.{image_format.lower()}', contents, mime)
                self.assertEqual(result.status_code, 201 if image_format == 'PNG' else 200, result.data)
                response = self.client.get(self.route + '/image')
                self.assertEqual(b''.join(response.streaming_content), contents)

    def test_image_errors_distinguish_dimensions_format_and_invalid_contents(self):
        oversized = BytesIO()
        with Image.new('RGB', (4097, 10)) as image:
            image.save(oversized, format='PNG')
        for filename, mime, contents, expected in [
            ('wide.png', 'image/png', oversized.getvalue(), 'Image dimensions (4097 × 10 px)'),
            ('wrong.jpg', 'image/jpeg', png(), 'a PNG saved with a .jpg extension'),
            ('wrong.png', 'image/jpeg', png(), 'File contents are PNG'),
            ('broken.png', 'image/png', png()[:40], 'could not be recognized as a valid image'),
            ('large.png', 'image/png', b'x' * (2 * 1024 * 1024 + 1), 'File size exceeds the 2 MB limit.'),
        ]:
            with self.subTest(expected=expected):
                result = self.upload('image', filename, contents, mime)
                self.assertEqual(result.status_code, 400, result.data)
                self.assertIn(expected, str(result.data))
        self.assertFalse(ProductMedia.objects.exists())

    def test_permissions_and_product_visibility(self):
        member = APIClient()
        member.force_authenticate(self.owner)
        limited_staff = make_account('+919800000083', AccountType.STAFF)
        grant_staff_permissions(limited_staff, ['READ_AUDIT'])
        limited = APIClient()
        limited.force_authenticate(limited_staff)
        for client, status in [(self.public, 401), (member, 403), (limited, 403)]:
            for kind in ('image', 'catalogue-pdf'):
                self.assertEqual(self.upload(kind, 'fixture.png', png(), 'image/png', client).status_code, status)
                self.assertEqual(client.get(self.route + '/' + kind).status_code, status)
                self.assertEqual(client.delete(self.route + '/' + kind).status_code, status)
        self.assertEqual(self.upload('image', 'fixture.png', png(), 'image/png').status_code, 201)
        path = urlsplit(self.detail()['primary_image_url']).path
        with override_settings(DEBUG=False):
            self.assertEqual(self.public.get(path).status_code, 404)
            self.assertIsNone(self.detail()['primary_image_url'])
        self.product.moderation_state = 'HIDDEN'
        self.product.save()
        self.assertEqual(self.public.get(path).status_code, 404)
        self.assertEqual(self.public.get('/media/private_uploads/example.pdf').status_code, 404)
        response = self.client.get(self.route + '/image')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(b''.join(response.streaming_content), png())

    def test_catalogue_and_dealer_discovery_share_absolute_urls(self):
        self.assertEqual(self.upload('image', 'fixture.png', png(), 'image/png').status_code, 201)
        self.assertEqual(self.upload('catalogue-pdf', 'fixture.pdf', pdf('Catalogue'), 'application/pdf').status_code, 201)
        from .models import SubCategory

        group = SubCategory.objects.create(brand=self.brand, name='Fixtures')
        Product.objects.filter(pk=self.product.pk).update(curated_sub_category=group)
        dealer = make_account('+919800000084', AccountType.BUSINESS)
        business = dealer.business_profile
        business.verification_state = 'VERIFIED'
        business.save()
        location = DealerLocation.objects.create(
            business=business, branch_name='Fixture branch', address='Fixture address',
            pin_code='560001', locality='Central', district='Bengaluru', state='Karnataka',
            country='IN', visibility_state='VISIBLE',
        )
        AuthorizedDealerGrant.objects.create(company=self.company, brand=self.brand, business=business, actor=self.owner)
        listing = DealerProductListing.objects.create(
            location=location, product=self.product, selling_price='20', currency='INR', state='PUBLISHED',
        )
        client = APIClient()
        client.force_authenticate(dealer)
        detail = self.detail()
        catalogue = self.public.get('/api/v1/catalogue/products').data['results'][0]
        discovery = client.get('/api/v1/dealers/listings').data['results'][0]
        discovery_detail = client.get(f'/api/v1/dealers/listings/{listing.pk}').data
        for field in ('primary_image_url', 'catalogue_pdf_url'):
            self.assertTrue(detail[field].startswith('http://testserver/media/catalogue/'))
            self.assertEqual([catalogue[field], discovery[field], discovery_detail[field]], [detail[field]] * 3)
