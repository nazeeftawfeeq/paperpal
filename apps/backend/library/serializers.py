from rest_framework import serializers
from django.conf import settings
from django.contrib.auth import get_user_model
from .models import (
    Document, Annotation, Folder, FolderShare, DocumentShare, ShareRole,
    ChatMessage, AIConversation, WebClip, WebClipChunk
)
from .permissions import effective_role_for_folder, effective_role_for_document, ShareRole as SR, ROLE_ORDER

User = get_user_model()

def role_at_least(role: str | None, minimum: str) -> bool:
    if role is None:
        return False
    return ROLE_ORDER.get(role, 0) >= ROLE_ORDER.get(minimum, 0)


# Simple user serializer used by annotations and shares
class SimpleUserSerializer(serializers.ModelSerializer):
    class Meta:
        model = User
        fields = ["id", "username", "email", "first_name", "last_name"]


class DocumentSerializer(serializers.ModelSerializer):
    owner = serializers.ReadOnlyField(source="owner.username")
    file_url = serializers.SerializerMethodField()
    folder = serializers.PrimaryKeyRelatedField(
        queryset=Folder.objects.all(),
        required=False,
        allow_null=True,
    )
    folder_path = serializers.ReadOnlyField(source="folder.path")
    
    # NEW FIELDS:
    is_shared = serializers.SerializerMethodField()
    share_count = serializers.SerializerMethodField()
    my_role = serializers.SerializerMethodField()
    is_in_shared_folder = serializers.SerializerMethodField()

    class Meta:
        model = Document
        fields = [
            "id", "title", "file", "file_url", "mime", "size_bytes",
            "page_count", "owner", "created_at", "updated_at",
            "folder", "folder_path",
            "is_shared", "share_count", "my_role", "is_in_shared_folder",
            # Processing fields
            "processing_status", "processing_progress", "processing_error", "processed_at",
            "summary", "extracted_title", "author", "publication_year", "was_ocr_processed",
            # Citation fields
            "doi", "journal", "volume", "issue", "pages", "url", "publisher"
        ]
        read_only_fields = [
            "mime", "size_bytes", "page_count", "owner",
            "created_at", "updated_at", "folder_path",
            # Processing fields are read-only
            "processing_status", "processing_progress", "processing_error", "processed_at",
            "full_text", "summary", "extracted_title", "author", "publication_year", "was_ocr_processed",
            # Citation fields are read-only (extracted via LLM)
            "doi", "journal", "volume", "issue", "pages", "url", "publisher"
        ]
        validators = []

    def get_file_url(self, obj):
        request = self.context.get("request")
        
        # FIX: Check if the request's host is a loopback address or common dev hosts.
        # If so, return a relative URL to ensure the client (mobile) uses the correct IP.
        if request:
            host = request.get_host()
            if '127.0.0.1' in host or 'localhost' in host:
                return obj.file.url # Returns /media/path/to/file.pdf
        
        # Default: return absolute URI (needed for production/R2, etc.)
        return request.build_absolute_uri(obj.file.url) if request else obj.file.url
    
    def get_is_shared(self, obj):
        """Check if directly shared"""
        return DocumentShare.objects.filter(document=obj).exists()
    
    def get_share_count(self, obj):
        """Count direct shares only"""
        return DocumentShare.objects.filter(document=obj).count()
    
    def get_my_role(self, obj):
        """Get current user's role on this document"""
        request = self.context.get('request')
        if not request or not request.user or not request.user.is_authenticated:
            return None
        
        # If I'm the owner
        if obj.owner_id == request.user.id:
            return 'owner'
        
        # Check my permission (includes inherited from folder)
        return effective_role_for_document(request.user, obj)
    
    def get_is_in_shared_folder(self, obj):
        """Check if document is in a shared folder"""
        request = self.context.get('request')
        if not request or not request.user or not request.user.is_authenticated or not obj.folder:
            return False
        
        if obj.owner_id == request.user.id:
            return False  # Owner doesn't see this
        
        # Check if folder is shared with me
        folder_role = effective_role_for_folder(request.user, obj.folder)
        return folder_role is not None

    def validate_folder(self, folder):
        # Allow if:
        #   - folder is None
        #   - folder.owner == user (only owners can place documents in folders)
        user = self.context["request"].user
        if folder is None:
            return folder
        if folder.owner_id == user.id:
            return folder
        raise serializers.ValidationError("You don't have permission to place this document in that folder.")

    def update(self, instance, validated_data):
        for attr, val in validated_data.items():
            setattr(instance, attr, val)
        instance.save()
        return instance


class SearchResultSerializer(DocumentSerializer):
    """
    Extended Document serializer for search results with similarity scores and matching chunks.
    """
    similarity_score = serializers.FloatField(read_only=True)
    matching_chunks = serializers.ListField(
        child=serializers.DictField(),
        read_only=True,
        required=False
    )
    best_page = serializers.IntegerField(read_only=True)

    class Meta(DocumentSerializer.Meta):
        fields = DocumentSerializer.Meta.fields + ['similarity_score', 'matching_chunks', 'best_page']


class AnnotationSerializer(serializers.ModelSerializer):
    user = SimpleUserSerializer(read_only=True)
    document_title = serializers.ReadOnlyField(source="document.title")

    class Meta:
        model = Annotation
        fields = [
            "id", "document", "document_title", "user", "type",
            "page_index", "text", "note", "position", "drawing_path",
            "color", "stroke_width", "created_at", "updated_at"
        ]
        read_only_fields = ["user", "document_title", "created_at", "updated_at"]

    def validate_type(self, value):
        valid_types = ['highlight', 'note', 'draw', 'append']
        if value not in valid_types:
            raise serializers.ValidationError(f"Type must be one of {valid_types}")
        return value

    def validate_position(self, value):
        required = ['x', 'y', 'width', 'height', 'pageWidth', 'pageHeight']
        for key in required:
            if key not in value:
                raise serializers.ValidationError(f"Position must include '{key}'")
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
    # NEW FIELDS:
    is_shared = serializers.SerializerMethodField()
    share_count = serializers.SerializerMethodField()
    my_role = serializers.SerializerMethodField()

    class Meta:
        model = Folder
        fields = [
            "id", "name", "parent", "path", "owner",
            "children_count", "documents_count",
            "is_shared", "share_count", "my_role",  # NEW
            "created_at"
        ]
        read_only_fields = ["owner", "path", "children_count", "documents_count", "created_at"]

    def get_children_count(self, obj):
        """Count only child folders the current user has access to"""
        request = self.context.get('request')
        if not request or not request.user or not request.user.is_authenticated:
            return 0

        user = request.user
        children = obj.children.all()

        # If user is owner, they can see all children
        if obj.owner_id == user.id:
            return children.count()

        # Otherwise, only count children they have access to
        accessible_count = 0
        for child in children:
            if effective_role_for_folder(user, child):
                accessible_count += 1
        return accessible_count

    def get_documents_count(self, obj):
        """Count only documents the current user has access to"""
        request = self.context.get('request')
        if not request or not request.user or not request.user.is_authenticated:
            return 0

        user = request.user
        documents = obj.documents.filter(processing_status='completed')

        # If user is owner, they can see all documents
        if obj.owner_id == user.id:
            return documents.count()

        # Otherwise, only count documents they have access to (via DocumentShare)
        from .models import DocumentShare
        shared_doc_ids = DocumentShare.objects.filter(user=user).values_list('document_id', flat=True)
        return documents.filter(id__in=shared_doc_ids).count()
    
    def get_is_shared(self, obj):
        """Check if this folder has any shares"""
        return FolderShare.objects.filter(folder=obj).exists()
    
    def get_share_count(self, obj):
        """Count how many people it's shared with"""
        return FolderShare.objects.filter(folder=obj).count()
    
    def get_my_role(self, obj):
        """Get current user's role on this folder"""
        request = self.context.get('request')
        if not request or not request.user or not request.user.is_authenticated:
            return None
        
        # If I'm the owner
        if obj.owner_id == request.user.id:
            return 'owner'
        
        # Check my permission
        return effective_role_for_folder(request.user, obj)

    def validate_parent(self, value):
        """
        Prevent illegal creates and moves:
        - only into a folder you own (like DocumentSerializer.validate_folder)
        - cannot move a folder into itself
        - cannot move a folder into its own descendant
        """
        if value is None:
            return value

        if value.owner_id != self.context["request"].user.id:
            raise serializers.ValidationError("You can only put folders inside your own folders.")

        instance: Folder | None = getattr(self, "instance", None)
        if not instance:
            return value

        if value.id == instance.id:
            raise serializers.ValidationError("Cannot move a folder into itself.")

        cur = value
        while cur is not None:
            if cur.id == instance.id:
                raise serializers.ValidationError("Cannot move a folder into its descendant.")
            cur = cur.parent

        return value


# --- Shares (unchanged from your version) ------------------------------------

class FolderShareSerializer(serializers.ModelSerializer):
    user = SimpleUserSerializer(read_only=True)
    user_id = serializers.PrimaryKeyRelatedField(
        source="user", queryset=User.objects.all(), write_only=True
    )
    created_by = SimpleUserSerializer(read_only=True)
    role_choices = serializers.SerializerMethodField(read_only=True)

    class Meta:
        model = FolderShare
        fields = [
            "id", "folder", "user", "user_id", "role", "can_reshare",
            "created_by", "created_at", "role_choices"
        ]
        read_only_fields = ["id", "created_by", "created_at", "user", "role_choices"]

    def get_role_choices(self, obj):
        return [{"value": c.value, "label": c.label} for c in ShareRole]

    def create(self, validated):
        validated["created_by"] = self.context["request"].user
        return super().create(validated)


class DocumentShareSerializer(serializers.ModelSerializer):
    user = SimpleUserSerializer(read_only=True)
    user_id = serializers.PrimaryKeyRelatedField(
        source="user", queryset=User.objects.all(), write_only=True
    )
    created_by = SimpleUserSerializer(read_only=True)
    role_choices = serializers.SerializerMethodField(read_only=True)

    class Meta:
        model = DocumentShare
        fields = [
            "id", "document", "user", "user_id", "role", "can_reshare",
            "created_by", "created_at", "role_choices"
        ]
        read_only_fields = ["id", "created_by", "created_at", "user", "role_choices"]

    def get_role_choices(self, obj):
        return [{"value": c.value, "label": c.label} for c in ShareRole]

    def create(self, validated):
        validated["created_by"] = self.context["request"].user
        return super().create(validated)


class ChatMessageSerializer(serializers.ModelSerializer):
    """Serializer for human-to-human chat messages only"""
    user = SimpleUserSerializer(read_only=True)

    class Meta:
        model = ChatMessage
        fields = [
            "id", "document", "user", "message", "page_reference",
            "cited_text", "created_at", "edited_at"
        ]
        read_only_fields = ["user", "created_at", "edited_at"]

    def validate_message(self, value):
        if not value or not value.strip():
            raise serializers.ValidationError("Message cannot be empty")
        if len(value) > 5000:
            raise serializers.ValidationError("Message cannot exceed 5000 characters")
        return value


class AIConversationSerializer(serializers.ModelSerializer):
    """Serializer for user-private AI Q&A conversations"""
    user = SimpleUserSerializer(read_only=True)

    class Meta:
        model = AIConversation
        fields = [
            "id", "document", "user", "user_question", "ai_response",
            "page_reference", "cited_text", "related_documents", "ai_model",
            "token_count", "created_at"
        ]
        read_only_fields = ["user", "ai_response", "ai_model", "token_count", "created_at"]

    def validate_user_question(self, value):
        if not value or not value.strip():
            raise serializers.ValidationError("Question cannot be empty")
        if len(value) > 5000:
            raise serializers.ValidationError("Question cannot exceed 5000 characters")
        return value


# ============================================================================
# WEB CLIP SERIALIZERS
# ============================================================================

class WebClipSerializer(serializers.ModelSerializer):
    """Serializer for WebClip model"""
    owner = serializers.ReadOnlyField(source="owner.username")

    class Meta:
        model = WebClip
        fields = [
            "id", "owner", "url", "title", "author", "domain",
            "extracted_text", "summary", "created_at", "last_accessed",
            "access_count", "has_embeddings", "processing_status"
        ]
        read_only_fields = [
            "owner", "created_at", "last_accessed", "access_count", "has_embeddings", "processing_status"
        ]


class WebClipSearchResultSerializer(serializers.Serializer):
    """Serializer for web clip search results with similarity score"""
    web_clip = WebClipSerializer()
    similarity_score = serializers.FloatField()
    matching_chunks = serializers.ListField(
        child=serializers.DictField(),
        required=False
    )

# ---------------------------------------------------------------------------
# Request validation for endpoints that send user-supplied text to AI models.
# Limits are read from settings at validation time (see config/settings.py).
# ---------------------------------------------------------------------------

def max_chars_validator(setting_name: str, label: str):
    """Reject strings longer than settings.<setting_name> characters."""
    def validate(value: str) -> None:
        limit = getattr(settings, setting_name)
        if len(value) > limit:
            raise serializers.ValidationError(
                f"{label} is too long ({len(value):,} characters). The limit is {limit:,}."
            )
    return validate


def first_error_message(errors) -> str:
    """Flatten DRF serializer errors into one readable message for {"detail"/"error"}."""
    if isinstance(errors, dict):
        for field, value in errors.items():
            message = first_error_message(value)
            return message if field == "non_field_errors" else f"{field}: {message}"
    if isinstance(errors, list) and errors:
        return first_error_message(errors[0])
    return str(errors)


class WebPageMetadataSerializer(serializers.Serializer):
    author = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    domain = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    description = serializers.CharField(required=False, allow_blank=True, allow_null=True)


class WebPageInputSerializer(serializers.Serializer):
    """Common fields the extension sends for a web page."""
    url = serializers.CharField(max_length=WebClip._meta.get_field("url").max_length)
    title = serializers.CharField()
    metadata = WebPageMetadataSerializer(required=False, allow_null=True)

    def validate(self, attrs):
        # Truncate display fields to the model's column sizes instead of failing the request.
        metadata = attrs.get("metadata") or {}
        attrs["title"] = attrs["title"][:WebClip._meta.get_field("title").max_length]
        attrs["author"] = (metadata.get("author") or "")[:WebClip._meta.get_field("author").max_length]
        attrs["domain"] = (metadata.get("domain") or "")[:WebClip._meta.get_field("domain").max_length]
        return attrs


class ClipFromWebSerializer(WebPageInputSerializer):
    content = serializers.CharField(
        required=False, allow_blank=True, default="",
        validators=[max_chars_validator("MAX_CLIP_CHARS", "Page content")],
    )


class ChatWithContentSerializer(WebPageInputSerializer):
    content = serializers.CharField(
        validators=[max_chars_validator("MAX_CHAT_CONTENT_CHARS", "Page content")],
    )
    query = serializers.CharField(
        validators=[max_chars_validator("MAX_QUERY_CHARS", "Question")],
    )
    include_library = serializers.BooleanField(required=False, default=True)


# Most AI conversation history ask_ai may put in a prompt (cost control).
MAX_HISTORY_LIMIT = 10


class AskAISerializer(serializers.Serializer):
    """Body of POST ai-conversations/ask_ai/ (JSON)."""
    document_id = serializers.IntegerField(min_value=1)
    query = serializers.CharField(
        validators=[max_chars_validator("MAX_QUERY_CHARS", "Question")],
    )
    include_history = serializers.BooleanField(required=False, default=True)
    history_limit = serializers.IntegerField(required=False, default=5, min_value=0)

    def validate_history_limit(self, value: int) -> int:
        # Larger values are capped rather than rejected, as before.
        return min(value, MAX_HISTORY_LIMIT)


class SemanticSearchSerializer(serializers.Serializer):
    """Body of POST documents/semantic_search/ (JSON)."""
    query = serializers.CharField(
        validators=[max_chars_validator("MAX_QUERY_CHARS", "Query")],
    )
    folder_id = serializers.IntegerField(required=False, allow_null=True, default=None, min_value=1)
    limit = serializers.IntegerField(required=False, min_value=1)
    include_web_clips = serializers.BooleanField(required=False, default=True)

    def validate_limit(self, value: int) -> int:
        return min(value, settings.MAX_SEARCH_RESULTS)

    def validate(self, attrs):
        attrs.setdefault("limit", settings.MAX_SEARCH_RESULTS)
        return attrs


class VoiceQuerySerializer(serializers.Serializer):
    """Body of POST voice-query/ (multipart). `current_page` is still sent by the web app and ignored."""
    audio = serializers.FileField()
    document_id = serializers.IntegerField(min_value=1)
