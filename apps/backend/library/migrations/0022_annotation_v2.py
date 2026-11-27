# Viewer renovation Phase 1 (specs/viewer.md §4): the Annotation model is replaced,
# not patched. Old rows used screen-pixel positions from the old viewer and can't be
# converted, and all old data was wiped in the repo reset, so the table is recreated.
import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("library", "0021_webclip_processing_status"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.DeleteModel(name="Annotation"),
        migrations.CreateModel(
            name="Annotation",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("client_id", models.UUIDField()),
                (
                    "kind",
                    models.CharField(
                        choices=[
                            ("highlight", "Highlight"),
                            ("underline", "Underline"),
                            ("strikeout", "Strike-through"),
                            ("squiggly", "Squiggly"),
                            ("area", "Area"),
                            ("ink", "Ink"),
                            ("note", "Note"),
                            ("freetext", "Free text"),
                        ],
                        max_length=16,
                    ),
                ),
                ("page_index", models.PositiveIntegerField(help_text="Zero-based page index")),
                ("rects", models.JSONField(default=list)),
                ("ink", models.JSONField(blank=True, default=list)),
                ("text", models.TextField(blank=True)),
                ("comment", models.TextField(blank=True)),
                ("color", models.CharField(default="#FFD54F", max_length=7)),
                ("sort_key", models.CharField(db_index=True, editable=False, max_length=32)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                (
                    "document",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="annotations",
                        to="library.document",
                    ),
                ),
                (
                    "user",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="annotations",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
            ],
            options={
                "ordering": ["sort_key", "created_at"],
                "indexes": [
                    models.Index(fields=["document", "user"], name="annotation_doc_user_idx"),
                    models.Index(fields=["document", "sort_key"], name="annotation_doc_sort_idx"),
                ],
                "constraints": [
                    models.UniqueConstraint(
                        fields=("document", "client_id"), name="annotation_client_id_per_document"
                    )
                ],
            },
        ),
    ]
