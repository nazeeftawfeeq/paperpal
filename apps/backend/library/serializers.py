from rest_framework import serializers
from .models import Document

class DocumentSerializer(serializers.ModelSerializer):
    owner = serializers.ReadOnlyField(source="owner.username")
    file_url = serializers.SerializerMethodField()

    class Meta:
        model = Document
        fields = [
            "id", "title", "file", "file_url", "mime", "size_bytes",
            "page_count", "owner", "created_at", "updated_at"
        ]
        read_only_fields = ["mime", "size_bytes", "page_count", "owner", "created_at", "updated_at"]

    def get_file_url(self, obj):
        request = self.context.get("request")
        return request.build_absolute_uri(obj.file.url) if request else obj.file.url
