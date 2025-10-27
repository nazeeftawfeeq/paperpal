from rest_framework import serializers
from .models import Document, Annotation, Folder

class DocumentSerializer(serializers.ModelSerializer):
    owner = serializers.ReadOnlyField(source="owner.username")
    file_url = serializers.SerializerMethodField()
    folder = serializers.PrimaryKeyRelatedField(read_only=True)
    folder_path = serializers.ReadOnlyField(source="folder.path")

    class Meta:
        model = Document
        fields = [
            "id", "title", "file", "file_url", "mime", "size_bytes",
            "page_count", "owner", "created_at", "updated_at",
            "folder", "folder_path",
        ]
        read_only_fields = [
            "mime", "size_bytes", "page_count", "owner",
            "created_at", "updated_at", "folder", "folder_path",
        ]

    def get_file_url(self, obj):
        request = self.context.get("request")
        return request.build_absolute_uri(obj.file.url) if request else obj.file.url


class AnnotationSerializer(serializers.ModelSerializer):
    user = serializers.ReadOnlyField(source="user.username")
    document_title = serializers.ReadOnlyField(source="document.title")

    class Meta:
        model = Annotation
        fields = [
            "id", "document", "document_title", "user", "type", 
            "page_index", "text", "note", "position", "drawing_path", 
            "color", "created_at", "updated_at"
        ]
        read_only_fields = ["user", "document_title", "created_at", "updated_at"]

    def validate_type(self, value):
        """Ensure type is valid"""
        valid_types = ['highlight', 'note', 'draw', 'append']
        if value not in valid_types:
            raise serializers.ValidationError(f"Type must be one of {valid_types}")
        return value

    def validate_position(self, value):
        """Ensure position has required fields"""
        required_fields = ['x', 'y', 'width', 'height', 'pageWidth', 'pageHeight']
        for field in required_fields:
            if field not in value:
                raise serializers.ValidationError(f"Position must include '{field}'")
        return value

    def validate(self, data):
        """Additional validation based on annotation type"""
        annotation_type = data.get('type')
        
        # Note type must have note content
        if annotation_type == 'note' and not data.get('note'):
            raise serializers.ValidationError({
                "note": "Note content is required for note type annotations"
            })
        
        # Draw type must have drawing_path
        if annotation_type == 'draw' and not data.get('drawing_path'):
            raise serializers.ValidationError({
                "drawing_path": "Drawing path is required for draw type annotations"
            })
        
        return data
    
class FolderSerializer(serializers.ModelSerializer):
    owner = serializers.ReadOnlyField(source="owner.username")
    children_count = serializers.SerializerMethodField()
    documents_count = serializers.SerializerMethodField()

    class Meta:
        model = Folder
        fields = ["id", "name", "parent", "path", "owner", "children_count", "documents_count"]

    def get_children_count(self, obj): return obj.children.count()
    def get_documents_count(self, obj): return obj.documents.count()