from django.db.models import Case, CharField, OuterRef, Q, Subquery, Value, When
from rest_framework import serializers

from .models import DraftCatalogueItem


DEALER_BUSINESS_TYPES = ('ELECTRICAL', 'PLUMBING')
PLUMBING_TERMS = r'(^|[^a-z0-9])(pipes?|cpvc|upvc|plumbing|sanitary\s*ware|faucets?|showers?|drainage|water\s+tanks?)([^a-z0-9]|$)'
CONDUIT_TERM = r'(^|[^a-z0-9])conduits?([^a-z0-9]|$)'
LEGACY_PLUMBING = (
    Q(brand_category__category__name__iregex=PLUMBING_TERMS)
    & ~Q(brand_category__category__name__iregex=CONDUIT_TERM)
) | (
    (Q(name__iregex=PLUMBING_TERMS) | Q(specifications__HSN__startswith='3917'))
    & ~Q(name__iregex=CONDUIT_TERM)
)


def with_business_type(query):
    source = DraftCatalogueItem.objects.filter(product_id=OuterRef('pk')).order_by('-pk')
    return query.alias(
        source_business_type=Subquery(source.values('source_document__business_type')[:1]),
    ).annotate(catalogue_business_type=Case(
        When(~Q(brand_category__category__business_type=''), then='brand_category__category__business_type'),
        When(source_business_type__isnull=False, then='source_business_type'),
        When(LEGACY_PLUMBING, then=Value('PLUMBING')),
        default=Value('ELECTRICAL'),
        output_field=CharField(),
    ))


def filter_business_type(query, request):
    value = request.query_params.get('business_type', '').strip().upper()
    if not value:
        return query
    if value not in DEALER_BUSINESS_TYPES:
        raise serializers.ValidationError({'business_type': 'Choose Electrical or Plumbing.'})
    return with_business_type(query).filter(catalogue_business_type=value)
