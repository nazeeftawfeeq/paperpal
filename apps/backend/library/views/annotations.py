from django.db.models import Count, Q
from django.db.models.functions import Lower
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import permissions, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response
from rest_framework.views import APIView

from ..models import (
    ANNOTATION_COLOR_MEANINGS,
    Annotation,
    AnnotationComment,
    ColorLabel,
    Document,
    Tag,
)
from ..permissions import (
    AnnotationPermission,
    ShareRole,
    effective_role_for_document,
    role_at_least,
)
from ..serializers import (
    AnnotationCommentSerializer,
    AnnotationResolveSerializer,
    AnnotationSerializer,
    ColorLabelSerializer,
    TagSerializer,
    first_error_message,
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
            except (Document.DoesNotExist, ValueError):
                queryset = Annotation.objects.none()
        else:
            # No document_id filter - return annotations for all accessible documents
            # This includes: documents owned by user + documents shared with user
            accessible_doc_ids = Document.objects.filter(
                Q(owner=user) |
                Q(shares__user=user) |
                Q(folder__shares__user=user)
            ).distinct().values_list('id', flat=True)

            queryset = Annotation.objects.filter(document_id__in=accessible_doc_ids)

        # Apply additional filters
        kind = self.request.query_params.get('kind', None)
        if kind:
            queryset = queryset.filter(kind=kind)

        page_index = self.request.query_params.get('page_index', None)
        if page_index is not None:
            try:
                queryset = queryset.filter(page_index=int(page_index))
            except ValueError:
                queryset = queryset.none()

        tag = self.request.query_params.get('tag', None)
        if tag:
            queryset = queryset.filter(tags__name__iexact=tag)

        return (
            queryset.select_related('user', 'resolved_by', 'document')
            .prefetch_related('tags', 'comments__user')
            .order_by('sort_key', 'created_at')
        )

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
        if not isinstance(ids, list) or not all(isinstance(i, int) and not isinstance(i, bool) for i in ids):
            return Response({"error": "ids must be a list of annotation IDs"}, status=status.HTTP_400_BAD_REQUEST)

        deleted_count, _ = Annotation.objects.filter(
            id__in=ids, user=request.user
        ).delete()

        return Response({
            "deleted_count": deleted_count,
            "message": f"Successfully deleted {deleted_count} annotation(s)"
        })

    @action(
        detail=True,
        methods=['get', 'post'],
        url_path='comments',
        permission_classes=[permissions.IsAuthenticated],
    )
    def comments(self, request, pk=None):
        """
        GET: list replies in this annotation's comment thread (viewer+).
        POST: post a reply {body} (commenter+ / owner).
        """
        annotation = self.get_object()
        role = effective_role_for_document(request.user, annotation.document)
        if not role_at_least(role, ShareRole.VIEWER):
            return Response({"detail": "Not found."}, status=status.HTTP_404_NOT_FOUND)

        if request.method == 'GET':
            qs = annotation.comments.select_related('user').order_by('created_at', 'id')
            return Response(AnnotationCommentSerializer(qs, many=True).data)

        if not role_at_least(role, ShareRole.COMMENTER):
            return Response(
                {"detail": "You don't have permission to reply on this document."},
                status=status.HTTP_403_FORBIDDEN,
            )

        serializer = AnnotationCommentSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(
                {"detail": first_error_message(serializer.errors), "errors": serializer.errors},
                status=status.HTTP_400_BAD_REQUEST,
            )
        comment = serializer.save(annotation=annotation, user=request.user)
        return Response(AnnotationCommentSerializer(comment).data, status=status.HTTP_201_CREATED)

    @action(
        detail=True,
        methods=['patch', 'delete'],
        url_path=r'comments/(?P<comment_id>\d+)',
        permission_classes=[permissions.IsAuthenticated],
    )
    def comment_detail(self, request, pk=None, comment_id=None):
        """
        PATCH: edit a reply's body (author while commenter+ only).
        DELETE: delete a reply (author while commenter+, or document owner).
        """
        annotation = self.get_object()
        role = effective_role_for_document(request.user, annotation.document)
        if not role_at_least(role, ShareRole.VIEWER):
            return Response({"detail": "Not found."}, status=status.HTTP_404_NOT_FOUND)

        comment = get_object_or_404(
            AnnotationComment.objects.select_related('user'),
            pk=comment_id,
            annotation=annotation,
        )

        is_owner = annotation.document.owner_id == request.user.id
        is_author_commenter = comment.user_id == request.user.id and role_at_least(role, ShareRole.COMMENTER)

        if request.method == 'PATCH':
            if not is_author_commenter:
                return Response(
                    {"detail": "You can only edit your own comments."},
                    status=status.HTTP_403_FORBIDDEN,
                )
            serializer = AnnotationCommentSerializer(comment, data=request.data, partial=False)
            if not serializer.is_valid():
                return Response(
                    {"detail": first_error_message(serializer.errors), "errors": serializer.errors},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            comment.body = serializer.validated_data['body']
            comment.edited_at = timezone.now()
            comment.save(update_fields=['body', 'edited_at'])
            return Response(AnnotationCommentSerializer(comment).data)

        # DELETE
        if not (is_owner or is_author_commenter):
            return Response(
                {"detail": "You don't have permission to delete this comment."},
                status=status.HTTP_403_FORBIDDEN,
            )
        comment.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(
        detail=True,
        methods=['post'],
        url_path='resolve',
        permission_classes=[permissions.IsAuthenticated],
    )
    def resolve(self, request, pk=None):
        """
        POST {resolved: true|false}: resolve or reopen an annotation's comment thread (commenter+ / owner).
        Returns the updated Annotation.
        """
        annotation = self.get_object()
        role = effective_role_for_document(request.user, annotation.document)
        if not role_at_least(role, ShareRole.VIEWER):
            return Response({"detail": "Not found."}, status=status.HTTP_404_NOT_FOUND)
        if not role_at_least(role, ShareRole.COMMENTER):
            return Response(
                {"detail": "You don't have permission to resolve threads on this document."},
                status=status.HTTP_403_FORBIDDEN,
            )

        serializer = AnnotationResolveSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(
                {"detail": first_error_message(serializer.errors), "errors": serializer.errors},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if serializer.validated_data['resolved']:
            annotation.resolved_at = timezone.now()
            annotation.resolved_by = request.user
        else:
            annotation.resolved_at = None
            annotation.resolved_by = None
        annotation.save(update_fields=['resolved_at', 'resolved_by'])
        return Response(AnnotationSerializer(annotation, context={'request': request}).data)


class TagViewSet(viewsets.ModelViewSet):
    """
    The user's own annotation tags (tags/): list them with how many annotations carry each,
    rename one, or delete one (it comes off every annotation). Tags are made by naming them
    on an annotation (`AnnotationSerializer.tags`), so there is no create here.
    """
    serializer_class = TagSerializer
    permission_classes = [permissions.IsAuthenticated]
    http_method_names = ["get", "patch", "delete", "head", "options"]

    def get_queryset(self):
        return (
            Tag.objects.filter(user=self.request.user)
            .annotate(annotation_count=Count("annotations"))
            .order_by(Lower("name"))
        )

    def perform_update(self, serializer):
        tag = serializer.save()
        # Readers of the annotations it is on see the new name at their next poll.
        Annotation.objects.filter(tags=tag).update(updated_at=timezone.now())

    def perform_destroy(self, instance):
        Annotation.objects.filter(tags=instance).update(updated_at=timezone.now())
        instance.delete()


class ColorLabelsView(APIView):
    """
    What each annotation colour means to the user (color-labels/), Zotero-style: GET lists
    the palette with each colour's label (theirs, or the default); PUT {color, label}
    renames one, and a blank label puts the default back.
    """
    permission_classes = [permissions.IsAuthenticated]

    def _labels(self, user):
        mine = dict(ColorLabel.objects.filter(user=user).values_list("color", "label"))
        return [
            {"color": color, "label": mine.get(color) or default, "default_label": default, "is_default": color not in mine}
            for color, default in ANNOTATION_COLOR_MEANINGS.items()
        ]

    def get(self, request):
        return Response(self._labels(request.user))

    def put(self, request):
        serializer = ColorLabelSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(
                {"detail": first_error_message(serializer.errors), "errors": serializer.errors},
                status=status.HTTP_400_BAD_REQUEST,
            )
        color, label = serializer.validated_data["color"], serializer.validated_data["label"]
        if not label or label == ANNOTATION_COLOR_MEANINGS[color]:
            ColorLabel.objects.filter(user=request.user, color=color).delete()
        else:
            ColorLabel.objects.update_or_create(user=request.user, color=color, defaults={"label": label})
        return Response(self._labels(request.user))
