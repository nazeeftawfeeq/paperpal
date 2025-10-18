from django.db import models
from django.contrib.auth import get_user_model
from pathlib import Path
import mimetypes

User = get_user_model()

def doc_upload_to(instance, filename: str):
    # e.g., documents/user_1/2025-09-30_<filename>
    return f"documents/user_{instance.owner_id}/{filename}"

class Document(models.Model):
    owner       = models.ForeignKey(User, on_delete=models.CASCADE, related_name="documents")
    title       = models.CharField(max_length=255)
    file        = models.FileField(upload_to=doc_upload_to)
    mime        = models.CharField(max_length=100, blank=True)
    size_bytes  = models.BigIntegerField(default=0)
    page_count  = models.IntegerField(default=0)  # we'll fill later
    created_at  = models.DateTimeField(auto_now_add=True)
    updated_at  = models.DateTimeField(auto_now=True)

    def save(self, *args, **kwargs):
        # Best-effort mime/size if not provided
        if self.file and not self.mime:
            guess, _ = mimetypes.guess_type(self.file.name)
            self.mime = guess or "application/octet-stream"
        if self.file and hasattr(self.file, "size"):
            self.size_bytes = self.file.size
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.title} ({Path(self.file.name).name})"


class Annotation(models.Model):
    """
    Stores user annotations (highlights, notes, drawings) on PDF documents.
    """
    ANNOTATION_TYPES = [
        ('highlight', 'Highlight'),
        ('note', 'Note'),
        ('draw', 'Drawing'),
        ('append', 'Append'),
    ]

    document = models.ForeignKey(
        Document, 
        on_delete=models.CASCADE, 
        related_name="annotations"
    )
    user = models.ForeignKey(
        User, 
        on_delete=models.CASCADE, 
        related_name="annotations"
    )
    type = models.CharField(
        max_length=20, 
        choices=ANNOTATION_TYPES
    )
    page_index = models.IntegerField(
        help_text="Zero-based page index"
    )
    
    # Selected text (for highlights and notes)
    text = models.TextField(blank=True)
    
    # Note content (for note type)
    note = models.TextField(blank=True)
    
    # Position data stored as JSON
    # {x, y, width, height, pageWidth, pageHeight}
    position = models.JSONField()
    
    # Drawing path for draw type (array of {x, y} points)
    drawing_path = models.JSONField(null=True, blank=True)
    
    # Color (hex code)
    color = models.CharField(max_length=7, default="#FFD700")
    
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-created_at']
        indexes = [
            models.Index(fields=['document', 'user']),
            models.Index(fields=['document', 'page_index']),
        ]

    def __str__(self):
        return f"{self.get_type_display()} on {self.document.title} (Page {self.page_index + 1})"