from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('catalogue', '0019_product_starring')]

    operations = [
        migrations.CreateModel(
            name='Distributor',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('firm_name', models.CharField(max_length=160)),
                ('contact_name', models.CharField(max_length=120)),
                ('mobile_number', models.CharField(max_length=13)),
                ('pin_code', models.CharField(max_length=6)),
                ('city', models.CharField(max_length=120, verbose_name='City / Town / Village')),
                ('brands', models.ManyToManyField(blank=True, related_name='distributors', to='catalogue.brand')),
                ('is_active', models.BooleanField(default=True)),
                ('created_at', models.DateTimeField(auto_now_add=True)),
                ('updated_at', models.DateTimeField(auto_now=True)),
            ],
            options={'ordering': ['firm_name', 'pk']},
        ),
    ]
