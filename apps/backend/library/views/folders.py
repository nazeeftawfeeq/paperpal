from django.db import transaction
from django.db.models import Count, Exists, IntegerField, OuterRef, Q, Subquery, Value
from django.db.models.functions import Coalesce
from rest_framework import permissions, viewsets

from ..models import Document, DocumentShare, Folder, FolderShare, ProcessingStatus, WebClip, WebClipShare
from ..permissions import FolderPermission
from ..serializers import FolderSerializer
from ..sharing import (
    UnshareConfirmationRequired,
    folder_subtree_items,
    inherit_shares_for_folder_tree,
    move_breaks_sharing,
)
from ._helpers import _shared_folder_ids_for


class FolderViewSet(viewsets.ModelViewSet):
    serializer_class = FolderSerializer
    permission_classes = [permissions.IsAuthenticated, FolderPermission]

    @staticmethod
    def _annotate_for_read(qs, user):
        """Pre-annotate per-row counts and share metadata read by FolderSerializer."""
        return qs.annotate(
            _has_shares=Exists(FolderShare.objects.filter(folder=OuterRef("pk"))),
            _share_count=Coalesce(
                Subquery(
                    FolderShare.objects.filter(folder=OuterRef("pk"))
                    .values("folder")
                    .annotate(c=Count("id"))
                    .values("c")[:1],
                    output_field=IntegerField(),
                ),
                Value(0),
                output_field=IntegerField(),
            ),
            _user_share_role=Subquery(
                FolderShare.objects.filter(folder=OuterRef("pk"), user=user).values("role")[:1]
            ),
            _owned_children_count=Coalesce(
                Subquery(
                    Folder.objects.filter(parent=OuterRef("pk"))
                    .values("parent")
                    .annotate(c=Count("id"))
                    .values("c")[:1],
                    output_field=IntegerField(),
                ),
                Value(0),
                output_field=IntegerField(),
            ),
            _shared_children_count=Coalesce(
                Subquery(
                    Folder.objects.filter(parent=OuterRef("pk"), shares__user=user)
                    .values("parent")
                    .annotate(c=Count("id", distinct=True))
                    .values("c")[:1],
                    output_field=IntegerField(),
                ),
                Value(0),
                output_field=IntegerField(),
            ),
            _owned_docs_count=Coalesce(
                Subquery(
                    Document.objects.filter(
                        folder=OuterRef("pk"),
                        processing_status=ProcessingStatus.COMPLETED,
                    )
                    .values("folder")
                    .annotate(c=Count("id"))
                    .values("c")[:1],
                    output_field=IntegerField(),
                ),
                Value(0),
                output_field=IntegerField(),
            ),
            _shared_docs_count=Coalesce(
                Subquery(
                    Document.objects.filter(
                        folder=OuterRef("pk"),
                        processing_status=ProcessingStatus.COMPLETED,
                        shares__user=user,
                    )
                    .values("folder")
                    .annotate(c=Count("id", distinct=True))
                    .values("c")[:1],
                    output_field=IntegerField(),
                ),
                Value(0),
                output_field=IntegerField(),
            ),
            _owned_web_clips_count=Coalesce(
                Subquery(
                    WebClip.objects.filter(folder=OuterRef("pk"))
                    .values("folder")
                    .annotate(c=Count("id"))
                    .values("c")[:1],
                    output_field=IntegerField(),
                ),
                Value(0),
                output_field=IntegerField(),
            ),
            _shared_web_clips_count=Coalesce(
                Subquery(
                    WebClip.objects.filter(
                        folder=OuterRef("pk"),
                        processing_status=ProcessingStatus.COMPLETED,
                        shares__user=user,
                    )
                    .values("folder")
                    .annotate(c=Count("id", distinct=True))
                    .values("c")[:1],
                    output_field=IntegerField(),
                ),
                Value(0),
                output_field=IntegerField(),
            ),
        )

    def get_queryset(self):
        u = self.request.user
        view_mode = self.request.query_params.get("view", "home")
        action = getattr(self, "action", None)

        # Owned folders
        owned = Q(owner=u)

        # For detail actions, allow owned OR shared
        if action in ("retrieve", "update", "partial_update", "destroy"):
            shared_ids = _shared_folder_ids_for(u)
            direct_shared = Q(id__in=shared_ids)
            qs = (
                Folder.objects.select_related("owner", "parent")
                .filter(owned | direct_shared)
                .distinct()
            )
            if action == "retrieve":
                qs = self._annotate_for_read(qs, u)
            return qs

        # LIST: Filter based on view mode
        if view_mode == "shared-with-me":
            shared_ids = _shared_folder_ids_for(u)
            direct_shared = Q(id__in=shared_ids)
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

        if action == "list":
            qs = self._annotate_for_read(qs, u)

        # Parent filtering
        parent = self.request.query_params.get("parent")
        if parent == "null":
            qs = qs.filter(parent__isnull=True)
        elif parent not in (None, ""):
            qs = qs.filter(parent_id=parent)

        return qs

    def perform_create(self, serializer):
        folder = serializer.save(owner=self.request.user)
        inherit_shares_for_folder_tree(folder)

    @transaction.atomic
    def perform_update(self, serializer):
        """
        Moving a folder follows the same unshare rules as moving a document
        (sharing.move_breaks_sharing): if the move takes a shared folder tree out of
        its shared context, the client must confirm with ?confirm_unshare=true, and
        then every share on the folder, its subfolders and their documents is removed.
        """
        folder = serializer.instance
        old_parent_id = folder.parent_id
        moving = "parent" in serializer.validated_data
        new_parent = serializer.validated_data.get("parent")
        new_parent_id = new_parent.id if new_parent else None

        if moving and new_parent_id != old_parent_id:
            folders, documents, web_clips = folder_subtree_items(folder)
            folder_shares = FolderShare.objects.filter(folder__in=folders).select_related("user")
            document_shares = DocumentShare.objects.filter(document__in=documents).select_related("user")
            web_clip_shares = WebClipShare.objects.filter(web_clip__in=web_clips).select_related("user")
            has_shares = folder_shares.exists() or document_shares.exists() or web_clip_shares.exists()
            if has_shares and move_breaks_sharing(old_parent_id, new_parent_id):
                if self.request.query_params.get("confirm_unshare") != "true":
                    raise UnshareConfirmationRequired([*folder_shares, *document_shares, *web_clip_shares])
                folder_shares.delete()
                document_shares.delete()
                web_clip_shares.delete()

        folder = serializer.save()
        if moving and folder.parent_id and folder.parent_id != old_parent_id:
            # Moved into another folder: its shares now cover this whole subtree
            inherit_shares_for_folder_tree(folder)
