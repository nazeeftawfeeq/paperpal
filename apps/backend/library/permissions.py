from typing import Iterable, Optional, Sequence, Tuple, List
from django.db.models import Q
from rest_framework import permissions
from django.contrib.auth.models import AbstractBaseUser

from .models import (
    Document,
    Folder,
    Annotation,
    FolderShare,
    DocumentShare,
    ShareRole,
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

# ---- Ancestors --------------------------------------------------------------

def folder_ancestor_ids(folder: Optional[Folder]) -> List[int]:
    """
    Return ancestor folder IDs from materialized path. Works whether `path`
    includes self or only ancestors. Returns [] for root.
    """
    if not folder or not getattr(folder, "path", None):
        return []
    parts = [p for p in str(folder.path).split("/") if p]
    ids = []
    for p in parts:
        try:
            ids.append(int(p))
        except ValueError:
            continue
    # If self ID included, drop it from ancestor list
    if folder.id in ids:
        ids = [i for i in ids if i != folder.id]
    return ids

# ---- Effective roles --------------------------------------------------------

def effective_role_for_folder(user: AbstractBaseUser, folder: Folder) -> Optional[str]:
    if not user.is_authenticated:
        return None
    if folder.owner_id == user.id:
        return ShareRole.COMMENTER  # Owners have all permissions, but for role comparison use COMMENTER

    # Direct share
    direct = FolderShare.objects.filter(folder=folder, user=user).values_list("role", flat=True)

    # Inherited: any ancestor that is directly shared
    ancestors = folder_ancestor_ids(folder)

    # ADD THIS: If we have a parent but no ancestors found, try parent directly
    if not ancestors and folder.parent_id:
        ancestors = [folder.parent_id]

    inh = FolderShare.objects.filter(folder_id__in=ancestors, user=user).values_list("role", flat=True)

    return highest_role(list(direct) + list(inh))

def effective_role_for_document(user: AbstractBaseUser, document: Document) -> Optional[str]:
    if not user.is_authenticated:
        return None
    if document.owner_id == user.id:
        return ShareRole.COMMENTER  # Owners have all permissions, but for role comparison use COMMENTER

    # 1) Direct document share
    direct = list(
        DocumentShare.objects.filter(document=document, user=user)
        .values_list("role", flat=True)
    )
    if direct:
        return highest_role(direct)

    # 2) Inherit from the document's folder (this checks both direct share on
    #    the folder itself and any ancestor shares).
    if document.folder_id:
        return effective_role_for_folder(user, document.folder)

    return None

# ---- DRF permission classes -------------------------------------------------

class DocumentPermission(permissions.BasePermission):
    """
    SAFE (GET/HEAD/OPTIONS): viewer+
    POST (create doc): authenticated user (becomes owner)
    PATCH/PUT/DELETE: owner only
    """

    def has_permission(self, request, view) -> bool:
        if request.method in permissions.SAFE_METHODS:
            return request.user.is_authenticated  # queryset will restrict
        if request.method == "POST":
            return request.user.is_authenticated
        # For object-scoped methods, defer to has_object_permission
        return request.user.is_authenticated

    def has_object_permission(self, request, view, obj: Document) -> bool:
        if request.method in permissions.SAFE_METHODS:
            role = effective_role_for_document(request.user, obj)
            return role_at_least(role, ShareRole.VIEWER)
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
    POST (create folder): authenticated (becomes owner)
    PATCH/PUT/DELETE/MOVE: owner only
    """
    def has_permission(self, request, view) -> bool:
        if request.method in permissions.SAFE_METHODS:
            return request.user.is_authenticated
        if request.method == "POST":
            return request.user.is_authenticated
        return request.user.is_authenticated

    def has_object_permission(self, request, view, obj: Folder) -> bool:
        if request.method in permissions.SAFE_METHODS:
            role = effective_role_for_folder(request.user, obj)
            return role_at_least(role, ShareRole.VIEWER)
        if request.method in ("PATCH", "PUT", "DELETE"):
            # Only owner can modify/delete
            return obj.owner_id == request.user.id
        return False


class AnnotationPermission(permissions.BasePermission):
    """
    Annotations are attached to a document.
    SAFE: viewer+
    POST: commenter+
    DELETE/PATCH/PUT:
       - if user is author => commenter+
       - else => editor+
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
            # Author can modify/delete their own annotations with commenter+
            if obj.user_id == request.user.id:
                return role_at_least(role, ShareRole.COMMENTER)
            # Others can only delete if they are the document owner
            return obj.document.owner_id == request.user.id

        if request.method == "POST":
            # handled in has_permission
            return False

        return False
