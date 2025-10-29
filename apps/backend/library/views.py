from rest_framework import viewsets, permissions, status
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.parsers import MultiPartParser, FormParser, JSONParser
from rest_framework.exceptions import PermissionDenied
from .models import Document, Annotation, Folder
from .serializers import DocumentSerializer, AnnotationSerializer, FolderSerializer
from pathlib import Path
from django.db import transaction
from .permissions import (
    DocumentPermission,
    AnnotationPermission,
    FolderPermission,
    effective_role_for_document,   # (handy if you need it in custom actions)
    effective_role_for_folder,
    ShareRole,
)



class IsOwner(permissions.BasePermission):
    def has_object_permission(self, request, view, obj):
        return obj.owner_id == request.user.id


class IsAnnotationOwner(permissions.BasePermission):
    def has_object_permission(self, request, view, obj):
        return obj.user_id == request.user.id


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
        base = Document.objects.filter(owner=self.request.user)

        # For detail actions, don't restrict by folder
        if getattr(self, "action", None) in {"retrieve", "update", "partial_update", "destroy"}:
            return base.order_by("-created_at")

        # LIST: respect folder filter; support both ?folder= and ?folder_id=
        folder = self.request.query_params.get("folder", "__MISSING__")
        folder_id = self.request.query_params.get("folder_id", "__MISSING__")

        key = folder if folder != "__MISSING__" else folder_id

        if key == "null":
            base = base.filter(folder__isnull=True)
        elif key != "__MISSING__":
            base = base.filter(folder_id=key)
        else:
            # default to root
            base = base.filter(folder__isnull=True)

        return base.order_by("-created_at")

    def perform_create(self, serializer):
        serializer.save(owner=self.request.user)

    @action(detail=True, methods=['get'])
    def annotations(self, request, pk=None):
        document = self.get_object()
        annotations = Annotation.objects.filter(
            document=document,
            user=request.user
        ).order_by('page_index', 'created_at')

        serializer = AnnotationSerializer(
            annotations,
            many=True,
            context={'request': request}
        )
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
            root_folder = Folder.objects.filter(id=root_id, owner=request.user).first()
            if not root_folder:
                return Response(
                    {"detail": "root_folder_id not found or not owned by you."},
                    status=status.HTTP_400_BAD_REQUEST,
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

                # Build/find nested folders
                for d in dirs:
                    if not d or d in (".", ".."):
                        continue
                    parent, _ = Folder.objects.get_or_create(
                        owner=request.user, name=d, parent=parent
                    )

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
        if document.owner != self.request.user:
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
        qs = Folder.objects.filter(owner=self.request.user)
        parent = self.request.query_params.get("parent")
        if parent == "null":
            qs = qs.filter(parent__isnull=True)
        elif parent:
            qs = qs.filter(parent_id=parent)
        return qs.order_by("name")

    def perform_create(self, serializer):
        serializer.save(owner=self.request.user)
