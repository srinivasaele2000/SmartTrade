from django.test import TestCase
from rest_framework.test import APIClient

from accounts.models import AccountType
from companies.tests import grant_staff_permissions, make_account
from .models import Category
from .tagging import review_categories


class CategoryTaxonomyTests(TestCase):
    def test_seeded_plumbing_categories_and_staff_management(self):
        names = [
            'Bath Fittings', 'Pipes & Fittings', 'Sanitaryware & Bathroom Accessories',
            'Valves & Control Fittings', 'Water Tanks & Storage',
        ]
        self.assertEqual(list(Category.objects.filter(name__in=names, business_type='PLUMBING', active=True)
                              .order_by('name').values_list('name', flat=True)), names)
        Category.objects.create(name='Electrical tests', business_type='ELECTRICAL')
        Category.objects.create(name='Retired plumbing', business_type='PLUMBING', active=False)
        self.assertEqual([category['name'] for category in review_categories('PLUMBING')], [*names, 'Electrical tests'])
        staff = make_account('+919800004229', AccountType.STAFF)
        grant_staff_permissions(staff, ['MANAGE_TAXONOMY'])
        client = APIClient()
        client.force_authenticate(staff)
        root = '/api/v1/staff/catalogue/categories'
        response = client.post(root, {'name': 'Drain Covers', 'business_type': 'PLUMBING'}, format='json')
        self.assertEqual(response.status_code, 201, response.data)
        pk = response.data['id']
        response = client.patch(f'{root}/{pk}', {'name': 'Drain Grates', 'active': False, 'reason': 'Replace the label'},
                                format='json')
        self.assertEqual(response.status_code, 200, response.data)
        self.assertNotIn(pk, [category['id'] for category in review_categories('PLUMBING')])
