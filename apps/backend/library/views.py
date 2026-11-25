from typing import List
from pathlib import Path
import logging

from django.db import transaction
from django.db.models import Q, F
from django.conf import settings
from pgvector.django import CosineDistance
from rest_framework import viewsets, permissions, status
from rest_framework.decorators import action
from rest_framework.parsers import MultiPartParser, FormParser, JSONParser
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework.exceptions import PermissionDenied

from .models import Document, DocumentChunk, Annotation, Folder, FolderShare, DocumentShare, ProcessingStatus, ChatMessage, AIConversation, WebClip, WebClipChunk
from .serializers import (
    DocumentSerializer,
    SearchResultSerializer,
    AnnotationSerializer,
    FolderSerializer,
    FolderShareSerializer,
    DocumentShareSerializer,
    ChatMessageSerializer,
    AIConversationSerializer,
    WebClipSerializer,
    ClipFromWebSerializer,
    ChatWithContentSerializer,
    first_error_message,
)
from .permissions import (
    DocumentPermission,
    AnnotationPermission,
    FolderPermission,
    effective_role_for_document,
    effective_role_for_folder,
    ShareRole,
)

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# Helpers - NO MORE INHERITED SHARES, everything is direct
# ---------------------------------------------------------------------------

def _shared_folder_ids_for(user) -> List[int]:
    """Get IDs of folders directly shared with user"""
    return list(FolderShare.objects.filter(user=user).values_list("folder_id", flat=True))


def _shared_document_ids_for(user) -> List[int]:
    """Get IDs of documents directly shared with user"""
    return list(DocumentShare.objects.filter(user=user).values_list("document_id", flat=True))


def _get_all_descendant_folders(folder: Folder) -> List[Folder]:
    """Get all descendant folders recursively"""
    descendants = []
    children = Folder.objects.filter(parent=folder)
    for child in children:
        descendants.append(child)
        descendants.extend(_get_all_descendant_folders(child))
    return descendants


def _get_all_descendant_documents(folder: Folder) -> List[Document]:
    """Get all documents in folder and all descendant folders"""
    all_folders = [folder] + _get_all_descendant_folders(folder)
    return list(Document.objects.filter(folder__in=all_folders))


def _get_ancestor_folders(folder: Folder) -> List[Folder]:
    """Get all ancestor folders by traversing the parent chain"""
    ancestors = []
    current = folder.parent
    while current:
        ancestors.append(current)
        current = current.parent
    return ancestors


def _share_folder_hierarchy(folder: Folder, user, role: str, can_reshare: bool, created_by):
    """
    Automatically create FolderShare records for the given folder and all its ancestors.
    This ensures that when a document is shared, the user can see the folder hierarchy.
    """
    folders_to_share = [folder] + _get_ancestor_folders(folder)

    for f in folders_to_share:
        # Use get_or_create to avoid duplicate shares
        FolderShare.objects.get_or_create(
            folder=f,
            user=user,
            defaults={
                'role': role,
                'can_reshare': can_reshare,
                'created_by': created_by
            }
        )


def _should_unshare_folder(folder: Folder, user):
    """
    Check if a folder should remain shared with a user.
    Returns False if there are any documents or subfolders still shared with the user.
    """
    # Check if any documents in this folder are shared with the user
    has_shared_docs = DocumentShare.objects.filter(
        document__folder=folder,
        user=user
    ).exists()

    if has_shared_docs:
        return False

    # Check if any subfolders or their descendants are shared
    descendants = _get_all_descendant_folders(folder)
    for desc in descendants:
        if FolderShare.objects.filter(folder=desc, user=user).exists():
            return False
        if DocumentShare.objects.filter(document__folder=desc, user=user).exists():
            return False

    return True


# ---------------------------------------------------------------------------
# ViewSets
# ---------------------------------------------------------------------------

class DocumentViewSet(viewsets.ModelViewSet):
    serializer_class = DocumentSerializer
    permission_classes = [permissions.IsAuthenticated, DocumentPermission]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def get_queryset(self):
        u = self.request.user
        view_mode = self.request.query_params.get("view", "home")

        # Owned
        owned = Q(owner=u)

        # Direct shares only (no more inheritance)
        direct_ids = _shared_document_ids_for(u)
        direct_shared = Q(id__in=direct_ids)

        # For detail actions (including custom actions), allow owned OR shared
        if getattr(self, "action", None) in {
            "retrieve", "update", "partial_update", "destroy",
            "annotations", "processing_status", "retry_processing",
            "cancel_processing", "export", "citation"
        }:
            qs = (
                Document.objects.select_related("owner", "folder")
                .filter(owned | direct_shared)
                .distinct()
            )
            return qs

        # LIST: Filter based on view mode
        if view_mode == "shared-with-me":
            # Only show shared items (exclude owned)
            qs = (
                Document.objects.select_related("owner", "folder")
                .filter(direct_shared)
                .exclude(owner=u)
                .distinct()
                .order_by("-created_at")
            )
        elif view_mode == "all":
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
        if self.action == 'list':
            qs = qs.filter(processing_status=ProcessingStatus.COMPLETED)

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

    def perform_create(self, serializer):
        document = serializer.save(owner=self.request.user)

        # Trigger async processing task
        from .tasks import process_document_task
        task = process_document_task.delay(document.id)
        document.celery_task_id = task.id
        document.save(update_fields=['celery_task_id'])

    def perform_update(self, serializer):
        """
        Check if moving document breaks share visibility.
        If so, require confirmation and unshare.
        """
        instance = self.get_object()

        # Only check if user is the owner
        if instance.owner_id != self.request.user.id:
            serializer.save()
            return

        old_folder_id = instance.folder_id
        new_folder_id = serializer.validated_data.get('folder')

        # Check if folder is actually changing
        if new_folder_id is None and old_folder_id is None:
            # Both None, no change
            serializer.save()
            return

        if new_folder_id and old_folder_id and new_folder_id.id == old_folder_id:
            # Same folder, no change
            serializer.save()
            return

        # Folder is changing - check if document has shares
        shares = DocumentShare.objects.filter(document=instance).select_related('user')

        if not shares.exists():
            # No shares, proceed normally
            serializer.save()
            return

        # Check if this move breaks share visibility
        should_unshare = self._should_unshare_on_move(old_folder_id, new_folder_id)

        if should_unshare:
            # Require explicit confirmation
            confirmed = self.request.query_params.get('confirm_unshare') == 'true'

            if not confirmed:
                # Return conflict status with information
                shared_users = [
                    {
                        'id': s.user.id,
                        'username': s.user.username,
                        'email': s.user.email
                    }
                    for s in shares
                ]
                raise PermissionDenied({
                    'requires_confirmation': True,
                    'share_count': len(shared_users),
                    'shared_users': shared_users,
                    'message': 'Moving this document will unshare it. Add ?confirm_unshare=true to proceed.'
                })

            # Confirmed - delete shares
            shares.delete()

        serializer.save()

    def _should_unshare_on_move(self, old_folder_id, new_folder_id):
        """
        Determine if moving from old_folder to new_folder breaks share visibility.

        Rules:
        1. Moving FROM a shared folder → Unshare (leaving shared context)
        2. Moving TO an unshared folder (from anywhere) → Unshare (becomes invisible)
        3. Moving TO root from shared folder → Unshare
        4. Moving within same context → Keep shares
        """
        # Check if old folder was shared
        old_folder_is_shared = False
        if old_folder_id:
            old_folder_is_shared = FolderShare.objects.filter(folder_id=old_folder_id).exists()

        # Check if new folder is shared (or root)
        new_folder_is_shared = False
        if new_folder_id:
            new_folder_is_shared = FolderShare.objects.filter(folder_id=new_folder_id.id).exists()

        # Rule 1: Moving FROM shared folder → unshare
        if old_folder_is_shared:
            return True

        # Rule 2: Moving TO unshared folder (and new folder exists) → unshare
        if new_folder_id and not new_folder_is_shared:
            return True

        # Otherwise, keep shares
        return False

    @action(detail=True, methods=['get'])
    def annotations(self, request, pk=None):
        document = self.get_object()
        role = effective_role_for_document(request.user, document)
        if not role:
            return Response({"detail": "Not permitted"}, status=status.HTTP_403_FORBIDDEN)

        anns = Annotation.objects.filter(document=document).order_by('page_index', 'created_at')
        serializer = AnnotationSerializer(anns, many=True, context={'request': request})
        return Response(serializer.data)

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

    @action(detail=True, methods=['post'])
    def retry_processing(self, request, pk=None):
        """Retry processing for a failed document."""
        document = self.get_object()

        # Only allow retry for failed documents
        if document.processing_status != ProcessingStatus.FAILED:
            return Response(
                {'detail': 'Can only retry failed documents'},
                status=status.HTTP_400_BAD_REQUEST
            )

        # Reset processing status
        document.processing_status = ProcessingStatus.PENDING
        document.processing_progress = 0
        document.processing_error = None
        document.save(update_fields=['processing_status', 'processing_progress', 'processing_error'])

        # Queue processing task
        from .tasks import process_document_task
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

        Request body:
        {
            "include_annotations": true,
            "annotation_filters": {
                "types": ["highlight", "note", "draw"],
                "include_own": true,
                "include_others": false
            },
            "note_render_mode": "popup",  // "popup" | "textbox" | "none"
            "include_selected_text_in_popup": true,
            "show_author_names": true,
            "watermark": {
                "enabled": true,
                "type": "text",
                "text": "DRAFT - {user.name} - {date}",
                "position": "diagonal",  // "diagonal" | "header" | "footer" | "corner"
                "opacity": 30,
                "color": "#888888",
                "font_size": 60
            }
        }
        """
        document = self.get_object()

        # Check permissions
        role = effective_role_for_document(request.user, document)
        if not role:
            return Response(
                {"detail": "Not permitted to export this document"},
                status=status.HTTP_403_FORBIDDEN
            )

        # Get export options from request
        options = request.data

        # Set defaults if not provided
        if 'include_annotations' not in options:
            options['include_annotations'] = True
        if 'annotation_filters' not in options:
            options['annotation_filters'] = {
                'types': ['highlight', 'note', 'draw'],
                'include_own': True,
                'include_others': False
            }
        if 'note_render_mode' not in options:
            options['note_render_mode'] = 'popup'
        if 'include_selected_text_in_popup' not in options:
            options['include_selected_text_in_popup'] = True
        if 'show_author_names' not in options:
            options['show_author_names'] = True

        # Trigger async export task
        from .tasks import export_pdf_with_annotations_task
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

        # Generate citation
        from .services.citation_generator import CitationGenerator
        generator = CitationGenerator(document)
        citation_text = generator.generate(style)

        return Response({
            'citation': citation_text,
            'style': style
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=["post"], parser_classes=[MultiPartParser, FormParser])
    def bulk_upload(self, request):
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

        MAX_FILES = 500
        if len(files) > MAX_FILES:
            return Response(
                {"detail": f"Too many files. Max allowed is {MAX_FILES}."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        for i, f in enumerate(files):
            if f.content_type != "application/pdf" and not str(f.name).lower().endswith(".pdf"):
                skipped.append({"name": f.name, "reason": "Not a PDF"})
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
                    parent = parent_obj

                with transaction.atomic():
                    doc = Document(owner=request.user, folder=parent, title=Path(filename).stem)
                    doc.file.save(filename, f)
                    doc.save()

                # Trigger processing
                from .tasks import process_document_task
                task = process_document_task.delay(doc.id)
                doc.celery_task_id = task.id
                doc.save(update_fields=['celery_task_id'])

                created.append({
                    "id": doc.id,
                    "title": doc.title,
                    "folder": parent.id if parent else None,
                })

            except Exception:
                logger.exception("bulk_upload: failed to save %r for user %s", f.name, request.user.id)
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
        from .embedding_utils import generate_embedding
        from .serializers import WebClipSearchResultSerializer

        query = request.data.get('query', '').strip()
        folder_id = request.data.get('folder_id')
        limit = request.data.get('limit', settings.MAX_SEARCH_RESULTS)
        include_web_clips = request.data.get('include_web_clips', True)

        if not query:
            return Response(
                {'detail': 'Query parameter is required'},
                status=status.HTTP_400_BAD_REQUEST
            )

        if not settings.ENABLE_EMBEDDINGS:
            return Response(
                {'detail': 'Semantic search is disabled'},
                status=status.HTTP_503_SERVICE_UNAVAILABLE
            )

        try:
            # Step 1: Generate embedding for the query
            query_embedding = generate_embedding(query)

            # Step 2: Search documents
            user = request.user
            owned = Q(document__owner=user)

            shared_folder_ids = _shared_folder_ids_for(user)
            shared_doc_ids = _shared_document_ids_for(user)

            in_shared_folder = Q(document__folder_id__in=shared_folder_ids) if shared_folder_ids else Q(pk__in=[])
            directly_shared = Q(document_id__in=shared_doc_ids) if shared_doc_ids else Q(pk__in=[])

            accessible_chunks = DocumentChunk.objects.filter(owned | in_shared_folder | directly_shared)

            # Filter by folder if specified
            if folder_id and folder_id != 'null':
                try:
                    folder_id = int(folder_id)
                    folder = Folder.objects.get(id=folder_id)
                    if folder.owner_id != user.id and folder_id not in shared_folder_ids:
                        return Response(
                            {'detail': 'You do not have access to this folder'},
                            status=status.HTTP_403_FORBIDDEN
                        )
                    accessible_chunks = accessible_chunks.filter(document__folder_id=folder_id)
                except (ValueError, Folder.DoesNotExist):
                    return Response(
                        {'detail': 'Invalid folder_id'},
                        status=status.HTTP_400_BAD_REQUEST
                    )

            # Search document chunks
            similar_doc_chunks = accessible_chunks.annotate(
                distance=CosineDistance('embedding', query_embedding)
            ).filter(
                document__has_embeddings=True
            ).order_by('distance').select_related('document')[:limit * 3]

            # Group document chunks by document
            doc_results = {}
            for chunk in similar_doc_chunks:
                doc_id = chunk.document_id
                similarity = 1 - chunk.distance

                if doc_id not in doc_results:
                    doc_results[doc_id] = {
                        'document': chunk.document,
                        'max_similarity': similarity,
                        'matching_chunks': [],
                        'best_page': chunk.page_number,
                        'type': 'document'
                    }
                else:
                    doc_results[doc_id]['max_similarity'] = max(
                        doc_results[doc_id]['max_similarity'],
                        similarity
                    )

                if len(doc_results[doc_id]['matching_chunks']) < 2:
                    chunk_text = chunk.text[:300] + '...' if len(chunk.text) > 300 else chunk.text
                    doc_results[doc_id]['matching_chunks'].append({
                        'text': chunk_text,
                        'page_number': chunk.page_number
                    })

            # Step 3: Search web clips (if enabled)
            web_clip_results = {}
            if include_web_clips:
                accessible_web_clip_chunks = WebClipChunk.objects.filter(web_clip__owner=user)

                similar_web_clip_chunks = accessible_web_clip_chunks.annotate(
                    distance=CosineDistance('embedding', query_embedding)
                ).filter(
                    web_clip__has_embeddings=True
                ).order_by('distance').select_related('web_clip')[:limit * 3]

                for chunk in similar_web_clip_chunks:
                    web_clip_id = chunk.web_clip_id
                    similarity = 1 - chunk.distance

                    if web_clip_id not in web_clip_results:
                        web_clip_results[web_clip_id] = {
                            'web_clip': chunk.web_clip,
                            'max_similarity': similarity,
                            'matching_chunks': [],
                            'type': 'web_clip'
                        }
                    else:
                        web_clip_results[web_clip_id]['max_similarity'] = max(
                            web_clip_results[web_clip_id]['max_similarity'],
                            similarity
                        )

                    if len(web_clip_results[web_clip_id]['matching_chunks']) < 2:
                        chunk_text = chunk.text[:300] + '...' if len(chunk.text) > 300 else chunk.text
                        web_clip_results[web_clip_id]['matching_chunks'].append({
                            'text': chunk_text
                        })

            # Step 4: Combine and sort all results
            all_results = list(doc_results.values()) + list(web_clip_results.values())
            sorted_results = sorted(
                all_results,
                key=lambda x: x['max_similarity'],
                reverse=True
            )[:limit]

            # Step 5: Serialize results
            documents = []
            web_clips = []

            for result in sorted_results:
                if result['type'] == 'document':
                    doc = result['document']
                    doc.similarity_score = result['max_similarity']
                    doc.matching_chunks = result['matching_chunks']
                    doc.best_page = result['best_page']
                    documents.append(doc)
                else:
                    web_clip = result['web_clip']
                    web_clips.append({
                        'web_clip': web_clip,
                        'similarity_score': result['max_similarity'],
                        'matching_chunks': result['matching_chunks']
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
                'count': len(sorted_results),
                'documents': doc_serializer.data,
                'web_clips': web_clip_serializer.data
            })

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
        from .models import WebClip, WebClipChunk

        input_serializer = ClipFromWebSerializer(data=request.data)
        if not input_serializer.is_valid():
            return Response(
                {'detail': first_error_message(input_serializer.errors), 'errors': input_serializer.errors},
                status=status.HTTP_400_BAD_REQUEST
            )
        data = input_serializer.validated_data
        url, title, content = data['url'], data['title'], data['content']

        try:
            # Check if this URL was already clipped by this user
            existing_clip = WebClip.objects.filter(owner=request.user, url=url).first()

            if existing_clip:
                # Update access tracking
                existing_clip.access_count += 1
                existing_clip.save(update_fields=['access_count', 'last_accessed'])

                logger.info(f"Returning existing web clip for {url}")
                from .serializers import WebClipSerializer
                serializer = WebClipSerializer(existing_clip, context={'request': request})
                return Response({
                    **serializer.data,
                    'message': 'This page was already clipped!',
                    'is_duplicate': True
                }, status=status.HTTP_200_OK)

            # Create new WebClip
            web_clip = WebClip.objects.create(
                owner=request.user,
                url=url,
                title=title,
                author=data['author'],
                domain=data['domain'],
                extracted_text=content
            )

            # Process content and generate embeddings
            try:
                if settings.ENABLE_EMBEDDINGS and content.strip():
                    from .embedding_utils import chunk_text, generate_embedding

                    # Split content into chunks and generate embeddings
                    chunks = chunk_text(content)
                    logger.info(f"Split web clip into {len(chunks)} chunks")

                    # Create chunks with embeddings
                    chunk_objects = []
                    for i, (chunk_text_str, token_count) in enumerate(chunks):
                        embedding = generate_embedding(chunk_text_str)
                        chunk_objects.append(
                            WebClipChunk(
                                web_clip=web_clip,
                                chunk_index=i,
                                text=chunk_text_str,
                                embedding=embedding,
                                token_count=token_count
                            )
                        )

                    # Bulk create chunks
                    WebClipChunk.objects.bulk_create(chunk_objects)
                    web_clip.has_embeddings = True

                    logger.info(f"Created {len(chunk_objects)} chunks with embeddings")

                # Generate AI summary
                if settings.OPENAI_API_KEY and content.strip():
                    from openai import OpenAI
                    client = OpenAI(api_key=settings.OPENAI_API_KEY)

                    try:
                        response = client.chat.completions.create(
                            model="gpt-4o-mini",
                            messages=[
                                {"role": "system", "content": "Summarize the following article in 2-3 sentences."},
                                {"role": "user", "content": content[:5000]}
                            ],
                            max_tokens=200
                        )
                        web_clip.summary = response.choices[0].message.content
                        logger.info("Generated AI summary for web clip")
                    except Exception as e:
                        logger.error(f"Failed to generate summary: {e}")

                web_clip.save(update_fields=['has_embeddings', 'summary'])

            except Exception as e:
                logger.error(f"Failed to process web clip content: {e}")
                # Don't fail the whole request if processing fails
                pass

            from .serializers import WebClipSerializer
            serializer = WebClipSerializer(web_clip, context={'request': request})
            return Response({
                **serializer.data,
                'message': 'Web clip saved successfully!',
                'is_duplicate': False
            }, status=status.HTTP_201_CREATED)

        except Exception:
            logger.exception("clip_from_web failed")
            return Response(
                {'detail': 'Failed to clip page. Please try again.'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )


class AnnotationViewSet(viewsets.ModelViewSet):
    serializer_class = AnnotationSerializer
    permission_classes = [permissions.IsAuthenticated, AnnotationPermission]

    def get_queryset(self):
        # Fetch all annotations for documents the user has access to
        # (instead of just the current user's annotations)
        user = self.request.user

        # Get document_id filter if provided
        document_id = self.request.query_params.get('document_id', None)

        if document_id:
            # Filter annotations for this specific document only if user has access
            try:
                document = Document.objects.get(id=document_id)
                # Check if user has access (owner or shared with them)
                is_owner = document.owner_id == user.id
                has_shared_access = effective_role_for_document(user, document) is not None

                if is_owner or has_shared_access:
                    # Return ALL annotations for this document (not just user's own)
                    queryset = Annotation.objects.filter(document_id=document_id)
                else:
                    # No access - return empty queryset
                    queryset = Annotation.objects.none()
            except Document.DoesNotExist:
                queryset = Annotation.objects.none()
        else:
            # No document_id filter - return annotations for all accessible documents
            # This includes: documents owned by user + documents shared with user
            from django.db.models import Q
            accessible_doc_ids = Document.objects.filter(
                Q(owner=user) |
                Q(shares__user=user) |
                Q(folder__shares__user=user)
            ).distinct().values_list('id', flat=True)

            queryset = Annotation.objects.filter(document_id__in=accessible_doc_ids)

        # Apply additional filters
        annotation_type = self.request.query_params.get('type', None)
        if annotation_type:
            queryset = queryset.filter(type=annotation_type)

        page_index = self.request.query_params.get('page_index', None)
        if page_index is not None:
            queryset = queryset.filter(page_index=int(page_index))

        return queryset.select_related('user').order_by('page_index', 'created_at')

    def perform_create(self, serializer):
        document = serializer.validated_data['document']
        role = effective_role_for_document(self.request.user, document)
        is_owner = document.owner_id == self.request.user.id
        is_commenter = (role == ShareRole.COMMENTER)
        if not (is_owner or is_commenter):
            raise PermissionDenied("You don't have permission to annotate this document")
        serializer.save(user=self.request.user)

    @action(detail=False, methods=['post'])
    def bulk_delete(self, request):
        ids = request.data.get('ids', [])
        if not ids:
            return Response({"error": "No annotation IDs provided"}, status=status.HTTP_400_BAD_REQUEST)

        deleted_count, _ = Annotation.objects.filter(
            id__in=ids, user=request.user
        ).delete()

        return Response({
            "deleted_count": deleted_count,
            "message": f"Successfully deleted {deleted_count} annotation(s)"
        })


class FolderViewSet(viewsets.ModelViewSet):
    serializer_class = FolderSerializer
    permission_classes = [permissions.IsAuthenticated, FolderPermission]

    def get_queryset(self):
        u = self.request.user
        view_mode = self.request.query_params.get("view", "home")

        # Owned folders
        owned = Q(owner=u)

        # Directly shared folders (no more inheritance)
        shared_ids = _shared_folder_ids_for(u)
        direct_shared = Q(id__in=shared_ids)

        # For detail actions, allow owned OR shared
        if self.action in ('retrieve', 'update', 'partial_update', 'destroy'):
            qs = (
                Folder.objects.select_related("owner", "parent")
                .filter(owned | direct_shared)
                .distinct()
            )
            return qs

        # LIST: Filter based on view mode
        if view_mode == "shared-with-me":
            # Only show shared folders (exclude owned)
            qs = (
                Folder.objects.select_related("owner", "parent")
                .filter(direct_shared)
                .exclude(owner=u)
                .distinct()
                .order_by("name")
            )
        else:
            # Default "home" view - only show owned items
            qs = (
                Folder.objects.select_related("owner", "parent")
                .filter(owned)
                .distinct()
                .order_by("name")
            )

        # Parent filtering
        parent = self.request.query_params.get("parent")
        if parent == "null":
            qs = qs.filter(parent__isnull=True)
        elif parent not in (None, ""):
            qs = qs.filter(parent_id=parent)
            
        return qs

    def perform_create(self, serializer):
        serializer.save(owner=self.request.user)


# ---------------------------------------------------------------------------
# Share CRUD with CASCADE logic
# ---------------------------------------------------------------------------

class FolderShareViewSet(viewsets.ModelViewSet):
    serializer_class = FolderShareSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        u = self.request.user

        # Support filtering by folder_id
        folder_id = self.request.query_params.get('folder')
        if folder_id:
            try:
                folder = Folder.objects.get(id=folder_id)
                # Check if user has any access to the folder
                is_owner = folder.owner_id == u.id
                has_shared_access = effective_role_for_folder(u, folder) is not None

                if is_owner or has_shared_access:
                    # User has access - show all shares for this folder
                    return (
                        FolderShare.objects
                        .select_related("folder", "user", "created_by")
                        .filter(folder_id=folder_id)
                        .order_by("-created_at")
                    )
            except Folder.DoesNotExist:
                pass

            # No access - return empty queryset
            return FolderShare.objects.none()

        # Without a specific folder_id, only show shares created by or owned by user
        return (
            FolderShare.objects
            .select_related("folder", "user", "created_by")
            .filter(Q(created_by=u) | Q(folder__owner=u))
            .order_by("-created_at")
        )

    @transaction.atomic
    def perform_create(self, serializer):
        """
        When sharing a folder, CASCADE create shares for all children
        """
        folder = serializer.validated_data["folder"]
        if folder.owner_id != self.request.user.id:
            raise PermissionDenied("Only the owner can share a folder.")
        
        target_user = serializer.validated_data["user"]
        role = serializer.validated_data["role"]
        can_reshare = serializer.validated_data.get("can_reshare", False)
        
        # Create the folder share
        folder_share = serializer.save(created_by=self.request.user)
        
        # CASCADE: Create shares for all child folders
        child_folders = _get_all_descendant_folders(folder)
        for child_folder in child_folders:
            FolderShare.objects.get_or_create(
                folder=child_folder,
                user=target_user,
                defaults={
                    'role': role,
                    'can_reshare': can_reshare,
                    'created_by': self.request.user,
                }
            )
        
        # CASCADE: Create shares for all documents in folder tree
        documents = _get_all_descendant_documents(folder)
        for doc in documents:
            DocumentShare.objects.get_or_create(
                document=doc,
                user=target_user,
                defaults={
                    'role': role,
                    'can_reshare': can_reshare,
                    'created_by': self.request.user,
                }
            )
        
        return folder_share

    @transaction.atomic
    def perform_destroy(self, instance):
        """
        When deleting a folder share, CASCADE delete shares for all children
        """
        folder = instance.folder
        target_user = instance.user

        # Delete the folder share itself
        instance.delete()

        # CASCADE: Delete shares for all child folders
        child_folders = _get_all_descendant_folders(folder)
        FolderShare.objects.filter(
            folder__in=child_folders,
            user=target_user
        ).delete()

        # CASCADE: Delete shares for all documents in folder tree
        documents = _get_all_descendant_documents(folder)
        DocumentShare.objects.filter(
            document__in=documents,
            user=target_user
        ).delete()

    @action(detail=False, methods=['delete'], url_path='folder/(?P<folder_id>[^/.]+)/remove-my-access')
    @transaction.atomic
    def remove_my_access(self, request, folder_id=None):
        """
        Recipient-initiated removal:
        - Delete my share on the folder
        - Cascade delete my shares on all descendant folders
        - Cascade delete my shares on all documents under that tree
        """
        try:
            folder = Folder.objects.get(id=folder_id)
        except Folder.DoesNotExist:
            return Response({"detail": "Folder not found"}, status=status.HTTP_404_NOT_FOUND)

        # Ensure the user actually has access to this folder
        try:
            share = FolderShare.objects.get(folder=folder, user=request.user)
        except FolderShare.DoesNotExist:
            return Response({"detail": "You don't have access to this folder"}, status=status.HTTP_404_NOT_FOUND)

        # Delete the direct share
        share.delete()

        # Cascade: remove current user's shares from all descendants + docs
        child_folders = _get_all_descendant_folders(folder)
        if child_folders:
            FolderShare.objects.filter(folder__in=child_folders, user=request.user).delete()

        documents = _get_all_descendant_documents(folder)
        if documents:
            DocumentShare.objects.filter(document__in=documents, user=request.user).delete()

        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=False, methods=['get'], url_path='folder/(?P<folder_id>[^/.]+)/all-shares')
    def all_shares(self, request, folder_id=None):
        """
        Get ALL shares in the folder tree (folder + all children)
        GET /api/v1/library/folder-shares/folder/{folder_id}/all-shares/
        """
        try:
            folder = Folder.objects.get(id=folder_id)
        except Folder.DoesNotExist:
            return Response(
                {"detail": "Folder not found"},
                status=status.HTTP_404_NOT_FOUND
            )
        
        # Check permission
        if folder.owner_id != request.user.id:
            return Response(
                {"detail": "Only owner can view shares"},
                status=status.HTTP_403_FORBIDDEN
            )
        
        # Get all descendant folders and documents
        all_folders = [folder] + _get_all_descendant_folders(folder)
        all_documents = _get_all_descendant_documents(folder)
        
        # Get all shares for these items
        folder_shares = FolderShare.objects.filter(
            folder__in=all_folders
        ).select_related('folder', 'user', 'created_by')
        
        document_shares = DocumentShare.objects.filter(
            document__in=all_documents
        ).select_related('document', 'user', 'created_by')
        
        # Serialize
        folder_share_data = FolderShareSerializer(
            folder_shares, many=True, context={'request': request}
        ).data
        
        document_share_data = DocumentShareSerializer(
            document_shares, many=True, context={'request': request}
        ).data
        
        return Response({
            'folder_shares': folder_share_data,
            'document_shares': document_share_data,
            'total_folder_shares': len(folder_share_data),
            'total_document_shares': len(document_share_data),
        })


class DocumentShareViewSet(viewsets.ModelViewSet):
    serializer_class = DocumentShareSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        u = self.request.user

        # Support filtering by document_id
        document_id = self.request.query_params.get('document')
        if document_id:
            try:
                document = Document.objects.get(id=document_id)
                # Check if user has any access to the document
                is_owner = document.owner_id == u.id
                has_shared_access = effective_role_for_document(u, document) is not None

                if is_owner or has_shared_access:
                    # User has access - show all shares for this document
                    return (
                        DocumentShare.objects
                        .select_related("document", "user", "created_by")
                        .filter(document_id=document_id)
                        .order_by("-created_at")
                    )
            except Document.DoesNotExist:
                pass

            # No access - return empty queryset
            return DocumentShare.objects.none()

        # Without a specific document_id, only show shares created by or owned by user
        return (
            DocumentShare.objects
            .select_related("document", "user", "created_by")
            .filter(Q(created_by=u) | Q(document__owner=u))
            .order_by("-created_at")
        )

    def perform_create(self, serializer):
        doc = serializer.validated_data["document"]
        if doc.owner_id != self.request.user.id:
            raise PermissionDenied("Only the owner can share a document.")

        # Save the document share
        share = serializer.save(created_by=self.request.user)

        # If the document is in a folder, automatically share the folder hierarchy
        if doc.folder:
            _share_folder_hierarchy(
                folder=doc.folder,
                user=share.user,
                role=share.role,
                can_reshare=share.can_reshare,
                created_by=self.request.user
            )

    def perform_destroy(self, instance):
        """
        When deleting a document share, check if the folder should still be shared.
        If no other documents in the folder hierarchy are shared with the user, remove the folder shares.
        """
        document = instance.document
        user = instance.user

        # Delete the document share
        instance.delete()

        # If the document was in a folder, check if we should unshare the folder hierarchy
        if document.folder:
            folders_to_check = [document.folder] + _get_ancestor_folders(document.folder)

            # Check each folder from innermost to outermost
            for folder in folders_to_check:
                if _should_unshare_folder(folder, user):
                    # Remove the folder share
                    FolderShare.objects.filter(folder=folder, user=user).delete()

    @action(detail=False, methods=['delete'], url_path='document/(?P<document_id>[^/.]+)/remove-my-access')
    def remove_my_access(self, request, document_id=None):
        """
        Remove current user's access to a document (delete their own share record)
        DELETE /api/v1/library/document-shares/document/{document_id}/remove-my-access/
        """
        try:
            document = Document.objects.get(id=document_id)
        except Document.DoesNotExist:
            return Response(
                {"detail": "Document not found"},
                status=status.HTTP_404_NOT_FOUND
            )

        # Find the share for the current user
        try:
            share = DocumentShare.objects.get(document=document, user=request.user)
            # Delete the document share
            share.delete()

            # If the document was in a folder, check if we should unshare the folder hierarchy
            if document.folder:
                folders_to_check = [document.folder] + _get_ancestor_folders(document.folder)

                # Check each folder from innermost to outermost
                for folder in folders_to_check:
                    if _should_unshare_folder(folder, request.user):
                        # Remove the folder share
                        FolderShare.objects.filter(folder=folder, user=request.user).delete()

            return Response(status=status.HTTP_204_NO_CONTENT)
        except DocumentShare.DoesNotExist:
            return Response(
                {"detail": "You don't have access to this document"},
                status=status.HTTP_404_NOT_FOUND
            )


class SharedWithMeView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        u = request.user
        
        # Get directly shared folders
        shared_folder_ids = _shared_folder_ids_for(u)
        
        # Get directly shared documents
        shared_doc_ids = _shared_document_ids_for(u)
        
        # Folders
        folders = (
            Folder.objects
            .select_related("owner")
            .filter(id__in=shared_folder_ids)
            .exclude(owner=u)
            .order_by("-id")[:500]
        )
        
        # Documents
        documents = (
            Document.objects
            .select_related("owner", "folder")
            .filter(id__in=shared_doc_ids)
            .exclude(owner=u)
            .order_by("-id")[:500]
        )
        
        # Serialize with share metadata
        folder_data = []
        for folder in folders:
            share = FolderShare.objects.filter(
                folder=folder, user=u
            ).select_related('created_by').first()
            
            serialized = FolderSerializer(folder, context={"request": request}).data
            serialized['share_info'] = {
                'shared_by': share.created_by.username if share else None,
                'shared_by_email': share.created_by.email if share else None,
                'role': share.role if share else None,
                'shared_at': share.created_at.isoformat() if share else None,
            }
            folder_data.append(serialized)
        
        doc_data = []
        for doc in documents:
            share = DocumentShare.objects.filter(
                document=doc, user=u
            ).select_related('created_by').first()
            
            serialized = DocumentSerializer(doc, context={"request": request}).data
            serialized['share_info'] = {
                'shared_by': share.created_by.username if share else None,
                'shared_by_email': share.created_by.email if share else None,
                'role': share.role if share else None,
                'shared_at': share.created_at.isoformat() if share else None,
                'message': None,
            }
            doc_data.append(serialized)
        
        return Response({
            "folders": folder_data,
            "documents": doc_data
        })


class SharedByMeView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        u = request.user

        fshares = (
            FolderShare.objects.select_related("folder", "user")
            .filter(created_by=u).order_by("-created_at")
        )
        dshares = (
            DocumentShare.objects.select_related("document", "user")
            .filter(created_by=u).order_by("-created_at")
        )

        fser = FolderShareSerializer(fshares, many=True, context={"request": request})
        dser = DocumentShareSerializer(dshares, many=True, context={"request": request})
        return Response({"folder_shares": fser.data, "document_shares": dser.data})


class ChatMessageViewSet(viewsets.ModelViewSet):
    """
    ViewSet for managing chat messages on documents.
    Supports CRUD operations and AI-powered question answering.
    """
    serializer_class = ChatMessageSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        """
        Return chat messages for documents the user has access to.
        Ordered by creation time (oldest first for natural chat flow).
        """
        user = self.request.user
        document_id = self.request.query_params.get('document')

        # Get documents user has access to
        owned = Q(document__owner=user)
        shared_doc_ids = _shared_document_ids_for(user)
        shared = Q(document__id__in=shared_doc_ids)

        qs = ChatMessage.objects.select_related('user', 'document').filter(owned | shared)

        # Filter by document if specified
        if document_id:
            qs = qs.filter(document_id=document_id)

        # Support filtering messages created after a timestamp (for polling)
        since = self.request.query_params.get('since')
        if since:
            qs = qs.filter(created_at__gt=since)

        return qs.order_by('created_at')

    def perform_create(self, serializer):
        """
        Save a new chat message with the current user as the sender.
        """
        serializer.save(user=self.request.user)

    def perform_destroy(self, instance):
        """
        Only allow users to delete their own messages.
        Document owners can delete any message on their documents.
        """
        user = self.request.user
        document = instance.document

        # Allow if message author or document owner
        if instance.user_id == user.id or document.owner_id == user.id:
            instance.delete()
        else:
            raise PermissionDenied("You can only delete your own messages or messages on your documents")

    @action(detail=False, methods=['post'], url_path='ask_ai')
    def ask_ai(self, request):
        """
        Ask AI a question about a document using RAG (Retrieval Augmented Generation).

        Expects:
            - document_id: ID of the document to query
            - query: The question to ask
            - include_history: Whether to include recent chat history for context (default: True)

        Returns:
            ChatMessage object with AI response
        """
        from openai import OpenAI
        from .embedding_utils import generate_embedding

        document_id = request.data.get('document_id')
        query = request.data.get('query', '').strip()
        include_history = request.data.get('include_history', True)

        if not document_id:
            return Response(
                {'error': 'document_id is required'},
                status=status.HTTP_400_BAD_REQUEST
            )

        if not query:
            return Response(
                {'error': 'query is required'},
                status=status.HTTP_400_BAD_REQUEST
            )

        # Check user has access to document
        try:
            document = Document.objects.get(id=document_id)
            role = effective_role_for_document(request.user, document)
            if not role and document.owner_id != request.user.id:
                raise PermissionDenied("You don't have access to this document")
        except Document.DoesNotExist:
            return Response(
                {'error': 'Document not found'},
                status=status.HTTP_404_NOT_FOUND
            )

        # Step 1: Generate query embedding
        try:
            query_embedding = generate_embedding(query)
        except Exception:
            logger.exception("ask_ai: failed to embed query for document %s", document_id)
            return Response(
                {'error': 'Failed to process your question. Please try again.'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

        # Step 2: Search for relevant chunks using existing embeddings
        try:
            relevant_chunks = (
                DocumentChunk.objects
                .filter(document_id=document_id)
                .annotate(
                    similarity=1 - CosineDistance('embedding', query_embedding)
                )
                .order_by('-similarity')
                [:5]  # Top 5 most relevant chunks
            )

            if not relevant_chunks:
                return Response(
                    {'error': 'Document has no embeddings. Please wait for processing to complete.'},
                    status=status.HTTP_400_BAD_REQUEST
                )

        except Exception:
            logger.exception("ask_ai: chunk search failed for document %s", document_id)
            return Response(
                {'error': 'Failed to search the document. Please try again.'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

        # Step 3: Build context from chunks
        context_parts = []
        page_references = set()
        for chunk in relevant_chunks:
            page_num = chunk.page_number + 1  # Convert to 1-based
            context_parts.append(f"[Page {page_num}]: {chunk.text}")
            page_references.add(page_num)

        context = "\n\n".join(context_parts)

        # Step 4: Get recent chat history if requested
        chat_history = ""
        if include_history:
            recent_messages = (
                ChatMessage.objects
                .filter(document_id=document_id)
                .select_related('user')
                .order_by('-created_at')
                [:10]  # Last 10 messages
            )

            if recent_messages:
                history_parts = []
                for msg in reversed(list(recent_messages)):  # Reverse to get chronological order
                    sender = "AI" if msg.is_ai_response else msg.user.username
                    history_parts.append(f"{sender}: {msg.message}")
                chat_history = "\n".join(history_parts)

        # Step 5: Get technical terms for terminology accuracy
        technical_terms_section = ""
        if document.technical_terms:
            if "all" in document.technical_terms:
                terms = document.technical_terms["all"][:30]  # Top 30 terms
            else:
                # Legacy format - flatten
                terms = []
                for page_terms in document.technical_terms.values():
                    terms.extend(page_terms)
                terms = list(set(terms))[:30]
            
            if terms:
                technical_terms_section = f"\nKey terminology from this document: {', '.join(terms)}\nPlease use these exact terms when they appear in the document (e.g., use 'SLIDESPEECH' not 'slide speech').\n"

        # Step 6: Build prompt for GPT
        system_prompt = f"""You are an AI assistant helping users understand a research document.

Document: "{document.title}"
{f"Author: {document.author}" if document.author else ""}
{f"Year: {document.publication_year}" if document.publication_year else ""}
{technical_terms_section}
Your role is to answer questions based on the provided excerpts from this document.

Guidelines:
- Answer based ONLY on the information in the provided excerpts
- Cite page numbers when referencing specific information (e.g., "According to page 5...")
- If the answer cannot be found in the excerpts, say so clearly
- Be concise but thorough
- Use a helpful, academic tone
- Use the exact terminology from the document (don't paraphrase technical terms)"""

        user_prompt = f"""Relevant excerpts from the document:

{context}

{f"Recent conversation:\n{chat_history}\n" if chat_history else ""}
Current question: {query}

Please provide a helpful answer based on the excerpts above."""

        # Step 6: Call OpenAI API
        try:
            client = OpenAI(api_key=settings.OPENAI_API_KEY)

            response = client.chat.completions.create(
                model="gpt-4o-mini",  # Cost-effective model
                messages=[
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt}
                ],
                temperature=0.7,
                max_tokens=500
            )

            ai_message = response.choices[0].message.content
            token_usage = response.usage.total_tokens

        except Exception:
            logger.exception("ask_ai: LLM call failed for document %s", document_id)
            return Response(
                {'error': 'Failed to get an AI response. Please try again.'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

        # Step 7: Save user's question as a chat message (for AI conversation history)
        user_message = ChatMessage.objects.create(
            document=document,
            user=request.user,
            message=query,
            is_ai_response=False
        )

        # Step 8: Save AI response as ChatMessage
        ai_chat_message = ChatMessage.objects.create(
            document=document,
            user=None,  # AI messages have no user
            message=ai_message,
            is_ai_response=True,
            ai_model="gpt-4o-mini",
            token_count=token_usage
        )

        # Step 9: Return both messages (question + answer)
        serializer = self.get_serializer(ai_chat_message)
        user_serializer = self.get_serializer(user_message)
        return Response({
            'user_message': user_serializer.data,
            'ai_response': serializer.data
        }, status=status.HTTP_201_CREATED)


class AIConversationViewSet(viewsets.ModelViewSet):
    """
    ViewSet for managing user-private AI Q&A conversations.
    Each user can only see and manage their own AI conversations.
    """
    serializer_class = AIConversationSerializer
    permission_classes = [permissions.IsAuthenticated]
    http_method_names = ['get', 'post', 'delete', 'head', 'options']  # No PUT/PATCH

    def get_queryset(self):
        """
        Return only the current user's AI conversations.
        Privacy: Users can only see their own AI Q&A history.
        """
        user = self.request.user
        document_id = self.request.query_params.get('document')

        # CRITICAL: Always filter by current user for privacy
        qs = AIConversation.objects.select_related('user', 'document').filter(user=user)

        # Filter by document if specified
        if document_id:
            # Verify user has access to this document
            try:
                document = Document.objects.get(id=document_id)
                role = effective_role_for_document(user, document)
                if not role and document.owner_id != user.id:
                    # User doesn't have access to this document
                    return AIConversation.objects.none()
            except Document.DoesNotExist:
                return AIConversation.objects.none()

            qs = qs.filter(document_id=document_id)

        return qs.order_by('-created_at')

    def perform_create(self, serializer):
        """
        This endpoint is not used for creating AI conversations.
        Use the ask_ai action instead.
        """
        raise PermissionDenied("Use the ask_ai endpoint to create AI conversations")

    def perform_destroy(self, instance):
        """
        Only allow users to delete their own AI conversations.
        """
        if instance.user_id != self.request.user.id:
            raise PermissionDenied("You can only delete your own AI conversations")
        instance.delete()

    @action(detail=False, methods=['post'], url_path='ask_ai')
    def ask_ai(self, request):
        """
        Ask AI a question about a document using RAG (Retrieval Augmented Generation).

        Privacy: Only includes the current user's previous AI conversations as context.
        Human chat messages are NEVER included in AI context.

        Expects:
            - document_id: ID of the document to query
            - query: The question to ask
            - include_history: Whether to include user's AI conversation history (default: True)
            - history_limit: Number of previous Q&A pairs to include (default: 5, max: 10)

        Returns:
            AIConversation object with question and answer
        """
        from openai import OpenAI
        from .embedding_utils import generate_embedding

        document_id = request.data.get('document_id')
        query = request.data.get('query', '').strip()
        include_history = request.data.get('include_history', True)
        history_limit = min(int(request.data.get('history_limit', 5)), 10)  # Max 10 for cost control

        if not document_id:
            return Response(
                {'error': 'document_id is required'},
                status=status.HTTP_400_BAD_REQUEST
            )

        if not query:
            return Response(
                {'error': 'query is required'},
                status=status.HTTP_400_BAD_REQUEST
            )

        # Check user has access to document
        try:
            document = Document.objects.get(id=document_id)
            role = effective_role_for_document(request.user, document)
            if not role and document.owner_id != request.user.id:
                raise PermissionDenied("You don't have access to this document")
        except Document.DoesNotExist:
            return Response(
                {'error': 'Document not found'},
                status=status.HTTP_404_NOT_FOUND
            )

        # Step 1: Generate query embedding
        try:
            query_embedding = generate_embedding(query)
        except Exception:
            logger.exception("ask_ai: failed to embed query for document %s", document_id)
            return Response(
                {'error': 'Failed to process your question. Please try again.'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

        # Step 2: Search for relevant chunks using existing embeddings
        try:
            relevant_chunks = (
                DocumentChunk.objects
                .filter(document_id=document_id)
                .annotate(
                    similarity=1 - CosineDistance('embedding', query_embedding)
                )
                .order_by('-similarity')
                [:5]  # Top 5 most relevant chunks
            )

            if not relevant_chunks:
                return Response(
                    {'error': 'Document has no embeddings. Please wait for processing to complete.'},
                    status=status.HTTP_400_BAD_REQUEST
                )

        except Exception:
            logger.exception("ask_ai: chunk search failed for document %s", document_id)
            return Response(
                {'error': 'Failed to search the document. Please try again.'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

        # Step 3: Build context from chunks
        context_parts = []
        page_references = set()
        for chunk in relevant_chunks:
            page_num = chunk.page_number + 1  # Convert to 1-based
            context_parts.append(f"[Page {page_num}]: {chunk.text}")
            page_references.add(page_num)

        context = "\n\n".join(context_parts)

        # Step 4: Get user's own AI conversation history (PRIVACY: only their own)
        conversation_history = ""
        if include_history:
            recent_conversations = (
                AIConversation.objects
                .filter(document_id=document_id, user=request.user)  # CRITICAL: Filter by user
                .order_by('-created_at')
                [:history_limit]
            )

            if recent_conversations:
                history_parts = []
                for conv in reversed(list(recent_conversations)):  # Reverse to get chronological order
                    history_parts.append(f"User: {conv.user_question}")
                    history_parts.append(f"AI: {conv.ai_response}")
                conversation_history = "\n".join(history_parts)

        # Step 5: Get technical terms for terminology accuracy
        technical_terms_section = ""
        if document.technical_terms:
            if "all" in document.technical_terms:
                terms = document.technical_terms["all"][:30]  # Top 30 terms
            else:
                # Legacy format - flatten
                terms = []
                for page_terms in document.technical_terms.values():
                    terms.extend(page_terms)
                terms = list(set(terms))[:30]
            
            if terms:
                technical_terms_section = f"\nKey terminology from this document: {', '.join(terms)}\nPlease use these exact terms when they appear in the document (e.g., use 'SLIDESPEECH' not 'slide speech').\n"

        # Step 6: Build prompt for GPT
        system_prompt = f"""You are an AI assistant helping users understand a research document.

Document: "{document.title}"
{f"Author: {document.author}" if document.author else ""}
{f"Year: {document.publication_year}" if document.publication_year else ""}
{technical_terms_section}
Your role is to answer questions based on the provided excerpts from this document.

Guidelines:
- Answer based ONLY on the information in the provided excerpts
- Cite page numbers when referencing specific information (e.g., "According to page 5...")
- If the answer cannot be found in the excerpts, say so clearly
- Be concise but thorough
- Use a helpful, academic tone
- Use the exact terminology from the document (don't paraphrase technical terms)"""

        user_prompt = f"""Relevant excerpts from the document:

{context}

{f"Previous conversation with this user:\n{conversation_history}\n" if conversation_history else ""}
Current question: {query}

Please provide a helpful answer based on the excerpts above."""

        # Step 6: Call OpenAI API
        try:
            client = OpenAI(api_key=settings.OPENAI_API_KEY)

            response = client.chat.completions.create(
                model="gpt-4o-mini",  # Cost-effective model
                messages=[
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt}
                ],
                temperature=0.7,
                max_tokens=500
            )

            ai_message = response.choices[0].message.content
            token_usage = response.usage.total_tokens

        except Exception:
            logger.exception("ask_ai: LLM call failed for document %s", document_id)
            return Response(
                {'error': 'Failed to get an AI response. Please try again.'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

        # Step 7: Save as AIConversation (single record with Q&A pair)
        ai_conversation = AIConversation.objects.create(
            document=document,
            user=request.user,
            user_question=query,
            ai_response=ai_message,
            ai_model="gpt-4o-mini",
            token_count=token_usage
        )

        # Step 8: Return the conversation
        serializer = self.get_serializer(ai_conversation)
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=['post'], url_path='chat_with_content')
    def chat_with_content(self, request):
        """
        Chat with webpage content (for browser extension).
        Creates/retrieves WebClip and saves conversation history.

        Request body:
        {
            "url": "https://example.com/article",
            "title": "Article Title",
            "content": "Text content to analyze",
            "query": "Question to ask",
            "metadata": {"author": "...", "domain": "...", "description": "..."},
            "include_library": true (optional, default true)
        }

        Returns:
        {
            "ai_response": "AI answer",
            "web_clip_id": 123,
            "conversation_id": 456,
            "related_documents": [...],
            "is_new_clip": true/false
        }
        """
        from openai import OpenAI
        from .embedding_utils import generate_embedding, chunk_text

        # Extract parameters
        input_serializer = ChatWithContentSerializer(data=request.data)
        if not input_serializer.is_valid():
            return Response(
                {'error': first_error_message(input_serializer.errors), 'errors': input_serializer.errors},
                status=status.HTTP_400_BAD_REQUEST
            )
        data = input_serializer.validated_data
        url, title, content, query = data['url'], data['title'], data['content'], data['query']
        include_library = data['include_library']

        try:
            # Step 1: Create or retrieve WebClip (duplicate detection)
            web_clip, is_new = WebClip.objects.get_or_create(
                owner=request.user,
                url=url,
                defaults={
                    'title': title,
                    'author': data['author'],
                    'domain': data['domain'],
                    'extracted_text': content
                }
            )

            if is_new:
                # Process new web clip: generate embeddings and summary
                try:
                    if settings.ENABLE_EMBEDDINGS:
                        chunks = chunk_text(content)
                        chunk_objects = []
                        for i, (chunk_text_str, token_count) in enumerate(chunks):
                            embedding = generate_embedding(chunk_text_str)
                            chunk_objects.append(
                                WebClipChunk(
                                    web_clip=web_clip,
                                    chunk_index=i,
                                    text=chunk_text_str,
                                    embedding=embedding,
                                    token_count=token_count
                                )
                            )
                        WebClipChunk.objects.bulk_create(chunk_objects)
                        web_clip.has_embeddings = True
                        logger.info(f"Created {len(chunk_objects)} chunks for new web clip")

                    # Generate summary
                    if settings.OPENAI_API_KEY:
                        client = OpenAI(api_key=settings.OPENAI_API_KEY)
                        summary_response = client.chat.completions.create(
                            model="gpt-4o-mini",
                            messages=[
                                {"role": "system", "content": "Summarize the following article in 2-3 sentences."},
                                {"role": "user", "content": content[:5000]}
                            ],
                            max_tokens=200
                        )
                        web_clip.summary = summary_response.choices[0].message.content

                    web_clip.save(update_fields=['has_embeddings', 'summary'])

                except Exception as e:
                    logger.error(f"Failed to process new web clip: {e}")
            else:
                # Update access tracking
                web_clip.access_count += 1
                web_clip.save(update_fields=['access_count', 'last_accessed'])

            # Step 2: Search library for related content
            related_documents = []
            if include_library and settings.ENABLE_EMBEDDINGS:
                try:
                    query_embedding = generate_embedding(query)

                    # Search documents
                    owned = Q(document__owner=request.user)
                    shared_doc_ids = _shared_document_ids_for(request.user)
                    directly_shared = Q(document_id__in=shared_doc_ids) if shared_doc_ids else Q(pk__in=[])

                    similar_chunks = DocumentChunk.objects.filter(
                        owned | directly_shared
                    ).annotate(
                        distance=CosineDistance('embedding', query_embedding)
                    ).filter(
                        document__has_embeddings=True
                    ).order_by('distance').select_related('document')[:5]

                    seen_doc_ids = set()
                    for chunk in similar_chunks:
                        if chunk.document_id not in seen_doc_ids:
                            seen_doc_ids.add(chunk.document_id)
                            similarity = 1 - chunk.distance
                            related_documents.append({
                                'id': chunk.document.id,
                                'title': chunk.document.title,
                                'extracted_title': chunk.document.extracted_title,
                                'type': 'document',
                                'similarity_score': float(similarity),
                                'excerpt': chunk.text[:200]
                            })

                except Exception as e:
                    logger.warning(f"Library search failed: {e}")

            # Step 3: Build context and call OpenAI
            system_message = "You are a helpful research assistant. Answer the user's question based on the provided content."

            context_parts = [f"Content from {title} ({url}):\n{content[:5000]}"]

            if related_documents:
                context_parts.append("\n\nRelated documents from user's library:")
                for doc in related_documents:
                    context_parts.append(f"- {doc['title']}: {doc['excerpt']}")

            client = OpenAI(api_key=settings.OPENAI_API_KEY)
            response = client.chat.completions.create(
                model="gpt-4o-mini",
                messages=[
                    {"role": "system", "content": system_message},
                    {"role": "user", "content": f"{''.join(context_parts)}\n\nQuestion: {query}"}
                ],
                temperature=0.7,
                max_tokens=1000
            )

            ai_response = response.choices[0].message.content
            token_usage = response.usage.total_tokens

            # Step 4: Save conversation history with related documents
            conversation = AIConversation.objects.create(
                web_clip=web_clip,
                user=request.user,
                user_question=query,
                ai_response=ai_response,
                related_documents=related_documents,
                ai_model="gpt-4o-mini",
                token_count=token_usage
            )

            return Response({
                'ai_response': ai_response,
                'web_clip_id': web_clip.id,
                'conversation_id': conversation.id,
                'related_documents': related_documents,
                'is_new_clip': is_new
            })

        except Exception:
            logger.exception("chat_with_content failed")
            return Response(
                {'error': 'Chat failed. Please try again.'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )


# ---------------------------------------------------------------------------
# WebClip ViewSet
# ---------------------------------------------------------------------------

class WebClipViewSet(viewsets.ModelViewSet):
    """
    ViewSet for managing web clips from browser extension.
    Each user can only see and manage their own web clips.
    """
    serializer_class = WebClipSerializer
    permission_classes = [permissions.IsAuthenticated]
    http_method_names = ['get', 'delete', 'head', 'options']  # No POST/PUT/PATCH - use clip_from_web

    def get_queryset(self):
        """Return only the current user's web clips."""
        qs = WebClip.objects.filter(owner=self.request.user).order_by('-created_at')

        # Support filtering by URL
        url = self.request.query_params.get('url')
        if url:
            qs = qs.filter(url=url)

        return qs

    def perform_destroy(self, instance):
        """Only allow users to delete their own web clips."""
        if instance.owner_id != self.request.user.id:
            raise PermissionDenied("You can only delete your own web clips")
        instance.delete()

    @action(detail=True, methods=['get'], url_path='chat_history')
    def chat_history(self, request, pk=None):
        """
        Get AI chat history for a specific web clip.
        Returns all AI conversations associated with this web clip.
        """
        web_clip = self.get_object()

        # Get conversations for this web clip
        conversations = AIConversation.objects.filter(
            user=request.user,
            web_clip=web_clip
        ).order_by('-created_at')

        serializer = AIConversationSerializer(conversations, many=True, context={'request': request})
        return Response(serializer.data)


# ---------------------------------------------------------------------------
# Export Status View
# ---------------------------------------------------------------------------

class ExportStatusView(APIView):
    """Check the status of a PDF export task."""

    permission_classes = [permissions.IsAuthenticated]

    def get(self, request, task_id):
        """Get the status of an export task."""
        from celery.result import AsyncResult

        task = AsyncResult(task_id)

        if task.state == 'PENDING':
            response = {
                'task_id': task_id,
                'status': 'pending',
                'progress': 0,
                'current_step': 'Waiting to start...'
            }
        elif task.state == 'PROCESSING' or task.state == 'STARTED':
            response = {
                'task_id': task_id,
                'status': 'processing',
                'progress': 50,
                'current_step': 'Exporting PDF with annotations...'
            }
        elif task.state == 'SUCCESS':
            result = task.result
            # Exports are stored under exports/<user_id>/. Only that user may see the
            # result (and its download URL); everyone else gets a 404 for this task ID.
            if result and result.get('success') and not str(result.get('file_path', '')).startswith(
                f'exports/{request.user.id}/'
            ):
                return Response({'detail': 'Export not found.'}, status=status.HTTP_404_NOT_FOUND)
            if result and result.get('success'):
                response = {
                    'task_id': task_id,
                    'status': 'completed',
                    'progress': 100,
                    'download_url': result.get('download_url'),
                    'file_path': result.get('file_path'),
                    'file_size': result.get('file_size'),
                    'filename': result.get('filename'),
                    'expires_at': result.get('expires_at'),
                    'annotation_count': result.get('annotation_count')
                }
            else:
                response = {
                    'task_id': task_id,
                    'status': 'failed',
                    'error': result.get('error', 'Unknown error')
                }
        elif task.state == 'FAILURE':
            response = {
                'task_id': task_id,
                'status': 'failed',
                # task.info holds the raw exception; don't send it to the client.
                'error': 'Export failed'
            }
        else:
            response = {
                'task_id': task_id,
                'status': task.state.lower(),
                'progress': 0
            }

        return Response(response)


class DeleteExportView(APIView):
    """Delete an export file by task ID."""

    permission_classes = [permissions.IsAuthenticated]

    def delete(self, request, task_id):
        """Delete an export file from storage."""
        from celery.result import AsyncResult
        from django.core.files.storage import default_storage

        # Get task result
        task = AsyncResult(task_id)

        if not task.ready():
            return Response(
                {'error': 'Export still in progress'},
                status=status.HTTP_400_BAD_REQUEST
            )

        result = task.result
        if not result or not result.get('success'):
            return Response(
                {'error': 'Export not found or failed'},
                status=status.HTTP_404_NOT_FOUND
            )

        # Get file path from task result
        file_path = result.get('file_path')
        if not file_path:
            return Response(
                {'error': 'File path not found in export'},
                status=status.HTTP_404_NOT_FOUND
            )

        # Verify this export belongs to requesting user
        user_id = str(request.user.id)
        if not file_path.startswith(f'exports/{user_id}/'):
            return Response(
                {'error': 'Unauthorized'},
                status=status.HTTP_403_FORBIDDEN
            )

        # Delete the file
        try:
            if default_storage.exists(file_path):
                default_storage.delete(file_path)
                logger.info(f"User {user_id} deleted export: {file_path}")
                return Response({'success': True})
            else:
                return Response(
                    {'error': 'File not found in storage'},
                    status=status.HTTP_404_NOT_FOUND
                )
        except Exception as e:
            logger.error(f"Failed to delete export {file_path}: {e}")
            return Response(
                {'error': 'Failed to delete file'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )


class CancelExportView(APIView):
    """Cancel an in-progress export task."""

    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, task_id):
        """Cancel an export task and delete any partial files."""
        from celery.result import AsyncResult
        from django.core.files.storage import default_storage

        # Get task result
        task = AsyncResult(task_id)

        # Check if task is still running
        if task.state in ['PENDING', 'STARTED', 'PROCESSING']:
            # Revoke the task (terminate=True kills the worker process)
            task.revoke(terminate=True)
            logger.info(f"User {request.user.id} cancelled export task: {task_id}")

            # Try to delete any partial file that might have been created
            # The file path pattern is: exports/{user_id}/{filename}
            user_id = str(request.user.id)
            try:
                # List files in user's export directory
                user_exports_path = f'exports/{user_id}'
                if default_storage.exists(user_exports_path):
                    _, files = default_storage.listdir(user_exports_path)
                    # Delete files created in the last 5 minutes (likely from this task)
                    from django.utils import timezone
                    from datetime import timedelta
                    cutoff = timezone.now() - timedelta(minutes=5)

                    for filename in files:
                        file_path = f'{user_exports_path}/{filename}'
                        try:
                            modified_time = default_storage.get_modified_time(file_path)
                            if modified_time > cutoff:
                                default_storage.delete(file_path)
                                logger.info(f"Deleted partial export file: {file_path}")
                        except Exception as e:
                            logger.warning(f"Could not delete potential partial file {file_path}: {e}")
            except Exception as e:
                logger.warning(f"Could not clean up partial files for cancelled task {task_id}: {e}")

            return Response({
                'success': True,
                'message': 'Export cancelled'
            })
        elif task.state == 'SUCCESS':
            # Task already completed, try to delete the file
            result = task.result
            if result and result.get('success'):
                file_path = result.get('file_path')
                if file_path:
                    user_id = str(request.user.id)
                    if file_path.startswith(f'exports/{user_id}/'):
                        try:
                            if default_storage.exists(file_path):
                                default_storage.delete(file_path)
                                logger.info(f"Deleted completed export after cancellation: {file_path}")
                        except Exception as e:
                            logger.error(f"Failed to delete completed export {file_path}: {e}")

            return Response({
                'success': True,
                'message': 'Export was already completed, file deleted'
            })
        else:
            return Response({
                'success': True,
                'message': f'Task already in state: {task.state}'
            })


# ---------------------------------------------------------------------------
# Citation Generation for Web Pages (Browser Extension)
# ---------------------------------------------------------------------------

class GenerateWebCitationView(APIView):
    """Generate citations for web pages (browser extension support)."""

    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        """
        Generate a citation from webpage metadata.

        Request body:
        {
            "url": "https://example.com/article",
            "title": "Article Title",
            "author": "Author Name (optional)",
            "publication_date": "2024-01-15 (optional)",
            "access_date": "2024-12-04 (optional, defaults to today)",
            "style": "apa" | "mla" | "chicago" | "ieee" | "harvard" | "bibtex"
        }

        Returns:
        {
            "citation": "Formatted citation string",
            "style": "apa"
        }
        """
        from datetime import date
        from urllib.parse import urlparse

        url = request.data.get('url', '').strip()
        title = request.data.get('title', '').strip()
        author = request.data.get('author', '').strip()
        publication_date = request.data.get('publication_date', '')
        access_date = request.data.get('access_date', date.today().isoformat())
        style = request.data.get('style', 'apa').lower()

        if not url or not title:
            return Response(
                {'error': 'url and title are required'},
                status=status.HTTP_400_BAD_REQUEST
            )

        if style not in ['apa', 'mla', 'chicago', 'ieee', 'harvard', 'bibtex']:
            return Response(
                {'error': 'Invalid style. Must be one of: apa, mla, chicago, ieee, harvard, bibtex'},
                status=status.HTTP_400_BAD_REQUEST
            )

        try:
            # Extract domain from URL
            domain = urlparse(url).netloc

            # Generate citation based on style
            if style == 'apa':
                # APA: Author. (Year). Title. Site Name. URL
                parts = []
                if author:
                    parts.append(f"{author}.")
                if publication_date:
                    parts.append(f"({publication_date[:4]}).")
                parts.append(f"{title}.")
                parts.append(f"{domain}.")
                parts.append(url)
                citation = " ".join(parts)

            elif style == 'mla':
                # MLA: Author. "Title." Site Name, Date, URL.
                parts = []
                if author:
                    parts.append(f'{author}.')
                parts.append(f'"{title}."')
                parts.append(f'{domain},')
                if publication_date:
                    parts.append(f'{publication_date},')
                parts.append(f'{url}.')
                citation = " ".join(parts)

            elif style == 'chicago':
                # Chicago: Author. "Title." Site Name. Date. URL.
                parts = []
                if author:
                    parts.append(f'{author}.')
                parts.append(f'"{title}."')
                parts.append(f'{domain}.')
                if publication_date:
                    parts.append(f'{publication_date}.')
                parts.append(f'{url}.')
                citation = " ".join(parts)

            elif style == 'ieee':
                # IEEE: [#] Author, "Title," Site Name. URL (accessed: Date).
                parts = []
                if author:
                    parts.append(f'{author},')
                parts.append(f'"{title},"')
                parts.append(f'{domain}.')
                parts.append(f'{url} (accessed: {access_date}).')
                citation = " ".join(parts)

            elif style == 'harvard':
                # Harvard: Author (Year) 'Title', Site Name. Available at: URL (Accessed: Date).
                parts = []
                if author:
                    year = publication_date[:4] if publication_date else 'n.d.'
                    parts.append(f'{author} ({year})')
                parts.append(f"'{title}',")
                parts.append(f'{domain}.')
                parts.append(f'Available at: {url} (Accessed: {access_date}).')
                citation = " ".join(parts)

            elif style == 'bibtex':
                # BibTeX format
                cite_key = title.lower().replace(' ', '_')[:20]
                bibtex_parts = [
                    f"@online{{{cite_key},",
                    f"  title = {{{title}}},"
                ]
                if author:
                    bibtex_parts.append(f"  author = {{{author}}},")
                if publication_date:
                    bibtex_parts.append(f"  year = {{{publication_date[:4]}}},")
                bibtex_parts.extend([
                    f"  url = {{{url}}},",
                    f"  urldate = {{{access_date}}}",
                    "}"
                ])
                citation = "\n".join(bibtex_parts)

            return Response({
                'citation': citation,
                'style': style
            })

        except Exception:
            logger.exception("Web citation generation failed")
            return Response(
                {'error': 'Citation generation failed. Please try again.'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )


# ---------------------------------------------------------------------------
# Voice Query API - Domain-Aware Speech Recognition
# ---------------------------------------------------------------------------

class VoiceQueryView(APIView):
    """
    Transcribe voice queries with document context for improved accuracy.
    
    POST /api/v1/library/voice-query/
    
    Request (multipart/form-data):
        - audio: Audio file (webm, mp3, wav, m4a, ogg)
        - document_id: ID of the document being viewed
        - current_page: Current page number (1-indexed)
    
    Response:
        - transcript: Transcribed text
        - context_terms: Technical terms used for context
        - duration: Audio duration in seconds
    """
    parser_classes = [MultiPartParser, FormParser]
    permission_classes = [permissions.IsAuthenticated]
    
    def post(self, request):
        import io
        from .services.voice_service import (
            get_terms_for_page_range,
            build_whisper_prompt,
            trim_silence_vad,
            transcribe_audio
        )
        
        # Validate required fields
        audio = request.FILES.get('audio')
        document_id = request.data.get('document_id')
        current_page = request.data.get('current_page', 1)
        
        if not audio:
            return Response(
                {'error': 'Audio file is required'},
                status=status.HTTP_400_BAD_REQUEST
            )
        
        if not document_id:
            return Response(
                {'error': 'document_id is required'},
                status=status.HTTP_400_BAD_REQUEST
            )
        
        try:
            document_id = int(document_id)
            current_page = int(current_page)
        except (ValueError, TypeError):
            return Response(
                {'error': 'Invalid document_id or current_page'},
                status=status.HTTP_400_BAD_REQUEST
            )
        
        # Validate document access
        try:
            document = Document.objects.get(id=document_id)
        except Document.DoesNotExist:
            return Response(
                {'error': 'Document not found'},
                status=status.HTTP_404_NOT_FOUND
            )
        
        # Check permission
        if document.owner != request.user:
            role = effective_role_for_document(request.user, document)
            if not role:
                return Response(
                    {'error': 'Access denied'},
                    status=status.HTTP_403_FORBIDDEN
                )
        
        # Get cached technical terms for page range (current page ± 2)
        page_index = current_page - 1  # Convert to 0-indexed
        terms = get_terms_for_page_range(document_id, page_index, radius=2)
        
        # Build Whisper prompt with terms and document title
        # Prefer extracted_title (from PDF content) over title (from filename)
        doc_title = document.extracted_title or document.title
        prompt = build_whisper_prompt(terms, title=doc_title) if terms else None
        
        try:
            # Read audio bytes
            audio_bytes = audio.read()
            
            # Apply VAD to trim silence (optional optimization)
            try:
                trimmed_audio = trim_silence_vad(audio_bytes)
                logger.info(f"VAD trimmed audio from {len(audio_bytes)} to {len(trimmed_audio)} bytes")
            except Exception as vad_error:
                logger.warning(f"VAD failed, using original audio: {vad_error}")
                trimmed_audio = audio_bytes
            
            # Create file-like object for Whisper API
            audio_file = io.BytesIO(trimmed_audio)
            audio_file.name = audio.name or 'recording.webm'
            
            # Transcribe with OpenAI Whisper
            result = transcribe_audio(audio_file, prompt=prompt)
            
            return Response({
                'transcript': result['text'],
                'context_terms': terms,
                'duration': result.get('duration'),
                'language': result.get('language')
            })
            
        except Exception:
            logger.exception("Voice transcription failed")
            return Response(
                {'error': 'Transcription failed. Please try again.'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )
