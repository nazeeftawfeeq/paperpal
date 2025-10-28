from rest_framework import serializers
from .models import Document, Annotation, Folder

class DocumentSerializer(serializers.ModelSerializer):
    owner = serializers.ReadOnlyField(source="owner.username")
    file_url = serializers.SerializerMethodField()

    # Make folder writable so PATCH {"folder": <id or null>} works
    folder = serializers.PrimaryKeyRelatedField(
        queryset=Folder.objects.all(),
        required=False,
        allow_null=True,
    )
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
            "created_at", "updated_at", "folder_path",
        ]
        # IMPORTANT: turn off DRF’s auto UniqueTogether validators so the model
        # can auto-dedupe titles on move/rename.
        validators = []

    def get_file_url(self, obj):
        request = self.context.get("request")
        return request.build_absolute_uri(obj.file.url) if request else obj.file.url

    def validate_folder(self, folder):
        # Ensure the chosen folder belongs to the same owner
        user = self.context["request"].user
        if folder and folder.owner_id != user.id:
            raise serializers.ValidationError("Folder does not belong to you.")
        return folder

    def update(self, instance, validated_data):
        # Let the model’s save() perform dedupe if folder/title change
        for attr, val in validated_data.items():
            setattr(instance, attr, val)
        instance.save()
        return instance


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
        valid_types = ['highlight', 'note', 'draw', 'append']
        if value not in valid_types:
            raise serializers.ValidationError(f"Type must be one of {valid_types}")
        return value

    def validate_position(self, value):
        required_fields = ['x', 'y', 'width', 'height', 'pageWidth', 'pageHeight']
        for field in required_fields:
            if field not in value:
                raise serializers.ValidationError(f"Position must include '{field}'")
        return value

    def validate(self, data):
        t = data.get('type')
        if t == 'note' and not data.get('note'):
            raise serializers.ValidationError({"note": "Note content is required for note type annotations"})
        if t == 'draw' and not data.get('drawing_path'):
            raise serializers.ValidationError({"drawing_path": "Drawing path is required for draw type annotations"})
        return data


class FolderSerializer(serializers.ModelSerializer):
    owner = serializers.ReadOnlyField(source="owner.username")
    children_count = serializers.SerializerMethodField()
    documents_count = serializers.SerializerMethodField()

    class Meta:
        model = Folder
        fields = ["id", "name", "parent", "path", "owner", "children_count", "documents_count"]
        read_only_fields = ["owner", "path", "children_count", "documents_count"]

    def get_children_count(self, obj): 
        return obj.children.count()

    def get_documents_count(self, obj): 
        return obj.documents.count()

    def validate_parent(self, value):
        """
        Prevent illegal moves:
        - cannot move a folder into itself
        - cannot move a folder into its own descendant
        """
        instance: Folder | None = getattr(self, "instance", None)
        if not instance:
            # creating (we don’t enforce anything special on create)
            return value

        if value is None:
            return value

        # 1) Can't be its own parent
        if value.id == instance.id:
            raise serializers.ValidationError("Cannot move a folder into itself.")

        # 2) Can't move into its descendant — climb up from chosen parent
        cur = value
        while cur is not None:
            if cur.id == instance.id:
                raise serializers.ValidationError("Cannot move a folder into its descendant.")
            cur = cur.parent

        return value