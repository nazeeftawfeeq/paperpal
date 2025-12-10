# Generated manually on 2025-11-03

from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('library', '0008_alter_documentshare_role_alter_foldershare_role'),
    ]

    operations = [
        migrations.AddField(
            model_name='annotation',
            name='stroke_width',
            field=models.IntegerField(default=4, help_text='Stroke width in pixels for drawing annotations'),
        ),
    ]
