from functools import partial

from django.db import transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils.timezone import now
from rest_framework import serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from companies.permissions import HasStaffPermission
from dealers.models import DealerProductListing
from quotations.models import EstimateLine
from .media import storage
from .models import CatalogueAudit, CatalogueDocument, DraftCatalogueItem, Product, ProductMedia, ProductVariant
from .views import audit


def product_ids_for(drafts):
    return drafts.exclude(product_id=None).order_by().values_list('product_id', flat=True).distinct()


def deletion_counts(drafts):
    return {'draft_rows': drafts.count(), 'linked_items': product_ids_for(drafts).count()}


def remove_products(ids):
    # Keep references that still support estimates, dealer history, or another PDF's review history.
    ids = set(ids)
    retained = set(EstimateLine.objects.filter(product_id__in=ids).values_list('product_id', flat=True))
    retained.update(DraftCatalogueItem.objects.filter(product_id__in=ids).values_list('product_id', flat=True))
    # PostgreSQL makes catalogue audit records append-only, including their foreign keys.
    logs = CatalogueAudit.objects.filter(Q(product_id__in=ids) | Q(variant__product_id__in=ids))
    for product_id, variant_product_id in logs.values_list('product_id', 'variant__product_id'):
        retained.update({product_id, variant_product_id}.intersection(ids))
    listings = DealerProductListing.objects.filter(Q(product_id__in=ids) | Q(variant__product_id__in=ids))
    for product_id, variant_product_id in listings.values_list('product_id', 'variant__product_id'):
        retained.update({product_id, variant_product_id}.intersection(ids))
    deleted = ids - retained
    Product.objects.filter(pk__in=retained).update(state='ARCHIVED', updated_at=now())
    listings.filter(state='PUBLISHED').update(state='WITHDRAWN', updated_at=now())
    variants = ProductVariant.objects.filter(product_id__in=deleted)
    variants.delete()
    Product.objects.filter(pk__in=deleted).delete()
    return deleted, retained


class DeleteCataloguePDF(APIView):
    permission_classes = [HasStaffPermission]
    required_staff_permission = 'MODERATE_PRODUCTS'
    http_method_names = ['get', 'delete', 'head', 'options']

    def get(self, request, key):
        document = get_object_or_404(CatalogueDocument, key=key, content_type='application/pdf')
        rows = document.draft_items.all()
        response = Response({
            **deletion_counts(rows),
            'pending_drafts': rows.filter(status=DraftCatalogueItem.Status.DRAFT).count(),
            'published_items': Product.objects.filter(pk__in=product_ids_for(rows), state='PUBLISHED').count(),
            'cleanup_required': rows.filter(Q(status=DraftCatalogueItem.Status.APPROVED) | Q(product__isnull=False)).exists(),
        })
        response['Cache-Control'] = 'private, no-store'
        return response

    @transaction.atomic
    def delete(self, request, key):
        cleanup = serializers.BooleanField().run_validation(request.query_params.get('delete_items', 'false'))
        # Extraction and publishing acquire the same document lock.
        document = get_object_or_404(CatalogueDocument.objects.select_for_update(), key=key,
                                     content_type='application/pdf')
        drafts = document.draft_items.all()
        counts = deletion_counts(drafts)
        for field, count in counts.items():
            expected = request.query_params.get('expected_' + field)
            if expected is not None and serializers.IntegerField(min_value=0).run_validation(expected) != count:
                return Response({'detail': 'The PDF’s linked items changed. Refresh the deletion counts before confirming.'},
                                status=409)
        if not cleanup and drafts.filter(Q(status=DraftCatalogueItem.Status.APPROVED) | Q(product__isnull=False)).exists():
            return Response({'detail': 'This PDF has published extraction records. Choose the option to remove its linked catalogue items.'},
                            status=409)

        ids = list(Product.objects.select_for_update().filter(pk__in=product_ids_for(drafts))
                   .order_by('pk').values_list('pk', flat=True)) if cleanup else []
        media = ProductMedia.objects.filter(product_id__in=ids)
        media_names = [item.storage_name for item in media]
        media.delete()
        image_storage = DraftCatalogueItem._meta.get_field('image').storage
        image_names = set(drafts.exclude(image='').values_list('image', flat=True))
        document_storage, document_name = document.file.storage, document.file.name
        count, _ = drafts.delete()
        deleted, retained = remove_products(ids) if ids else (set(), set())
        audit(request, 'CATALOGUE_PDF_DELETED', document, {
            'key': str(document.key), 'title': document.title, 'filename': document.filename,
            'brand_name': document.brand_name, 'is_active': document.is_active, 'deleted_drafts': count,
            'deleted_product_ids': sorted(deleted), 'archived_product_ids': sorted(retained),
        })
        document.delete()
        if document_name and not CatalogueDocument.objects.filter(file=document_name).exists():
            transaction.on_commit(partial(document_storage.delete, document_name), robust=True)
        shared_images = DraftCatalogueItem.objects.filter(image__in=image_names).values_list('image', flat=True)
        for name in image_names.difference(shared_images):
            transaction.on_commit(partial(image_storage.delete, name), robust=True)
        files = storage()
        for name in media_names:
            transaction.on_commit(partial(files.delete, name), robust=True)
        return Response(status=204)
