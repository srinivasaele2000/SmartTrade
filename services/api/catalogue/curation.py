from django.db import IntegrityError, transaction
from django.db.models import Count, Q
from django.shortcuts import get_object_or_404
from rest_framework import serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from companies.permissions import HasStaffPermission
from .models import Brand, Product, SubCategory
from .views import Pages, audit, eligible_products


class StaffCuration(APIView):
    permission_classes = [HasStaffPermission]
    required_staff_permission = 'MODERATE_PRODUCTS'


def brand_items(brand):
    return Product.objects.filter(brand_category__brand=brand, state='PUBLISHED')


def locked_brand(brand_id):
    return get_object_or_404(Brand.objects.select_for_update(), pk=brand_id)


class CurationBrands(StaffCuration):
    def get(self, request):
        published = Q(category_links__products__state='PUBLISHED')
        brands = Brand.objects.annotate(
            unassigned=Count('category_links__products', filter=published & Q(
                category_links__products__curated_sub_category__isnull=True)),
            organized=Count('category_links__products', filter=published & Q(
                category_links__products__curated_sub_category__isnull=False)),
        ).order_by('name', 'pk')
        return Response(list(brands.values('id', 'name', 'company__legal_name', 'unassigned', 'organized')))


class SubCategoryFields(serializers.ModelSerializer):
    name = serializers.CharField(max_length=120)
    display_order = serializers.IntegerField(min_value=0, max_value=2147483647, required=False)

    class Meta:
        model = SubCategory
        fields = ['id', 'name', 'display_order']


def save_sub_category(request, brand, instance=None):
    form = SubCategoryFields(instance, data=request.data, partial=instance is not None)
    form.is_valid(raise_exception=True)
    try:
        with transaction.atomic():
            group = form.save(brand=brand)
    except IntegrityError as error:
        raise serializers.ValidationError({'name': 'This brand already has a sub-category with that name.'}) from error
    audit(request, 'SUB_CATEGORY_UPDATED' if instance else 'SUB_CATEGORY_CREATED', brand, dict(form.data))
    return Response(SubCategoryFields(group).data, status=200 if instance else 201)


class BrandSubCategories(StaffCuration):
    def get(self, request, brand_id):
        brand = get_object_or_404(Brand, pk=brand_id)
        return Response(list(brand.sub_categories.annotate(
            item_count=Count('products', filter=Q(products__in=brand_items(brand))),
        ).values('id', 'name', 'display_order', 'item_count')))

    @transaction.atomic
    def post(self, request, brand_id):
        return save_sub_category(request, locked_brand(brand_id))


class SubCategoryDetail(StaffCuration):
    @transaction.atomic
    def patch(self, request, brand_id, pk):
        brand = locked_brand(brand_id)
        return save_sub_category(request, brand, get_object_or_404(brand.sub_categories, pk=pk))

    @transaction.atomic
    def delete(self, request, brand_id, pk):
        brand = locked_brand(brand_id)
        group = get_object_or_404(brand.sub_categories, pk=pk)
        audit(request, 'SUB_CATEGORY_DELETED', brand, {'id': group.pk, 'name': group.name})
        group.delete()
        return Response(status=204)


class MoveItems(serializers.Serializer):
    product_ids = serializers.ListField(child=serializers.IntegerField(min_value=1), allow_empty=False, max_length=1000)
    sub_category_id = serializers.IntegerField(min_value=1, allow_null=True)


class BrandCurationItems(StaffCuration):
    def get(self, request, brand_id):
        brand = get_object_or_404(Brand, pk=brand_id)
        query = brand_items(brand)
        group = request.query_params.get('sub_category', '')
        if group == 'unassigned':
            query = query.filter(curated_sub_category__isnull=True)
        elif group:
            if not group.isdecimal() or not brand.sub_categories.filter(pk=group).exists():
                raise serializers.ValidationError({'sub_category': 'Choose a sub-category for this brand.'})
            query = query.filter(curated_sub_category_id=group)
        for term in request.query_params.get('search', '').split():
            query = query.filter(Q(name__icontains=term) | Q(code__icontains=term))
        eligible = eligible_products()
        query = query.annotate(dealer_visible=Q(curated_sub_category__isnull=False, pk__in=eligible.values('pk')))
        paginator = Pages()
        rows = paginator.paginate_queryset(query.order_by('name', 'pk').values(
            'id', 'name', 'code', 'curated_sub_category_id', 'dealer_visible',
        ), request)
        return paginator.get_paginated_response(rows)

    @transaction.atomic
    def post(self, request, brand_id):
        form = MoveItems(data=request.data)
        form.is_valid(raise_exception=True)
        brand = locked_brand(brand_id)
        ids = set(form.validated_data['product_ids'])
        target_id = form.validated_data['sub_category_id']
        if target_id is not None and not brand.sub_categories.filter(pk=target_id).exists():
            raise serializers.ValidationError({'sub_category_id': 'Choose a sub-category for this brand.'})
        query = brand_items(brand).filter(pk__in=ids)
        if set(query.select_for_update(of=('self',)).values_list('pk', flat=True)) != ids:
            raise serializers.ValidationError({'product_ids': 'Select published items belonging to this brand.'})
        query.update(curated_sub_category_id=target_id)
        audit(request, 'SUB_CATEGORY_ITEMS_MOVED', brand, {'product_ids': sorted(ids), 'sub_category_id': target_id})
        return Response({'updated': len(ids)})
