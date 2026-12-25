from decimal import Decimal
from uuid import uuid4

from django.db import IntegrityError, transaction
from django.db.models import Case, Count, F, OuterRef, Q, Subquery, TextField, Value, When
from django.db.models.fields.json import KeyTextTransform
from django.db.models.functions import Coalesce, Length, Lower, NullIf, Replace, Substr, Trim
from django.utils import timezone
from django.shortcuts import get_object_or_404
from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied
from rest_framework.parsers import JSONParser, MultiPartParser
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from companies.permissions import HasStaffPermission
from .business_types import DEALER_BUSINESS_TYPES, filter_business_type, with_business_type
from .distributor_contacts import distributor_contacts, PrivateDistributorResponse, with_distributors
from .identity import lock_catalogue_brands, require_available_code
from .media import attachment, media_url, storage, validate_file
from .search import STAR_PRIORITY, search_products
from .tagging import category_filter, is_legacy_category
from .models import BrandCategory, DraftCatalogueItem, Product, ProductMedia
from .views import Pages, audit, dealer_catalogue, eligible_products, products, visible_catalogue


def item_hsn(product):
    return str(product.specifications.get('HSN', ''))[:8]


def with_sub_category(query):
    drafts = DraftCatalogueItem.objects.filter(product_id=OuterRef('pk')).order_by('-pk')
    query = query.alias(source_filename=Subquery(drafts.values('source_document__filename')[:1]),
                        source_sub_category=Subquery(drafts.values('source_document__sub_category')[:1]))
    filename = 'source_filename'
    family = Case(
        When(**{filename + '__iendswith': '.pdf'}, then=Trim(Replace(Replace(
            Substr(filename, 1, Length(filename) - 4), Value('_'), Value(' '),
        ), Value('-'), Value(' ')))),
        output_field=TextField(),
    )
    return query.annotate(sub_category_label=Coalesce(
        NullIf(Trim(KeyTextTransform('Sub-category', 'specifications')), Value('')),
        NullIf(Trim(KeyTextTransform('Series', 'specifications')), Value('')),
        NullIf(family, Value('')),
        NullIf(NullIf(F('source_sub_category'), Value('OTHER')), Value('')),
        Value(''), output_field=TextField(),
    )).annotate(sub_category_key=Lower(F('sub_category_label')))


class ItemOutput(serializers.ModelSerializer):
    product_code = serializers.CharField(source='code')
    price_per_unit = serializers.DecimalField(source='catalogue_price', max_digits=18, decimal_places=4)
    hsn_sac_code = serializers.SerializerMethodField()
    brand_name = serializers.CharField(source='brand_category.brand.name')
    brand_id = serializers.IntegerField(source='brand_category.brand_id')
    category_name = serializers.CharField(source='brand_category.category.name')
    image_url = serializers.SerializerMethodField()
    distributors = serializers.SerializerMethodField()
    sub_category = serializers.SerializerMethodField()
    curated_sub_category_name = serializers.CharField(source='curated_sub_category.name', read_only=True, default=None)

    def get_sub_category(self, product):
        if self.context.get('curated'):
            return product.curated_sub_category.name
        return getattr(product, 'sub_category_label', product.specifications.get('Sub-category', ''))


    def get_hsn_sac_code(self, product):
        return item_hsn(product)

    def get_image_url(self, product):
        images = self.context.get('images')
        image = images.get(product.pk) if images is not None else attachment(product, ProductMedia.Kind.IMAGE)
        return media_url(self.context['request'], image)

    def get_distributors(self, product):
        return distributor_contacts(product.brand_category.brand)

    class Meta:
        model = Product
        fields = ['id', 'name', 'product_code', 'price_per_unit', 'hsn_sac_code', 'brand_id',
                  'brand_category', 'brand_name', 'category_name', 'sub_category', 'curated_sub_category_name', 'image_url', 'distributors']



class StaffItemOutput(ItemOutput):
    class Meta(ItemOutput.Meta):
        fields = [*ItemOutput.Meta.fields, 'is_starred', 'priority_order']
        read_only_fields = ['is_starred', 'priority_order']


class StarInput(serializers.Serializer):
    is_starred = serializers.BooleanField()


class CatalogueItemStar(APIView):
    permission_classes = [HasStaffPermission]
    required_staff_permission = 'MODERATE_PRODUCTS'
    parser_classes = [JSONParser]

    @transaction.atomic
    def patch(self, request, pk):
        item = get_object_or_404(Product.objects.select_for_update(), pk=pk)
        form = StarInput(data=request.data)
        form.is_valid(raise_exception=True)
        value = form.validated_data['is_starred']
        if value != item.is_starred:
            item.is_starred = value
            item.starred_at = timezone.now() if value else None
            if not value:
                item.priority_order = None
            item.save(update_fields=['is_starred', 'starred_at', 'priority_order'])
        return Response({'id': item.pk, 'is_starred': item.is_starred})


MAX_PRIORITY_ORDER = 2147483647


class PriorityOrderInput(serializers.Serializer):
    priority_order = serializers.IntegerField(min_value=1, max_value=MAX_PRIORITY_ORDER, allow_null=True)


class PriorityRowInput(PriorityOrderInput):
    id = serializers.IntegerField(min_value=1, max_value=9223372036854775807)


class PriorityBatchInput(serializers.Serializer):
    items = PriorityRowInput(many=True, allow_empty=False, max_length=500)


class CatalogueItemPriority(CatalogueItemStar):
    @transaction.atomic
    def patch(self, request, pk=None):
        if pk is None:
            form = PriorityBatchInput(data=request.data)
            form.is_valid(raise_exception=True)
            rows = form.validated_data['items']
        else:
            form = PriorityOrderInput(data=request.data)
            form.is_valid(raise_exception=True)
            rows = [{'id': pk, **form.validated_data}]
        ranks = {row['id']: row['priority_order'] for row in rows}
        if len(ranks) != len(rows):
            raise serializers.ValidationError({'items': 'Enter each starred item only once.'})
        items = list(Product.objects.select_for_update().filter(pk__in=ranks, is_starred=True).order_by('pk'))
        if len(items) != len(ranks):
            raise serializers.ValidationError({'items': 'Save priority only for existing starred items.'})
        for item in items:
            item.priority_order = ranks[item.pk]
        Product.objects.bulk_update(items, ['priority_order'])
        result = [{'id': item.pk, 'priority_order': item.priority_order} for item in items]
        return Response(result[0] if pk is not None else {'items': result})


def eligible_associations():
    return BrandCategory.objects.filter(category__active=True, brand__company__verification_state='VERIFIED',
        brand__company__activity_state='ACTIVE', brand__company__owner_account__access_state='ACTIVE')


class ItemFields(serializers.Serializer):
    name = serializers.CharField(max_length=200)
    product_code = serializers.CharField(max_length=100)
    hsn_sac_code = serializers.RegexField(r'^[0-9]{4,8}$')
    price_per_unit = serializers.DecimalField(max_digits=18, decimal_places=4, min_value=Decimal('0'))


class ItemInput(ItemFields):
    brand_category = serializers.PrimaryKeyRelatedField(queryset=BrandCategory.objects.none())
    image = serializers.FileField(required=False)

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.fields['brand_category'].queryset = eligible_associations()

    def validate_image(self, upload):
        validate_file(upload, ProductMedia.Kind.IMAGE)
        return upload


def catalogue_product(fields, *, pack_size=None, sub_category=None, extracted_specs=None):
    specifications = {**(extracted_specs or {}), 'HSN': fields['hsn_sac_code']}
    if sub_category:
        specifications['Sub-category'] = sub_category
    if pack_size:
        specifications['Pack size'] = pack_size
    return Product(
        brand_category=fields['brand_category'], name=fields['name'], code=fields['product_code'],
        specifications=specifications, unit='Unit',
        catalogue_price=fields['price_per_unit'], currency='INR', state='PUBLISHED',
    )


def create_catalogue_item(request, fields, saved_files, *, pack_size=None):
    require_available_code(fields['brand_category'].brand_id, fields['product_code'], fields['name'])
    product = catalogue_product(fields, pack_size=pack_size)
    product.save(force_insert=True)
    upload = fields.get('image')
    if upload:
        media = ProductMedia.objects.create(product=product, kind=ProductMedia.Kind.IMAGE,
            key=uuid4(), filename=upload.name, content_type=upload.content_type, size=upload.size)
        saved_name = storage().save(media.storage_name, upload)
        saved_files.append(saved_name)
        if saved_name != media.storage_name:
            raise OSError('Could not allocate catalogue image storage.')
    result = StaffItemOutput(product, context={'request': request}).data
    audit(request, 'PRODUCT_CREATED', product, result)
    return product, result


class CatalogueItems(PrivateDistributorResponse, APIView):
    parser_classes = [MultiPartParser]
    required_staff_permission = 'MODERATE_PRODUCTS'

    def get_permissions(self):
        return [AllowAny()] if self.request.method in ('GET', 'HEAD', 'OPTIONS') else [HasStaffPermission()]

    def get(self, request):
        curated = dealer_catalogue(request)
        staff = HasStaffPermission().has_permission(request, self)
        starred_only = False
        if 'starred' in request.query_params:
            if not staff:
                raise PermissionDenied('Only catalogue staff can filter starred items.')
            starred_only = serializers.BooleanField().run_validation(request.query_params['starred'])
        ordering = request.query_params.get('ordering')
        query = products()
        if not (starred_only and ordering == 'priority' and not curated):
            query = query.filter(
                pk__in=filter_business_type(visible_catalogue(request), request).values('pk'), catalogue_price__isnull=False,
            )
        if 'starred' in request.query_params:
            query = query.filter(is_starred=starred_only)
        if request.query_params.get('facets') == 'business_types':
            counts = with_business_type(query).order_by().values('catalogue_business_type').annotate(
                item_count=Count('pk'), brand_count=Count('brand_category__brand_id', distinct=True),
            )
            return Response({'business_types': [
                {'id': group['catalogue_business_type'], 'item_count': group['item_count'], 'brand_count': group['brand_count']}
                for group in counts if group['catalogue_business_type'] in DEALER_BUSINESS_TYPES
            ]})
        query = query.select_related('curated_sub_category').prefetch_related(None).prefetch_related('official_media')
        if 'item' in request.query_params:
            item = serializers.IntegerField(min_value=1, max_value=2**63 - 1).run_validation(request.query_params['item'])
            query = query.filter(pk=item)
        for parameter, field in [('category', 'brand_category__category_id'), ('brand', 'brand_category__brand_id')]:
            value = request.query_params.get(parameter, '').strip()
            if parameter == 'category' and value.lower() == 'uncategorized':
                query = category_filter(query, 'uncategorized')
            elif value:
                if not value.isdecimal():
                    raise serializers.ValidationError({parameter: 'Expected a numeric ID.'})
                query = query.filter(**{field: value})
        if not curated:
            query = with_sub_category(query)
        sub_category = request.query_params.get('sub_category', '').strip().lower()
        if sub_category:
            if curated:
                if not sub_category.isdecimal():
                    raise serializers.ValidationError({'sub_category': 'Choose a valid sub-category.'})
                query = query.filter(curated_sub_category_id=sub_category)
            else:
                query = query.filter(sub_category_key=sub_category)
        newest = ordering == 'newest'
        prioritize = curated or not staff
        query = search_products(query, request.query_params.get('search', ''), ranked=not newest, prioritize_stars=prioritize)
        if starred_only:
            query = query.order_by(*STAR_PRIORITY, '-created_at', 'name', 'pk')
        elif newest:
            query = query.order_by(*(STAR_PRIORITY if prioritize else ()), '-created_at', '-pk')
        if request.query_params.get('facets') == 'sub_categories':
            if curated:
                groups = list(query.order_by().values(
                    'curated_sub_category_id', 'curated_sub_category__name', 'curated_sub_category__display_order',
                ).annotate(
                    count=Count('pk'),
                    starred_count=Count('pk', filter=Q(is_starred=True)),
                ).order_by(
                    '-starred_count', 'curated_sub_category__display_order', 'curated_sub_category__name', 'curated_sub_category_id',
                ))
                return Response({'count': sum(group['count'] for group in groups), 'sub_categories': [
                    {'id': str(group['curated_sub_category_id']), 'name': group['curated_sub_category__name'],
                     'count': group['count']} for group in groups
                ]})
            groups = list(query.order_by().values('sub_category_key').annotate(
                count=Count('pk'),
            ).order_by('sub_category_key'))
            return Response({
                'count': sum(group['count'] for group in groups),
                'sub_categories': [
                    {'id': group['sub_category_key'], 'count': group['count']}
                    for group in groups if group['sub_category_key']
                ],
            })
        paginator = Pages()
        if newest:
            paginator.page_size = 50
        items = paginator.paginate_queryset(with_distributors(query, request, 'brand_category__brand__'), request)
        output = StaffItemOutput if staff else ItemOutput
        return paginator.get_paginated_response(output(items, many=True, context={'request': request, 'curated': curated}).data)

    def post(self, request):
        serializer = ItemInput(data=request.data)
        serializer.is_valid(raise_exception=True)
        saved_files = []
        try:
            with transaction.atomic():
                _, result = create_catalogue_item(request, serializer.validated_data, saved_files)
        except Exception as error:
            for name in saved_files:
                storage().delete(name)
            if isinstance(error, IntegrityError):
                raise serializers.ValidationError({'product_code': 'Duplicate code or an ineligible brand/category.'}) from error
            raise
        return Response(result, status=201)


class CatalogueItemDetail(APIView):
    permission_classes = [HasStaffPermission]
    required_staff_permission = 'MODERATE_PRODUCTS'
    parser_classes = [JSONParser, MultiPartParser]

    def get(self, request, pk):
        item = get_object_or_404(eligible_products(), pk=pk, catalogue_price__isnull=False)
        return Response(StaffItemOutput(item, context={'request': request}).data)

    def patch(self, request, pk):
        serializer = ItemInput(data=request.data, partial=True)
        serializer.fields['hsn_sac_code'].allow_blank = True
        serializer.is_valid(raise_exception=True)
        fields = serializer.validated_data
        upload = fields.get('image')
        saved_name = None
        files = storage()
        try:
            with transaction.atomic():
                brand_id = get_object_or_404(Product, pk=pk).brand_category.brand_id
                lock_catalogue_brands([brand_id])
                item = get_object_or_404(eligible_products().select_for_update(of=('self',)), pk=pk,
                                         catalogue_price__isnull=False)
                association = fields.get('brand_category')
                if association and association.brand_id != item.brand_category.brand_id:
                    raise serializers.ValidationError({'brand_category': 'Choose a category for the current brand.'})
                require_available_code(brand_id, fields.get('product_code', item.code),
                                       fields.get('name', item.name), exclude=item.pk)
                for source, target in [('name', 'name'), ('product_code', 'code'),
                                       ('price_per_unit', 'catalogue_price'), ('brand_category', 'brand_category')]:
                    if source in fields:
                        setattr(item, target, fields[source])
                if 'hsn_sac_code' in fields:
                    item.specifications = {**item.specifications, 'HSN': fields['hsn_sac_code']}
                if set(fields) - {'image'}:
                    item.save()
                if upload:
                    previous = ProductMedia.objects.filter(product=item, kind=ProductMedia.Kind.IMAGE).first()
                    media, _ = ProductMedia.objects.update_or_create(product=item, kind=ProductMedia.Kind.IMAGE,
                        defaults={'key': uuid4(), 'filename': upload.name, 'content_type': upload.content_type, 'size': upload.size})
                    saved_name = files.save(media.storage_name, upload)
                    if saved_name != media.storage_name:
                        raise OSError('Could not allocate catalogue image storage.')
                    if previous:
                        transaction.on_commit(lambda: files.delete(previous.storage_name), robust=True)
                result = StaffItemOutput(item, context={'request': request}).data
                audit(request, 'PRODUCT_UPDATED', item, result)
        except Exception as error:
            if saved_name:
                files.delete(saved_name)
            if isinstance(error, IntegrityError):
                raise serializers.ValidationError({'product_code': 'Duplicate code or an ineligible category.'}) from error
            raise
        return Response(result)

    @transaction.atomic
    def delete(self, request, pk):
        item = get_object_or_404(Product.objects.select_for_update(), pk=pk, catalogue_price__isnull=False)
        if item.state != 'ARCHIVED':
            if not eligible_products().filter(pk=pk).exists():
                return Response({'detail': 'This item is already unavailable in dealer discovery.'}, status=409)
            item.state = 'ARCHIVED'
            item.save(update_fields=['state', 'updated_at'])
            audit(request, 'PRODUCT_ARCHIVED', item, {'state': item.state})
        return Response(status=204)


class ItemOptions(APIView):
    permission_classes = [HasStaffPermission]
    required_staff_permission = 'MODERATE_PRODUCTS'

    def get(self, request):
        links = eligible_associations().values('id', 'brand_id', 'brand__name', 'category__name').order_by('brand__name', 'category__name', 'pk')
        if request.query_params.get('canonical') == '1':
            links = [link for link in links if not is_legacy_category(link['category__name'], link['brand__name'])]
        return Response(list(links))


class BulkTagInput(serializers.Serializer):
    products = serializers.ListField(child=serializers.IntegerField(min_value=1), min_length=1, max_length=500)
    brand_category = serializers.IntegerField(min_value=1)


class BulkTagItems(ItemOptions):
    @transaction.atomic
    def post(self, request):
        payload = BulkTagInput(data=request.data)
        payload.is_valid(raise_exception=True)
        target = get_object_or_404(eligible_associations().select_related('brand', 'category'),
                                   pk=payload.validated_data['brand_category'])
        if is_legacy_category(target.category.name, target.brand.name):
            raise serializers.ValidationError({'brand_category': 'Choose a canonical category.'})
        ids = set(payload.validated_data['products'])
        selected = list(Product.objects.filter(pk__in=ids).select_related('brand_category')
                        .select_for_update(of=('self',)).order_by('pk'))
        if len(selected) != len(ids):
            raise serializers.ValidationError({'products': 'Some selected products no longer exist.'})
        if any(item.brand_category.brand_id != target.brand_id for item in selected):
            raise serializers.ValidationError({'products': 'Select products from the chosen brand. Product brand ownership cannot change.'})
        changed = [item for item in selected if item.brand_category_id != target.pk]
        codes = [item.code for item in selected]
        if len(set(codes)) != len(codes) or Product.objects.filter(
            brand_category=target, code__in=codes,
        ).exclude(pk__in=ids).exists():
            raise serializers.ValidationError({'products': 'A product code conflicts in the target category.'})
        try:
            with transaction.atomic():
                for item in changed:
                    previous = item.brand_category_id
                    item.brand_category = target
                    item.save(update_fields=['brand_category', 'updated_at'])
                    audit(request, 'PRODUCT_CATEGORY_ASSIGNED', item, {'from': previous, 'to': target.pk})
        except IntegrityError as error:
            raise serializers.ValidationError({'products': 'The catalogue changed. Reload and check the target category.'}) from error
        return Response({'updated': len(changed)})
