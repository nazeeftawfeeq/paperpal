from django.db import transaction
from django.db.models import Exists, OuterRef, Q, Subquery
from rest_framework import permissions, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

from ..models import AIConversation, ProcessingStatus, WebClip, WebClipShare
from ..permissions import WebClipPermission
from ..serializers import (
    AIConversationSerializer,
    WebClipDetailSerializer,
    WebClipListSerializer,
)
from ..sharing import (
    UnshareConfirmationRequired,
    inherit_shares_for_web_clip,
    move_breaks_sharing,
)
from ._helpers import _shared_web_clip_ids_for


class WebClipViewSet(viewsets.ModelViewSet):
    """
    ViewSet for managing saved web articles (`WebClip`).
    Owners can list, view, edit metadata/folder (PATCH), view chat history, and delete.
    Shared recipients have read-only GET access (list/retrieve).
    """
    serializer_class = WebClipDetailSerializer
    permission_classes = [permissions.IsAuthenticated, WebClipPermission]
    http_method_names = ['get', 'patch', 'delete', 'head', 'options']  # Creation uses clip_from_web

    def get_serializer_class(self):
        if getattr(self, "action", None) == "list":
            return WebClipListSerializer
        return WebClipDetailSerializer

    @staticmethod
    def _annotate_for_read(qs, user):
        """Pre-annotate per-row share metadata to avoid N+1 queries."""
        return qs.annotate(
            _has_shares=Exists(WebClipShare.objects.filter(web_clip=OuterRef("pk"))),
            _user_share_role=Subquery(
                WebClipShare.objects.filter(web_clip=OuterRef("pk"), user=user).values("role")[:1]
            ),
        )

    def get_queryset(self):
        u = self.request.user
        action = getattr(self, "action", None)
        shared_ids = _shared_web_clip_ids_for(u)

        owned = Q(owner=u)
        if action in ("retrieve", "partial_update", "update", "destroy", "chat_history"):
            visible = owned | Q(id__in=shared_ids) if shared_ids else owned
            qs = WebClip.objects.select_related("owner", "folder").filter(visible).distinct()
            if action == "retrieve":
                qs = self._annotate_for_read(qs, u)
            return qs

        # LIST: owned in all statuses + shared completed articles
        visible = owned
        if shared_ids:
            visible |= Q(id__in=shared_ids, processing_status=ProcessingStatus.COMPLETED)

        qs = (
            WebClip.objects.select_related("owner", "folder")
            .filter(visible)
            .defer("extracted_text", "content_markdown")
            .distinct()
            .order_by("-created_at")
        )
        qs = self._annotate_for_read(qs, u)

        # Support filtering by URL
        url = self.request.query_params.get("url")
        if url:
            qs = qs.filter(url=url)

        # Support optional ?folder= (null or folder id)
        folder = self.request.query_params.get("folder")
        if folder == "null":
            qs = qs.filter(folder__isnull=True)
        elif folder not in (None, ""):
            qs = qs.filter(folder_id=folder)

        return qs

    @transaction.atomic
    def perform_update(self, serializer):
        """
        Owner-only PATCH for title/author/site_name/published_date/folder.
        Moving a shared article follows the same unshare-confirmation & inheritance rules
        as moving a document.
        """
        instance = self.get_object()
        if instance.owner_id != self.request.user.id:
            raise PermissionDenied("Only the owner can edit this article.")

        old_folder_id = instance.folder_id
        moving = "folder" in serializer.validated_data
        new_folder = serializer.validated_data.get("folder")
        new_folder_id = new_folder.id if new_folder else None

        if moving and new_folder_id != old_folder_id:
            shares = WebClipShare.objects.filter(web_clip=instance).select_related("user")
            if shares.exists() and move_breaks_sharing(old_folder_id, new_folder_id):
                if self.request.query_params.get("confirm_unshare") != "true":
                    raise UnshareConfirmationRequired(shares)
                shares.delete()

        web_clip = serializer.save()
        if moving and web_clip.folder_id and web_clip.folder_id != old_folder_id:
            inherit_shares_for_web_clip(web_clip)

    def perform_destroy(self, instance):
        """Only allow users to delete their own articles."""
        if instance.owner_id != self.request.user.id:
            raise PermissionDenied("You can only delete your own articles.")
        instance.delete()

    @action(detail=True, methods=['get'], url_path='chat_history')
    def chat_history(self, request, pk=None):
        """
        Get owner-private AI chat history for a specific article (`WebClip`).
        """
        web_clip = self.get_object()
        if web_clip.owner_id != request.user.id:
            raise PermissionDenied("Only the owner can view AI chat history for this article.")

        conversations = AIConversation.objects.filter(
            user=request.user,
            web_clip=web_clip,
        ).order_by('-created_at')

        serializer = AIConversationSerializer(conversations, many=True, context={'request': request})
        return Response(serializer.data)
