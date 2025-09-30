from django.contrib import admin
from .models import Document

@admin.register(Document)
class DocumentAdmin(admin.ModelAdmin):
    list_display = ("id", "title", "owner", "mime", "size_bytes", "created_at")
    search_fields = ("title", "owner__username")
