from typing import List
from pathlib import Path

from django.db import transaction
from django.db.models import Q
from rest_framework import viewsets, permissions, status
from rest_framework.decorators import action
from rest_framework.parsers import MultiPartParser, FormParser, JSONParser
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework.exceptions import PermissionDenied

from .models import Document, Annotation, Folder, FolderShare, DocumentShare
from .serializers import (
    DocumentSerializer,
    AnnotationSerializer,
    FolderSerializer,
    FolderShareSerializer,
    DocumentShareSerializer,
)
from .permissions import (
    DocumentPermission,
    AnnotationPermission,
    FolderPermission,
    effective_role_for_document,
    effective_role_for_folder,
    ShareRole,
)


# ---------------------------------------------------------------------------
# Helpers to compute “shared with me” scopes
# ---------------------------------------------------------------------------

def _shared_folder_paths_for(user) -> List[str]:
    """
    Paths of folders directly shared with `user`.
    Normalized to always include trailing slash so prefix checks are safe.
    """
    rows = (
        FolderShare.objects.filter(user=user)
        .select_related("folder")
        .values_list("folder__path", flat=True)
    )
    out = []
    for p in rows:
        if not p:
            continue
        p = str(p)
        if not p.endswith("/"):
            p = p + "/"
        out.append(p)
    return out


def _shared_document_ids_for(user) -> List[int]:
    return list(
        DocumentShare.objects.filter(user=user).values_list("document_id", flat=True)
    )


# ---------------------------------------------------------------------------
# ViewSets
# ---------------------------------------------------------------------------

class DocumentViewSet(viewsets.ModelViewSet):
    """
    list:     GET    /api/v1/library/documents/?folder=<id|null> (also supports folder_id)
    create:   POST   (multipart) title, file, optional folder
    retrieve: GET    /api/v1/library/documents/:id/
    update:   PUT    /api/v1/library/documents/:id/
    partial:  PATCH  /api/v1/library/documents/:id/   (e.g. {"folder": 123} or {"folder": null})
    destroy:  DELETE /api/v1/library/documents/:id/
    """
    serializer_class = DocumentSerializer
    permission_classes = [permissions.IsAuthenticated, DocumentPermission]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def get_queryset(self):
        u = self.request.user
        view_mode = self.request.query_params.get("view", "home")  # NEW

        # Owned
        owned = Q(owner=u)

        # Direct shares
        direct_ids = _shared_document_ids_for(u)
        direct_shared = Q(id__in=direct_ids)

        # Shared via ancestor folders (inheritance)
        paths = _shared_folder_paths_for(u)
        subtree_q = Q()
        if paths:
            pq = Q()
            for p in paths:
                pq |= Q(folder__path__startswith=p) | Q(folder__path__startswith=p.rstrip("/"))
            subtree_q = pq

        # NEW: Filter based on view mode
        if view_mode == "shared-with-me":
            # Only show shared items (exclude owned)
            qs = (
                Document.objects.select_related("owner", "folder")
                .filter(direct_shared | subtree_q)
                .exclude(owner=u)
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

        # For detail actions, skip folder filter
        if getattr(self, "action", None) in {"retrieve", "update", "partial_update", "destroy"}:
            # For detail views, allow owned OR shared
            qs = (
                Document.objects.select_related("owner", "folder")
                .filter(owned | direct_shared | subtree_q)
                .distinct()
            )
            return qs
        
        # LIST: accept ?folder= or ?folder_id=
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
        serializer.save(owner=self.request.user)

    @action(detail=True, methods=['get'])
    def annotations(self, request, pk=None):
        """
        Return ALL annotations for the document (viewer+).
        Write/delete rights are enforced by AnnotationPermission.
        """
        document = self.get_object()
        role = effective_role_for_document(request.user, document)
        if not role:
            return Response({"detail": "Not permitted"}, status=status.HTTP_403_FORBIDDEN)

        anns = Annotation.objects.filter(document=document).order_by('page_index', 'created_at')
        serializer = AnnotationSerializer(anns, many=True, context={'request': request})
        return Response(serializer.data)

    @action(detail=False, methods=["post"], parser_classes=[MultiPartParser, FormParser])
    def bulk_upload(self, request):
        files = request.FILES.getlist("files")
        paths = request.data.getlist("paths")  # same length as files (from webkitdirectory)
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
            # Require editor role on chosen root (owner OK too)
            role = effective_role_for_folder(request.user, root_folder)
            is_owner = (root_folder.owner_id == request.user.id)
            is_editor = (role == ShareRole.EDITOR)
            if not (is_owner or is_editor):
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

                # Build/find nested folders (new ones are created under the current user)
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

                created.append({
                    "id": doc.id,
                    "title": doc.title,
                    "folder": parent.id if parent else None,
                })

            except Exception as e:
                skipped.append({"name": f.name, "reason": str(e)})

        if not created and skipped:
            return Response(
                {"detail": "No valid PDFs were uploaded.", "skipped": skipped},
                status=status.HTTP_400_BAD_REQUEST,
            )

        return Response(
            {"created": created, "skipped": skipped, "count": len(created)},
            status=status.HTTP_201_CREATED,
        )



class AnnotationViewSet(viewsets.ModelViewSet):
    serializer_class = AnnotationSerializer
    permission_classes = [permissions.IsAuthenticated, AnnotationPermission]

    def get_queryset(self):
        # Your UI doesn’t list global annotations; leave this as "my annotations" for now
        queryset = Annotation.objects.filter(user=self.request.user)

        document_id = self.request.query_params.get('document_id', None)
        if document_id:
            queryset = queryset.filter(document_id=document_id)

        annotation_type = self.request.query_params.get('type', None)
        if annotation_type:
            queryset = queryset.filter(type=annotation_type)

        page_index = self.request.query_params.get('page_index', None)
        if page_index is not None:
            queryset = queryset.filter(page_index=int(page_index))

        return queryset.order_by('page_index', 'created_at')

    def perform_create(self, serializer):
        document = serializer.validated_data['document']
        role = effective_role_for_document(self.request.user, document)
        is_owner = document.owner_id == self.request.user.id
        is_commenter = role in (ShareRole.COMMENTER, ShareRole.EDITOR)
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

        # Directly shared folders
        shared_ids = FolderShare.objects.filter(user=u).values_list("folder_id", flat=True)
        direct_shared = Q(id__in=shared_ids)

        # Descendants of shared folders (for navigation within shared folders)
        paths = _shared_folder_paths_for(u)
        subtree_q = Q()
        if paths:
            pq = Q()
            for p in paths:
                pq |= Q(path__startswith=p) | Q(path__startswith=p.rstrip("/"))
            subtree_q = pq

        # IMPORTANT FIX: For detail actions (retrieve, update, delete), 
        # allow access to ANY folder user can see (owned OR shared)
        # This is needed for breadcrumb navigation in shared folders
        if self.action in ('retrieve', 'update', 'partial_update', 'destroy'):
            print(f"[FolderViewSet] Detail action {self.action}, allowing owned+shared access")
            qs = (
                Folder.objects.select_related("owner", "parent")
                .filter(owned | direct_shared | subtree_q)
                .distinct()
            )
            return qs

        # For LIST action, filter based on view mode
        print(f"[FolderViewSet] List action with view_mode={view_mode}")
        
        if view_mode == "shared-with-me":
            # Only show shared folders (exclude owned)
            qs = (
                Folder.objects.select_related("owner", "parent")
                .filter(direct_shared | subtree_q)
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

        # Parent filtering for listing children of a specific folder
        parent = self.request.query_params.get("parent")
        if parent == "null":
            qs = qs.filter(parent__isnull=True)
        elif parent not in (None, ""):
            qs = qs.filter(parent_id=parent)
            
        return qs

    def perform_create(self, serializer):
        serializer.save(owner=self.request.user)


# ---------------------------------------------------------------------------
# Share CRUD & Aggregates
# ---------------------------------------------------------------------------

class FolderShareViewSet(viewsets.ModelViewSet):
    serializer_class = FolderShareSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        u = self.request.user
        return (
            FolderShare.objects
            .select_related("folder", "user", "created_by")
            .filter(Q(created_by=u) | Q(folder__owner=u))
            .order_by("-created_at")
        )

    def perform_create(self, serializer):
        folder = serializer.validated_data["folder"]
        if folder.owner_id != self.request.user.id:
            raise PermissionDenied("Only the owner can share a folder.")
        serializer.save(created_by=self.request.user)

    @action(detail=False, methods=['get'], url_path='folder/(?P<folder_id>[^/.]+)/nested-shares')
    def nested_shares(self, request, folder_id=None):
        """
        Get all nested folders and documents that inherit sharing from this folder
        GET /api/v1/library/folder-shares/folder/{folder_id}/nested-shares/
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
                {"detail": "Only owner can view nested shares"},
                status=status.HTTP_403_FORBIDDEN
            )
        
        # Get all descendants using path prefix
        folder_path_prefix = folder.path + "/"
        
        nested_folders = Folder.objects.filter(
            owner=request.user,
            path__startswith=folder_path_prefix
        ).select_related('owner')[:100]  # Limit for performance
        
        nested_documents = Document.objects.filter(
            owner=request.user,
            folder__in=list(nested_folders) + [folder]
        ).select_related('folder')[:200]  # Limit for performance
        
        # Serialize
        folder_ser = FolderSerializer(nested_folders, many=True, context={'request': request})
        doc_ser = DocumentSerializer(nested_documents, many=True, context={'request': request})
        
        return Response({
            'folders': folder_ser.data,
            'documents': doc_ser.data,
            'total_folders': nested_folders.count(),
            'total_documents': nested_documents.count()
        })


class DocumentShareViewSet(viewsets.ModelViewSet):
    serializer_class = DocumentShareSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        u = self.request.user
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
        serializer.save(created_by=self.request.user)


class SharedWithMeView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        u = request.user
        
        # Get ONLY directly shared folders (not descendants)
        shared_folder_ids = list(
            FolderShare.objects.filter(user=u)
            .values_list("folder_id", flat=True)
        )
        
        # Get ONLY directly shared documents
        shared_doc_ids = list(
            DocumentShare.objects.filter(user=u)
            .values_list("document_id", flat=True)
        )
        
        # Folders: only the ones directly shared (exclude owned)
        folders = (
            Folder.objects
            .select_related("owner")
            .filter(id__in=shared_folder_ids)
            .exclude(owner=u)
            .order_by("-id")[:500]  # Most recent first
        )
        
        # Documents: only directly shared ones (not in shared folders)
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
            # Get the share info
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
                'message': None,  # You can add a message field to the Share models if needed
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
