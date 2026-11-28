from rest_framework import permissions, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

from accounts.demo import DisallowDemoWrite

from ..models import AIConversation, WebClip
from ..serializers import AIConversationSerializer, WebClipSerializer


class WebClipViewSet(viewsets.ModelViewSet):
    """
    ViewSet for managing web clips from browser extension.
    Each user can only see and manage their own web clips.
    """
    serializer_class = WebClipSerializer
    permission_classes = [permissions.IsAuthenticated, DisallowDemoWrite]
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
