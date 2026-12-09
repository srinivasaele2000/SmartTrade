from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('catalogue', '0018_cataloguedocument_updated_at')]

    operations = [
        migrations.AddField('product', 'is_starred', models.BooleanField(db_index=True, default=False)),
        migrations.AddField('product', 'starred_at', models.DateTimeField(blank=True, null=True)),
    ]
