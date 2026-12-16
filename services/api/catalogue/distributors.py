import re
from collections import defaultdict

from django.db import transaction
from django.db.models import Count, Exists, OuterRef, Q
from rest_framework import generics, serializers
from rest_framework.response import Response

from companies.permissions import HasStaffPermission
from config.india import INDIAN_MOBILE_PATTERN, INDIAN_PIN_PATTERN
from dealers.views import IsBusiness
from .business_types import with_business_type
from .distributor_contacts import DistributorContact
from .models import Brand, Distributor
from .views import Pages, visible_catalogue


def brand_summaries(brands, request):
    summaries = {brand.id: {'id': brand.id, 'name': brand.name, 'business_type': None,
                            'business_types': [], 'item_count': 0} for brand in brands}
    if not summaries:
        return summaries
    groups = with_business_type(visible_catalogue(request).filter(
        brand_category__brand_id__in=summaries,
    )).order_by().values('brand_category__brand_id', 'catalogue_business_type').annotate(count=Count('pk'))
    types = defaultdict(set)
    for group in groups:
        brand_id = group['brand_category__brand_id']
        summaries[brand_id]['item_count'] += group['count']
        types[brand_id].add(group['catalogue_business_type'])
    for brand_id, business_types in types.items():
        summaries[brand_id]['business_types'] = sorted(business_types)
        if len(business_types) == 1:
            summaries[brand_id]['business_type'] = next(iter(business_types))
    return summaries


class BrandReference(serializers.RelatedField):
    def to_internal_value(self, value):
        if isinstance(value, bool) or not isinstance(value, (int, str)):
            self.fail('invalid')
        key = str(value).strip()
        if key.isascii() and key.isdecimal():
            if len(key) > 19 or int(key) > 2**63 - 1:
                raise serializers.ValidationError('Choose an existing brand.')
            matches = self.get_queryset().filter(pk=int(key))
        else:
            matches = self.get_queryset().filter(name__iexact=key)
        choices = list(matches[:2])
        if not choices:
            raise serializers.ValidationError('Choose an existing brand.')
        if len(choices) > 1:
            raise serializers.ValidationError('More than one brand has that name. Choose its brand ID.')
        return choices[0]

    default_error_messages = {'invalid': 'Enter a brand ID or name.'}


class DistributorOutput(DistributorContact):
    brands = serializers.SerializerMethodField()

    def get_brands(self, distributor):
        summaries = self.context['brand_summaries']
        return [summaries[brand.pk] for brand in distributor.brands.all()]

    class Meta(DistributorContact.Meta):
        fields = [*DistributorContact.Meta.fields, 'brands']


class StaffDistributorOutput(DistributorOutput):
    class Meta(DistributorOutput.Meta):
        fields = [*DistributorOutput.Meta.fields, 'is_active', 'created_at', 'updated_at']


class DistributorInput(DistributorContact):
    brands = BrandReference(queryset=Brand.objects.all(), many=True, required=False)
    mobile_number = serializers.CharField(max_length=32)
    pin_code = serializers.CharField(max_length=16)

    def validate_mobile_number(self, value):
        digits = re.sub(r'[\s().-]', '', value)
        digits = re.sub(r'^(?:\+?91|0)(?=[6-9][0-9]{9}$)', '', digits)
        canonical = '+91' + digits
        if not INDIAN_MOBILE_PATTERN.fullmatch(canonical):
            raise serializers.ValidationError('Enter a valid 10-digit Indian mobile number.')
        return canonical

    def validate_pin_code(self, value):
        canonical = re.sub(r'[\s-]', '', value)
        if not INDIAN_PIN_PATTERN.fullmatch(canonical):
            raise serializers.ValidationError('Enter a valid 6-digit Indian PIN code.')
        return canonical

    class Meta(DistributorContact.Meta):
        fields = [*DistributorContact.Meta.fields, 'brands', 'is_active']


class DistributorEndpoint:
    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        response['Cache-Control'] = 'private, no-store'
        return response

    def output(self, rows, many=False):
        brands = {brand.pk: brand for row in (rows if many else [rows]) for brand in row.brands.all()}
        return self.output_class(rows, many=many, context={
            'brand_summaries': brand_summaries(brands.values(), self.request),
        }).data


class DealerDistributors(DistributorEndpoint, generics.ListAPIView):
    permission_classes = [IsBusiness]
    pagination_class = Pages
    output_class = DistributorOutput

    def get_queryset(self):
        query = Distributor.objects.prefetch_related('brands')
        if self.output_class is DistributorOutput:
            query = query.filter(is_active=True)
        elif value := self.request.query_params.get('active'):
            query = query.filter(is_active=serializers.BooleanField().run_validation(value))
        for term in self.request.query_params.get('search', '').split():
            brands = Brand.objects.filter(distributors=OuterRef('pk'), name__icontains=term)
            query = query.filter(
                Q(firm_name__icontains=term) | Q(city__icontains=term) | Q(pin_code__icontains=term)
                | Q(mobile_number__icontains=term) | Q(contact_name__icontains=term) | Q(Exists(brands)),
            )
        return query

    def list(self, request, *args, **kwargs):
        return self.get_paginated_response(self.output(self.paginate_queryset(self.get_queryset()), many=True))


class StaffDistributorAccess:
    permission_classes = [HasStaffPermission]
    required_staff_permission = 'MODERATE_PRODUCTS'
    serializer_class = DistributorInput
    output_class = StaffDistributorOutput


class StaffDistributors(StaffDistributorAccess, DealerDistributors):
    @transaction.atomic
    def post(self, request):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        return Response(self.output(serializer.save()), status=201)


class StaffDistributorDetail(StaffDistributorAccess, DistributorEndpoint, generics.RetrieveUpdateDestroyAPIView):
    queryset = Distributor.objects.prefetch_related('brands')

    def retrieve(self, request, *args, **kwargs):
        return Response(self.output(self.get_object()))

    @transaction.atomic
    def update(self, request, *args, **kwargs):
        serializer = self.get_serializer(self.get_object(), data=request.data, partial=kwargs.get('partial', False))
        serializer.is_valid(raise_exception=True)
        return Response(self.output(serializer.save()))


class StaffDistributorBrands(StaffDistributorAccess, DistributorEndpoint, generics.ListAPIView):
    pagination_class = Pages

    def list(self, request, *args, **kwargs):
        brands = Brand.objects.select_related('company').order_by('name', 'pk')
        for term in request.query_params.get('search', '').split():
            brands = brands.filter(Q(name__icontains=term) | Q(company__legal_name__icontains=term))
        rows = self.paginate_queryset(brands)
        summaries = brand_summaries(rows, request)
        return self.get_paginated_response([
            {**summaries[brand.pk], 'company_name': brand.company.legal_name} for brand in rows
        ])
