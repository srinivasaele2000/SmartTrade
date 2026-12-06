from django.db import migrations, models
from django.db.models import F


def use_creation_dates(apps, schema_editor):
    apps.get_model('catalogue', 'CatalogueDocument').objects.using(
        schema_editor.connection.alias
    ).update(updated_at=F('created_at'))


class Migration(migrations.Migration):
    dependencies = [('catalogue', '0017_curated_sub_categories')]
    operations = [
        migrations.AddField('cataloguedocument', 'updated_at', models.DateTimeField(null=True)),
        migrations.RunPython(use_creation_dates, migrations.RunPython.noop),
        migrations.AlterField('cataloguedocument', 'updated_at', models.DateTimeField(auto_now=True)),
    ]
