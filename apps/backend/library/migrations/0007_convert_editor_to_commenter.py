# Generated migration to remove EDITOR role

from django.db import migrations


def convert_editor_to_commenter(apps, schema_editor):
    """Convert all EDITOR shares to COMMENTER shares"""
    FolderShare = apps.get_model('library', 'FolderShare')
    DocumentShare = apps.get_model('library', 'DocumentShare')

    # Update all folder shares with role='editor' to 'commenter'
    FolderShare.objects.filter(role='editor').update(role='commenter')

    # Update all document shares with role='editor' to 'commenter'
    DocumentShare.objects.filter(role='editor').update(role='commenter')


def reverse_conversion(apps, schema_editor):
    """No reverse conversion - this is a one-way migration"""
    pass


class Migration(migrations.Migration):

    dependencies = [
        ('library', '0006_documentshare_foldershare'),
    ]

    operations = [
        migrations.RunPython(convert_editor_to_commenter, reverse_conversion),
    ]
