from django.db import models
from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError
from pathlib import Path
import mimetypes
from django.db.models.signals import post_delete
from django.dispatch import receiver

User = get_user_model()


class Folder(models.Model):
    owner = models.ForeignKey(User, on_delete=models.CASCADE, related_name="folders")
    name = models.CharField(max_length=255)
    parent = models.ForeignKey(
        "self",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="children",
    )
    # Materialized path like "Research/AI/2025"
    path = models.CharField(max_length=1024, blank=True, db_index=True)

    class Meta:
        unique_together = ("owner", "parent", "name")
        ordering = ["name"]
        indexes = [
            models.Index(fields=["owner", "parent", "name"]),
            models.Index(fields=["owner", "path"]),
        ]

    def __str__(self) -> str:
        return self.path or self.name

    def _compute_path(self) -> str:
        parts = [self.name]
        p = self.parent
        while p:
            parts.append(p.name)
            p = p.parent
        parts.reverse()
        return "/".join(parts)

    def save(self, *args, **kwargs):
        """
        Save folder and ensure materialized path is correct.
        If the path changes (rename or move), cascade-update descendants' paths.
        """
        # Save first (need pk)
        super().save(*args, **kwargs)

        new_path = self._compute_path()
        if self.path == new_path:
            # Nothing to do
            return

        old_path = self.path

        # Update self.path
        Folder.objects.filter(pk=self.pk).update(path=new_path)
        self.path = new_path

        # Cascade update descendants (simple/robust approach for project scale)
        if old_path:
            prefix = old_path + "/"
            descendants = Folder.objects.filter(owner=self.owner, path__startswith=prefix).only("id", "path")
            for child in descendants:
                # Replace the old_prefix with new_path
                child_new_path = new_path + child.path[len(old_path):]
                Folder.objects.filter(pk=child.pk).update(path=child_new_path)




def doc_upload_to(instance, filename: str):
    """
    R2 key layout:
      - No folder: documents/user_<id>/<file>
      - In folder: documents/user_<id>/<folder_path>/<file>
    (No literal 'root/' prefix)
    """
    base = f"documents/user_{instance.owner_id}"
    safe = Path(filename).name  # sanitize
    if instance.folder_id and instance.folder and instance.folder.path:
        return f"{base}/{instance.folder.path}/{safe}"
    return f"{base}/{safe}"



class Document(models.Model):
    owner = models.ForeignKey(User, on_delete=models.CASCADE, related_name="documents")
    folder = models.ForeignKey("Folder", null=True, blank=True,
                               on_delete=models.CASCADE, related_name="documents")
    title = models.CharField(max_length=255)
    file = models.FileField(upload_to=doc_upload_to)
    mime = models.CharField(max_length=100, blank=True)
    size_bytes = models.BigIntegerField(default=0)
    page_count = models.IntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        indexes = [
            models.Index(fields=["owner", "folder", "title"]),
            models.Index(fields=["owner", "created_at"]),
        ]

    def __str__(self) -> str:
        return f"{self.title} ({Path(self.file.name).name})"

    def clean(self):
        # Ensure folder belongs to the same owner
        if self.folder and self.folder.owner_id != self.owner_id:
            raise ValidationError("Folder owner and Document owner must match.")

    def save(self, *args, **kwargs):
        # Enforce validation rules
        self.full_clean()

        # Populate mime/size best-effort
        if self.file and not self.mime:
            guess, _ = mimetypes.guess_type(self.file.name)
            self.mime = guess or "application/pdf"
        if self.file and hasattr(self.file, "size"):
            self.size_bytes = self.file.size

        super().save(*args, **kwargs)


class Annotation(models.Model):
    """
    Stores user annotations (highlights, notes, drawings) on PDF documents.
    """
    ANNOTATION_TYPES = [
        ("highlight", "Highlight"),
        ("note", "Note"),
        ("draw", "Drawing"),
        ("append", "Append"),
    ]

    document = models.ForeignKey(
        Document, on_delete=models.CASCADE, related_name="annotations"
    )
    user = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="annotations"
    )
    type = models.CharField(max_length=20, choices=ANNOTATION_TYPES)
    page_index = models.IntegerField(help_text="Zero-based page index")

    # Selected text (for highlights and notes)
    text = models.TextField(blank=True)

    # Note content (for note type)
    note = models.TextField(blank=True)

    # Position data stored as JSON: {x, y, width, height, pageWidth, pageHeight}
    position = models.JSONField()

    # Drawing path for draw type (array of {x, y} points)
    drawing_path = models.JSONField(null=True, blank=True)

    # Color (hex code)
    color = models.CharField(max_length=7, default="#FFD700")

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["document", "user"]),
            models.Index(fields=["document", "page_index"]),
        ]

    def __str__(self) -> str:
        return f"{self.get_type_display()} on {self.document.title} (Page {self.page_index + 1})"
    
@receiver(post_delete, sender=Document)
def delete_document_file_from_storage(sender, instance: Document, **kwargs):
    # Remove the object from R2 when a Document is deleted
    try:
        if instance.file:
            instance.file.delete(save=False)
    except Exception:
        # R2 hiccups shouldn't break delete, swallow silently
        pass
