from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('quotations', '0003_estimateline_dealer_custom_item_and_more')]
    operations = [
        migrations.AddField(
            model_name='estimateline',
            name='net_rate_override',
            field=models.DecimalField(blank=True, decimal_places=2, max_digits=16, null=True),
        ),
    ]
