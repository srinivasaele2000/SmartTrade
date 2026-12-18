from pathlib import PurePath
from uuid import uuid4

from django.conf import settings
from django.db import models
from django.db.models import Q

from .taxonomy import CATALOGUE_BUSINESS_KEYS, CATALOGUE_BUSINESS_TYPES


class Category(models.Model):
    name = models.CharField(max_length=120, unique=True)
    active = models.BooleanField(default=True)
    business_type = models.CharField(max_length=18, choices=CATALOGUE_BUSINESS_TYPES, blank=True, default='')


class Brand(models.Model):
    company = models.ForeignKey('companies.CompanyProfile', on_delete=models.PROTECT, related_name='brands')
    name = models.CharField(max_length=160)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['company', 'name'], name='catalogue_brand_company_name')]


class BrandCategory(models.Model):
    brand = models.ForeignKey(Brand, on_delete=models.PROTECT, related_name='category_links')
    category = models.ForeignKey(Category, on_delete=models.PROTECT)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['brand', 'category'], name='catalogue_brand_category_unique')]


class Distributor(models.Model):
    firm_name = models.CharField(max_length=160)
    contact_name = models.CharField(max_length=120)
    mobile_number = models.CharField(max_length=13)
    pin_code = models.CharField(max_length=6)
    city = models.CharField('City / Town / Village', max_length=120)
    brands = models.ManyToManyField(Brand, blank=True, related_name='distributors')
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['firm_name', 'pk']


class SubCategory(models.Model):
    brand = models.ForeignKey(Brand, on_delete=models.PROTECT, related_name='sub_categories')
    name = models.CharField(max_length=120)
    normalized_name = models.CharField(max_length=240, editable=False)
    display_order = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['display_order', 'name', 'pk']
        constraints = [models.UniqueConstraint(fields=['brand', 'normalized_name'], name='catalogue_curated_subcategory_name')]

    def save(self, *args, **kwargs):
        self.name = ' '.join(self.name.split())
        self.normalized_name = self.name.casefold()
        super().save(*args, **kwargs)


class Product(models.Model):
    is_starred = models.BooleanField(default=False, db_index=True)
    starred_at = models.DateTimeField(null=True, blank=True)
    priority_order = models.PositiveIntegerField(null=True, blank=True, default=None)
    # A single FK to the association makes unsupported brand/category pairs impossible.
    brand_category = models.ForeignKey(BrandCategory, on_delete=models.PROTECT, related_name='products')
    name = models.CharField(max_length=200)
    code = models.CharField(max_length=100)
    curated_sub_category = models.ForeignKey(SubCategory, null=True, blank=True, on_delete=models.SET_NULL, related_name='products')
    description = models.TextField(blank=True)
    specifications = models.JSONField(default=dict, blank=True)
    unit = models.CharField(max_length=40)
    catalogue_price = models.DecimalField(max_digits=18, decimal_places=4, null=True, blank=True)
    currency = models.CharField(max_length=3, blank=True)
    state = models.CharField(max_length=10, choices=[(s, s) for s in ('DRAFT', 'PUBLISHED', 'ARCHIVED')], default='DRAFT')
    moderation_state = models.CharField(max_length=9, choices=[(s, s) for s in ('VISIBLE', 'HIDDEN', 'SUSPENDED')], default='VISIBLE')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=['brand_category', 'code'], name='catalogue_product_code'),
            models.CheckConstraint(condition=Q(priority_order__isnull=True) | Q(is_starred=True, priority_order__gte=1),
                                   name='catalogue_star_priority_positive'),
            models.CheckConstraint(condition=Q(state__in=['DRAFT', 'PUBLISHED', 'ARCHIVED']), name='catalogue_product_state'),
            models.CheckConstraint(condition=Q(moderation_state__in=['VISIBLE', 'HIDDEN', 'SUSPENDED']), name='catalogue_moderation_state'),
            models.CheckConstraint(condition=Q(catalogue_price__isnull=True, currency='') | Q(catalogue_price__isnull=False, catalogue_price__gte=0, currency='INR'), name='catalogue_price_currency_pair'),
        ]


class ProductMedia(models.Model):
    class Kind(models.TextChoices):
        IMAGE = 'image', 'Primary image'
        PDF = 'catalogue-pdf', 'Catalogue PDF'

    product = models.ForeignKey(Product, on_delete=models.CASCADE, related_name='official_media')
    kind = models.CharField(max_length=13, choices=Kind.choices)
    key = models.UUIDField(unique=True, editable=False)
    filename = models.CharField(max_length=255)
    content_type = models.CharField(max_length=32)
    size = models.PositiveIntegerField()
    uploaded_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=['product', 'kind'], name='catalogue_unique_media_kind'),
        ]

    @property
    def storage_name(self):
        extension = {'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf'}
        return f'catalogue/{self.key}.{extension[self.content_type]}'


class ProductVariant(models.Model):
    product = models.ForeignKey(Product, on_delete=models.PROTECT, related_name='variants')
    sku = models.CharField(max_length=100)
    name = models.CharField(max_length=160)
    attributes = models.JSONField(default=dict, blank=True)
    active = models.BooleanField(default=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['product', 'sku'], name='catalogue_variant_product_sku')]


def vault_path(instance, filename):
    return f'vault/catalogues/{instance.key}{PurePath(filename).suffix.lower()}'


def vault_storage():
    from django.core.files.storage import FileSystemStorage
    return FileSystemStorage(location=settings.CATALOGUE_MEDIA_ROOT)


class CatalogueDocument(models.Model):
    key = models.UUIDField(default=uuid4, unique=True, editable=False)
    business_type = models.CharField(max_length=18, choices=CATALOGUE_BUSINESS_TYPES)
    sub_category = models.CharField(max_length=40, blank=True, default='', db_index=True)
    brand_name = models.CharField(max_length=200)
    resolved_brand = models.ForeignKey(Brand, null=True, blank=True, on_delete=models.SET_NULL)
    title = models.CharField(max_length=200)
    file = models.FileField(upload_to=vault_path, storage=vault_storage)
    filename = models.CharField(max_length=255)
    content_type = models.CharField(max_length=32)
    file_size_bytes = models.PositiveIntegerField()
    page_count = models.PositiveIntegerField(null=True, blank=True)
    last_extraction = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        constraints = [models.CheckConstraint(
            condition=Q(business_type__in=CATALOGUE_BUSINESS_KEYS), name='vault_valid_business_type',
        )]
        indexes = [models.Index(fields=['business_type', 'is_active', '-id'], name='vault_type_active_idx')]


class CatalogueAudit(models.Model):
    company = models.ForeignKey('companies.CompanyProfile', null=True, on_delete=models.PROTECT)
    brand = models.ForeignKey(Brand, null=True, on_delete=models.PROTECT)
    product = models.ForeignKey(Product, null=True, on_delete=models.PROTECT)
    variant = models.ForeignKey(ProductVariant, null=True, on_delete=models.PROTECT)
    category = models.ForeignKey(Category, null=True, on_delete=models.PROTECT)
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    action = models.CharField(max_length=64)
    reason = models.TextField(blank=True)
    snapshot = models.JSONField(default=dict)
    occurred_at = models.DateTimeField(auto_now_add=True)


def extracted_image_path(instance, filename):
    return f'catalogue/products/extracted/{uuid4().hex}.png'


class DraftCatalogueItem(models.Model):
    class Status(models.TextChoices):
        DRAFT = 'DRAFT', 'Draft'
        APPROVED = 'APPROVED', 'Approved'
        DISCARDED = 'DISCARDED', 'Discarded'

    source_document = models.ForeignKey(CatalogueDocument, on_delete=models.PROTECT, related_name='draft_items')
    page = models.PositiveSmallIntegerField()
    name = models.CharField(max_length=200)
    product_code = models.CharField(max_length=100)
    hsn_sac_code = models.CharField(max_length=8, blank=True)
    price_per_unit = models.DecimalField(max_digits=18, decimal_places=4, null=True)
    category = models.CharField(max_length=120, blank=True)
    pack_size = models.JSONField(default=dict, blank=True)
    sub_category = models.CharField(max_length=120, blank=True, default='')
    specifications = models.JSONField(default=dict, blank=True)
    image = models.ImageField(upload_to=extracted_image_path, storage=vault_storage, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.DRAFT)
    product = models.ForeignKey(Product, on_delete=models.PROTECT, null=True, blank=True)
