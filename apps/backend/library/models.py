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
    page_count  = models.IntegerField(default=0)  # we’ll fill later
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
