from django.db import IntegrityError, transaction
from django.db.models import Count, Q
from django.shortcuts import get_object_or_404
from rest_framework import serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from companies.permissions import HasStaffPermission
from .items import with_sub_category
from .media import attachment, media_url
from .models import Brand, Product, ProductMedia, SubCategory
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
            live=Count('category_links__products', filter=Q(
                category_links__products__curated_sub_category__isnull=False,
                category_links__products__in=eligible_products(),
            )),
            organized=Count('category_links__products', filter=published & Q(
                category_links__products__curated_sub_category__isnull=False)),
        ).order_by('name', 'pk')
        return Response(list(brands.values('id', 'name', 'company__legal_name', 'unassigned', 'organized', 'live')))


class SubCategoryFields(serializers.ModelSerializer):
    name = serializers.CharField(max_length=120)
    display_order = serializers.IntegerField(min_value=0, max_value=2147483647, required=False)

    class Meta:
        model = SubCategory
        fields = ['id', 'name', 'display_order']


def save_sub_category(request, brand, instance=None):
    form = SubCategoryFields(instance, data=request.data, partial=instance is not None)
    form.is_valid(raise_exception=True)
    fields = {}
    if instance is None and 'display_order' not in form.validated_data:
        last = brand.sub_categories.order_by('-display_order').first()
        fields['display_order'] = min(last.display_order + 1, 2147483647) if last else 0
    try:
        with transaction.atomic():
            group = form.save(brand=brand, **fields)
    except IntegrityError as error:
        raise serializers.ValidationError({'name': 'This brand already has a sub-category with that name.'}) from error
    audit(request, 'SUB_CATEGORY_UPDATED' if instance else 'SUB_CATEGORY_CREATED', brand, dict(form.data))
    return Response(SubCategoryFields(group).data, status=200 if instance else 201)


class BrandSubCategories(StaffCuration):
    def get(self, request, brand_id):
        brand = get_object_or_404(Brand, pk=brand_id)
        return Response(list(brand.sub_categories.annotate(
            item_count=Count('products', filter=Q(products__in=brand_items(brand))),
        ).order_by('display_order', 'name', 'pk').values('id', 'name', 'display_order', 'item_count')))

    @transaction.atomic
    def post(self, request, brand_id):
        return save_sub_category(request, locked_brand(brand_id))


class SubCategoryDetail(StaffCuration):
    @transaction.atomic
    def patch(self, request, brand_id, pk):
        brand = locked_brand(brand_id)
        group = get_object_or_404(brand.sub_categories, pk=pk)
        if 'direction' not in request.data:
            return save_sub_category(request, brand, group)
        direction = request.data['direction']
        if direction not in ('up', 'down'):
            raise serializers.ValidationError({'direction': 'Choose up or down.'})
        groups = list(brand.sub_categories.all())
        index = next(index for index, row in enumerate(groups) if row.pk == pk)
        target = index + (-1 if direction == 'up' else 1)
        if 0 <= target < len(groups):
            groups[index], groups[target] = groups[target], groups[index]
            for order, row in enumerate(groups):
                row.display_order = order
            SubCategory.objects.bulk_update(groups, ['display_order'])
            audit(request, 'SUB_CATEGORY_REORDERED', brand, {'id': pk, 'direction': direction})
        return Response(SubCategoryFields(groups[target] if 0 <= target < len(groups) else group).data)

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
        query = with_sub_category(brand_items(brand))
        if request.query_params.get('facets') == 'pdf_headings':
            headings = query.filter(curated_sub_category__isnull=True).exclude(sub_category_key='').order_by().values(
                'sub_category_key',
            ).annotate(count=Count('pk')).order_by('-count', 'sub_category_key')
            return Response([{'heading': row['sub_category_key'], 'count': row['count']} for row in headings])
        group = request.query_params.get('sub_category', '')
        if group == 'unassigned':
            query = query.filter(curated_sub_category__isnull=True)
        elif group:
            if not group.isdecimal() or not brand.sub_categories.filter(pk=group).exists():
                raise serializers.ValidationError({'sub_category': 'Choose a sub-category for this brand.'})
            query = query.filter(curated_sub_category_id=group)
        for term in request.query_params.get('search', '').split():
            query = query.filter(Q(name__icontains=term) | Q(code__icontains=term))
        heading = request.query_params.get('pdf_heading', '').strip()
        if heading:
            query = query.filter(curated_sub_category__isnull=True, sub_category_key=heading)
        if request.query_params.get('select_all') == '1':
            return Response({'product_ids': list(query.order_by('pk').values_list('pk', flat=True))})
        eligible = eligible_products()
        query = query.annotate(dealer_visible=Q(curated_sub_category__isnull=False, pk__in=eligible.values('pk')))
        paginator = Pages()
        rows = paginator.paginate_queryset(query.prefetch_related('official_media').order_by('name', 'pk'), request)
        return paginator.get_paginated_response([{
            'id': row.pk, 'name': row.name, 'code': row.code, 'is_starred': row.is_starred,
            'curated_sub_category_id': row.curated_sub_category_id, 'dealer_visible': row.dealer_visible,
            'pdf_heading': row.sub_category_label,
            'image_url': media_url(request, attachment(row, ProductMedia.Kind.IMAGE)),
        } for row in rows])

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
