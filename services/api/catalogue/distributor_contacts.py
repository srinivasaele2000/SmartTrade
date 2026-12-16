from django.db.models import Prefetch
from rest_framework import serializers

from accounts.models import AccountType
from .models import Distributor


class DistributorContact(serializers.ModelSerializer):
    class Meta:
        model = Distributor
        fields = ['id', 'firm_name', 'contact_name', 'mobile_number', 'city', 'pin_code']


def can_view_distributors(request):
    user = getattr(request, 'user', None)
    return getattr(user, 'is_active', False) and user.account_type == AccountType.BUSINESS


def with_distributors(query, request, brand_path=''):
    if not can_view_distributors(request):
        return query
    return query.prefetch_related(Prefetch(
        f'{brand_path}distributors', queryset=Distributor.objects.filter(is_active=True),
        to_attr='active_distributors',
    ))


def distributor_contacts(brand):
    return DistributorContact(getattr(brand, 'active_distributors', ()), many=True).data


class PrivateDistributorResponse:
    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        if can_view_distributors(request):
            response['Cache-Control'] = 'private, no-store'
        return response
