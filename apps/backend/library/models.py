from django.db import models, transaction, IntegrityError
from django.db.models.functions import Lower
from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.postgres.indexes import GinIndex
from django.contrib.postgres.search import SearchVector, SearchVectorField
from django.core.exceptions import ValidationError
from pathlib import Path
import mimetypes
from django.db.models.signals import post_delete
from django.dispatch import receiver
import uuid
import re
from pgvector.django import HnswIndex, VectorField
from django.utils import timezone

User = get_user_model()

# Size of every stored embedding (DocumentChunk, WebClipChunk). It must equal
# settings.EMBED_DIMENSIONS (system check library.E001); changing it needs a migration that
# also drops the old vectors, which a different size or model can't be compared with.
EMBEDDING_DIMENSIONS = 1024


def embedding_index(name: str) -> HnswIndex:
    """An HNSW index for cosine-distance search on a model's ``embedding`` (pgvector defaults)."""
    return HnswIndex(name=name, fields=["embedding"], m=16, ef_construction=64, opclasses=["vector_cosine_ops"])


class Folder(models.Model):
    owner = models.ForeignKey(User, on_delete=models.CASCADE, related_name="folders")
    name = models.CharField(max_length=255)
    parent = models.ForeignKey(
        "self",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="children",
    )
    # Materialized path like "Research/AI/2025"
    path = models.CharField(max_length=1024, blank=True, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        unique_together = ("owner", "parent", "name")
        ordering = ["name"]
        indexes = [
            models.Index(fields=["owner", "parent", "name"]),
            models.Index(fields=["owner", "path"]),
        ]

    def __str__(self) -> str:
        return self.path or self.name

    def _compute_path(self) -> str:
        parts = [self.name]
        p = self.parent
        while p:
            parts.append(p.name)
            p = p.parent
        parts.reverse()
        return "/".join(parts)

    def save(self, *args, **kwargs):
        """
        Save folder and ensure materialized path is correct.
        If the path changes (rename or move), cascade-update descendants' paths.
        """
        # Save first (need pk)
        super().save(*args, **kwargs)

        new_path = self._compute_path()
        if self.path == new_path:
            # Nothing to do
            return

        old_path = self.path

        # Update self.path
        Folder.objects.filter(pk=self.pk).update(path=new_path)
        self.path = new_path

        # Cascade update descendants (simple/robust approach for project scale)
        if old_path:
            prefix = old_path + "/"
            descendants = Folder.objects.filter(owner=self.owner, path__startswith=prefix).only("id", "path")
            for child in descendants:
                # Replace the old_prefix with new_path
                child_new_path = new_path + child.path[len(old_path):]
                Folder.objects.filter(pk=child.pk).update(path=child_new_path)




def doc_upload_to(instance, filename: str):
    """
    Store files under a stable per-user prefix, independent of folder.
    This keeps R2 object keys immutable when a doc moves folders.

    Key: documents/user_<id>/<uuid4>__<safe_name>
    """
    base = f"documents/user_{instance.owner_id}"
    safe = Path(filename).name
    return f"{base}/{uuid.uuid4()}__{safe}"



class ProcessingStatus(models.TextChoices):
    PENDING = 'pending', 'Pending'
    EXTRACTING_TEXT = 'extracting', 'Extracting Text'
    RUNNING_OCR = 'ocr', 'Running OCR'
    EXTRACTING_METADATA = 'metadata', 'Extracting Metadata'
    SUMMARIZING = 'summarizing', 'Generating Summary'
    GENERATING_EMBEDDINGS = 'embeddings', 'Generating Embeddings'
    COMPLETED = 'completed', 'Completed'
    FAILED = 'failed', 'Failed'


class Document(models.Model):
    owner  = models.ForeignKey(User, on_delete=models.CASCADE, related_name="documents")
    folder = models.ForeignKey("Folder", null=True, blank=True,
                               on_delete=models.CASCADE, related_name="documents")
    title  = models.CharField(max_length=255)
    file   = models.FileField(upload_to=doc_upload_to)
    mime   = models.CharField(max_length=100, blank=True)
    size_bytes = models.BigIntegerField(default=0)
    page_count = models.IntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    # Processing fields
    processing_status = models.CharField(
        max_length=20,
        choices=ProcessingStatus.choices,
        default=ProcessingStatus.PENDING
    )
    processing_progress = models.IntegerField(default=0)  # 0-100
    processing_error = models.TextField(blank=True)
    # What processing left out on purpose (page cap, OCR quota, AI paused), shown to readers.
    processing_note = models.CharField(max_length=500, blank=True)
    # True when the AI steps (metadata, summary, embeddings, terms) were skipped because AI was
    # off or over today's budget. retry_processing accepts such a document once AI is back.
    ai_skipped = models.BooleanField(default=False)
    processed_at = models.DateTimeField(null=True, blank=True)
    celery_task_id = models.CharField(max_length=255, blank=True, null=True)  # Track Celery task for cancellation

    # Extracted content
    full_text = models.TextField(blank=True)
    summary = models.TextField(blank=True)
    suggested_questions = models.JSONField(
        default=list,
        blank=True,
        help_text="Starter questions for the AI panel, generated during summarization.",
    )

    # Metadata
    extracted_title = models.CharField(max_length=500, blank=True)
    author = models.CharField(max_length=500, blank=True)
    publication_year = models.IntegerField(null=True, blank=True)

    # Citation metadata
    doi = models.CharField(max_length=100, blank=True)
    journal = models.CharField(max_length=300, blank=True)
    volume = models.CharField(max_length=50, blank=True)
    issue = models.CharField(max_length=50, blank=True)
    pages = models.CharField(max_length=50, blank=True)
    url = models.URLField(max_length=2000, blank=True)
    publisher = models.CharField(max_length=300, blank=True)

    # OCR tracking
    was_ocr_processed = models.BooleanField(default=False)

    # Embedding tracking
    has_embeddings = models.BooleanField(default=False)
    embeddings_generated_at = models.DateTimeField(null=True, blank=True)
    chunk_count = models.IntegerField(default=0)

    # Voice ASR support - technical terms per page for context-aware transcription
    technical_terms = models.JSONField(
        null=True,
        blank=True,
        help_text="Technical terms by page: {'0': ['term1', ...], '1': [...]}. Used for voice transcription context."
    )

    class Meta:
        indexes = [
            models.Index(fields=["owner", "folder", "title"]),
            models.Index(fields=["owner", "created_at"]),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=["owner", "folder", "title"],
                name="uniq_title_per_folder"
            )
        ]

    def __str__(self) -> str:
        return f"{self.title} ({Path(self.file.name).name})"

    def clean(self):
        # Ensure folder belongs to same owner
        if self.folder and self.folder.owner_id != self.owner_id:
            raise ValidationError("Folder owner and Document owner must match.")

    def _dedupe_title(self):
        """
        Ensure `title` is unique within (owner, folder).
        If taken, append ' (1)', ' (2)', ...
        """
        base = self.title.strip()
        # Strip any existing (n) suffix for proper counting when renaming/moving
        m = re.match(r"^(.*?)(?: \((\d+)\))?$", base)
        root = (m.group(1) or base).strip()

        # Gather existing titles with same root or suffixed variants
        existing = (
            Document.objects
            .filter(owner=self.owner, folder=self.folder, title__regex=rf"^{re.escape(root)}(?: \(\d+\))?$")
            .exclude(pk=self.pk)  # ignore self on update
            .values_list("title", flat=True)
        )
        if root not in existing:
            self.title = root
            return

        # Find max suffix
        used = set()
        for t in existing:
            mm = re.match(r"^(.*?)(?: \((\d+)\))?$", t)
            if mm and (mm.group(1) or "").strip() == root:
                n = int(mm.group(2)) if mm and mm.group(2) else 0
                used.add(n)
        # pick next available integer >=1
        n = 1
        while n in used:
            n += 1
        self.title = f"{root} ({n})"

    def save(self, *args, **kwargs):
        # Populate mime/size best-effort early (harmless before clean)
        if self.file and not self.mime:
            guess, _ = mimetypes.guess_type(self.file.name)
            self.mime = guess or "application/pdf"
        if self.file and hasattr(self.file, "size"):
            self.size_bytes = self.file.size

        # Decide if we need to de-dupe (on create, or if title/folder changed)
        need_dedupe = False
        if self.pk is None:
            need_dedupe = True
        else:
            orig = Document.objects.filter(pk=self.pk).only("title", "folder").first()
            if not orig or orig.title != self.title or orig.folder_id != (self.folder_id or None):
                need_dedupe = True

        if need_dedupe:
            self._dedupe_title()

        # Now run model validation (including ownership check, constraints, etc.)
        self.full_clean()

        # Try save with retries in case someone grabs the same suffix between dedupe and insert
        attempts = 3
        for _ in range(attempts):
            try:
                super().save(*args, **kwargs)
                return
            except IntegrityError:
                # someone just took our title; try another suffix and retry
                self._dedupe_title()
        # last attempt
        super().save(*args, **kwargs)


class DocumentChunk(models.Model):
    """
    Stores text chunks with embeddings for semantic search.
    Each document is split into multiple chunks with overlapping text.
    """
    document = models.ForeignKey(
        Document,
        on_delete=models.CASCADE,
        related_name="chunks"
    )
    chunk_index = models.IntegerField(help_text="Order of chunk in document (0-based)")
    page_number = models.IntegerField(default=0, help_text="Page number where chunk starts (0-based)")
    text = models.TextField(help_text="Actual chunk text")
    embedding = VectorField(dimensions=EMBEDDING_DIMENSIONS, help_text="settings.EMBED_MODEL vector (unit length)")
    search_vector = models.GeneratedField(
        expression=SearchVector("text", config="english"),
        output_field=SearchVectorField(),
        db_persist=True,
    )
    token_count = models.IntegerField(help_text="Number of tokens in this chunk")
    is_reference = models.BooleanField(
        default=False,
        db_index=True,
        help_text="True when this chunk comes from the document's References / Bibliography section.",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["document", "chunk_index"]
        indexes = [
            models.Index(fields=["document", "chunk_index"]),
            models.Index(fields=["document", "is_reference"]),
            embedding_index("doc_chunk_embedding_hnsw"),
            GinIndex(fields=["search_vector"], name="doc_chunk_search_gin"),
        ]
        unique_together = ("document", "chunk_index")

    def __str__(self) -> str:
        return f"Chunk {self.chunk_index} of {self.document.title}"


class AnnotationKind(models.TextChoices):
    HIGHLIGHT = "highlight", "Highlight"
    UNDERLINE = "underline", "Underline"
    STRIKEOUT = "strikeout", "Strike-through"
    SQUIGGLY = "squiggly", "Squiggly"
    AREA = "area", "Area"
    INK = "ink", "Ink"
    INK_HIGHLIGHT = "ink_highlight", "Highlighter pen"
    NOTE = "note", "Note"
    FREETEXT = "freetext", "Free text"


class Annotation(models.Model):
    """
    One annotation on one page of a document.

    Geometry is in **page space**: unscaled PDF points measured from the
    top-left corner of the page *as displayed* (the page's own /Rotate applied,
    no view rotation, origin at the CropBox corner), with y going down. This is
    the space the viewer engine (EmbedPDF) reports. `services/pdf_export.py`
    converts it to PDF user space.

    - `rects`: `[[x0, y0, x1, y1], ...]`. One per text line for text markup,
      one box for area, note and free text, and the bounding box for ink.
    - `ink`: `[{"points": [[x, y], ...], "width": w}, ...]`, for `ink` and
      `ink_highlight` only. `ink_highlight` is a freehand highlighter: ink drawn
      multiplied with the page, so text under it stays readable (`/IT /InkHighlight`).
    - `client_id`: the engine's annotation name (`/NM`), made by the client.
      Engine refs change between sessions, this doesn't.
    - `sort_key`: reading order (page, then top, then left), set on save.
    - `comment`: the author's comment; for `freetext` it is the text in the box
      (the PDF's `/Contents` in both cases).
    - `font_size`: the text size in points, for `freetext` only.
    - `tags`: the author's own tags (`Tag`); others see their names.
    - `resolved_at` / `resolved_by`: when and by whom the annotation's discussion
      thread was resolved (null while open).
    - `comments`: threaded replies (`AnnotationComment`) anchored to this annotation.
    - `kind` is fixed once created, except that text markup can change into
      another text markup kind (a highlight into an underline, ...).
    """

    document = models.ForeignKey(
        Document, on_delete=models.CASCADE, related_name="annotations"
    )
    user = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="annotations"
    )
    client_id = models.UUIDField()
    kind = models.CharField(max_length=16, choices=AnnotationKind.choices)
    page_index = models.PositiveIntegerField(help_text="Zero-based page index")
    rects = models.JSONField(default=list)
    ink = models.JSONField(default=list, blank=True)
    # The quoted text under a text markup annotation.
    text = models.TextField(blank=True)
    # The author's comment (Markdown).
    comment = models.TextField(blank=True)
    color = models.CharField(max_length=7, default="#FFD54F")
    font_size = models.FloatField(null=True, blank=True)
    tags = models.ManyToManyField("Tag", blank=True, related_name="annotations")
    resolved_at = models.DateTimeField(null=True, blank=True)
    resolved_by = models.ForeignKey(
        User,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="resolved_annotations",
    )
    sort_key = models.CharField(max_length=32, editable=False, db_index=True)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["sort_key", "created_at"]
        constraints = [
            models.UniqueConstraint(fields=["document", "client_id"], name="annotation_client_id_per_document"),
        ]
        indexes = [
            models.Index(fields=["document", "user"], name="annotation_doc_user_idx"),
            models.Index(fields=["document", "sort_key"], name="annotation_doc_sort_idx"),
        ]

    @staticmethod
    def make_sort_key(page_index: int, rects: list) -> str:
        top = min((r[1] for r in rects), default=0.0)
        left = min((r[0] for r in rects), default=0.0)
        return f"{page_index:06d}:{max(top, 0):09.2f}:{max(left, 0):09.2f}"

    def save(self, *args, **kwargs):
        self.sort_key = self.make_sort_key(self.page_index, self.rects or [])
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return f"{self.get_kind_display()} on {self.document.title} (Page {self.page_index + 1})"


# The annotation colours (the viewer's palette, `annotations/palette.ts`) and what each
# means until the user renames it, as in Zotero.
ANNOTATION_COLOR_MEANINGS = {
    "#FFD54F": "Important",
    "#FF6B6B": "Disagree",
    "#51CF66": "Method",
    "#4DABF7": "Definition",
    "#B197FC": "Follow up",
}


class Tag(models.Model):
    """
    One user's tag for annotations. Tags are private to their user: an annotation carries
    its author's tags, and others see only their names on it. Names are unique per user,
    ignoring case.
    """

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="annotation_tags")
    name = models.CharField(max_length=50)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = [Lower("name")]
        constraints = [
            models.UniqueConstraint(
                Lower("name"), "user", name="tag_name_per_user_ci",
            ),
        ]

    def __str__(self) -> str:
        return self.name


class ColorLabel(models.Model):
    """
    What one annotation colour means to one user ("Important", "Method"...), when they
    renamed it. Colours without a row keep their default (`ANNOTATION_COLOR_MEANINGS`).
    """

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="color_labels")
    color = models.CharField(max_length=7)
    label = models.CharField(max_length=40)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["user", "color"], name="color_label_per_user"),
        ]

    def __str__(self) -> str:
        return f"{self.color} = {self.label}"


class ZoomMode(models.TextChoices):
    """How the viewer sizes pages: a fixed level (`custom`) or a fit mode, which re-fits on any screen."""
    CUSTOM = "custom", "Custom"
    AUTOMATIC = "automatic", "Automatic"
    FIT_WIDTH = "fit-width", "Fit width"
    FIT_PAGE = "fit-page", "Fit page"


class ReadingState(models.Model):
    """
    Where one user last was in one document, so the viewer reopens there: the page, the
    spot on it, the zoom and the view rotation. Private to the user. Any role that can read
    the document keeps one.

    - `position_x` / `position_y`: the point of the page at the view's top-left, as a
      fraction of the page's width and height (0 to 1). The engine calls this the anchor.
    - `zoom`: the level (1 = 100%) when `zoom_mode` is `custom`; for a fit mode it's the
      level it had, for reference, and the viewer fits again on open.
    - `rotation`: the view rotation in degrees, on top of each page's own /Rotate.
    """

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="reading_states")
    document = models.ForeignKey(Document, on_delete=models.CASCADE, related_name="reading_states")
    page_index = models.PositiveIntegerField(default=0)
    position_x = models.FloatField(default=0)
    position_y = models.FloatField(default=0)
    zoom = models.FloatField(default=1)
    zoom_mode = models.CharField(max_length=16, choices=ZoomMode.choices, default=ZoomMode.AUTOMATIC)
    rotation = models.PositiveSmallIntegerField(default=0)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["user", "document"], name="reading_state_per_user_document"),
        ]

    def __str__(self) -> str:
        return f"ReadingState(user={self.user_id}, document={self.document_id}, page={self.page_index + 1})"


class DocumentNote(models.Model):
    """
    One user's private rich-text notebook for one document (`documents/<id>/note/`).

    - `content`: ProseMirror/Tiptap document JSON (`{"type": "doc", "content": [...]}`).
    - `content_text`: plain text extracted from `content` on save, for search and previews.
    - Private to `user`: any role that can read the document (owner, commenter, viewer)
      keeps their own notebook; nobody else can read or edit it.
    """

    document = models.ForeignKey(Document, on_delete=models.CASCADE, related_name="notes")
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="document_notes")
    content = models.JSONField(default=dict)
    content_text = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["user", "document"], name="document_note_per_user_document"),
        ]
        indexes = [
            models.Index(fields=["user", "-updated_at"], name="document_note_user_updated_idx"),
        ]

    def __str__(self) -> str:
        return f"DocumentNote(user={self.user_id}, document={self.document_id})"


@receiver(post_delete, sender=Document)
def delete_document_file_from_storage(sender, instance: Document, **kwargs):
    # Remove the object from R2 when a Document is deleted
    try:
        if instance.file:
            instance.file.delete(save=False)
    except Exception:
        # R2 hiccups shouldn't break delete, swallow silently
        pass


class ShareRole(models.TextChoices):
    VIEWER = "viewer", "Viewer"         # read-only
    COMMENTER = "commenter", "Commenter" # add/delete own annotations

class FolderShare(models.Model):
    folder = models.ForeignKey("library.Folder", on_delete=models.CASCADE, related_name="shares")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="folder_shares")
    role = models.CharField(max_length=16, choices=ShareRole.choices, default=ShareRole.VIEWER)
    can_reshare = models.BooleanField(default=False)

    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="folder_shares_created",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["folder", "user"], name="uniq_folder_user_share"),
        ]
        indexes = [
            models.Index(fields=["user", "role"]),
            models.Index(fields=["folder"]),
        ]
        ordering = ["folder_id", "user_id"]

    def __str__(self):
        return f"FolderShare(folder={self.folder_id}, user={self.user_id}, role={self.role})"


class DocumentShare(models.Model):
    document = models.ForeignKey("library.Document", on_delete=models.CASCADE, related_name="shares")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="document_shares")
    role = models.CharField(max_length=16, choices=ShareRole.choices, default=ShareRole.VIEWER)
    can_reshare = models.BooleanField(default=False)

    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="document_shares_created",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["document", "user"], name="uniq_document_user_share"),
        ]
        indexes = [
            models.Index(fields=["user", "role"]),
            models.Index(fields=["document"]),
        ]
        ordering = ["document_id", "user_id"]

    def __str__(self):
        return f"DocumentShare(document={self.document_id}, user={self.user_id}, role={self.role})"


class WebClipShare(models.Model):
    web_clip = models.ForeignKey("library.WebClip", on_delete=models.CASCADE, related_name="shares")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="web_clip_shares")
    role = models.CharField(max_length=16, choices=ShareRole.choices, default=ShareRole.VIEWER)
    can_reshare = models.BooleanField(default=False)

    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="web_clip_shares_created",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["web_clip", "user"], name="uniq_web_clip_user_share"),
        ]
        indexes = [
            models.Index(fields=["user", "role"]),
            models.Index(fields=["web_clip"]),
        ]
        ordering = ["web_clip_id", "user_id"]

    def __str__(self):
        return f"WebClipShare(web_clip={self.web_clip_id}, user={self.user_id}, role={self.role})"


class AnnotationComment(models.Model):
    """
    A reply in the discussion thread anchored to an Annotation.

    Commenters and the document owner may post replies, edit their own, and
    delete their own; the document owner may delete any reply on their document.
    Viewers have read-only access.
    """

    annotation = models.ForeignKey(
        Annotation,
        on_delete=models.CASCADE,
        related_name="comments",
    )
    user = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        related_name="annotation_comments",
    )
    body = models.TextField()
    created_at = models.DateTimeField(auto_now_add=True)
    edited_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["created_at", "id"]
        indexes = [
            models.Index(fields=["annotation", "created_at"], name="ann_comment_ann_created_idx"),
        ]

    def __str__(self) -> str:
        preview = self.body[:50] + "..." if len(self.body) > 50 else self.body
        return f"{self.user.username} on annotation {self.annotation_id}: {preview}"


class AIConversation(models.Model):
    """
    Stores user-private AI Q&A conversations for documents and web clips.
    Each record represents a complete question-answer pair.
    Privacy: Users can only see their own AI conversations.
    """
    document = models.ForeignKey(
        Document,
        on_delete=models.CASCADE,
        related_name="ai_conversations",
        null=True,
        blank=True
    )
    web_clip = models.ForeignKey(
        'WebClip',
        on_delete=models.CASCADE,
        related_name="ai_conversations",
        null=True,
        blank=True
    )
    user = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        related_name="ai_conversations",
        help_text="User who asked the question"
    )
    user_question = models.TextField(
        help_text="The question asked by the user"
    )
    ai_response = models.TextField(
        help_text="The AI's response to the question"
    )
    page_reference = models.IntegerField(
        null=True,
        blank=True,
        help_text="Optional page number reference (1-based, for documents only)"
    )
    cited_text = models.TextField(
        blank=True,
        help_text="Text quoted from the document/web clip"
    )
    related_documents = models.JSONField(
        default=list,
        blank=True,
        help_text="List of related documents found during this conversation"
    )
    sources = models.JSONField(
        default=list,
        blank=True,
        help_text=(
            "The excerpts the answer was written from, numbered as the prompt numbered them: "
            "[{index, page, text}] with index from 1, page 1-based and text at most 500 characters. "
            "The answer cites them inline as [n]."
        ),
    )
    ai_model = models.CharField(
        max_length=50,
        default="gpt-4o-mini",
        help_text="AI model used (e.g., 'gpt-4o-mini')"
    )
    token_count = models.IntegerField(
        null=True,
        blank=True,
        help_text="Token count for cost tracking"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["document", "user", "created_at"]),
            models.Index(fields=["web_clip", "user", "created_at"]),
            models.Index(fields=["user", "created_at"]),
        ]
        constraints = [
            models.CheckConstraint(
                check=~models.Q(document__isnull=True, web_clip__isnull=True),
                name="ai_conversation_requires_document_or_webclip"
            )
        ]

    def __str__(self) -> str:
        preview = self.user_question[:50] + "..." if len(self.user_question) > 50 else self.user_question
        return f"{self.user.username}: {preview}"


# ============================================================================
# WEB CLIPS - For browser extension
# ============================================================================

class WebClip(models.Model):
    """
    Stores saved web articles clipped via the browser extension.
    Filed in folders alongside PDFs and rendered in the Editorial Reader View.
    """
    owner = models.ForeignKey(User, on_delete=models.CASCADE, related_name="web_clips")
    folder = models.ForeignKey(
        "Folder",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="web_clips",
    )
    url = models.URLField(max_length=2000, db_index=True)
    title = models.CharField(max_length=500)
    author = models.CharField(max_length=500, blank=True)
    domain = models.CharField(max_length=200)
    site_name = models.CharField(max_length=200, blank=True)
    published_date = models.CharField(max_length=32, blank=True)
    excerpt = models.CharField(max_length=600, blank=True)
    reading_time_minutes = models.PositiveSmallIntegerField(default=0)

    # Cached content (no re-extraction needed)
    extracted_text = models.TextField(help_text="Full extracted text from page")
    content_markdown = models.TextField(blank=True, help_text="Clean GFM Markdown for editorial reader view")
    summary = models.TextField(blank=True, help_text="AI-generated summary")

    # Timestamps
    created_at = models.DateTimeField(auto_now_add=True)
    last_accessed = models.DateTimeField(auto_now=True)
    access_count = models.IntegerField(default=0, help_text="Number of times accessed")

    # Search
    has_embeddings = models.BooleanField(default=False)

    # Summary + embeddings run in process_web_clip_task (pending -> completed/failed)
    processing_status = models.CharField(
        max_length=20, choices=ProcessingStatus.choices, default=ProcessingStatus.PENDING
    )

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["owner", "folder"]),
            models.Index(fields=["owner", "url"]),
            models.Index(fields=["owner", "created_at"]),
            models.Index(fields=["owner", "has_embeddings"]),
        ]
        # Prevent duplicate URLs per user
        constraints = [
            models.UniqueConstraint(fields=["owner", "url"], name="unique_webclip_per_user")
        ]

    @staticmethod
    def compute_reading_time(text: str) -> int:
        words = len((text or "").split())
        if words == 0:
            return 0
        return max(1, round(words / 220))

    def clean(self):
        if self.folder and self.folder.owner_id != self.owner_id:
            raise ValidationError("Folder owner and WebClip owner must match.")

    def save(self, *args, **kwargs):
        update_fields = kwargs.get("update_fields")
        should_compute = (
            update_fields is None
            or "reading_time_minutes" in update_fields
            or "extracted_text" in update_fields
        )
        if should_compute and self.reading_time_minutes == 0 and self.extracted_text and self.extracted_text.strip():
            self.reading_time_minutes = self.compute_reading_time(self.extracted_text)
            if update_fields is not None and "reading_time_minutes" not in update_fields:
                kwargs["update_fields"] = list(update_fields) + ["reading_time_minutes"]
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return f"{self.title} ({self.domain})"


class WebClipChunk(models.Model):
    """
    Stores text chunks with embeddings for web clips (same as DocumentChunk but for web content).
    """
    web_clip = models.ForeignKey(
        WebClip,
        on_delete=models.CASCADE,
        related_name="chunks"
    )
    chunk_index = models.IntegerField(help_text="Order of chunk in content (0-based)")
    text = models.TextField(help_text="Actual chunk text")
    embedding = VectorField(dimensions=EMBEDDING_DIMENSIONS, help_text="settings.EMBED_MODEL vector (unit length)")
    search_vector = models.GeneratedField(
        expression=SearchVector("text", config="english"),
        output_field=SearchVectorField(),
        db_persist=True,
    )
    token_count = models.IntegerField(help_text="Number of tokens in this chunk")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["web_clip", "chunk_index"]
        indexes = [
            models.Index(fields=["web_clip", "chunk_index"]),
            embedding_index("webclip_chunk_embedding_hnsw"),
            GinIndex(fields=["search_vector"], name="webclip_chunk_search_gin"),
        ]
        unique_together = ("web_clip", "chunk_index")

    def __str__(self) -> str:
        return f"Chunk {self.chunk_index} of {self.web_clip.title}"


# ============================================================================
# USAGE - what AI providers and the OCR worker were used for (library/quotas.py)
# ============================================================================

class UsageKind(models.TextChoices):
    CHAT = "chat", "Chat completion"
    EMBED = "embed", "Embeddings"
    TRANSCRIBE = "transcribe", "Transcription"
    OCR = "ocr", "Local OCR"
    # Not an AI call: a new web clip, counted for QUOTA_CLIPS_PER_DAY (it queues a summary and
    # embeddings). Recorded when the clip is saved, so deleting clips can't reset the quota.
    CLIP = "clip", "Web clip"


class UsageEvent(models.Model):
    """
    One AI provider call (or local OCR job, or new web clip), written by the ``llm.py`` usage hook
    (``quotas.record_usage``). Per-user daily quotas count these rows, so deleting a conversation
    or a clip doesn't give a question back; the site-wide daily budget sums their ``cost_usd``.
    ``purpose`` says what the call was for (``rag``, ``web_chat``, ``summary``, ``terms``, ...).
    """
    # No database constraint: the ledger is written from a usage hook that must never break the
    # caller's transaction (a deferred FK check would fail it at commit for a deleted user).
    user = models.ForeignKey(
        User, null=True, blank=True, on_delete=models.SET_NULL, related_name="usage_events",
        db_constraint=False,
        help_text="Who the call was for (empty for system work such as the model eval)",
    )
    kind = models.CharField(max_length=16, choices=UsageKind.choices)
    purpose = models.CharField(max_length=64, blank=True)
    provider = models.CharField(max_length=32, blank=True)
    model = models.CharField(max_length=128, blank=True)
    host = models.CharField(max_length=64, blank=True, help_text="Upstream host that served an OpenRouter request")
    input_tokens = models.PositiveIntegerField(default=0)
    output_tokens = models.PositiveIntegerField(default=0)
    items = models.PositiveIntegerField(default=0, help_text="Texts embedded")
    pages = models.PositiveIntegerField(default=0, help_text="Pages OCR'd")
    audio_seconds = models.FloatField(default=0)
    cost_usd = models.DecimalField(max_digits=12, decimal_places=8, default=0)
    cost_estimated = models.BooleanField(
        default=False, help_text="The provider didn't report a cost, so it was estimated from tokens",
    )
    created_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["user", "kind", "created_at"], name="usage_user_kind_created_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.kind}/{self.purpose} for user {self.user_id}: ${self.cost_usd}"
