from django.contrib import admin

from .models import (
    AIConversation,
    Annotation,
    Document,
    DocumentShare,
    Folder,
    FolderShare,
    UsageEvent,
    WebClip,
    WebClipShare,
)


@admin.register(Folder)
class FolderAdmin(admin.ModelAdmin):
    list_display = ("id", "name", "owner", "parent", "path", "created_at")
    search_fields = ("name", "path", "owner__username", "owner__email")


@admin.register(Document)
class DocumentAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "title",
        "owner",
        "processing_status",
        "page_count",
        "size_bytes",
        "created_at",
    )
    list_filter = ("processing_status",)
    search_fields = ("title", "owner__username", "owner__email")


@admin.register(Annotation)
class AnnotationAdmin(admin.ModelAdmin):
    list_display = ("id", "document", "user", "kind", "page_index", "resolved_at", "created_at")
    list_filter = ("kind",)
    search_fields = ("document__title", "user__username", "text", "comment")


@admin.register(AIConversation)
class AIConversationAdmin(admin.ModelAdmin):
    list_display = ("id", "user", "document", "web_clip", "page_reference", "created_at")
    search_fields = ("user__username", "document__title", "user_question")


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


@admin.register(WebClip)
class WebClipAdmin(admin.ModelAdmin):
    list_display = ("id", "title", "owner", "folder", "domain", "processing_status", "reading_time_minutes", "created_at")
    list_filter = ("processing_status",)
    search_fields = ("title", "url", "domain", "owner__username", "owner__email")


@admin.register(WebClipShare)
class WebClipShareAdmin(admin.ModelAdmin):
    list_display = ("id", "web_clip", "user", "role", "can_reshare", "created_by", "created_at")
    list_filter = ("role", "can_reshare")
    search_fields = ("web_clip__title", "user__username", "created_by__username")


@admin.register(UsageEvent)
class UsageEventAdmin(admin.ModelAdmin):
    """Read-only ledger of AI calls, OCR jobs and new clips (library/quotas.py)."""
    list_display = (
        "created_at", "user", "kind", "purpose", "model", "host",
        "input_tokens", "output_tokens", "pages", "audio_seconds", "cost_usd", "cost_estimated",
    )
    list_filter = ("kind", "provider", "cost_estimated", "created_at")
    search_fields = ("user__username", "user__email", "purpose", "model")
    date_hierarchy = "created_at"

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False
