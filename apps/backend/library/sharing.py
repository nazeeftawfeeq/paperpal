"""
Keeping per-item share records in step with folder shares.

Access is stored per item: sharing a folder creates a FolderShare for it and every
subfolder, and a DocumentShare for every document below it (FolderShareViewSet).
Anything that later lands inside a shared folder (a new upload, a new subfolder, or a
document or folder moved in) must get the same shares, or the people the folder is
shared with can't see it. Call the functions here whenever that happens.
"""

from __future__ import annotations

from rest_framework.exceptions import PermissionDenied

from .models import Document, DocumentShare, Folder, FolderShare, WebClip, WebClipShare


def _parent_shares(folder_id):
    if not folder_id:
        return []
    return list(FolderShare.objects.filter(folder_id=folder_id))


def _grant(shares, *, documents=(), folders=(), web_clips=()):
    """Give each share's user the same access to these documents, folders, and web clips (keeps existing shares)."""
    for share in shares:
        defaults = {"role": share.role, "can_reshare": share.can_reshare, "created_by": share.created_by}
        for folder in folders:
            if folder.owner_id != share.user_id:
                FolderShare.objects.get_or_create(folder=folder, user=share.user, defaults=defaults)
        for document in documents:
            if document.owner_id != share.user_id:
                DocumentShare.objects.get_or_create(document=document, user=share.user, defaults=defaults)
        for web_clip in web_clips:
            if web_clip.owner_id != share.user_id:
                WebClipShare.objects.get_or_create(web_clip=web_clip, user=share.user, defaults=defaults)


def inherit_shares_for_document(document: Document) -> None:
    """A document was created in or moved into a folder: copy that folder's shares onto it."""
    _grant(_parent_shares(document.folder_id), documents=[document])


def inherit_shares_for_web_clip(web_clip: WebClip) -> None:
    """A web clip (article) was created in or moved into a folder: copy that folder's shares onto it."""
    _grant(_parent_shares(web_clip.folder_id), web_clips=[web_clip])


def folder_subtree(folder: Folder):
    """The folder plus all its subfolders (list), and every document inside them (queryset)."""
    folders = [folder]
    frontier = [folder.id]
    while frontier:
        children = list(Folder.objects.filter(parent_id__in=frontier))
        folders.extend(children)
        frontier = [child.id for child in children]
    return folders, Document.objects.filter(folder__in=folders)


def folder_subtree_items(folder: Folder):
    """The folder plus all its subfolders (list), every document (queryset), and every web clip (queryset)."""
    folders, documents = folder_subtree(folder)
    return folders, documents, WebClip.objects.filter(folder__in=folders)


def inherit_shares_for_folder_tree(folder: Folder) -> None:
    """
    A folder was created in or moved into a parent: copy the parent's shares onto the
    folder, its subfolders, and every document and web clip inside them.
    """
    shares = _parent_shares(folder.parent_id)
    if not shares:
        return
    folders, documents, web_clips = folder_subtree_items(folder)
    _grant(shares, documents=documents, folders=folders, web_clips=web_clips)


def move_breaks_sharing(old_folder_id, new_folder_id) -> bool:
    """
    Whether moving a shared item from ``old_folder_id`` to ``new_folder_id`` (None = root)
    should remove its shares. The same rules apply to documents and folders:

    1. Moving out of a shared folder: unshare (it leaves the shared context).
    2. Moving into a folder that isn't shared: unshare.
    3. Otherwise (e.g. an unshared item's direct shares, moved to root or into a
       shared folder): keep the shares.
    """
    if old_folder_id and FolderShare.objects.filter(folder_id=old_folder_id).exists():
        return True
    if new_folder_id and not FolderShare.objects.filter(folder_id=new_folder_id).exists():
        return True
    return False


class UnshareConfirmationRequired(PermissionDenied):
    """
    403 asking the client to repeat the move with ?confirm_unshare=true.

    Sets ``detail`` directly so DRF sends the payload as-is (raising PermissionDenied
    with a dict turns every value, e.g. share_count, into a string).
    """

    def __init__(self, shares):
        super().__init__()
        self.detail = unshare_confirmation(shares)


def unshare_confirmation(shares) -> dict:
    """The payload for UnshareConfirmationRequired."""
    users = {}
    for share in shares:
        users.setdefault(share.user_id, share.user)
    shared_users = [{"id": u.id, "username": u.username, "email": u.email} for u in users.values()]
    return {
        "requires_confirmation": True,
        "share_count": len(shared_users),
        "shared_users": shared_users,
        "message": "Moving this will unshare it. Add ?confirm_unshare=true to proceed.",
    }
