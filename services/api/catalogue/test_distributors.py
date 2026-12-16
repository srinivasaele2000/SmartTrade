from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import Account
from companies.models import CompanyProfile
from companies.tests import grant_staff_permissions
from dealers.models import TradeWorkerContact
from .models import Brand, BrandCategory, Category, Product, SubCategory


class DistributorTests(TestCase):
    root = '/api/v1/staff/distributors/'
    directory = '/api/v1/distributors/'

    def setUp(self):
        company = CompanyProfile.objects.create(
            owner_account=Account.objects.create_user('+919800000071', 'COMPANY'),
            legal_name='Fixture company', company_email='fixture@example.test', verification_state='VERIFIED',
        )
        self.brand = Brand.objects.create(company=company, name='Fixture Electric')
        self.pipe_brand = Brand.objects.create(company=company, name='Fixture Plumbing')
        for brand, name in ((self.brand, 'Modular switch'), (self.pipe_brand, 'CPVC pipe')):
            link = BrandCategory.objects.create(brand=brand, category=Category.objects.create(name=name))
            group = SubCategory.objects.create(brand=brand, name='Catalogue')
            Product.objects.create(brand_category=link, code=f'ITEM-{brand.pk}', name=name, state='PUBLISHED',
                                   unit='each', catalogue_price='15', currency='INR', curated_sub_category=group)
        staff = Account.objects.create_user('+919800000072', 'STAFF')
        grant_staff_permissions(staff, ['MODERATE_PRODUCTS'])
        self.staff = APIClient()
        self.staff.force_authenticate(staff)
        dealer = Account.objects.create_user('+919800000073', 'BUSINESS')
        profile = dealer.business_profile
        now = timezone.now()
        profile.contacts_submitted_at = now
        profile.save(update_fields=['contacts_submitted_at'])
        TradeWorkerContact.objects.bulk_create([
            TradeWorkerContact(business=profile, name=f'Worker {i}', trade='Electrician',
                               mobile_e164=f'+9198110000{i:02}', consent_confirmed_at=now)
            for i in range(10)
        ])
        self.dealer = APIClient()
        self.dealer.force_authenticate(dealer)
        self.fields = {'firm_name': 'Ramesh Distribution', 'contact_name': 'Ramesh',
                       'mobile_number': '+91 (98765) 43210', 'pin_code': '500-081', 'city': 'Hyderabad',
                       'brands': [self.brand.pk, ' fixture plumbing ']}

    def test_crud_and_brand_contacts_are_scoped_to_dealers(self):
        public = APIClient()
        self.assertIn(public.get(self.directory).status_code, (401, 403))
        buyer = APIClient()
        buyer.force_authenticate(Account.objects.create_user('+919800000074', 'PERSONAL'))
        self.assertEqual(buyer.get(self.directory).status_code, 403)
        self.assertEqual(self.dealer.post(self.root, self.fields, format='json').status_code, 403)
        created = self.staff.post(self.root, self.fields, format='json')
        self.assertEqual(created.status_code, 201, created.data)
        data = created.data
        self.assertEqual(data['mobile_number'], '+919876543210')
        self.assertEqual(data['pin_code'], '500081')
        self.assertCountEqual([(b['business_type'], b['item_count']) for b in data['brands']],
                              [('ELECTRICAL', 1), ('PLUMBING', 1)])
        detail = self.root + str(data['id']) + '/'
        self.assertEqual(self.staff.get(detail).data['firm_name'], 'Ramesh Distribution')
        self.assertTrue(all(not row['distributors'] for row in buyer.get('/api/v1/catalogue/items/').data['results']))
        self.assertEqual(self.dealer.get(self.directory, {'search': 'Hyderabad plumbing 500081'}).data['count'], 1)
        self.assertEqual(self.staff.get(self.root + 'brands/', {'search': 'Plumbing'}).data['count'], 1)
        self.assertEqual(self.staff.patch(detail, {'mobile_number': '1234'}, format='json').status_code, 400)
        for path in ('/api/v1/catalogue/items/', '/api/v1/catalogue/products', '/api/v1/catalogue/brands'):
            self.assertTrue(all(not row['distributors'] for row in public.get(path).data['results']))
            with CaptureQueriesContext(connection) as queries:
                result = self.dealer.get(path)
            self.assertEqual(sum('catalogue_distributor' in query['sql'] for query in queries), 1)
            self.assertEqual(result.status_code, 200, result.data)
            self.assertIn('no-store', result['Cache-Control'])
            self.assertTrue(all(row['distributors'][0]['id'] == data['id'] for row in result.data['results']))
        response = self.staff.patch(detail, {'brands': [self.brand.pk], 'is_active': False}, format='json')
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual([brand['id'] for brand in response.data['brands']], [self.brand.pk])
        self.assertEqual(self.dealer.get(self.directory).data['count'], 0)
        self.assertTrue(all(not row['distributors'] for row in self.dealer.get('/api/v1/catalogue/items/').data['results']))
        self.assertEqual(self.staff.get(self.root, {'active': 'false'}).data['count'], 1)
        self.assertEqual(self.staff.delete(detail).status_code, 204)
        self.assertEqual(self.staff.get(self.root).data['count'], 0)
