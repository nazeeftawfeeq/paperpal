from rest_framework import viewsets, permissions, status
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.parsers import MultiPartParser, FormParser
from rest_framework.exceptions import PermissionDenied  # Add this import
from .models import Document, Annotation, Folder
from .serializers import DocumentSerializer, AnnotationSerializer, FolderSerializer
from pathlib import Path


class IsOwner(permissions.BasePermission):
    def has_object_permission(self, request, view, obj):
        return obj.owner_id == request.user.id


class IsAnnotationOwner(permissions.BasePermission):
    """Check if user owns the annotation"""
    def has_object_permission(self, request, view, obj):
        return obj.user_id == request.user.id


class DocumentViewSet(viewsets.ModelViewSet):
    """
    list: GET /api/v1/library/documents/
    create: POST (multipart) title, file
    retrieve: GET /api/v1/library/documents/:id/
    destroy: DELETE /api/v1/library/documents/:id/
    """
    serializer_class = DocumentSerializer
    permission_classes = [permissions.IsAuthenticated, IsOwner]
    parser_classes = [MultiPartParser, FormParser]

    def get_queryset(self):
        qs = Document.objects.filter(owner=self.request.user).order_by("-created_at")
        folder = self.request.query_params.get("folder")
        if folder == "null":
            qs = qs.filter(folder__isnull=True)
        elif folder:
            qs = qs.filter(folder_id=folder)
        return qs

    def perform_create(self, serializer):
        serializer.save(owner=self.request.user)

    @action(detail=True, methods=['get'])
    def annotations(self, request, pk=None):
        """
        GET /api/v1/library/documents/:id/annotations/
        Get all annotations for a specific document
        """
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
        paths = request.data.getlist("paths")  # same length
        root_id = request.data.get("root_folder_id")
        root_folder = None
        if root_id and root_id != "null":
            root_folder = Folder.objects.filter(id=root_id, owner=request.user).first()

        created = []
        for i, f in enumerate(files):
            rel_path = (paths[i] if i < len(paths) else f.name) or f.name
            # Build (or fetch) nested folders by splitting rel_path dirs
            parts = Path(rel_path).parts
            *dirs, filename = parts
            parent = root_folder
            for d in dirs:
                folder, _ = Folder.objects.get_or_create(owner=request.user, name=d, parent=parent)
                parent = folder
            doc = Document(owner=request.user, folder=parent, title=Path(filename).stem)
            doc.file.save(filename, f)      # triggers R2 upload via storages
            doc.save()
            created.append(doc.id)

        return Response({"created_ids": created}, status=201)


class AnnotationViewSet(viewsets.ModelViewSet):
    """
    list: GET /api/v1/library/annotations/
    create: POST /api/v1/library/annotations/
    retrieve: GET /api/v1/library/annotations/:id/
    update: PUT /api/v1/library/annotations/:id/
    partial_update: PATCH /api/v1/library/annotations/:id/
    destroy: DELETE /api/v1/library/annotations/:id/
    """
    serializer_class = AnnotationSerializer
    permission_classes = [permissions.IsAuthenticated, IsAnnotationOwner]

    def get_queryset(self):
        """Get annotations for the authenticated user"""
        queryset = Annotation.objects.filter(user=self.request.user)
        
        # Optional filtering by document
        document_id = self.request.query_params.get('document_id', None)
        if document_id:
            queryset = queryset.filter(document_id=document_id)
        
        # Optional filtering by type
        annotation_type = self.request.query_params.get('type', None)
        if annotation_type:
            queryset = queryset.filter(type=annotation_type)
        
        # Optional filtering by page
        page_index = self.request.query_params.get('page_index', None)
        if page_index is not None:
            queryset = queryset.filter(page_index=int(page_index))
        
        return queryset.order_by('page_index', 'created_at')

    def perform_create(self, serializer):
        """Automatically set the user when creating annotation"""
        # Verify user has access to the document
        document = serializer.validated_data['document']
        if document.owner != self.request.user:
            raise PermissionDenied(  # Changed from permissions.PermissionDenied
                "You don't have permission to annotate this document"
            )
        
        serializer.save(user=self.request.user)

    @action(detail=False, methods=['post'])
    def bulk_delete(self, request):
        """
        POST /api/v1/library/annotations/bulk_delete/
        Delete multiple annotations at once
        Body: {"ids": [1, 2, 3]}
        """
        ids = request.data.get('ids', [])
        if not ids:
            return Response(
                {"error": "No annotation IDs provided"},
                status=status.HTTP_400_BAD_REQUEST
            )
        
        deleted_count, _ = Annotation.objects.filter(
            id__in=ids,
            user=request.user
        ).delete()
        
        return Response({
            "deleted_count": deleted_count,
            "message": f"Successfully deleted {deleted_count} annotation(s)"
        })
    
class FolderViewSet(viewsets.ModelViewSet):
    serializer_class = FolderSerializer
    permission_classes = [permissions.IsAuthenticated]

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