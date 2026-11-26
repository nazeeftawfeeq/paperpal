"""
Keeping per-item share records in step with folder shares.

Access is stored per item: sharing a folder creates a FolderShare for it and every
subfolder, and a DocumentShare for every document below it (FolderShareViewSet).
Anything that later lands inside a shared folder (a new upload, a new subfolder, or a
document or folder moved in) must get the same shares, or the people the folder is
shared with can't see it. Call the functions here whenever that happens.
"""

from __future__ import annotations

from .models import Document, DocumentShare, Folder, FolderShare


def _parent_shares(folder_id):
    if not folder_id:
        return []
    return list(FolderShare.objects.filter(folder_id=folder_id))


def _grant(shares, *, documents=(), folders=()):
    """Give each share's user the same access to these documents and folders (keeps existing shares)."""
    for share in shares:
        defaults = {"role": share.role, "can_reshare": share.can_reshare, "created_by": share.created_by}
        for folder in folders:
            if folder.owner_id != share.user_id:
                FolderShare.objects.get_or_create(folder=folder, user=share.user, defaults=defaults)
        for document in documents:
            if document.owner_id != share.user_id:
                DocumentShare.objects.get_or_create(document=document, user=share.user, defaults=defaults)


def inherit_shares_for_document(document: Document) -> None:
    """A document was created in or moved into a folder: copy that folder's shares onto it."""
    _grant(_parent_shares(document.folder_id), documents=[document])


def inherit_shares_for_folder_tree(folder: Folder) -> None:
    """
    A folder was created in or moved into a parent: copy the parent's shares onto the
    folder, its subfolders and every document inside them.
    """
    shares = _parent_shares(folder.parent_id)
    if not shares:
        return
    folders = [folder]
    frontier = [folder.id]
    while frontier:
        children = list(Folder.objects.filter(parent_id__in=frontier))
        folders.extend(children)
        frontier = [child.id for child in children]
    documents = Document.objects.filter(folder__in=folders)
    _grant(shares, documents=documents, folders=folders)
