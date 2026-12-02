from django.db import migrations, models
from django.db.models import Q


def repoint(model, old, new, db, *, exclude=()):
    for relation in model._meta.related_objects:
        if relation.related_model in exclude:
            continue
        field = relation.field.attname
        relation.related_model.objects.using(db).filter(**{field: old}).update(**{field: new})


def deduplicate(apps, schema_editor):
    db = schema_editor.connection.alias
    Product = apps.get_model('catalogue', 'Product')
    Variant = apps.get_model('catalogue', 'ProductVariant')
    Media = apps.get_model('catalogue', 'ProductMedia')
    Listing = apps.get_model('dealers', 'DealerProductListing')
    products = Product.objects.using(db)
    seen = {}
    duplicates = []
    for pk, brand, code, name in products.order_by('-created_at', '-pk').values_list(
        'pk', 'brand_category__brand_id', 'code', 'name',
    ).iterator():
        code = code.strip().lower()
        identity = ('code', code) if code and not code.startswith('auto-') else ('name', ' '.join(name.lower().split()))
        key = (brand, identity)
        if key in seen:
            duplicates.append((pk, seen[key]))
        else:
            seen[key] = pk
    if not duplicates:
        return

    # Reference-only maintenance. Keep audit snapshots, order amounts and enquiry details intact.
    guards = {
        'catalogue_catalogueaudit': ('catalogue_audit_immutable',),
        'catalogue_productvariant': ('catalogue_productvariant_company_write', 'catalogue_productvariant_immutable'),
        'dealers_dealerproductlisting': ('dealer_listing_guard',),
        'enquiries_enquiryitem': ('enquiry_item_guard',),
    } if schema_editor.connection.vendor == 'postgresql' else {}
    for table, triggers in guards.items():
        for trigger in triggers:
            schema_editor.execute(f'ALTER TABLE {table} DISABLE TRIGGER {trigger}')

    for old, new in duplicates:
        variants = Variant.objects.using(db)
        listings = Listing.objects.using(db)
        variant_ids = {}
        for variant in variants.filter(product_id=old):
            target = variants.filter(product_id=new, sku=variant.sku).first()
            variant_ids[variant.pk] = target.pk if target else variant.pk
            if target is None:
                variants.filter(pk=variant.pk).update(product_id=new)
        for listing in listings.filter(product_id=old):
            variant_id = variant_ids.get(listing.variant_id)
            target = listings.filter(product_id=new, location_id=listing.location_id, variant_id=variant_id).first()
            if target:
                repoint(Listing, listing.pk, target.pk, db)
                listing.delete(using=db)
            else:
                listings.filter(pk=listing.pk).update(product_id=new, variant_id=variant_id)
        for previous, current in variant_ids.items():
            if previous != current:
                repoint(Variant, previous, current, db)
                variants.filter(pk=previous).delete()
        media = Media.objects.using(db)
        kinds = media.filter(product_id=new).values_list('kind', flat=True)
        media.filter(product_id=old).exclude(kind__in=kinds).update(product_id=new)
        repoint(Product, old, new, db, exclude=(Variant, Listing, Media))
        products.filter(pk=old).delete()
    if guards:
        schema_editor.execute('SET CONSTRAINTS ALL IMMEDIATE')
    for table, triggers in guards.items():
        for trigger in triggers:
            schema_editor.execute(f'ALTER TABLE {table} ENABLE TRIGGER {trigger}')


class Migration(migrations.Migration):
    dependencies = [
        ('catalogue', '0015_product_created_at'),
        ('dealers', '0009_dealercustomitem'),
        ('enquiries', '0001_initial'),
        ('quotations', '0003_estimateline_dealer_custom_item_and_more'),
    ]

    operations = [
        migrations.AlterField(
            model_name='draftcatalogueitem', name='product',
            field=models.ForeignKey(blank=True, null=True, on_delete=models.PROTECT, to='catalogue.product'),
        ),
        migrations.RunPython(deduplicate),
    ]

