from django.db import transaction
from django.db.models import Q
from rest_framework import permissions, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.demo import DisallowDemoWrite
from accounts.serializers import user_display_name

from ..models import Document, DocumentShare, Folder, FolderShare, WebClip, WebClipShare
from ..permissions import (
    effective_role_for_document,
    effective_role_for_folder,
    effective_role_for_web_clip,
)
from ..serializers import (
    DocumentSerializer,
    DocumentShareSerializer,
    FolderSerializer,
    FolderShareSerializer,
    WebClipListSerializer,
    WebClipShareSerializer,
)
from ._helpers import (
    _get_all_descendant_documents,
    _get_all_descendant_folders,
    _get_all_descendant_web_clips,
    _get_ancestor_folders,
    _share_folder_hierarchy,
    _shared_document_ids_for,
    _shared_folder_ids_for,
    _shared_web_clip_ids_for,
    _should_unshare_folder,
)


# ---------------------------------------------------------------------------
# Share CRUD with CASCADE logic
# ---------------------------------------------------------------------------

class FolderShareViewSet(viewsets.ModelViewSet):
    serializer_class = FolderShareSerializer
    permission_classes = [permissions.IsAuthenticated, DisallowDemoWrite]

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

        # CASCADE: Create shares for all web clips (articles) in folder tree
        web_clips = _get_all_descendant_web_clips(folder)
        for clip in web_clips:
            WebClipShare.objects.get_or_create(
                web_clip=clip,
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

        # CASCADE: Delete shares for all web clips (articles) in folder tree
        web_clips = _get_all_descendant_web_clips(folder)
        WebClipShare.objects.filter(
            web_clip__in=web_clips,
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

        web_clips = _get_all_descendant_web_clips(folder)
        if web_clips:
            WebClipShare.objects.filter(web_clip__in=web_clips, user=request.user).delete()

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

        # Get all descendant folders, documents, and web clips
        all_folders = [folder] + _get_all_descendant_folders(folder)
        all_documents = _get_all_descendant_documents(folder)
        all_web_clips = _get_all_descendant_web_clips(folder)

        # Get all shares for these items
        folder_shares = FolderShare.objects.filter(
            folder__in=all_folders
        ).select_related('folder', 'user', 'created_by')

        document_shares = DocumentShare.objects.filter(
            document__in=all_documents
        ).select_related('document', 'user', 'created_by')

        web_clip_shares = WebClipShare.objects.filter(
            web_clip__in=all_web_clips
        ).select_related('web_clip', 'user', 'created_by')

        # Serialize
        folder_share_data = FolderShareSerializer(
            folder_shares, many=True, context={'request': request}
        ).data

        document_share_data = DocumentShareSerializer(
            document_shares, many=True, context={'request': request}
        ).data

        web_clip_share_data = WebClipShareSerializer(
            web_clip_shares, many=True, context={'request': request}
        ).data

        return Response({
            'folder_shares': folder_share_data,
            'document_shares': document_share_data,
            'web_clip_shares': web_clip_share_data,
            'total_folder_shares': len(folder_share_data),
            'total_document_shares': len(document_share_data),
            'total_web_clip_shares': len(web_clip_share_data),
        })


class DocumentShareViewSet(viewsets.ModelViewSet):
    serializer_class = DocumentShareSerializer
    permission_classes = [permissions.IsAuthenticated, DisallowDemoWrite]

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


class WebClipShareViewSet(viewsets.ModelViewSet):
    serializer_class = WebClipShareSerializer
    permission_classes = [permissions.IsAuthenticated, DisallowDemoWrite]

    def get_queryset(self):
        u = self.request.user
        web_clip_id = self.request.query_params.get('web_clip')
        if web_clip_id:
            try:
                web_clip = WebClip.objects.get(id=web_clip_id)
                is_owner = web_clip.owner_id == u.id
                has_shared_access = effective_role_for_web_clip(u, web_clip) is not None
                if is_owner or has_shared_access:
                    return (
                        WebClipShare.objects
                        .select_related("web_clip", "user", "created_by")
                        .filter(web_clip_id=web_clip_id)
                        .order_by("-created_at")
                    )
            except WebClip.DoesNotExist:
                pass
            return WebClipShare.objects.none()

        return (
            WebClipShare.objects
            .select_related("web_clip", "user", "created_by")
            .filter(Q(created_by=u) | Q(web_clip__owner=u))
            .order_by("-created_at")
        )

    def perform_create(self, serializer):
        web_clip = serializer.validated_data["web_clip"]
        if web_clip.owner_id != self.request.user.id:
            raise PermissionDenied("Only the owner can share an article.")

        share = serializer.save(created_by=self.request.user)
        if web_clip.folder:
            _share_folder_hierarchy(
                folder=web_clip.folder,
                user=share.user,
                role=share.role,
                can_reshare=share.can_reshare,
                created_by=self.request.user,
            )

    def perform_destroy(self, instance):
        web_clip = instance.web_clip
        user = instance.user
        instance.delete()

        if web_clip.folder:
            folders_to_check = [web_clip.folder] + _get_ancestor_folders(web_clip.folder)
            for folder in folders_to_check:
                if _should_unshare_folder(folder, user):
                    FolderShare.objects.filter(folder=folder, user=user).delete()

    @action(detail=False, methods=['delete'], url_path='web-clip/(?P<web_clip_id>[^/.]+)/remove-my-access')
    def remove_my_access(self, request, web_clip_id=None):
        """
        Remove current user's access to an article (delete their own share record)
        DELETE /api/v1/library/web-clip-shares/web-clip/{web_clip_id}/remove-my-access/
        """
        try:
            web_clip = WebClip.objects.get(id=web_clip_id)
        except WebClip.DoesNotExist:
            return Response(
                {"detail": "Article not found"},
                status=status.HTTP_404_NOT_FOUND,
            )

        try:
            share = WebClipShare.objects.get(web_clip=web_clip, user=request.user)
            share.delete()

            if web_clip.folder:
                folders_to_check = [web_clip.folder] + _get_ancestor_folders(web_clip.folder)
                for folder in folders_to_check:
                    if _should_unshare_folder(folder, request.user):
                        FolderShare.objects.filter(folder=folder, user=request.user).delete()

            return Response(status=status.HTTP_204_NO_CONTENT)
        except WebClipShare.DoesNotExist:
            return Response(
                {"detail": "You don't have access to this article"},
                status=status.HTTP_404_NOT_FOUND,
            )


class SharedWithMeView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        u = request.user

        # Get directly shared folders
        shared_folder_ids = _shared_folder_ids_for(u)

        # Get directly shared documents
        shared_doc_ids = _shared_document_ids_for(u)

        # Get directly shared web clips
        shared_clip_ids = _shared_web_clip_ids_for(u)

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
                'shared_by_display_name': user_display_name(share.created_by) if share else None,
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
                'shared_by_display_name': user_display_name(share.created_by) if share else None,
                'shared_by_email': share.created_by.email if share else None,
                'role': share.role if share else None,
                'shared_at': share.created_at.isoformat() if share else None,
                'message': None,
            }
            doc_data.append(serialized)

        clips = (
            WebClip.objects
            .select_related("owner", "folder")
            .defer("extracted_text", "content_markdown")
            .filter(id__in=shared_clip_ids)
            .exclude(owner=u)
            .order_by("-id")[:500]
        )
        clip_data = []
        for clip in clips:
            share = WebClipShare.objects.filter(
                web_clip=clip, user=u
            ).select_related('created_by').first()
            serialized = WebClipListSerializer(clip, context={"request": request}).data
            serialized['share_info'] = {
                'shared_by': share.created_by.username if share else None,
                'shared_by_display_name': user_display_name(share.created_by) if share else None,
                'shared_by_email': share.created_by.email if share else None,
                'role': share.role if share else None,
                'shared_at': share.created_at.isoformat() if share else None,
            }
            clip_data.append(serialized)

        return Response({
            "folders": folder_data,
            "documents": doc_data,
            "web_clips": clip_data,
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
        wshares = (
            WebClipShare.objects.select_related("web_clip", "user")
            .filter(created_by=u).order_by("-created_at")
        )

        fser = FolderShareSerializer(fshares, many=True, context={"request": request})
        dser = DocumentShareSerializer(dshares, many=True, context={"request": request})
        wser = WebClipShareSerializer(wshares, many=True, context={"request": request})
        return Response({
            "folder_shares": fser.data,
            "document_shares": dser.data,
            "web_clip_shares": wser.data,
        })
