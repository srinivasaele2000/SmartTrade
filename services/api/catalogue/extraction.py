from functools import partial
from io import BytesIO
from pathlib import PurePath
from uuid import uuid4
import re

from PIL import Image, ImageOps
from django.core.files.base import ContentFile
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import IntegrityError, transaction
from django.http import FileResponse
from django.shortcuts import get_object_or_404
from django.urls import reverse
from django.utils.timezone import now
from rest_framework import serializers
from rest_framework.parsers import MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from companies.permissions import HasStaffPermission
from .brands import brand_metadata, eligible_brands, get_or_provision_verified_brand, resolve_document_brand
from .identity import brand_products, catalogue_identity, lock_catalogue_brands
from .items import MAX_PRIORITY_ORDER, ItemFields, ItemOutput, catalogue_product
from .pdf_inspection import stored_page_count
from .media import storage, validate_file, validate_image
from .views import eligible_products
from .tagging import category_hint, is_legacy_category, normalized_name, review_categories
from .models import BrandCategory, Category, CatalogueAudit, CatalogueDocument, DraftCatalogueItem, Product, ProductMedia
from .services.catalogue_layout import SPACED_SKU, code_value


def document_associations(brand):
    return BrandCategory.objects.filter(brand=brand, category__active=True) if brand else BrandCategory.objects.none()


def publish_brand(document, data):
    brands = eligible_brands()
    if company_id := data.get('company_id'):
        brands = brands.filter(company_id=company_id)
    if brand_id := data.get('brand_id'):
        brand = brands.filter(pk=brand_id).first()
    else:
        choices = list(brands)
        brand = resolve_document_brand(document, choices, use_saved=not company_id)
        if company_id and len(choices) == 1:
            brand = choices[0]
    if not brand and (data.get('brand_id') or company_id):
        raise serializers.ValidationError({
            'brand_id': 'Choose one brand owned by a verified, active company with an active owner account.',
        })
    return brand


def document_family_prefix(document):
    def normalize(value):
        return ' '.join(re.sub(r'[_-]+', ' ', value).split()).upper()

    # Vault storage uses the document UUID. The filename field retains the upload name.
    basename = PurePath((document.filename or document.file.name or '').replace('\\', '/')).name.strip()
    stem = basename[:-4] if basename.lower().endswith('.pdf') else PurePath(basename).stem
    if not document.filename and stem == str(document.key):
        stem = ''
    return normalize(stem) or normalize(document.title)


def normalize_item_name(raw_name: str | None, family_hint: str = '') -> tuple[str, str | None]:
    from .services.pdf_item_extractor import normalize_item_name as format_item_name, strip_leading_category_banner

    name, banner = strip_leading_category_banner(' '.join((raw_name or '').split()))
    possible_family, _, remainder = name.partition(' ')
    if not family_hint and possible_family.isalnum():
        description, embedded_banner = strip_leading_category_banner(remainder)
        if embedded_banner:
            name = description
            banner = banner or embedded_banner
            family_hint = family_hint.strip() or possible_family
    name, embedded_banner = format_item_name(name, family_hint, canonical_family=bool(family_hint))
    return name, banner or embedded_banner or None


class DraftOutput(serializers.ModelSerializer):
    image_url = serializers.SerializerMethodField()

    def get_image_url(self, item):
        if not item.image:
            return None
        path = reverse('catalogue-draft-image', kwargs={'key': item.source_document.key, 'pk': item.pk})
        return f'{path}?v={PurePath(item.image.name).stem}'

    class Meta:
        model = DraftCatalogueItem
        fields = ['id', 'page', 'name', 'product_code', 'hsn_sac_code', 'price_per_unit', 'category',
                  'pack_size', 'sub_category', 'specifications', 'status', 'product', 'image_url']


class PublishItemFields(ItemFields):
    hsn_sac_code = serializers.RegexField(r'^[0-9]{4,8}$', required=False, allow_blank=True, default='')

    def validate_product_code(self, value):
        return code_value(value) if SPACED_SKU.fullmatch(value) else value


class DraftPackSize(serializers.Serializer):
    standard = serializers.CharField(max_length=40, required=False, allow_blank=True)
    box_quantity = serializers.CharField(max_length=40, required=False, allow_blank=True)


class ReviewRow(serializers.Serializer):
    id = serializers.IntegerField(min_value=1)
    approved = serializers.BooleanField()
    name = serializers.CharField(max_length=200, required=False, allow_blank=True)
    product_code = serializers.CharField(max_length=100, required=False, allow_blank=True)
    hsn_sac_code = serializers.CharField(max_length=8, required=False, allow_blank=True)
    price_per_unit = serializers.CharField(max_length=24, required=False, allow_blank=True)
    brand_category = serializers.IntegerField(min_value=1, required=False)
    category_id = serializers.IntegerField(min_value=1, required=False)
    sub_category = serializers.CharField(max_length=120, required=False, allow_blank=True)
    pack_size = DraftPackSize(required=False)
    priority = serializers.IntegerField(min_value=1, max_value=MAX_PRIORITY_ORDER, allow_null=True, required=False)


class ReviewInput(serializers.Serializer):
    rows = ReviewRow(many=True, min_length=1, max_length=500)
    brand_id = serializers.IntegerField(min_value=1, required=False)
    company_id = serializers.IntegerField(min_value=1, required=False)
    auto_create_brand = serializers.BooleanField(default=True)

    def validate_rows(self, rows):
        if len({row['id'] for row in rows}) != len(rows):
            raise serializers.ValidationError('Each draft can appear only once.')
        return rows


class ExtractionInput(serializers.Serializer):
    start_page = serializers.IntegerField(min_value=1, required=False, allow_null=True)
    end_page = serializers.IntegerField(min_value=1, required=False, allow_null=True)
    append = serializers.BooleanField(default=False)
    range_end = serializers.IntegerField(min_value=1, required=False)
    replace_on_items = serializers.BooleanField(default=False)

    def to_internal_value(self, data):
        if not isinstance(data, dict):
            return super().to_internal_value(data)
        data = data.copy()
        for field in ('start_page', 'end_page'):
            if isinstance(data.get(field), str) and not data[field].strip():
                data[field] = None
        return super().to_internal_value(data)

    def validate(self, attrs):
        start = attrs.get('start_page') or 1
        end = attrs.get('end_page')
        if end is not None and end < start:
            raise serializers.ValidationError({'end_page': 'The end page must be at or after the start page.'})
        range_end = attrs.get('range_end')
        if range_end is not None and (end is None or end > range_end or end - start >= 3):
            raise serializers.ValidationError({'end_page': 'A progressive request must contain up to three pages within the full range.'})
        if attrs['replace_on_items'] and (range_end is None or not attrs['append']):
            raise serializers.ValidationError({'replace_on_items': 'Deferred replacement requires a progressive append request.'})
        return {**attrs, 'start_page': start, 'end_page': end}


class StaffExtraction(APIView):
    permission_classes = [HasStaffPermission]
    required_staff_permission = 'MODERATE_PRODUCTS'

    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        response['Cache-Control'] = 'no-store'
        return response

    def get(self, request, key):
        document = get_object_or_404(CatalogueDocument, key=key, is_active=True, content_type='application/pdf')
        return self.review(document, DraftOutput(document.draft_items.order_by('id'), many=True).data)

    def post(self, request, key):
        document = get_object_or_404(CatalogueDocument, key=key, is_active=True, content_type='application/pdf')
        serializer = ExtractionInput(data=request.data)
        serializer.is_valid(raise_exception=True)
        batch = serializer.validated_data
        progressive = 'range_end' in batch
        progress = {}
        diagnostics = {'start_page': batch['start_page'], 'end_page': batch['end_page'], 'range_end': batch.get('range_end')}
        previous = document.last_extraction
        adjacent = previous.get('processed_through') == batch['start_page'] - 1
        layout_context = previous.get('layout_context') if adjacent else None
        try:
            from .services.ai_vision_extractor import (
                LOCAL_FALLBACK_RESERVE_SECONDS, configured_page_extractor, vision_timeout_seconds,
            )
            from .services.pdf_item_extractor import (
                EXTRACTION_BUDGET_SECONDS, MAX_CATALOGUE_PDF_BYTES, MAX_ROWS, CataloguePDFError, extract_items,
            )
        except ImportError:
            self.record_failure(document, diagnostics, 'PDF extraction dependencies are unavailable.')
            return Response({'detail': 'PDF extraction dependencies are unavailable.'}, status=503)
        vision_timeout = min(vision_timeout_seconds(), EXTRACTION_BUDGET_SECONDS - LOCAL_FALLBACK_RESERVE_SECONDS - 3)
        vision_page = configured_page_extractor(document.brand_name, document.title, timeout=vision_timeout)
        vision_budget = vision_timeout + LOCAL_FALLBACK_RESERVE_SECONDS + 3 if vision_page else 0
        try:
            with document.file.open('rb') as source:
                family_hint = document_family_prefix(document)
                candidates = extract_items(source.read(MAX_CATALOGUE_PDF_BYTES + 1), family_hint=family_hint,
                                           start_page=batch['start_page'], end_page=batch['end_page'],
                                           progress=progress, diagnostics=diagnostics,
                                           range_end=batch.get('range_end'), layout_context=layout_context,
                                           vision_page=vision_page, vision_page_budget=vision_budget)
        except FileNotFoundError:
            self.record_failure(document, diagnostics, 'The source PDF file is missing.')
            return Response({'detail': 'The source PDF file is missing.'}, status=404)
        except CataloguePDFError as error:
            self.record_failure(document, diagnostics, str(error))
            details = {'file': str(error)}
            messages = [page['message'] for page in diagnostics.get('pages', []) if page.get('message')]
            if messages:
                details['pages'] = messages[:8]
            raise serializers.ValidationError(details) from error

        if progressive and adjacent and previous.get('range_end') == batch.get('range_end'):
            for key in ('pages', 'skipped_pages', 'warnings'):
                diagnostics[key] = previous.get(key, []) + diagnostics.get(key, [])
            for key in ('pages_scanned', 'ocr_pages', 'product_sections', 'items_extracted', 'matrix_items', 'wrapped_items',
                        'caption_skus_found', 'cropped_thumbnails_attached'):
                diagnostics[key] = previous.get(key, 0) + diagnostics.get(key, 0)

        saved = []
        added = 0
        cropped_attached = 0
        replaced = False
        try:
            with transaction.atomic():
                document = get_object_or_404(CatalogueDocument.objects.select_for_update(), pk=document.pk, is_active=True)
                drafts = document.draft_items.filter(status=DraftCatalogueItem.Status.DRAFT)
                reviewed = {(page, code_value(code).lower()) for page, code in
                            document.draft_items.exclude(status=DraftCatalogueItem.Status.DRAFT)
                            .values_list('page', 'product_code')}
                image_storage = DraftCatalogueItem._meta.get_field('image').storage
                draft_count = 0
                rows_to_save = []
                for candidate in candidates:
                    if (candidate.page, code_value(candidate.product_code).lower()) not in reviewed:
                        if candidate.from_vision or candidate.from_spec_brochure:
                            clean_name, banner = candidate.name, ''
                        else:
                            clean_name, banner = normalize_item_name(candidate.name, family_hint)
                        if clean_name:
                            rows_to_save.append((candidate, clean_name, banner))
                append = (batch['append'] and not batch['replace_on_items']) or not rows_to_save or (
                    not progressive and progress and progress['processed_through'] < progress['end_page']
                )
                draft_skus = {}
                if append:
                    for item in drafts.order_by('-pk'):
                        key = (item.page, code_value(item.product_code).lower())
                        if key in draft_skus:
                            if item.image:
                                transaction.on_commit(partial(image_storage.delete, item.image.name), robust=True)
                            item.delete()
                        else:
                            draft_skus[key] = item
                    draft_count = len(draft_skus)
                else:
                    for image in drafts.exclude(image='').values_list('image', flat=True):
                        transaction.on_commit(partial(image_storage.delete, image), robust=True)
                    drafts.delete()
                    replaced = True
                brand = resolve_document_brand(document, list(eligible_brands()))
                categories = {
                    normalized_name(link.category.name): link.category.name
                    for link in document_associations(brand).select_related('category', 'brand')
                    if not is_legacy_category(link.category.name, link.brand.name)
                }
                for candidate, clean_name, banner in rows_to_save:
                    key = (candidate.page, code_value(candidate.product_code).lower())
                    item = draft_skus.get(key)
                    if item is None and draft_count >= MAX_ROWS:
                        raise serializers.ValidationError({'file': f'This catalogue can hold up to {MAX_ROWS} pending drafts. Publish or discard drafts before adding another batch.'})
                    hint = category_hint(document=document, hsn=candidate.hsn_sac_code, name=clean_name)
                    category = categories.get(normalized_name(candidate.category or banner or '')) or hint or ''
                    changes = dict(name=clean_name, product_code=candidate.product_code, hsn_sac_code=candidate.hsn_sac_code,
                        price_per_unit=candidate.price_per_unit, category=category,
                        pack_size=candidate.pack_size, sub_category=(candidate.sub_category or family_hint)[:120],
                        specifications=candidate.specifications)
                    if item is None:
                        item = DraftCatalogueItem(source_document=document, page=candidate.page, **changes)
                        draft_count += 1
                        added += 1
                    elif not candidate.gallery_crop:
                        for field, value in changes.items():
                            setattr(item, field, value)
                    if candidate.image and not item.image:
                        item.image.save('thumbnail.png', ContentFile(candidate.image), save=False)
                        saved.append(item.image)
                    item.save()
                    draft_skus[key] = item
                    cropped_attached += int(candidate.gallery_crop)
                rows = DraftOutput(document.draft_items.order_by('id'), many=True).data
                diagnostics['cropped_thumbnails_attached'] = diagnostics.get('cropped_thumbnails_attached', 0) + cropped_attached
                document.last_extraction = {**diagnostics, **progress, 'added': added,
                                            'status': 'partial' if progress and progress['processed_through'] < progress['end_page']
                                            else ('complete' if candidates else 'no_items'),
                                            'finished_at': now().isoformat()}
                document.save(update_fields=['last_extraction'])
        except Exception as error:
            for image in saved:
                image.delete(save=False)
            message = error.detail.get('file') if isinstance(error, serializers.ValidationError) and isinstance(error.detail, dict) else None
            self.record_failure(document, diagnostics, str(message or 'The extraction results could not be saved. Existing drafts were retained.'))
            raise
        return self.review(document, rows, batch={
            **progress, 'added': added, **({'replaced': replaced} if progressive else {}),
        } if progress else None)

    def review(self, document, rows, batch=None):
        brands = list(eligible_brands())
        brand = resolve_document_brand(document, brands)
        associations = document_associations(brand)
        options = [
            {key: value for key, value in row.items() if key != 'brand__name'}
            for row in associations.values('id', 'category__name', 'brand__name', 'brand__company__legal_name').order_by('category__name', 'id')
            if not is_legacy_category(row['category__name'], row['brand__name'])
        ]
        pending = [row for row in rows if row['status'] == DraftCatalogueItem.Status.DRAFT]
        pending_codes = {row['product_code'].strip().lower() for row in pending}
        existing_codes = Product.objects.filter(
            brand_category__brand=brand,
            code__isnull=False,
        ).order_by('code').values_list('code', flat=True).distinct()
        published = eligible_products()
        canonical = review_categories(document.business_type, document.brand_name, brand.name if brand else '')
        return Response({'rows': rows, 'categories': options, 'canonical_categories': canonical,
                         'default_category': category_hint(document=document), 'brand_resolved': brand is not None,
                         'resolved_brand': brand_metadata(brand) if brand else None,
                         'brand_name': document.brand_name, 'page_count': stored_page_count(document),
                         'available_brands': [brand_metadata(option) for option in brands],
                         'diagnostics': document.last_extraction,
                         'summary': {
                             'pending': len(pending),
                             'published_from_document': published.filter(draftcatalogueitem__source_document=document).distinct().count(),
                             'published_for_brand': published.filter(
                                 brand_category__brand_id__in=associations.values('brand_id'),
                             ).count(),
                         },
                         'existing_codes': [code for code in existing_codes if code.strip().lower() in pending_codes],
                         **({'batch': batch} if batch else {})})

    @staticmethod
    def record_failure(document, diagnostics, message):
        CatalogueDocument.objects.filter(pk=document.pk).update(
            last_extraction={**diagnostics, 'status': 'failed', 'error': message, 'finished_at': now().isoformat()})


class DraftImage(StaffExtraction):
    http_method_names = ['get', 'head', 'post', 'delete', 'options']
    parser_classes = [MultiPartParser]

    def get(self, request, key, pk):
        item = get_object_or_404(DraftCatalogueItem, source_document__key=key, pk=pk)
        if not item.image:
            return Response(status=404)
        try:
            image = item.image.open('rb')
        except FileNotFoundError:
            return Response(status=404)
        return FileResponse(image, content_type='image/png', headers={'X-Content-Type-Options': 'nosniff'})

    def post(self, request, key, pk):
        upload = request.FILES.get('image')
        if not upload or not upload.size:
            raise serializers.ValidationError({'image': 'Choose a non-empty JPEG, PNG or WebP image.'})
        if upload.size > 5 * 1024 * 1024:
            raise serializers.ValidationError({'image': 'Image must be 5 MB or smaller.'})
        validate_image(upload, upload.content_type)
        upload.seek(0)
        with Image.open(upload) as original:
            photo = ImageOps.exif_transpose(original).convert('RGBA')
            photo.thumbnail((640, 640), Image.Resampling.LANCZOS)
            photo.info.clear()
            output = BytesIO()
            photo.save(output, format='PNG')
        return self.update_image(key, pk, ContentFile(output.getvalue()))

    def delete(self, request, key, pk):
        return self.update_image(key, pk, None)

    def update_image(self, key, pk, content):
        saved = None
        try:
            with transaction.atomic():
                document = get_object_or_404(CatalogueDocument.objects.select_for_update(), key=key, is_active=True)
                item = get_object_or_404(document.draft_items, pk=pk)
                if item.status != DraftCatalogueItem.Status.DRAFT:
                    return Response({'detail': 'Only unreviewed drafts can change photos.'}, status=409)
                previous = item.image.name
                image_storage = item.image.storage
                if content is None:
                    item.image = ''
                else:
                    item.image.save('photo.png', content, save=False)
                    saved = item.image
                item.save(update_fields=['image'])
                if previous:
                    transaction.on_commit(partial(image_storage.delete, previous), robust=True)
                data = DraftOutput(item).data
        except Exception:
            if saved:
                saved.delete(save=False)
            raise
        return Response(data)


class CommitDrafts(StaffExtraction):
    http_method_names = ['post', 'options']

    def post(self, request, key):
        input_data = ReviewInput(data=request.data)
        input_data.is_valid(raise_exception=True)
        rows = input_data.validated_data['rows']
        explicit_brand = 'brand_id' in input_data.validated_data or 'company_id' in input_data.validated_data
        brand_result = {}
        files = storage()
        saved = []
        try:
            with transaction.atomic():
                document = get_object_or_404(CatalogueDocument.objects.select_for_update(), key=key, is_active=True)
                drafts = document.draft_items.in_bulk([row['id'] for row in rows])
                if len(drafts) != len(rows) or any(item.status != DraftCatalogueItem.Status.DRAFT for item in drafts.values()):
                    return Response({'detail': 'One or more drafts have already been reviewed or belong to another PDF. Reopen the review to see their current status.'}, status=409)

                brand = publish_brand(document, input_data.validated_data) if any(row['approved'] for row in rows) else None
                if (not brand and not document.resolved_brand_id and input_data.validated_data['auto_create_brand']
                        and any(row['approved'] for row in rows)):
                    brand = get_or_provision_verified_brand(document.brand_name, actor=request.user)
                    explicit_brand = True
                explicit_brand = explicit_brand or bool(brand and not document.resolved_brand_id)
                associations = document_associations(brand).select_related('brand__company', 'category').in_bulk(
                    {row['brand_category'] for row in rows if row['approved'] and 'brand_category' in row},
                )
                category_ids = {row['category_id'] for row in rows if row['approved'] and 'category_id' in row}
                canonical = Category.objects.filter(active=True).in_bulk(category_ids) if brand else {}
                links = {link.category_id: link for link in BrandCategory.objects.filter(
                    brand=brand, category_id__in=canonical,
                ).select_related('category', 'brand__company')} if canonical else {}
                approved = []
                family = document_family_prefix(document)
                code_rows = {}
                row_errors = {}
                for row in rows:
                    draft = drafts[row['id']]
                    if not row['approved']:
                        draft.status = DraftCatalogueItem.Status.DISCARDED
                        continue
                    label = f'Page {draft.page}, {row.get("product_code") or draft.product_code} (draft {draft.pk})'
                    item = PublishItemFields(data=row)
                    if not item.is_valid():
                        row_errors[str(draft.pk)] = {'draft': label, **item.errors}
                        continue
                    association = associations.get(row.get('brand_category'))
                    if 'category_id' in row:
                        category = canonical.get(row['category_id'])
                        if brand is None:
                            row_errors[str(draft.pk)] = {'draft': label, 'brand_category':
                                'Choose a verified, active company brand in the extraction review before publishing.'}
                            continue
                        association = None
                        if category and not is_legacy_category(category.name, brand.name):
                            if category.pk not in links:
                                link, _ = BrandCategory.objects.get_or_create(brand=brand, category=category)
                                link.brand, link.category = brand, category
                                links[category.pk] = link
                            association = links[category.pk]
                    if association is None or is_legacy_category(association.category.name, association.brand.name):
                        row_errors[str(draft.pk)] = {'draft': label, 'brand_category': 'Choose a category for the PDF brand.'}
                        continue
                    values = item.validated_data
                    code = values['product_code']
                    code_rows.setdefault((association.brand_id, catalogue_identity(code, values['name'])), []).append((draft.pk, label))
                    draft.sub_category = row.get('sub_category', draft.sub_category or family)
                    if 'pack_size' in row:
                        draft.pack_size = {key: value for key, value in row['pack_size'].items() if value}
                    product = catalogue_product({**values, 'brand_category': association}, pack_size=draft.pack_size,
                                                sub_category=draft.sub_category, extracted_specs=draft.specifications)
                    approved.append((draft, product, label))

                for entries in code_rows.values():
                    if len(entries) > 1:
                        for draft_id, label in entries:
                            row_errors[str(draft_id)] = {'draft': label, 'product_code':
                                'Duplicate code in batch. Change this code or select only one occurrence.'}
                if row_errors:
                    raise serializers.ValidationError({'row_errors': row_errors})
                if approved and explicit_brand:
                    document.resolved_brand = brand
                    if input_data.validated_data.keys() & {'brand_id', 'company_id'}:
                        document.brand_name = brand.name
                    document.save(update_fields=['resolved_brand', 'brand_name', 'updated_at'])
                brand_ids = {brand_id for brand_id, _ in code_rows}
                lock_catalogue_brands(brand_ids)
                existing = {}
                if brand_ids:
                    for product in brand_products(brand_ids):
                        key = (product.brand_category.brand_id, catalogue_identity(product.code, product.name))
                        if key in code_rows:
                            existing.setdefault(key, product)
                requested_priorities = {row['id']: row['priority'] for row in rows if 'priority' in row}
                inserts, updates = [], []
                priority_updates = {}
                for draft, product, _ in approved:
                    key = (product.brand_category.brand_id, catalogue_identity(product.code, product.name))
                    previous = existing.get(key)
                    if previous:
                        product.pk = previous.pk
                        product.code = previous.code
                        product.specifications = {**previous.specifications, **product.specifications}
                        product.updated_at = now()
                        updates.append(product)
                        if draft.pk in requested_priorities:
                            priority_updates[product.pk] = requested_priorities[draft.pk]
                    else:
                        product.priority_order = requested_priorities.get(draft.pk)
                        if product.priority_order is not None:
                            product.is_starred = True
                            product.starred_at = now()
                        inserts.append(product)
                Product.objects.bulk_create(inserts)
                if updates:
                    Product.objects.bulk_update(updates, ['brand_category', 'name', 'specifications',
                                                          'catalogue_price', 'currency', 'state', 'updated_at'])
                if priority_updates:
                    # The item updates above already hold row locks. Preserve current stars when clearing a rank.
                    ranked = list(Product.objects.filter(pk__in=priority_updates))
                    for product in ranked:
                        product.priority_order = priority_updates[product.pk]
                        if product.priority_order is not None and not product.is_starred:
                            product.is_starred = True
                            product.starred_at = now()
                    Product.objects.bulk_update(ranked, ['priority_order', 'is_starred', 'starred_at'])
                updated_ids = {product.pk for product in updates}
                images = {media.product_id: media for media in ProductMedia.objects.filter(
                    product_id__in=updated_ids, kind=ProductMedia.Kind.IMAGE,
                )}
                new_images = []
                for draft, product, label in approved:
                    if draft.image:
                        previous = images.get(product.pk)
                        image = self.save_image(draft, product, label, files, saved)
                        if previous:
                            previous.delete()
                            transaction.on_commit(partial(files.delete, previous.storage_name), robust=True)
                        images[product.pk] = image
                        new_images.append(image)
                    draft.name = product.name
                    draft.product_code = product.code
                    draft.hsn_sac_code = product.specifications['HSN']
                    draft.price_per_unit = product.catalogue_price
                    draft.category = product.brand_category.category.name
                    draft.product = product
                    draft.status = DraftCatalogueItem.Status.APPROVED
                ProductMedia.objects.bulk_create(new_images)
                DraftCatalogueItem.objects.bulk_update(
                    list(drafts.values()), ['name', 'product_code', 'hsn_sac_code', 'price_per_unit', 'category',
                                            'sub_category', 'pack_size', 'product', 'status'],
                    batch_size=100,
                )
                created = ItemOutput([product for _, product, _ in approved], many=True,
                                     context={'request': request, 'images': images}).data
                CatalogueAudit.objects.bulk_create([
                    CatalogueAudit(actor=request.user, action='PRODUCT_UPDATED' if product.pk in updated_ids else 'PRODUCT_CREATED', product=product,
                                   brand=product.brand_category.brand, company_id=product.brand_category.brand.company_id,
                                   snapshot=result)
                    for (_, product, _), result in zip(approved, created, strict=True)
                ])
                if approved:
                    published = eligible_products()
                    brand_result = {
                        'published_from_document': published.filter(
                            draftcatalogueitem__source_document=document,
                        ).distinct().count(),
                        'published_for_brand': published.filter(brand_category__brand=brand).count(),
                    }
                    if explicit_brand:
                        brand_result['resolved_brand'] = brand_metadata(brand)
        except Exception as error:
            for name in saved:
                files.delete(name)
            if isinstance(error, IntegrityError):
                raise serializers.ValidationError({'rows': 'A product code or category conflicts with the active catalogue.'}) from error
            if isinstance(error, OSError):
                return Response({'detail': 'The catalogue files could not be saved. No items were published.'}, status=503)
            raise
        return Response({'items': created, 'discarded': len(rows) - len(created), **brand_result}, status=201)

    @staticmethod
    def save_image(draft, product, label, files, saved):
        try:
            with draft.image.open('rb') as image:
                upload = SimpleUploadedFile(PurePath(draft.image.name).name, image.read(), 'image/png')
        except FileNotFoundError as error:
            raise serializers.ValidationError({'row_errors': {str(draft.pk): {'draft': label, 'image': 'The draft image is missing.'}}}) from error
        try:
            validate_file(upload, ProductMedia.Kind.IMAGE)
        except serializers.ValidationError as error:
            raise serializers.ValidationError({'row_errors': {str(draft.pk): {'draft': label, 'image': error.detail}}}) from error
        media = ProductMedia(product=product, kind=ProductMedia.Kind.IMAGE, key=uuid4(), filename=upload.name,
                             content_type=upload.content_type, size=upload.size)
        name = files.save(media.storage_name, upload)
        saved.append(name)
        if name != media.storage_name:
            raise OSError('Could not allocate catalogue image storage.')
        return media
