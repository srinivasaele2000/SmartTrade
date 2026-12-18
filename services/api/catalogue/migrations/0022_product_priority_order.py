from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('catalogue', '0021_plumbing_categories')]

    operations = [
        migrations.AddField('product', 'priority_order', models.PositiveIntegerField(blank=True, default=None, null=True)),
        migrations.AddConstraint(
            model_name='product',
            constraint=models.CheckConstraint(
                condition=models.Q(priority_order__isnull=True) | models.Q(is_starred=True, priority_order__gte=1),
                name='catalogue_star_priority_positive',
            ),
        ),
    ]
