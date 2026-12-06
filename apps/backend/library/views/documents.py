import logging
from pathlib import Path

from django.conf import settings
from django.db import transaction
from django.db.models import Count, Exists, F, IntegerField, OuterRef, Q, Subquery, Value, Window
from django.db.models.functions import Coalesce, RowNumber
from pgvector.django import CosineDistance
from rest_framework import permissions, status, viewsets
from rest_framework.decorators import action
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response

from .. import quotas
from ..models import (
    Annotation,
    Document,
    DocumentNote,
    DocumentShare,
    Folder,
    FolderShare,
    ProcessingStatus,
    ReadingState,
    WebClip,
    WebClipChunk,
)
from ..permissions import (
    DocumentPermission,
    ShareRole,
    effective_role_for_document,
    role_at_least,
)
from ..serializers import (
    AnnotationSerializer,
    ClipFromWebSerializer,
    DocumentNoteSerializer,
    DocumentSerializer,
    ExportOptionsSerializer,
    ProcessingStatusesSerializer,
    ReadingStateSerializer,
    SearchResultSerializer,
    SemanticSearchSerializer,
    WebClipSearchResultSerializer,
    WebClipSerializer,
    first_error_message,
)
from ..services import llm, rag
from ..throttling import ThrottledActionsMixin
from ..sharing import (
    UnshareConfirmationRequired,
    inherit_shares_for_document,
    inherit_shares_for_folder_tree,
    inherit_shares_for_web_clip,
    move_breaks_sharing,
)
from ._helpers import (
    _queue_web_clip_processing,
    _shared_document_ids_for,
    _shared_folder_ids_for,
)

logger = logging.getLogger(__name__)


class DocumentViewSet(ThrottledActionsMixin, viewsets.ModelViewSet):
    # Rate limits for the actions that store files or spend AI money (library/throttling.py).
    throttle_scopes = {
        "create": "upload",
        "bulk_upload": "upload",
        "retry_processing": "upload",
        "semantic_search": "search",
        "clip_from_web": "clip",
    }
    serializer_class = DocumentSerializer
    permission_classes = [permissions.IsAuthenticated, DocumentPermission]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    @staticmethod
    def _annotate_for_read(qs, user):
        """Pre-annotate per-row share metadata read by DocumentSerializer to avoid N+1 queries."""
        return qs.annotate(
            _has_shares=Exists(DocumentShare.objects.filter(document=OuterRef("pk"))),
            _share_count=Coalesce(
                Subquery(
                    DocumentShare.objects.filter(document=OuterRef("pk"))
                    .values("document")
                    .annotate(c=Count("id"))
                    .values("c")[:1],
                    output_field=IntegerField(),
                ),
                Value(0),
                output_field=IntegerField(),
            ),
            _user_share_role=Subquery(
                DocumentShare.objects.filter(document=OuterRef("pk"), user=user).values("role")[:1]
            ),
            _folder_is_shared_with_user=Exists(
                FolderShare.objects.filter(folder_id=OuterRef("folder_id"), user=user)
            ),
        )

    def get_queryset(self):
        u = self.request.user
        view_mode = self.request.query_params.get("view", "home")
        action = getattr(self, "action", None)

        # Owned
        owned = Q(owner=u)

        # For detail actions (including custom actions), allow owned OR shared
        if action in {
            "retrieve", "update", "partial_update", "destroy",
            "annotations", "processing_status", "retry_processing",
            "cancel_processing", "export", "citation", "reading_state", "note"
        }:
            direct_ids = _shared_document_ids_for(u)
            direct_shared = Q(id__in=direct_ids)
            qs = (
                Document.objects.select_related("owner", "folder")
                .filter(owned | direct_shared)
                .distinct()
            )
            if action == "retrieve":
                qs = self._annotate_for_read(qs, u).defer("full_text")
            elif action in {"reading_state", "note", "processing_status", "annotations", "export", "citation"}:
                qs = qs.defer("full_text", "summary", "technical_terms", "suggested_questions")
            return qs

        # LIST: Filter based on view mode
        if view_mode == "shared-with-me":
            direct_ids = _shared_document_ids_for(u)
            direct_shared = Q(id__in=direct_ids)
            # Only show shared items (exclude owned)
            qs = (
                Document.objects.select_related("owner", "folder")
                .filter(direct_shared)
                .exclude(owner=u)
                .distinct()
                .order_by("-created_at")
            )
        elif view_mode == "all":
            direct_ids = _shared_document_ids_for(u)
            direct_shared = Q(id__in=direct_ids)
            # Show ALL documents: owned + shared-with-me
            qs = (
                Document.objects.select_related("owner", "folder")
                .filter(owned | direct_shared)
                .distinct()
                .order_by("-created_at")
            )
        else:
            # Default "home" view - only show owned items
            qs = (
                Document.objects.select_related("owner", "folder")
                .filter(owned)
                .distinct()
                .order_by("-created_at")
            )

        # Only show completed documents in list view
        if action == "list":
            qs = qs.filter(processing_status=ProcessingStatus.COMPLETED)
            qs = self._annotate_for_read(qs, u).defer("full_text")

        # For "all" view mode, return all documents without folder filtering
        if view_mode == "all":
            return qs

        # Accept ?folder= or ?folder_id=
        folder = self.request.query_params.get("folder", "__MISSING__")
        folder_id = self.request.query_params.get("folder_id", "__MISSING__")
        key = folder if folder != "__MISSING__" else folder_id

        if key == "null":
            qs = qs.filter(folder__isnull=True)
        elif key != "__MISSING__":
            qs = qs.filter(folder_id=key)
        else:
            # default to root
            qs = qs.filter(folder__isnull=True)

        return qs

    def create(self, request, *args, **kwargs):
        # Before the body is read: refuse an oversized one, and anything while uploads are paused.
        quotas.check_request_size(request, max_files=1)
        quotas.check_uploads_open()
        return super().create(request, *args, **kwargs)

    def perform_create(self, serializer):
        # MAX_UPLOAD_MB, the user's document and storage quotas, and the site's storage.
        quotas.UploadBudget(self.request.user).admit(serializer.validated_data.get("file"))
        document = serializer.save(owner=self.request.user)
        inherit_shares_for_document(document)

        # Trigger async processing task
        from ..tasks import process_document_task
        task = process_document_task.delay(document.id)
        document.celery_task_id = task.id
        document.save(update_fields=['celery_task_id'])

    def perform_update(self, serializer):
        """
        Check if moving document breaks share visibility.
        If so, require confirmation and unshare.
        """
        instance = self.get_object()  # a separate copy: keeps the old folder_id after saving

        # Only check if user is the owner and folder is actually being updated
        if instance.owner_id != self.request.user.id or 'folder' not in serializer.validated_data:
            self._save_and_inherit_shares(serializer, instance.folder_id)
            return

        old_folder_id = instance.folder_id
        new_folder_id = serializer.validated_data.get('folder')

        # Check if folder is actually changing
        if new_folder_id is None and old_folder_id is None:
            # Both None, no change
            self._save_and_inherit_shares(serializer, instance.folder_id)
            return

        if new_folder_id and old_folder_id and new_folder_id.id == old_folder_id:
            # Same folder, no change
            self._save_and_inherit_shares(serializer, instance.folder_id)
            return

        # Folder is changing - check if document has shares
        shares = DocumentShare.objects.filter(document=instance).select_related('user')

        if not shares.exists():
            # No shares, proceed normally
            self._save_and_inherit_shares(serializer, instance.folder_id)
            return

        # Check if this move breaks share visibility
        should_unshare = move_breaks_sharing(old_folder_id, new_folder_id.id if new_folder_id else None)

        if should_unshare:
            # Require explicit confirmation
            confirmed = self.request.query_params.get('confirm_unshare') == 'true'

            if not confirmed:
                raise UnshareConfirmationRequired(shares)

            # Confirmed - delete shares
            shares.delete()

        self._save_and_inherit_shares(serializer, instance.folder_id)

    def _save_and_inherit_shares(self, serializer, old_folder_id):
        document = serializer.save()
        if document.folder_id and document.folder_id != old_folder_id:
            # Moved into a folder: people that folder is shared with get access too
            inherit_shares_for_document(document)
        return document

    @action(detail=True, methods=['get'])
    def annotations(self, request, pk=None):
        document = self.get_object()
        role = effective_role_for_document(request.user, document)
        if not role:
            return Response({"detail": "Not permitted"}, status=status.HTTP_403_FORBIDDEN)

        anns = (
            Annotation.objects.filter(document=document)
            .select_related('user', 'resolved_by')
            .prefetch_related('tags', 'comments__user')
            .order_by('sort_key', 'created_at')
        )
        serializer = AnnotationSerializer(anns, many=True, context={'request': request})
        return Response(serializer.data)

    @action(
        detail=True, methods=['get', 'put'], url_path='reading-state',
        # Every role keeps its own reading state, so a PUT isn't an owner-only edit of the document.
        permission_classes=[permissions.IsAuthenticated],
    )
    def reading_state(self, request, pk=None):
        """
        GET: where the user last was in this document (204 when they've never opened it).
        PUT: save it (the whole state). Private to the user; any role that can read the
        document has one. The viewer sends it a second after the view stops moving.
        """
        document = self.get_object()  # 404 unless owned or shared with the user
        if not role_at_least(effective_role_for_document(request.user, document), ShareRole.VIEWER):
            return Response({"detail": "Not permitted"}, status=status.HTTP_403_FORBIDDEN)

        state = ReadingState.objects.filter(user=request.user, document=document).first()
        if request.method == 'GET':
            if state is None:
                return Response(status=status.HTTP_204_NO_CONTENT)
            return Response(ReadingStateSerializer(state).data)

        serializer = ReadingStateSerializer(state, data=request.data, context={"document": document})
        if not serializer.is_valid():
            return Response(
                {"detail": first_error_message(serializer.errors), "errors": serializer.errors},
                status=status.HTTP_400_BAD_REQUEST,
            )
        # An upsert, so two tabs saving at once still leave one row.
        state, _ = ReadingState.objects.update_or_create(
            user=request.user, document=document, defaults=serializer.validated_data,
        )
        return Response(ReadingStateSerializer(state).data)

    @action(
        detail=True,
        methods=['get', 'put'],
        url_path='note',
        permission_classes=[permissions.IsAuthenticated],
    )
    def note(self, request, pk=None):
        """
        GET: the user's private notebook for this document (204 before the first save).
        PUT: save the notebook's Tiptap JSON and server-extracted plain text.
        Private to `request.user`; any role that can read the document keeps one.
        """
        document = self.get_object()  # 404 unless owned or shared with the user
        if not role_at_least(effective_role_for_document(request.user, document), ShareRole.VIEWER):
            return Response({"detail": "Not permitted"}, status=status.HTTP_403_FORBIDDEN)

        existing = DocumentNote.objects.filter(user=request.user, document=document).first()
        if request.method == 'GET':
            if existing is None:
                return Response(status=status.HTTP_204_NO_CONTENT)
            return Response(DocumentNoteSerializer(existing).data)

        serializer = DocumentNoteSerializer(existing, data=request.data)
        if not serializer.is_valid():
            return Response(
                {"detail": first_error_message(serializer.errors), "errors": serializer.errors},
                status=status.HTTP_400_BAD_REQUEST,
            )
        note, _ = DocumentNote.objects.update_or_create(
            user=request.user,
            document=document,
            defaults={
                "content": serializer.validated_data["content"],
                "content_text": serializer.get_extracted_text(),
            },
        )
        return Response(DocumentNoteSerializer(note).data)

    @action(detail=True, methods=['get'])
    def processing_status(self, request, pk=None):
        """Get the processing status of a document."""
        document = self.get_object()
        return Response({
            'status': document.processing_status,
            'progress': document.processing_progress,
            'error': document.processing_error,
            'completed': document.processing_status == ProcessingStatus.COMPLETED,
            'processed_at': document.processed_at
        })

    @action(detail=False, methods=['get'])
    def processing_statuses(self, request):
        """
        Many documents' processing state in one request (the upload tray polls this):
        ``?ids=1,2,3`` (at most 50). Visibility is the same as ``processing_status``: owned or
        shared with the user. Ids that don't exist or aren't visible are listed in ``missing``.
        """
        query = ProcessingStatusesSerializer(data=request.query_params)
        if not query.is_valid():
            return Response(
                {"detail": first_error_message(query.errors), "errors": query.errors},
                status=status.HTTP_400_BAD_REQUEST,
            )
        ids = query.validated_data["ids"]
        u = request.user
        found = {
            d.id: d
            for d in Document.objects.filter(id__in=ids)
            .filter(Q(owner=u) | Q(id__in=_shared_document_ids_for(u)))
            .only(
                "id", "title", "extracted_title", "processing_status", "processing_progress",
                "processing_error", "processing_note", "ai_skipped",
            )
        }
        return Response({
            "statuses": [
                {
                    "id": d.id,
                    "status": d.processing_status,
                    "progress": d.processing_progress,
                    "error": d.processing_error,
                    "note": d.processing_note,
                    "ai_skipped": d.ai_skipped,
                    "title": d.extracted_title or d.title,
                }
                for d in (found[i] for i in ids if i in found)
            ],
            "missing": [i for i in ids if i not in found],
        })

    @action(detail=True, methods=['post'])
    def retry_processing(self, request, pk=None):
        """
        Retry processing for a failed document, or for one whose AI steps were skipped
        (``ai_skipped``: AI was off or over budget) once AI is back.
        """
        document = self.get_object()

        if document.owner_id != request.user.id:
            return Response(
                {'detail': 'Only the owner can retry processing'},
                status=status.HTTP_403_FORBIDDEN
            )

        ai_retry = document.processing_status == ProcessingStatus.COMPLETED and document.ai_skipped
        if document.processing_status != ProcessingStatus.FAILED and not ai_retry:
            return Response(
                {'detail': 'Can only retry failed documents'},
                status=status.HTTP_400_BAD_REQUEST
            )
        if ai_retry:
            # Reprocessing would only skip the AI steps again.
            quotas.ensure_ai_available()

        # Make sure the previous task can't run again alongside the new one
        # (e.g. a Celery retry still scheduled). Revoking a finished task is a no-op.
        if document.celery_task_id:
            try:
                from celery import current_app
                current_app.control.revoke(document.celery_task_id)
            except Exception:
                logger.warning("retry_processing: could not revoke task %s", document.celery_task_id, exc_info=True)

        # Reset processing status
        document.processing_status = ProcessingStatus.PENDING
        document.processing_progress = 0
        document.processing_error = ""
        document.processing_note = ""
        document.ai_skipped = False
        document.save(update_fields=[
            'processing_status', 'processing_progress', 'processing_error', 'processing_note', 'ai_skipped',
        ])

        # Queue processing task
        from ..tasks import process_document_task
        task = process_document_task.delay(document.id)
        document.celery_task_id = task.id
        document.save(update_fields=['celery_task_id'])

        return Response({
            'status': document.processing_status,
            'progress': document.processing_progress,
            'message': 'Processing restarted'
        })

    @action(detail=True, methods=['post'])
    def cancel_processing(self, request, pk=None):
        """Cancel active processing and revoke Celery task."""
        document = self.get_object()

        # Only owner can cancel
        if document.owner_id != request.user.id:
            return Response(
                {'detail': 'Only the owner can cancel processing'},
                status=status.HTTP_403_FORBIDDEN
            )

        # Only allow cancel for pending/active documents
        if document.processing_status in [ProcessingStatus.COMPLETED, ProcessingStatus.FAILED]:
            return Response(
                {'detail': 'Cannot cancel completed or failed documents'},
                status=status.HTTP_400_BAD_REQUEST
            )

        # Revoke the Celery task if we have a task ID
        if document.celery_task_id:
            from celery import current_app
            current_app.control.revoke(document.celery_task_id, terminate=True)

        # Delete the document (will also delete file from R2 via signal)
        document.delete()

        return Response({
            'message': 'Document processing canceled and deleted'
        }, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'])
    def export(self, request, pk=None):
        """
        Export PDF with annotations and watermark.

        Body: `ExportOptionsSerializer` (annotation filters by kind and author,
        page range, author names, watermark). Annotations are written as real
        PDF annotations (services/pdf_export.py).
        """
        document = self.get_object()

        # Check permissions
        role = effective_role_for_document(request.user, document)
        if not role:
            return Response(
                {"detail": "Not permitted to export this document"},
                status=status.HTTP_403_FORBIDDEN
            )

        serializer = ExportOptionsSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(
                {"detail": first_error_message(serializer.errors), "errors": serializer.errors},
                status=status.HTTP_400_BAD_REQUEST,
            )
        options = serializer.data

        # Trigger async export task
        from ..tasks import export_pdf_with_annotations_task
        task = export_pdf_with_annotations_task.delay(
            document.id,
            request.user.id,
            options
        )

        return Response({
            'task_id': task.id,
            'status': 'processing',
            'message': 'Export started. Poll /api/v1/library/exports/{task_id}/ for status.'
        }, status=status.HTTP_202_ACCEPTED)

    @action(detail=True, methods=['get'])
    def citation(self, request, pk=None):
        """
        Generate citation for document in specified style.

        Query params:
            style: Citation style ('apa', 'mla', 'chicago', 'ieee', 'harvard', 'bibtex')
                   Default: 'apa'
        """
        document = self.get_object()

        # Check permissions
        role = effective_role_for_document(request.user, document)
        if not role:
            return Response(
                {"detail": "Not permitted to view this document"},
                status=status.HTTP_403_FORBIDDEN
            )

        # Get citation style from query params
        style = request.query_params.get('style', 'apa').lower()

        # Generate requested style plus all styles in one response for instant tab switching
        from ..services.citation_generator import CitationGenerator
        generator = CitationGenerator(document)
        styles = ('apa', 'mla', 'chicago', 'ieee', 'harvard', 'bibtex')
        citations = {s: generator.generate(s) for s in styles}
        citation_text = citations.get(style) or generator.generate(style)

        return Response({
            'citation': citation_text,
            'style': style,
            'citations': citations,
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=["post"], parser_classes=[MultiPartParser, FormParser])
    def bulk_upload(self, request):
        """
        Upload up to ``MAX_BULK_FILES`` PDFs, recreating their folders from ``paths``.

        Each PDF must fit ``MAX_UPLOAD_MB``, the user's document and storage quotas and the site's
        storage; one that doesn't is listed in ``skipped`` with the reason. 429 when the user has
        no document left at all, 503 while uploads are paused.
        """
        # Before the body is read (see quotas.check_request_size).
        quotas.check_request_size(request, max_files=settings.MAX_BULK_FILES)
        quotas.check_uploads_open()
        quotas.check_quota(request.user, quotas.DOCUMENTS)

        files = request.FILES.getlist("files")
        paths = request.data.getlist("paths")
        root_id = request.data.get("root_folder_id")

        if not files:
            return Response(
                {"detail": "No files uploaded. Use 'files[]' and 'paths[]' in FormData."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        root_folder = None
        if root_id and root_id != "null":
            root_folder = Folder.objects.filter(id=root_id).first()
            if not root_folder:
                return Response(
                    {"detail": "root_folder_id not found."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            # Only the owner can upload to a folder
            is_owner = (root_folder.owner_id == request.user.id)
            if not is_owner:
                return Response(
                    {"detail": "You don't have permission to upload into this folder."},
                    status=status.HTTP_403_FORBIDDEN,
                )

        created = []
        skipped = []

        max_files = settings.MAX_BULK_FILES
        if len(files) > max_files:
            return Response(
                {"detail": f"Too many files. Max allowed is {max_files}."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        budget = quotas.UploadBudget(request.user)
        for i, f in enumerate(files):
            if f.content_type != "application/pdf" and not str(f.name).lower().endswith(".pdf"):
                skipped.append({"name": f.name, "reason": "Not a PDF"})
                continue
            try:
                budget.admit(f)
            except (quotas.FileTooLarge, quotas.QuotaExceeded, quotas.UploadsUnavailable) as exc:
                skipped.append({"name": f.name, "reason": str(exc.detail), "code": exc.default_code})
                continue

            rel_path = (paths[i] if i < len(paths) else f.name) or f.name
            try:
                parts = Path(rel_path).parts
                *dirs, filename = parts
                parent = root_folder

                for d in dirs:
                    if not d or d in (".", ".."):
                        continue
                    parent_obj = Folder.objects.filter(owner=request.user, name=d, parent=parent).first()
                    if not parent_obj:
                        parent_obj = Folder.objects.create(owner=request.user, name=d, parent=parent)
                        inherit_shares_for_folder_tree(parent_obj)
                    parent = parent_obj

                with transaction.atomic():
                    doc = Document(owner=request.user, folder=parent, title=Path(filename).stem)
                    doc.file.save(filename, f)
                    doc.save()
                    inherit_shares_for_document(doc)

                # Trigger processing
                from ..tasks import process_document_task
                task = process_document_task.delay(doc.id)
                doc.celery_task_id = task.id
                doc.save(update_fields=['celery_task_id'])

                created.append({
                    "id": doc.id,
                    "title": doc.title,
                    "folder": parent.id if parent else None,
                    "index": i,  # position in the request's files list
                })

            except Exception:
                logger.exception("bulk_upload: failed to save %r for user %s", f.name, request.user.id)
                budget.release(f)
                skipped.append({"name": f.name, "reason": "Upload failed"})

        if not created and skipped:
            return Response(
                {"detail": "No valid PDFs were uploaded.", "skipped": skipped},
                status=status.HTTP_400_BAD_REQUEST,
            )

        return Response(
            {"created": created, "skipped": skipped, "count": len(created)},
            status=status.HTTP_201_CREATED,
        )

    @action(detail=False, methods=['post'])
    def semantic_search(self, request):
        """
        Semantic search across documents and web clips using vector similarity.

        Request body:
        {
            "query": "search query text",
            "folder_id": null or integer (optional),
            "limit": 20 (optional),
            "include_web_clips": true (optional, default true)
        }

        Returns:
        Combined list of documents and web clips with similarity_score and matching_chunks fields.
        """
        from ..embedding_utils import generate_embedding

        input_serializer = SemanticSearchSerializer(data=request.data)
        if not input_serializer.is_valid():
            return Response(
                {'detail': first_error_message(input_serializer.errors), 'errors': input_serializer.errors},
                status=status.HTTP_400_BAD_REQUEST
            )
        data = input_serializer.validated_data
        query, folder_id = data['query'], data['folder_id']
        limit, include_web_clips = data['limit'], data['include_web_clips']

        if not settings.ENABLE_EMBEDDINGS:
            return Response(
                {'detail': 'Semantic search is disabled'},
                status=status.HTTP_503_SERVICE_UNAVAILABLE
            )
        # The query is embedded, which is an AI call (kill switch and daily budget).
        quotas.ensure_ai_available()

        user = request.user

        # Check the folder filter (and expand to subtree) before paying for the query embedding.
        subtree_folder_ids = None
        if folder_id is not None:
            folder = Folder.objects.only("id", "owner_id", "path").filter(id=folder_id).first()
            if folder is None:
                return Response(
                    {'detail': 'Invalid folder_id'},
                    status=status.HTTP_400_BAD_REQUEST
                )
            if folder.owner_id == user.id:
                if folder.path:
                    subtree_folder_ids = list(
                        Folder.objects.filter(
                            Q(id=folder.id) | Q(owner_id=folder.owner_id, path__startswith=f"{folder.path}/")
                        ).values_list("id", flat=True)
                    )
                else:
                    subtree_folder_ids = [folder.id]
            else:
                shared_folder_ids = _shared_folder_ids_for(user)
                if folder_id not in shared_folder_ids:
                    return Response(
                        {'detail': 'You do not have access to this folder'},
                        status=status.HTTP_403_FORBIDDEN
                    )
                if folder.path:
                    subtree_folder_ids = list(
                        Folder.objects.filter(
                            Q(id=folder.id) | Q(owner_id=folder.owner_id, path__startswith=f"{folder.path}/"),
                            id__in=shared_folder_ids,
                        ).values_list("id", flat=True)
                    )
                else:
                    subtree_folder_ids = [folder.id]

        try:
            # Step 1: Generate embedding for the query (Redis-cached)
            query_embedding = generate_embedding(query, user=user)

            # Step 2 & 3: Search documents and web clips inside a single vector_search() transaction,
            # keeping at most 2 chunks per item so one long paper cannot crowd out other results,
            # and fetching only lightweight chunk columns (never Document.full_text / WebClip text).
            accessible_chunks = rag.library_chunks(user)
            if subtree_folder_ids is not None:
                accessible_chunks = accessible_chunks.filter(document__folder_id__in=subtree_folder_ids)

            accessible_web_clip_chunks = rag.library_web_clip_chunks(user) if include_web_clips else None
            if accessible_web_clip_chunks is not None and subtree_folder_ids is not None:
                accessible_web_clip_chunks = accessible_web_clip_chunks.filter(
                    web_clip__folder_id__in=subtree_folder_ids
                )

            with rag.vector_search():
                similar_doc_chunks = list(
                    accessible_chunks
                    .annotate(
                        distance=CosineDistance('embedding', query_embedding),
                        doc_rank=Window(
                            expression=RowNumber(),
                            partition_by=[F('document_id')],
                            order_by=F('distance').asc(),
                        ),
                    )
                    .filter(doc_rank__lte=2)
                    .order_by('distance')
                    .only('id', 'document_id', 'page_number', 'text')[:limit * 2]
                )
                similar_web_clip_chunks = (
                    list(
                        accessible_web_clip_chunks
                        .annotate(
                            distance=CosineDistance('embedding', query_embedding),
                            clip_rank=Window(
                                expression=RowNumber(),
                                partition_by=[F('web_clip_id')],
                                order_by=F('distance').asc(),
                            ),
                        )
                        .filter(clip_rank__lte=2)
                        .order_by('distance')
                        .only('id', 'web_clip_id', 'text')[:limit * 2]
                    )
                    if accessible_web_clip_chunks is not None
                    else []
                )

            # Group document chunks by document_id (ordered by distance, so first chunk is best)
            doc_results = {}
            for chunk in similar_doc_chunks:
                doc_id = chunk.document_id
                similarity = float(1 - chunk.distance)

                if doc_id not in doc_results:
                    doc_results[doc_id] = {
                        'id': doc_id,
                        'max_similarity': similarity,
                        'matching_chunks': [],
                        'best_page': chunk.page_number,
                        'type': 'document',
                    }
                elif similarity > doc_results[doc_id]['max_similarity']:
                    doc_results[doc_id]['max_similarity'] = similarity
                    doc_results[doc_id]['best_page'] = chunk.page_number

                if len(doc_results[doc_id]['matching_chunks']) < 2:
                    chunk_text = rag.best_excerpt(chunk.text, query=query, limit=rag.SEARCH_EXCERPT_CHARS)
                    doc_results[doc_id]['matching_chunks'].append({
                        'text': chunk_text,
                        'page_number': chunk.page_number,
                    })

            # Group web clip chunks by web_clip_id
            web_clip_results = {}
            for chunk in similar_web_clip_chunks:
                web_clip_id = chunk.web_clip_id
                similarity = float(1 - chunk.distance)

                if web_clip_id not in web_clip_results:
                    web_clip_results[web_clip_id] = {
                        'id': web_clip_id,
                        'max_similarity': similarity,
                        'matching_chunks': [],
                        'type': 'web_clip',
                    }
                elif similarity > web_clip_results[web_clip_id]['max_similarity']:
                    web_clip_results[web_clip_id]['max_similarity'] = similarity

                if len(web_clip_results[web_clip_id]['matching_chunks']) < 2:
                    chunk_text = rag.best_excerpt(chunk.text, query=query, limit=rag.SEARCH_EXCERPT_CHARS)
                    web_clip_results[web_clip_id]['matching_chunks'].append({
                        'text': chunk_text,
                    })

            # Step 4: Combine and sort all results, then hydrate only the winning rows (constant queries)
            all_results = list(doc_results.values()) + list(web_clip_results.values())
            sorted_results = sorted(
                all_results,
                key=lambda x: x['max_similarity'],
                reverse=True
            )[:limit]

            top_doc_ids = [r['id'] for r in sorted_results if r['type'] == 'document']
            docs_by_id = {}
            if top_doc_ids:
                docs_qs = DocumentViewSet._annotate_for_read(
                    Document.objects.filter(id__in=top_doc_ids)
                    .select_related('owner', 'folder')
                    .defer('full_text', 'technical_terms', 'suggested_questions'),
                    user,
                )
                docs_by_id = {doc.id: doc for doc in docs_qs}

            top_clip_ids = [r['id'] for r in sorted_results if r['type'] == 'web_clip']
            clips_by_id = {}
            if top_clip_ids:
                from .web_clips import WebClipViewSet
                clips_qs = WebClipViewSet._annotate_for_read(
                    WebClip.objects.filter(id__in=top_clip_ids)
                    .select_related('owner', 'folder')
                    .defer('extracted_text', 'content_markdown'),
                    user,
                )
                clips_by_id = {clip.id: clip for clip in clips_qs}

            # Step 5: Serialize results in ranked order
            documents = []
            web_clips = []

            for result in sorted_results:
                if result['type'] == 'document':
                    doc = docs_by_id.get(result['id'])
                    if doc is None:
                        continue
                    doc.similarity_score = result['max_similarity']
                    doc.matching_chunks = result['matching_chunks']
                    doc.best_page = result['best_page']
                    documents.append(doc)
                else:
                    web_clip = clips_by_id.get(result['id'])
                    if web_clip is None:
                        continue
                    web_clips.append({
                        'web_clip': web_clip,
                        'similarity_score': result['max_similarity'],
                        'matching_chunks': result['matching_chunks'],
                    })

            doc_serializer = SearchResultSerializer(
                documents,
                many=True,
                context={'request': request}
            )

            web_clip_serializer = WebClipSearchResultSerializer(
                web_clips,
                many=True,
                context={'request': request}
            )

            return Response({
                'count': len(documents) + len(web_clips),
                'documents': doc_serializer.data,
                'web_clips': web_clip_serializer.data
            })

        except llm.AIUnavailable:
            raise
        except Exception:
            logger.exception("Semantic search failed")
            return Response(
                {'detail': 'Search failed. Please try again.'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

    @action(detail=False, methods=['post'])
    def clip_from_web(self, request):
        """
        Clip a webpage to the library (for browser extension).
        Creates a WebClip object with duplicate detection.

        Request body:
        {
            "url": "https://example.com/article",
            "title": "Article Title",
            "content": "Main text content...",
            "metadata": {
                "author": "Author Name",
                "description": "Article description",
                "domain": "example.com"
            }
        }
        """

        input_serializer = ClipFromWebSerializer(data=request.data, context={'request': request})
        if not input_serializer.is_valid():
            return Response(
                {'detail': first_error_message(input_serializer.errors), 'errors': input_serializer.errors},
                status=status.HTTP_400_BAD_REQUEST
            )
        data = input_serializer.validated_data
        url, title, content = data['url'], data['title'], data['content']

        # Check if this URL was already clipped by this user (a duplicate is free)
        existing_clip = WebClip.objects.filter(owner=request.user, url=url).first()
        if existing_clip is None:
            # A new clip queues a summary and embeddings: QUOTA_CLIPS_PER_DAY.
            quotas.check_quota(request.user, quotas.CLIPS)

        try:
            if existing_clip:
                # Update access tracking, and backfill richer reader content/metadata if previously blank
                update_fields = ['access_count', 'last_accessed']
                existing_clip.access_count += 1
                if not existing_clip.content_markdown and data['content_markdown']:
                    existing_clip.content_markdown = data['content_markdown']
                    update_fields.append('content_markdown')
                if not existing_clip.site_name and data['site_name']:
                    existing_clip.site_name = data['site_name']
                    update_fields.append('site_name')
                if not existing_clip.published_date and data['published_date']:
                    existing_clip.published_date = data['published_date']
                    update_fields.append('published_date')
                if not existing_clip.excerpt and data['excerpt']:
                    existing_clip.excerpt = data['excerpt']
                    update_fields.append('excerpt')
                existing_clip.save(update_fields=update_fields)

                logger.info(f"Returning existing web clip for {url}")
                serializer = WebClipSerializer(existing_clip, context={'request': request})
                return Response({
                    **serializer.data,
                    'message': 'This page was already clipped!',
                    'is_duplicate': True
                }, status=status.HTTP_200_OK)

            # Create new WebClip (article)
            web_clip = WebClip.objects.create(
                owner=request.user,
                folder=data['folder'],
                url=url,
                title=title,
                author=data['author'],
                domain=data['domain'],
                site_name=data['site_name'],
                published_date=data['published_date'],
                excerpt=data['excerpt'],
                extracted_text=content,
                content_markdown=data['content_markdown'],
            )
            inherit_shares_for_web_clip(web_clip)
            quotas.record_clip(request.user)

            # Summary + embeddings run in the worker; the client polls processing_status.
            _queue_web_clip_processing(web_clip)

            serializer = WebClipSerializer(web_clip, context={'request': request})
            return Response({
                **serializer.data,
                'message': 'Article saved successfully!',
                'is_duplicate': False
            }, status=status.HTTP_201_CREATED)

        except Exception:
            logger.exception("clip_from_web failed")
            return Response(
                {'detail': 'Failed to clip page. Please try again.'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )
