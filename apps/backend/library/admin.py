from django.contrib import admin
from .models import Document, FolderShare, DocumentShare

@admin.register(Document)
class DocumentAdmin(admin.ModelAdmin):
    list_display = ("id", "title", "owner", "mime", "size_bytes", "created_at")
    search_fields = ("title", "owner__username")


@admin.register(FolderShare)
class FolderShareAdmin(admin.ModelAdmin):
    list_display = ("id", "folder", "user", "role", "can_reshare", "created_by", "created_at")
    list_filter = ("role", "can_reshare")
    search_fields = ("folder__name", "user__username", "created_by__username")

@admin.register(DocumentShare)
class DocumentShareAdmin(admin.ModelAdmin):
    list_display = ("id", "document", "user", "role", "can_reshare", "created_by", "created_at")
    list_filter = ("role", "can_reshare")
    search_fields = ("document__title", "user__username", "created_by__username")