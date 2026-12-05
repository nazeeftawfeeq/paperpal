from typing import Iterable, Optional, Sequence, Tuple, List
from django.db.models import Q
from rest_framework import permissions
from django.contrib.auth.models import AbstractBaseUser

from accounts.demo import is_demo_user

from .models import (
    Document,
    Folder,
    Annotation,
    FolderShare,
    DocumentShare,
    ShareRole,
    WebClip,
    WebClipShare,
)



# ---- Role utilities ---------------------------------------------------------

ROLE_ORDER = {
    ShareRole.VIEWER: 1,
    ShareRole.COMMENTER: 2,
}

def highest_role(roles: Iterable[str]) -> Optional[str]:
    best = None
    best_val = -1
    for r in roles:
        v = ROLE_ORDER.get(r, -1)
        if v > best_val:
            best_val = v
            best = r
    return best

def role_at_least(role: Optional[str], minimum: str) -> bool:
    if role is None:
        return False
    return ROLE_ORDER.get(role, 0) >= ROLE_ORDER.get(minimum, 0)

# ---- Effective roles --------------------------------------------------------
#
# Shares are stored per item. Sharing a folder writes a FolderShare for it and every
# subfolder and a DocumentShare for every document below it, and library/sharing.py
# copies them onto anything added or moved in later. So a user's role is just the
# owner check plus that item's own share record, the same rule the viewsets'
# querysets use. There is no walk up the folder tree.

def effective_role_for_folder(user: AbstractBaseUser, folder: Folder) -> Optional[str]:
    if not user.is_authenticated:
        return None
    if folder.owner_id == user.id:
        return ShareRole.COMMENTER  # Owners have all permissions, but for role comparison use COMMENTER
    return highest_role(FolderShare.objects.filter(folder=folder, user=user).values_list("role", flat=True))


def effective_role_for_document(user: AbstractBaseUser, document: Document) -> Optional[str]:
    if not user.is_authenticated:
        return None
    if document.owner_id == user.id:
        return ShareRole.COMMENTER  # Owners have all permissions, but for role comparison use COMMENTER
    return highest_role(DocumentShare.objects.filter(document=document, user=user).values_list("role", flat=True))


def effective_role_for_web_clip(user: AbstractBaseUser, web_clip: WebClip) -> Optional[str]:
    if not user.is_authenticated:
        return None
    if web_clip.owner_id == user.id:
        return ShareRole.COMMENTER
    return highest_role(WebClipShare.objects.filter(web_clip=web_clip, user=user).values_list("role", flat=True))

# ---- DRF permission classes -------------------------------------------------

class DocumentPermission(permissions.BasePermission):
    """
    SAFE (GET/HEAD/OPTIONS): viewer+
    POST (create doc): authenticated non-demo user (becomes owner)
    PATCH/PUT/DELETE: owner only (demo cannot delete)
    """

    DEMO_BLOCKED_ACTIONS = frozenset(
        {"create", "bulk_upload", "clip_from_web", "destroy", "cancel_processing"}
    )

    def has_permission(self, request, view) -> bool:
        if not request.user.is_authenticated:
            return False
        if is_demo_user(request.user):
            action = getattr(view, "action", None)
            if request.method == "DELETE" or action in self.DEMO_BLOCKED_ACTIONS:
                self.message = "The demo account cannot upload or delete documents."
                return False
        return True

    def has_object_permission(self, request, view, obj: Document) -> bool:
        if request.method in permissions.SAFE_METHODS:
            role = effective_role_for_document(request.user, obj)
            return role_at_least(role, ShareRole.VIEWER)
        if request.method == "DELETE" and is_demo_user(request.user):
            self.message = "The demo account cannot delete documents."
            return False
        if request.method in ("PATCH", "PUT", "DELETE"):
            # Only owner can modify/delete
            return obj.owner_id == request.user.id
        if request.method == "POST":
            # POST on detail endpoints are custom actions (retry_processing, cancel_processing, etc.)
            # Allow authenticated users - each action will do its own permission check
            return request.user.is_authenticated
        return False


class FolderPermission(permissions.BasePermission):
    """
    SAFE: viewer+
    POST (create folder): authenticated non-demo user (becomes owner)
    PATCH/PUT/DELETE/MOVE: owner only (demo cannot create or delete)
    """

    def has_permission(self, request, view) -> bool:
        if not request.user.is_authenticated:
            return False
        if is_demo_user(request.user) and request.method in ("POST", "DELETE"):
            self.message = "The demo account cannot create or delete folders."
            return False
        return True

    def has_object_permission(self, request, view, obj: Folder) -> bool:
        if request.method in permissions.SAFE_METHODS:
            role = effective_role_for_folder(request.user, obj)
            return role_at_least(role, ShareRole.VIEWER)
        if request.method == "DELETE" and is_demo_user(request.user):
            self.message = "The demo account cannot delete folders."
            return False
        if request.method in ("PATCH", "PUT", "DELETE"):
            # Only owner can modify/delete
            return obj.owner_id == request.user.id
        return False


class AnnotationPermission(permissions.BasePermission):
    """
    Annotations are attached to a document.
    SAFE: viewer+
    POST: commenter+
    PATCH/PUT: the author, while commenter+
    DELETE: the author while commenter+, or the document owner
    """

    def has_permission(self, request, view) -> bool:
        if request.method in permissions.SAFE_METHODS:
            return request.user.is_authenticated

        if getattr(view, "action", None) == "bulk_delete":
            # POST with {"ids": [...]}, no document. The view only deletes the
            # caller's own annotations (filters user=request.user).
            return request.user.is_authenticated

        if request.method == "POST":
            # Need document id in payload to evaluate role
            doc_id = request.data.get("document")
            if not doc_id:
                return False
            try:
                doc = Document.objects.select_related("folder", "owner").get(pk=doc_id)
            except Document.DoesNotExist:
                return False
            role = effective_role_for_document(request.user, doc)
            return role_at_least(role, ShareRole.COMMENTER)

        # For object-specific methods, defer to has_object_permission
        return request.user.is_authenticated

    def has_object_permission(self, request, view, obj: Annotation) -> bool:
        # obj.document is available
        role = effective_role_for_document(request.user, obj.document)

        if request.method in permissions.SAFE_METHODS:
            return role_at_least(role, ShareRole.VIEWER)

        if request.method in ("PATCH", "PUT", "DELETE"):
            # Authors edit and delete their own annotations while they are commenter+
            if obj.user_id == request.user.id:
                return role_at_least(role, ShareRole.COMMENTER)
            # The document owner may delete anyone's, but not edit them
            return request.method == "DELETE" and obj.document.owner_id == request.user.id

        if request.method == "POST":
            # handled in has_permission
            return False

        return False


class WebClipPermission(permissions.BasePermission):
    """
    SAFE (GET/HEAD/OPTIONS): owner or shared viewer+ (chat_history is checked owner-only in the view).
    PATCH/DELETE: owner only (demo account cannot modify or delete).
    """

    def has_permission(self, request, view) -> bool:
        if not request.user.is_authenticated:
            return False
        if request.method not in permissions.SAFE_METHODS and is_demo_user(request.user):
            self.message = "The demo account cannot modify or delete articles."
            return False
        return True

    def has_object_permission(self, request, view, obj: WebClip) -> bool:
        if request.method in permissions.SAFE_METHODS:
            role = effective_role_for_web_clip(request.user, obj)
            return role_at_least(role, ShareRole.VIEWER)
        if is_demo_user(request.user):
            self.message = "The demo account cannot modify or delete articles."
            return False
        if request.method in ("PATCH", "PUT", "DELETE"):
            return obj.owner_id == request.user.id
        return False
