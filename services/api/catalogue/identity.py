from django.db import connection
from rest_framework import serializers

from .models import Product


def lock_catalogue_brands(brand_ids):
    if brand_ids and connection.vendor == 'postgresql':
        with connection.cursor() as cursor:
            cursor.execute(
                'SELECT pg_advisory_xact_lock(46123802, hashtext(code)) '
                'FROM unnest(%s::text[]) AS codes(code) ORDER BY code COLLATE "C"',
                [list(map(str, brand_ids))],
            )


def catalogue_identity(code, name):
    code = code.strip().lower()
    if code and not code.startswith('auto-'):
        return ('code', code)
    return ('name', ' '.join(name.lower().split()))


def brand_products(brand_ids):
    return Product.objects.filter(brand_category__brand_id__in=brand_ids).select_related(
        'brand_category__brand', 'brand_category__category',
    ).order_by('-created_at', '-pk')


def require_available_code(brand_id, code, name, *, exclude=None):
    identity = catalogue_identity(code, name)
    lock_catalogue_brands([brand_id])
    if any(catalogue_identity(code, name) == identity for code, name in
           brand_products([brand_id]).exclude(pk=exclude).values_list('code', 'name')):
        raise serializers.ValidationError({'product_code': 'This item code is already in use for this brand.'})
