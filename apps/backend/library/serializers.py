import json
import math
import os
import re
from rest_framework import serializers
from django.conf import settings
from django.contrib.auth import get_user_model
from .models import (
    AnnotationKind,
    Document, Annotation, AnnotationComment, Folder, FolderShare, DocumentShare, ShareRole,
    AIConversation, WebClip, WebClipChunk, WebClipShare, ReadingState, ZoomMode,
    DocumentNote, Tag, ANNOTATION_COLOR_MEANINGS,
)
from accounts.demo import is_demo_user
from accounts.serializers import user_display_name
from .permissions import (
    effective_role_for_folder,
    effective_role_for_document,
    effective_role_for_web_clip,
    ShareRole as SR,
    ROLE_ORDER,
)

User = get_user_model()

# How many of a document's technical terms DocumentSerializer.key_terms lists.
KEY_TERMS_SHOWN = 10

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
    owner_display_name = serializers.SerializerMethodField()
    file_url = serializers.SerializerMethodField()
    folder = serializers.PrimaryKeyRelatedField(
        queryset=Folder.objects.all(),
        required=False,
        allow_null=True,
    )
    folder_path = serializers.ReadOnlyField(source="folder.path")

    # Bibliographic metadata (editable by document owner via PATCH)
    extracted_title = serializers.CharField(max_length=500, required=False, allow_blank=True)
    author = serializers.CharField(max_length=500, required=False, allow_blank=True)
    publication_year = serializers.IntegerField(
        required=False, allow_null=True, min_value=1000, max_value=2100
    )
    doi = serializers.CharField(max_length=100, required=False, allow_blank=True)
    journal = serializers.CharField(max_length=300, required=False, allow_blank=True)
    volume = serializers.CharField(max_length=50, required=False, allow_blank=True)
    issue = serializers.CharField(max_length=50, required=False, allow_blank=True)
    pages = serializers.CharField(max_length=50, required=False, allow_blank=True)
    url = serializers.URLField(max_length=2000, required=False, allow_blank=True)
    publisher = serializers.CharField(max_length=300, required=False, allow_blank=True)
    
    # NEW FIELDS:
    is_shared = serializers.SerializerMethodField()
    share_count = serializers.SerializerMethodField()
    my_role = serializers.SerializerMethodField()
    is_in_shared_folder = serializers.SerializerMethodField()
    # A few of the document's technical concepts (used by the viewer's Define action).
    key_terms = serializers.SerializerMethodField()
    # Starter questions for the AI tab, generated during summarization.
    suggested_questions = serializers.SerializerMethodField()

    class Meta:
        model = Document
        fields = [
            "id", "title", "file", "file_url", "mime", "size_bytes",
            "page_count", "owner", "owner_display_name", "created_at", "updated_at",
            "folder", "folder_path",
            "is_shared", "share_count", "my_role", "is_in_shared_folder",
            # Processing fields
            "processing_status", "processing_progress", "processing_error", "processed_at",
            "processing_note", "ai_skipped",
            "summary", "suggested_questions", "extracted_title", "author", "publication_year", "was_ocr_processed",
            # Citation fields
            "doi", "journal", "volume", "issue", "pages", "url", "publisher",
            "key_terms",
        ]
        read_only_fields = [
            "mime", "size_bytes", "page_count", "owner", "owner_display_name",
            "created_at", "updated_at", "folder_path",
            # Processing fields are read-only
            "processing_status", "processing_progress", "processing_error", "processed_at",
            "processing_note", "ai_skipped",
            "full_text", "summary", "suggested_questions", "was_ocr_processed",
        ]
        validators = []

    def to_internal_value(self, data):
        # Allow empty string for publication_year to clear it to None, and normalize pasted DOI URLs.
        if isinstance(data, dict):
            needs_copy = False
            if data.get("publication_year") == "":
                needs_copy = True
            doi_val = data.get("doi")
            if isinstance(doi_val, str) and doi_val.strip():
                needs_copy = True
            if needs_copy:
                data = data.copy()
                if data.get("publication_year") == "":
                    data["publication_year"] = None
                if isinstance(data.get("doi"), str):
                    cleaned_doi = data["doi"].strip()
                    lower_doi = cleaned_doi.lower()
                    for prefix in (
                        "https://doi.org/",
                        "http://doi.org/",
                        "https://dx.doi.org/",
                        "http://dx.doi.org/",
                        "doi:",
                    ):
                        if lower_doi.startswith(prefix):
                            cleaned_doi = cleaned_doi[len(prefix):].strip()
                            break
                    data["doi"] = cleaned_doi
        return super().to_internal_value(data)

    def validate_url(self, value: str) -> str:
        value = value.strip()
        if not value:
            return ""
        if not value.lower().startswith(("http://", "https://")):
            raise serializers.ValidationError("URL must start with http:// or https://.")
        return value

    def get_owner_display_name(self, obj) -> str:
        return user_display_name(obj.owner)

    def get_key_terms(self, obj) -> list[str]:
        raw = obj.technical_terms or {}
        if isinstance(raw.get("concepts"), list):
            terms = raw["concepts"]
        else:
            terms = raw.get("all") or []
            author_names = {
                part.strip().lower()
                for part in re.split(r"[,;&]|\band\b", obj.author or "")
                if part.strip()
            }
            if author_names:
                terms = [t for t in terms if isinstance(t, str) and t.strip().lower() not in author_names]
        return [t for t in terms if isinstance(t, str)][:KEY_TERMS_SHOWN]

    def get_suggested_questions(self, obj) -> list[str]:
        raw = obj.suggested_questions if isinstance(obj.suggested_questions, list) else []
        return [q.strip() for q in raw if isinstance(q, str) and q.strip()][:4]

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
        annotated = getattr(obj, "_has_shares", None)
        if annotated is not None:
            return bool(annotated)
        return DocumentShare.objects.filter(document=obj).exists()

    def get_share_count(self, obj):
        """Count direct shares only"""
        annotated = getattr(obj, "_share_count", None)
        if annotated is not None:
            return int(annotated)
        return DocumentShare.objects.filter(document=obj).count()

    def get_my_role(self, obj):
        """Get current user's role on this document"""
        request = self.context.get('request')
        if not request or not request.user or not request.user.is_authenticated:
            return None

        # If I'm the owner
        if obj.owner_id == request.user.id:
            return 'owner'

        if hasattr(obj, "_user_share_role"):
            return obj._user_share_role

        # Check my permission (includes inherited from folder)
        return effective_role_for_document(request.user, obj)

    def get_is_in_shared_folder(self, obj):
        """Check if document is in a shared folder"""
        request = self.context.get('request')
        if not request or not request.user or not request.user.is_authenticated or not obj.folder_id:
            return False

        if obj.owner_id == request.user.id:
            return False  # Owner doesn't see this

        annotated = getattr(obj, "_folder_is_shared_with_user", None)
        if annotated is not None:
            return bool(annotated)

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

    Skips R2/storage URL signing on ``file`` / ``file_url`` (callers open the viewer by ``id``)
    and omits deferred JSON blobs (``technical_terms``, ``suggested_questions``) so search stays
    constant-query with zero extra DB or storage work.
    """
    file = serializers.SerializerMethodField()
    similarity_score = serializers.FloatField(read_only=True)
    matching_chunks = serializers.ListField(
        child=serializers.DictField(),
        read_only=True,
        required=False
    )
    best_page = serializers.IntegerField(read_only=True)

    class Meta(DocumentSerializer.Meta):
        fields = DocumentSerializer.Meta.fields + ['similarity_score', 'matching_chunks', 'best_page']

    def get_file(self, obj) -> str:
        return ""

    def get_file_url(self, obj) -> str:
        return ""

    def get_key_terms(self, obj) -> list[str]:
        return []

    def get_suggested_questions(self, obj) -> list[str]:
        return []


def max_chars_validator(setting_name: str, label: str):
    """Reject strings longer than settings.<setting_name> characters."""
    def validate(value: str) -> None:
        limit = getattr(settings, setting_name)
        if len(value) > limit:
            raise serializers.ValidationError(
                f"{label} is too long ({len(value):,} characters). The limit is {limit:,}."
            )
    return validate


def _coordinate(value) -> float:
    """A finite number within a generous page range (PDF pages are at most 14,400 pt)."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise serializers.ValidationError("Coordinates must be numbers.")
    if not math.isfinite(value) or not -ANNOTATION_COORD_LIMIT <= value <= ANNOTATION_COORD_LIMIT:
        raise serializers.ValidationError("Coordinate out of range.")
    return round(float(value), 2)


# Caps on annotation geometry, so one row can't be made huge.
ANNOTATION_COORD_LIMIT = 20000
ANNOTATION_MAX_RECTS = 500
ANNOTATION_MAX_STROKES = 200
ANNOTATION_MAX_POINTS_PER_STROKE = 5000
ANNOTATION_MAX_POINTS = 20000
ANNOTATION_MAX_TAGS = 20
TAG_MAX_CHARS = 50
TEXT_MARKUP_KINDS = {"highlight", "underline", "strikeout", "squiggly"}
INK_KINDS = {"ink", "ink_highlight"}
# Kinds placed as one box: an area, a note's icon, a text box.
SINGLE_BOX_KINDS = {"area", "note", "freetext"}


def clean_tag_name(value: str) -> str:
    """A tag name with its spaces tidied: no leading or trailing ones, no runs of them."""
    return " ".join(str(value).split())


class AnnotationCommentSerializer(serializers.ModelSerializer):
    """A reply in the discussion thread anchored to an annotation."""

    user = SimpleUserSerializer(read_only=True)
    body = serializers.CharField(
        allow_blank=False,
        trim_whitespace=False,
        validators=[max_chars_validator("MAX_ANNOTATION_COMMENT_CHARS", "Comment")],
    )

    class Meta:
        model = AnnotationComment
        fields = ["id", "annotation", "user", "body", "created_at", "edited_at"]
        read_only_fields = ["id", "annotation", "user", "created_at", "edited_at"]

    def validate_body(self, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise serializers.ValidationError("Comment cannot be empty.")
        return cleaned


class AnnotationResolveSerializer(serializers.Serializer):
    """Body of POST annotations/<id>/resolve/: resolve or reopen an annotation's thread."""

    resolved = serializers.BooleanField(default=True)


class AnnotationSerializer(serializers.ModelSerializer):
    """
    An annotation in page space (see `Annotation`). `document`, `client_id`,
    `kind` and `page_index` are fixed once created.
    """
    user = SimpleUserSerializer(read_only=True)
    resolved_by = SimpleUserSerializer(read_only=True)
    comments = AnnotationCommentSerializer(many=True, read_only=True)
    client_id = serializers.UUIDField()
    color = serializers.RegexField(r"^#[0-9A-Fa-f]{6}$", required=False)
    text = serializers.CharField(
        required=False, allow_blank=True, trim_whitespace=False,
        validators=[max_chars_validator("MAX_ANNOTATION_TEXT_CHARS", "Quoted text")],
    )
    comment = serializers.CharField(
        required=False, allow_blank=True, trim_whitespace=False,
        validators=[max_chars_validator("MAX_ANNOTATION_COMMENT_CHARS", "Comment")],
    )
    font_size = serializers.FloatField(required=False, allow_null=True, min_value=4, max_value=144)
    # The author's tags, by name: new names become tags of the author's.
    tags = serializers.ListField(
        child=serializers.CharField(max_length=TAG_MAX_CHARS, trim_whitespace=True),
        required=False, max_length=ANNOTATION_MAX_TAGS, write_only=True,
    )

    class Meta:
        model = Annotation
        fields = [
            "id", "client_id", "document", "user", "kind", "page_index",
            "rects", "ink", "text", "comment", "color", "font_size", "tags",
            "resolved_at", "resolved_by", "comments", "sort_key",
            "created_at", "updated_at",
        ]
        read_only_fields = ["user", "resolved_at", "resolved_by", "comments", "sort_key", "created_at", "updated_at"]
        # The unique (document, client_id) check is in validate(), with a clearer message.
        validators = []

    def get_fields(self):
        fields = super().get_fields()
        if self.instance is not None:  # updates can't move an annotation to another document or page
            for name in ("document", "client_id", "page_index"):
                fields[name].read_only = True
        return fields

    def to_representation(self, instance):
        data = super().to_representation(instance)
        data["tags"] = [t.name for t in instance.tags.all()]
        return data

    def validate_kind(self, value):
        before = getattr(self.instance, "kind", None)
        # Text markup may become another text markup kind (the engine keeps it the same
        # annotation); nothing else changes kind.
        if before is not None and value != before and not (before in TEXT_MARKUP_KINDS and value in TEXT_MARKUP_KINDS):
            raise serializers.ValidationError("Only text markup can change kind, and only into another text markup kind.")
        return value

    def validate_tags(self, value):
        names, seen = [], set()
        for raw in value:
            name = clean_tag_name(raw)
            if not name:
                raise serializers.ValidationError("Tags can't be empty.")
            if name.lower() not in seen:
                seen.add(name.lower())
                names.append(name)
        return names

    def validate_page_index(self, value):
        document = self.initial_data.get("document")
        try:
            page_count = Document.objects.only("page_count").get(pk=document).page_count
        except (Document.DoesNotExist, ValueError, TypeError):
            return value
        if page_count and value >= page_count:
            raise serializers.ValidationError("Page index is past the last page.")
        return value

    def validate_rects(self, value):
        if not isinstance(value, list):
            raise serializers.ValidationError("Rects must be a list of [x0, y0, x1, y1].")
        if len(value) > ANNOTATION_MAX_RECTS:
            raise serializers.ValidationError(f"At most {ANNOTATION_MAX_RECTS} rects.")
        rects = []
        for rect in value:
            if not isinstance(rect, list) or len(rect) != 4:
                raise serializers.ValidationError("Each rect must be [x0, y0, x1, y1].")
            x0, y0, x1, y1 = (_coordinate(v) for v in rect)
            if x1 < x0 or y1 < y0:
                raise serializers.ValidationError("Each rect needs x0 <= x1 and y0 <= y1.")
            rects.append([x0, y0, x1, y1])
        return rects

    def validate_ink(self, value):
        if not isinstance(value, list):
            raise serializers.ValidationError("Ink must be a list of strokes.")
        if len(value) > ANNOTATION_MAX_STROKES:
            raise serializers.ValidationError(f"At most {ANNOTATION_MAX_STROKES} strokes.")
        strokes, total = [], 0
        for stroke in value:
            if not isinstance(stroke, dict) or not isinstance(stroke.get("points"), list):
                raise serializers.ValidationError('Each stroke must be {"points": [[x, y], ...], "width": w}.')
            points = stroke["points"]
            if not 1 <= len(points) <= ANNOTATION_MAX_POINTS_PER_STROKE:
                raise serializers.ValidationError(
                    f"A stroke needs 1 to {ANNOTATION_MAX_POINTS_PER_STROKE} points."
                )
            total += len(points)
            if total > ANNOTATION_MAX_POINTS:
                raise serializers.ValidationError(f"At most {ANNOTATION_MAX_POINTS} points in all.")
            clean = []
            for point in points:
                if not isinstance(point, list) or len(point) != 2:
                    raise serializers.ValidationError("Each point must be [x, y].")
                clean.append([_coordinate(point[0]), _coordinate(point[1])])
            width = stroke.get("width", 1)
            if isinstance(width, bool) or not isinstance(width, (int, float)) or not 0.1 <= width <= 100:
                raise serializers.ValidationError("Stroke width must be between 0.1 and 100.")
            strokes.append({"points": clean, "width": round(float(width), 2)})
        return strokes

    def validate(self, data):
        kind = data.get("kind", getattr(self.instance, "kind", None))
        rects = data.get("rects", getattr(self.instance, "rects", []))
        ink = data.get("ink", getattr(self.instance, "ink", []))
        if not rects:
            raise serializers.ValidationError({"rects": "At least one rect is required."})
        if kind in INK_KINDS:
            if not ink:
                raise serializers.ValidationError({"ink": "Ink annotations need at least one stroke."})
        elif ink:
            raise serializers.ValidationError({"ink": "Only ink annotations have strokes."})
        if kind not in TEXT_MARKUP_KINDS and data.get("text"):
            raise serializers.ValidationError({"text": "Only text markup annotations quote text."})
        if kind in SINGLE_BOX_KINDS and len(rects) != 1:
            raise serializers.ValidationError({"rects": "This kind of annotation is one box."})
        if kind != "freetext" and data.get("font_size") is not None:
            raise serializers.ValidationError({"font_size": "Only text boxes have a font size."})
        if self.instance is None:
            document = data["document"]
            if Annotation.objects.filter(document=document, client_id=data["client_id"]).exists():
                raise serializers.ValidationError({"client_id": "An annotation with this client_id already exists."})
        return data

    def _set_tags(self, annotation, names):
        owner = annotation.user
        tags = []
        for name in names:
            tag = Tag.objects.filter(user=owner, name__iexact=name).first() or Tag.objects.create(user=owner, name=name)
            tags.append(tag)
        annotation.tags.set(tags)

    def create(self, validated_data):
        names = validated_data.pop("tags", None)
        annotation = super().create(validated_data)
        if names:
            self._set_tags(annotation, names)
        return annotation

    def update(self, instance, validated_data):
        names = validated_data.pop("tags", None)
        # Saving bumps updated_at, so other readers' polling sees a change of tags too.
        annotation = super().update(instance, validated_data)
        if names is not None:
            self._set_tags(annotation, names)
        return annotation


class TagSerializer(serializers.ModelSerializer):
    """One of the user's tags, with how many annotations carry it (GET/PATCH/DELETE tags/)."""
    name = serializers.CharField(max_length=TAG_MAX_CHARS)
    annotation_count = serializers.IntegerField(read_only=True)

    class Meta:
        model = Tag
        fields = ["id", "name", "annotation_count", "created_at"]
        read_only_fields = ["created_at"]

    def validate_name(self, value):
        name = clean_tag_name(value)
        if not name:
            raise serializers.ValidationError("Tags can't be empty.")
        user = self.context["request"].user
        clash = Tag.objects.filter(user=user, name__iexact=name)
        if self.instance is not None:
            clash = clash.exclude(pk=self.instance.pk)
        if clash.exists():
            raise serializers.ValidationError("You already have a tag with this name.")
        return name


class ColorLabelSerializer(serializers.Serializer):
    """Body of PUT color-labels/: rename one palette colour; a blank label restores its default."""
    color = serializers.ChoiceField(choices=list(ANNOTATION_COLOR_MEANINGS))
    label = serializers.CharField(max_length=40, allow_blank=True, trim_whitespace=True)

    def to_internal_value(self, data):
        # Colours are compared in upper case, as the viewer stores them.
        if isinstance(data, dict) and isinstance(data.get("color"), str):
            data = {**data, "color": data["color"].upper()}
        return super().to_internal_value(data)


class ReadingStateSerializer(serializers.ModelSerializer):
    """
    Body and answer of GET/PUT documents/<id>/reading-state/ (see `ReadingState`). Every
    field is required on PUT: the viewer always sends the whole state.
    """
    page_index = serializers.IntegerField(min_value=0, max_value=100_000)
    position_x = serializers.FloatField(min_value=0, max_value=1)
    position_y = serializers.FloatField(min_value=0, max_value=1)
    zoom = serializers.FloatField(min_value=0.05, max_value=64)
    zoom_mode = serializers.ChoiceField(choices=ZoomMode.choices)
    rotation = serializers.ChoiceField(choices=[0, 90, 180, 270])

    class Meta:
        model = ReadingState
        fields = ["page_index", "position_x", "position_y", "zoom", "zoom_mode", "rotation", "updated_at"]
        read_only_fields = ["updated_at"]

    def validate_page_index(self, value: int) -> int:
        # page_count is 0 until processing has counted the pages; then a page past the end is refused.
        document = self.context.get("document")
        if document is not None and document.page_count and value >= document.page_count:
            raise serializers.ValidationError(f"The document has {document.page_count} pages.")
        return value


NOTE_MAX_DEPTH = 32
NOTE_SAFE_LINK_PREFIXES = ("http://", "https://", "mailto:")
NOTE_BLOCK_TYPES = frozenset({
    "doc", "paragraph", "heading", "blockquote", "codeBlock",
    "bulletList", "orderedList", "listItem", "horizontalRule", "annotationQuote",
})


def _validate_note_node(node, depth: int = 0) -> None:
    if depth > NOTE_MAX_DEPTH:
        raise serializers.ValidationError("Note content is nested too deeply.")
    if not isinstance(node, dict):
        raise serializers.ValidationError("Each note node must be a JSON object.")
    node_type = node.get("type")
    if not isinstance(node_type, str) or not node_type or len(node_type) > 64:
        raise serializers.ValidationError("Each note node must have a valid type.")
    attrs = node.get("attrs")
    if attrs is not None and not isinstance(attrs, dict):
        raise serializers.ValidationError("Node attrs must be a JSON object.")
    marks = node.get("marks")
    if marks is not None:
        if not isinstance(marks, list):
            raise serializers.ValidationError("Node marks must be a list.")
        for mark in marks:
            if not isinstance(mark, dict) or not isinstance(mark.get("type"), str):
                raise serializers.ValidationError("Each mark must be an object with a type.")
            if mark["type"] == "link":
                mark_attrs = mark.get("attrs") or {}
                href = mark_attrs.get("href")
                if href is not None:
                    if not isinstance(href, str) or not href.strip().lower().startswith(NOTE_SAFE_LINK_PREFIXES):
                        raise serializers.ValidationError("Links must use http, https or mailto.")
    children = node.get("content")
    if children is not None:
        if not isinstance(children, list):
            raise serializers.ValidationError("Node content must be a list.")
        for child in children:
            _validate_note_node(child, depth + 1)


def extract_tiptap_text(node: dict) -> str:
    """Extract plain searchable text from a ProseMirror/Tiptap document JSON tree."""
    if not isinstance(node, dict):
        return ""
    node_type = node.get("type")
    if node_type == "text":
        text = node.get("text")
        return text if isinstance(text, str) else ""
    if node_type == "hardBreak":
        return "\n"
    if node_type == "annotationQuote":
        attrs = node.get("attrs") or {}
        parts = [p.strip() for p in (attrs.get("quote"), attrs.get("comment")) if isinstance(p, str) and p.strip()]
        return "\n".join(parts)
    children = node.get("content")
    if not isinstance(children, list) or not children:
        return ""
    has_blocks = any(isinstance(c, dict) and c.get("type") in NOTE_BLOCK_TYPES for c in children)
    if has_blocks:
        parts = [extract_tiptap_text(c) for c in children]
        return "\n".join(p for p in parts if p)
    return "".join(extract_tiptap_text(c) for c in children)


class DocumentNoteSerializer(serializers.ModelSerializer):
    """
    Body and answer of GET/PUT documents/<id>/note/ (see `DocumentNote`).
    `content` is validated Tiptap JSON; `content_text` is extracted server-side.
    """

    content = serializers.JSONField()

    class Meta:
        model = DocumentNote
        fields = ["id", "document", "content", "content_text", "created_at", "updated_at"]
        read_only_fields = ["id", "document", "content_text", "created_at", "updated_at"]

    def validate_content(self, value):
        if not isinstance(value, dict) or value.get("type") != "doc":
            raise serializers.ValidationError('Note content must be a Tiptap document object with type "doc".')
        try:
            encoded = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        except (TypeError, ValueError):
            raise serializers.ValidationError("Note content must be valid JSON.")
        max_bytes = settings.MAX_NOTE_JSON_BYTES
        if len(encoded) > max_bytes:
            raise serializers.ValidationError(
                f"Note is too large ({len(encoded):,} bytes). The limit is {max_bytes:,} bytes."
            )
        _validate_note_node(value)
        text = extract_tiptap_text(value).strip()
        max_chars = settings.MAX_NOTE_TEXT_CHARS
        if len(text) > max_chars:
            raise serializers.ValidationError(
                f"Note text is too long ({len(text):,} characters). The limit is {max_chars:,}."
            )
        self._extracted_text = text
        return value

    def get_extracted_text(self) -> str:
        return getattr(self, "_extracted_text", "")


class FolderSerializer(serializers.ModelSerializer):
    owner = serializers.ReadOnlyField(source="owner.username")
    owner_display_name = serializers.SerializerMethodField()
    children_count = serializers.SerializerMethodField()
    documents_count = serializers.SerializerMethodField()
    web_clips_count = serializers.SerializerMethodField()
    # NEW FIELDS:
    is_shared = serializers.SerializerMethodField()
    share_count = serializers.SerializerMethodField()
    my_role = serializers.SerializerMethodField()

    class Meta:
        model = Folder
        fields = [
            "id", "name", "parent", "path", "owner", "owner_display_name",
            "children_count", "documents_count", "web_clips_count",
            "is_shared", "share_count", "my_role",  # NEW
            "created_at"
        ]
        read_only_fields = [
            "owner", "owner_display_name", "path",
            "children_count", "documents_count", "web_clips_count",
            "created_at",
        ]

    def get_owner_display_name(self, obj) -> str:
        return user_display_name(obj.owner)

    def get_children_count(self, obj):
        """Count only child folders the current user has access to"""
        request = self.context.get('request')
        if not request or not request.user or not request.user.is_authenticated:
            return 0

        user = request.user

        # If user is owner, they can see all children
        if obj.owner_id == user.id:
            annotated = getattr(obj, "_owned_children_count", None)
            if annotated is not None:
                return int(annotated)
            return obj.children.count()

        annotated = getattr(obj, "_shared_children_count", None)
        if annotated is not None:
            return int(annotated)

        # Otherwise, only count children they have access to
        children = obj.children.all()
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

        # If user is owner, they can see all documents
        if obj.owner_id == user.id:
            annotated = getattr(obj, "_owned_docs_count", None)
            if annotated is not None:
                return int(annotated)
            return obj.documents.filter(processing_status='completed').count()

        annotated = getattr(obj, "_shared_docs_count", None)
        if annotated is not None:
            return int(annotated)

        # Otherwise, only count documents they have access to (via DocumentShare)
        documents = obj.documents.filter(processing_status='completed')
        shared_doc_ids = DocumentShare.objects.filter(user=user).values_list('document_id', flat=True)
        return documents.filter(id__in=shared_doc_ids).count()

    def get_web_clips_count(self, obj):
        """Count only articles (web clips) the current user has access to."""
        request = self.context.get('request')
        if not request or not request.user or not request.user.is_authenticated:
            return 0

        user = request.user
        if obj.owner_id == user.id:
            annotated = getattr(obj, "_owned_web_clips_count", None)
            if annotated is not None:
                return int(annotated)
            return obj.web_clips.count()

        annotated = getattr(obj, "_shared_web_clips_count", None)
        if annotated is not None:
            return int(annotated)

        clips = obj.web_clips.filter(processing_status='completed')
        shared_clip_ids = WebClipShare.objects.filter(user=user).values_list('web_clip_id', flat=True)
        return clips.filter(id__in=shared_clip_ids).count()

    def get_is_shared(self, obj):
        """Check if this folder has any shares"""
        annotated = getattr(obj, "_has_shares", None)
        if annotated is not None:
            return bool(annotated)
        return FolderShare.objects.filter(folder=obj).exists()

    def get_share_count(self, obj):
        """Count how many people it's shared with"""
        annotated = getattr(obj, "_share_count", None)
        if annotated is not None:
            return int(annotated)
        return FolderShare.objects.filter(folder=obj).count()

    def get_my_role(self, obj):
        """Get current user's role on this folder"""
        request = self.context.get('request')
        if not request or not request.user or not request.user.is_authenticated:
            return None

        # If I'm the owner
        if obj.owner_id == request.user.id:
            return 'owner'

        if hasattr(obj, "_user_share_role"):
            return obj._user_share_role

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


# --- Shares --------------------------------------------------------------------

class NoDemoRecipientMixin:
    """Nothing can be shared with the demo account: every demo visitor would see it."""

    def validate_user_id(self, user):
        if is_demo_user(user):
            raise serializers.ValidationError("You can't share with the demo account.")
        return user


class FolderShareSerializer(NoDemoRecipientMixin, serializers.ModelSerializer):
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


class DocumentShareSerializer(NoDemoRecipientMixin, serializers.ModelSerializer):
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


class WebClipShareSerializer(NoDemoRecipientMixin, serializers.ModelSerializer):
    user = SimpleUserSerializer(read_only=True)
    user_id = serializers.PrimaryKeyRelatedField(
        source="user", queryset=User.objects.all(), write_only=True
    )
    created_by = SimpleUserSerializer(read_only=True)
    role_choices = serializers.SerializerMethodField(read_only=True)

    class Meta:
        model = WebClipShare
        fields = [
            "id", "web_clip", "user", "user_id", "role", "can_reshare",
            "created_by", "created_at", "role_choices"
        ]
        read_only_fields = ["id", "created_by", "created_at", "user", "role_choices"]

    def get_role_choices(self, obj):
        return [{"value": c.value, "label": c.label} for c in ShareRole]

    def create(self, validated):
        validated["created_by"] = self.context["request"].user
        return super().create(validated)


class AIConversationSerializer(serializers.ModelSerializer):
    """Serializer for user-private AI Q&A conversations"""
    user = SimpleUserSerializer(read_only=True)

    class Meta:
        model = AIConversation
        fields = [
            "id", "document", "user", "user_question", "ai_response",
            "page_reference", "cited_text", "related_documents", "sources", "ai_model",
            "token_count", "created_at"
        ]
        read_only_fields = ["user", "ai_response", "sources", "ai_model", "token_count", "created_at"]

    def validate_user_question(self, value):
        if not value or not value.strip():
            raise serializers.ValidationError("Question cannot be empty")
        if len(value) > 5000:
            raise serializers.ValidationError("Question cannot exceed 5000 characters")
        return value


# ============================================================================
# WEB CLIP (ARTICLE) SERIALIZERS
# ============================================================================

class WebClipListSerializer(serializers.ModelSerializer):
    """Lightweight serializer for article lists (omits extracted_text & content_markdown)."""
    owner = serializers.ReadOnlyField(source="owner.username")
    owner_display_name = serializers.SerializerMethodField()
    folder = serializers.PrimaryKeyRelatedField(
        queryset=Folder.objects.all(),
        required=False,
        allow_null=True,
    )
    folder_path = serializers.ReadOnlyField(source="folder.path")
    my_role = serializers.SerializerMethodField()
    is_shared = serializers.SerializerMethodField()

    title = serializers.CharField(max_length=500, allow_blank=False)
    author = serializers.CharField(max_length=500, required=False, allow_blank=True)
    site_name = serializers.CharField(max_length=200, required=False, allow_blank=True)
    published_date = serializers.CharField(max_length=32, required=False, allow_blank=True)

    class Meta:
        model = WebClip
        fields = [
            "id", "owner", "owner_display_name", "url", "title", "author", "domain",
            "site_name", "published_date", "excerpt", "reading_time_minutes",
            "folder", "folder_path", "summary",
            "created_at", "last_accessed", "access_count",
            "has_embeddings", "processing_status",
            "my_role", "is_shared",
        ]
        read_only_fields = [
            "owner", "owner_display_name", "url", "domain", "excerpt",
            "reading_time_minutes", "folder_path", "summary",
            "created_at", "last_accessed", "access_count",
            "has_embeddings", "processing_status",
            "my_role", "is_shared",
        ]

    def get_owner_display_name(self, obj) -> str:
        return user_display_name(obj.owner)

    def get_is_shared(self, obj) -> bool:
        annotated = getattr(obj, "_has_shares", None)
        if annotated is not None:
            return bool(annotated)
        return WebClipShare.objects.filter(web_clip=obj).exists()

    def get_my_role(self, obj):
        request = self.context.get("request")
        if not request or not request.user or not request.user.is_authenticated:
            return None
        if obj.owner_id == request.user.id:
            return "owner"
        if hasattr(obj, "_user_share_role"):
            return obj._user_share_role
        return effective_role_for_web_clip(request.user, obj)

    def validate_folder(self, folder):
        if folder is None:
            return folder
        request = self.context.get("request")
        if request and folder.owner_id == request.user.id:
            return folder
        raise serializers.ValidationError("You don't have permission to place this article in that folder.")


class WebClipDetailSerializer(WebClipListSerializer):
    """Full serializer for article detail & reader view (includes extracted_text & content_markdown)."""

    class Meta(WebClipListSerializer.Meta):
        fields = WebClipListSerializer.Meta.fields + ["extracted_text", "content_markdown"]
        read_only_fields = WebClipListSerializer.Meta.read_only_fields + ["extracted_text", "content_markdown"]


# Backward-compatible alias for detail serialization
WebClipSerializer = WebClipDetailSerializer


class WebClipSearchResultSerializer(serializers.Serializer):
    """Serializer for web clip search results with similarity score"""
    web_clip = WebClipListSerializer()
    similarity_score = serializers.FloatField()
    matching_chunks = serializers.ListField(
        child=serializers.DictField(),
        required=False
    )

# ---------------------------------------------------------------------------
# Request validation for endpoints that send user-supplied text to AI models.
# Limits are read from settings at validation time (see config/settings.py).
# ---------------------------------------------------------------------------

class ExportAnnotationFiltersSerializer(serializers.Serializer):
    kinds = serializers.ListField(
        child=serializers.ChoiceField(choices=AnnotationKind.choices), required=False, max_length=20,
    )
    include_own = serializers.BooleanField(required=False, default=True)
    include_others = serializers.BooleanField(required=False, default=False)


class ExportPageRangeSerializer(serializers.Serializer):
    mode = serializers.ChoiceField(choices=["all", "custom"], required=False, default="all")
    pages = serializers.RegexField(r"^[0-9,\-\s]*$", required=False, allow_blank=True, max_length=200)


class ExportWatermarkSerializer(serializers.Serializer):
    enabled = serializers.BooleanField(required=False, default=False)
    type = serializers.ChoiceField(choices=["text"], required=False, default="text")
    text = serializers.CharField(required=False, allow_blank=True, max_length=200, default="DRAFT")
    position = serializers.ChoiceField(
        choices=["diagonal", "header", "footer", "corner"], required=False, default="diagonal",
    )
    opacity = serializers.IntegerField(required=False, min_value=0, max_value=100, default=30)
    color = serializers.RegexField(r"^#[0-9A-Fa-f]{6}$", required=False, default="#888888")
    font_size = serializers.IntegerField(required=False, min_value=6, max_value=200, default=60)
    font = serializers.ChoiceField(
        choices=["helvetica", "helvetica-bold", "times", "times-bold", "courier", "courier-bold"],
        required=False, default="helvetica-bold",
    )


class ExportOptionsSerializer(serializers.Serializer):
    """Body of POST documents/<id>/export/ (see services/pdf_export.py)."""
    include_annotations = serializers.BooleanField(required=False, default=True)
    annotation_filters = ExportAnnotationFiltersSerializer(required=False)
    page_range = ExportPageRangeSerializer(required=False)
    show_author_names = serializers.BooleanField(required=False, default=True)
    watermark = ExportWatermarkSerializer(required=False)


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
    site_name = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    published_date = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    excerpt = serializers.CharField(required=False, allow_blank=True, allow_null=True)


def _normalize_web_page_fields(attrs: dict) -> dict:
    metadata = attrs.get("metadata") or {}
    if attrs.get("title"):
        attrs["title"] = attrs["title"][:WebClip._meta.get_field("title").max_length]
    attrs["author"] = (metadata.get("author") or "")[:WebClip._meta.get_field("author").max_length]
    attrs["domain"] = (metadata.get("domain") or "")[:WebClip._meta.get_field("domain").max_length]
    raw_site = attrs.get("site_name") or metadata.get("site_name") or ""
    attrs["site_name"] = raw_site[:WebClip._meta.get_field("site_name").max_length]
    raw_pub = attrs.get("published_date") or metadata.get("published_date") or ""
    attrs["published_date"] = raw_pub[:WebClip._meta.get_field("published_date").max_length]
    raw_excerpt = attrs.get("excerpt") or metadata.get("excerpt") or metadata.get("description") or ""
    attrs["excerpt"] = raw_excerpt[:WebClip._meta.get_field("excerpt").max_length]
    return attrs


class WebPageInputSerializer(serializers.Serializer):
    """Common fields the extension sends for a web page."""
    url = serializers.CharField(max_length=WebClip._meta.get_field("url").max_length)
    title = serializers.CharField()
    metadata = WebPageMetadataSerializer(required=False, allow_null=True)
    folder = serializers.PrimaryKeyRelatedField(
        queryset=Folder.objects.all(),
        required=False,
        allow_null=True,
        default=None,
    )
    content_markdown = serializers.CharField(
        required=False,
        allow_blank=True,
        default="",
        trim_whitespace=False,
        validators=[max_chars_validator("MAX_CLIP_MARKDOWN_CHARS", "Article markdown")],
    )
    site_name = serializers.CharField(required=False, allow_blank=True, allow_null=True, default="")
    published_date = serializers.CharField(required=False, allow_blank=True, allow_null=True, default="")
    excerpt = serializers.CharField(required=False, allow_blank=True, allow_null=True, default="")

    def validate_folder(self, folder):
        if folder is None:
            return None
        request = self.context.get("request")
        if request and folder.owner_id == request.user.id:
            return folder
        raise serializers.ValidationError("You don't have permission to place this article in that folder.")

    def validate(self, attrs):
        # Truncate display fields to the model's column sizes instead of failing the request.
        return _normalize_web_page_fields(attrs)


class ClipFromWebSerializer(WebPageInputSerializer):
    content = serializers.CharField(
        required=False, allow_blank=True, default="",
        validators=[max_chars_validator("MAX_CLIP_CHARS", "Page content")],
    )


# Most AI conversation history ask_ai / chat_with_content may put in a prompt (cost control).
MAX_HISTORY_LIMIT = 10


class EphemeralHistoryTurnSerializer(serializers.Serializer):
    user_question = serializers.CharField(
        validators=[max_chars_validator("MAX_QUERY_CHARS", "History question")],
    )
    ai_response = serializers.CharField(
        validators=[max_chars_validator("MAX_CHAT_CONTENT_CHARS", "History response")],
    )


class ChatWithContentSerializer(serializers.Serializer):
    """
    Body of POST ai-conversations/chat_with_content/ (JSON or SSE when stream=True).

    Accepts either:
    - ``web_clip_id`` (for the web Editorial Reader View to chat against an already-saved article), OR
    - ``url``, ``title``, and ``content`` (for the Chrome extension, either saved or ephemeral).
    """
    web_clip_id = serializers.IntegerField(required=False, allow_null=True, default=None, min_value=1)
    url = serializers.CharField(
        required=False, allow_blank=True, default="",
        max_length=WebClip._meta.get_field("url").max_length,
    )
    title = serializers.CharField(required=False, allow_blank=True, default="")
    content = serializers.CharField(
        required=False, allow_blank=True, default="",
        validators=[max_chars_validator("MAX_CHAT_CONTENT_CHARS", "Page content")],
    )
    metadata = WebPageMetadataSerializer(required=False, allow_null=True)
    folder = serializers.PrimaryKeyRelatedField(
        queryset=Folder.objects.all(),
        required=False,
        allow_null=True,
        default=None,
    )
    content_markdown = serializers.CharField(
        required=False,
        allow_blank=True,
        default="",
        trim_whitespace=False,
        validators=[max_chars_validator("MAX_CLIP_MARKDOWN_CHARS", "Article markdown")],
    )
    site_name = serializers.CharField(required=False, allow_blank=True, allow_null=True, default="")
    published_date = serializers.CharField(required=False, allow_blank=True, allow_null=True, default="")
    excerpt = serializers.CharField(required=False, allow_blank=True, allow_null=True, default="")

    query = serializers.CharField(
        validators=[max_chars_validator("MAX_QUERY_CHARS", "Question")],
    )
    quote = serializers.CharField(
        required=False, allow_blank=True, default="", trim_whitespace=True,
        validators=[max_chars_validator("MAX_QUOTE_CHARS", "Quote")],
    )
    include_library = serializers.BooleanField(required=False, default=True)
    save_clip = serializers.BooleanField(required=False, default=True)
    include_history = serializers.BooleanField(required=False, default=True)
    history_limit = serializers.IntegerField(required=False, default=5, min_value=0)
    history = serializers.ListField(
        child=EphemeralHistoryTurnSerializer(),
        required=False,
        default=list,
        max_length=MAX_HISTORY_LIMIT,
    )
    stream = serializers.BooleanField(required=False, default=False)

    def _has_web_clip_id(self) -> bool:
        raw = getattr(self, "initial_data", None)
        return isinstance(raw, dict) and raw.get("web_clip_id") not in (None, "")

    def validate_url(self, value: str) -> str:
        if not self._has_web_clip_id() and not (value or "").strip():
            raise serializers.ValidationError("This field may not be blank.")
        return value

    def validate_title(self, value: str) -> str:
        if not self._has_web_clip_id() and not (value or "").strip():
            raise serializers.ValidationError("This field may not be blank.")
        return value

    def validate_content(self, value: str) -> str:
        if not self._has_web_clip_id() and not (value or "").strip():
            raise serializers.ValidationError("This field may not be blank.")
        return value

    def validate_folder(self, folder):
        if folder is None:
            return None
        request = self.context.get("request")
        if request and folder.owner_id == request.user.id:
            return folder
        raise serializers.ValidationError("You don't have permission to place this article in that folder.")

    def validate_history_limit(self, value: int) -> int:
        return min(value, MAX_HISTORY_LIMIT)

    def validate(self, attrs):
        if attrs.get("web_clip_id") is None:
            errors = {}
            if not (attrs.get("url") or "").strip():
                errors["url"] = ["This field may not be blank."]
            if not (attrs.get("title") or "").strip():
                errors["title"] = ["This field may not be blank."]
            if not (attrs.get("content") or "").strip():
                errors["content"] = ["This field may not be blank."]
            if errors:
                raise serializers.ValidationError(errors)
        return _normalize_web_page_fields(attrs)


class AskAISerializer(serializers.Serializer):
    """Body of POST ai-conversations/ask_ai/ (JSON or SSE when stream=True)."""
    document_id = serializers.IntegerField(min_value=1)
    query = serializers.CharField(
        validators=[max_chars_validator("MAX_QUERY_CHARS", "Question")],
    )
    # The passage the question is about ("Ask" on selected text), sent apart from the question.
    quote = serializers.CharField(
        required=False, allow_blank=True, default="", trim_whitespace=True,
        validators=[max_chars_validator("MAX_QUOTE_CHARS", "Quote")],
    )
    # Optional 1-based page where `quote` was selected (boosts quote-anchored retrieval).
    quote_page = serializers.IntegerField(required=False, allow_null=True, default=None, min_value=1)
    # Optional 1-based page number (e.g. "Summarise this page") to pull chunks directly from that page.
    page_number = serializers.IntegerField(required=False, allow_null=True, default=None, min_value=1)
    include_history = serializers.BooleanField(required=False, default=True)
    history_limit = serializers.IntegerField(required=False, default=5, min_value=0)
    include_library = serializers.BooleanField(required=False, default=False)
    stream = serializers.BooleanField(required=False, default=False)

    def validate_history_limit(self, value: int) -> int:
        # Larger values are capped rather than rejected, as before.
        return min(value, MAX_HISTORY_LIMIT)


class ClearAIConversationSerializer(serializers.Serializer):
    """Body of POST ai-conversations/clear/ — clears the requester's own turns for one item."""
    document_id = serializers.IntegerField(required=False, allow_null=True, default=None, min_value=1)
    web_clip_id = serializers.IntegerField(required=False, allow_null=True, default=None, min_value=1)

    def validate(self, attrs):
        doc_id = attrs.get("document_id")
        clip_id = attrs.get("web_clip_id")
        if bool(doc_id) == bool(clip_id):
            raise serializers.ValidationError("Provide either document_id or web_clip_id (not both).")
        return attrs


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


MAX_STATUS_IDS = 50


class ProcessingStatusesSerializer(serializers.Serializer):
    """Query of GET documents/processing_statuses/?ids=1,2,3 (the upload tray's poll)."""
    ids = serializers.CharField()

    def validate_ids(self, value: str) -> list[int]:
        parts = [p.strip() for p in value.split(",") if p.strip()]
        if not parts:
            raise serializers.ValidationError("Give at least one document id.")
        ids: list[int] = []
        for part in parts:
            if not part.isdigit() or int(part) < 1:
                raise serializers.ValidationError(f"{part!r} is not a document id.")
            n = int(part)
            if n not in ids:
                ids.append(n)
        if len(ids) > MAX_STATUS_IDS:
            raise serializers.ValidationError(f"At most {MAX_STATUS_IDS} ids at a time.")
        return ids


ALLOWED_VOICE_EXTENSIONS = frozenset({
    ".webm", ".wav", ".mp3", ".mp4", ".m4a", ".ogg", ".flac", ".mpeg", ".mpga",
})
ALLOWED_VOICE_MIME_TYPES = frozenset({
    "audio/webm", "video/webm",
    "audio/ogg", "application/ogg", "audio/opus",
    "audio/mp4", "video/mp4", "audio/m4a", "audio/x-m4a",
    "audio/mpeg", "audio/x-mpeg", "audio/mp3",
    "audio/wav", "audio/x-wav", "audio/wave", "audio/vnd.wave",
    "audio/flac", "audio/x-flac",
})


class VoiceQuerySerializer(serializers.Serializer):
    """Body of POST voice-query/ (multipart). `current_page` is still sent by the web app and ignored."""
    audio = serializers.FileField()
    document_id = serializers.IntegerField(min_value=1)

    def validate_audio(self, value):
        max_bytes = int(settings.MAX_VOICE_MB * 1024 * 1024)
        size = getattr(value, "size", None)
        if size is not None and size > max_bytes:
            raise serializers.ValidationError(
                f"Audio clip is too large. Maximum size is {settings.MAX_VOICE_MB:g} MB."
            )

        name = (getattr(value, "name", "") or "").strip()
        ext = os.path.splitext(name)[1].lower()
        if ext not in ALLOWED_VOICE_EXTENSIONS:
            raise serializers.ValidationError(
                "Unsupported audio format. Allowed: webm, wav, mp3, m4a, mp4, ogg, flac."
            )

        raw_mime = (getattr(value, "content_type", "") or "").split(";", 1)[0].strip().lower()
        if raw_mime not in ALLOWED_VOICE_MIME_TYPES:
            raise serializers.ValidationError(
                "Unsupported audio MIME type. Please upload a valid audio recording."
            )
        return value
