# Embeddings move from OpenAI text-embedding-3-small (1536-d) to qwen/qwen3-embedding-8b at
# 1024 dimensions (specs/ai-providers.md Phase B), with an HNSW cosine index on each table.
#
# Vectors from the old model can't be cast to the new size or compared with the new model's,
# so the old chunks are deleted first and their documents and clips marked as not embedded.
# `python manage.py reembed` rebuilds them with the new model.

import pgvector.django.indexes
import pgvector.django.vector
from django.db import migrations


def drop_old_embeddings(apps, schema_editor):
    DocumentChunk = apps.get_model('library', 'DocumentChunk')
    WebClipChunk = apps.get_model('library', 'WebClipChunk')
    Document = apps.get_model('library', 'Document')
    WebClip = apps.get_model('library', 'WebClip')
    DocumentChunk.objects.all().delete()
    WebClipChunk.objects.all().delete()
    Document.objects.filter(has_embeddings=True).update(
        has_embeddings=False, embeddings_generated_at=None, chunk_count=0,
    )
    WebClip.objects.filter(has_embeddings=True).update(has_embeddings=False)


class Migration(migrations.Migration):

    dependencies = [
        ('library', '0028_annotation_comments_and_remove_chat'),
    ]

    operations = [
        # Reversing leaves the (already deleted) chunks gone: there is nothing to restore.
        migrations.RunPython(drop_old_embeddings, migrations.RunPython.noop),
        migrations.AlterField(
            model_name='documentchunk',
            name='embedding',
            field=pgvector.django.vector.VectorField(dimensions=1024, help_text='settings.EMBED_MODEL vector (unit length)'),
        ),
        migrations.AlterField(
            model_name='webclipchunk',
            name='embedding',
            field=pgvector.django.vector.VectorField(dimensions=1024, help_text='settings.EMBED_MODEL vector (unit length)'),
        ),
        migrations.AddIndex(
            model_name='documentchunk',
            index=pgvector.django.indexes.HnswIndex(ef_construction=64, fields=['embedding'], m=16, name='doc_chunk_embedding_hnsw', opclasses=['vector_cosine_ops']),
        ),
        migrations.AddIndex(
            model_name='webclipchunk',
            index=pgvector.django.indexes.HnswIndex(ef_construction=64, fields=['embedding'], m=16, name='webclip_chunk_embedding_hnsw', opclasses=['vector_cosine_ops']),
        ),
    ]
