# Generated manually

from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('library', '0010_document_author_document_extracted_title_and_more'),
    ]

    operations = [
        migrations.AddField(
            model_name='document',
            name='celery_task_id',
            field=models.CharField(blank=True, max_length=255, null=True),
        ),
    ]
