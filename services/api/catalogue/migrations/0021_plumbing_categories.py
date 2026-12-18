from django.db import migrations, models


def seed_plumbing(apps, schema_editor):
    categories = apps.get_model('catalogue', 'Category').objects.using(schema_editor.connection.alias)
    for name in (
        'Bath Fittings', 'Sanitaryware & Bathroom Accessories', 'Valves & Control Fittings',
        'Pipes & Fittings', 'Water Tanks & Storage',
    ):
        existing = categories.filter(name__iexact=name)
        if existing.exists():
            existing.filter(business_type='').update(business_type='PLUMBING')
        else:
            categories.create(name=name, business_type='PLUMBING')


class Migration(migrations.Migration):
    dependencies = [('catalogue', '0020_distributor')]
    operations = [
        migrations.AddField(
            model_name='category', name='business_type',
            field=models.CharField(blank=True, default='', max_length=18, choices=[
                ('ELECTRICAL', 'Electrical'), ('PLUMBING', 'Plumbing'), ('PAINTS', 'Paints'),
                ('HARDWARE', 'Hardware'), ('NETWORKING', 'Networking'), ('OTHER', 'Other'),
                ('CONSTRUCTION_STEEL', 'Construction & Steel'),
            ]),
        ),
        migrations.RunPython(seed_plumbing, migrations.RunPython.noop),
    ]
