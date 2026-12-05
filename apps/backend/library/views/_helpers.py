import logging
from typing import List

from ..models import (
    Document,
    DocumentShare,
    Folder,
    FolderShare,
    ProcessingStatus,
    WebClip,
    WebClipShare,
)

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# Helpers - NO MORE INHERITED SHARES, everything is direct
# ---------------------------------------------------------------------------

def _shared_folder_ids_for(user) -> List[int]:
    """Get IDs of folders directly shared with user"""
    return list(FolderShare.objects.filter(user=user).values_list("folder_id", flat=True))


def _shared_document_ids_for(user) -> List[int]:
    """Get IDs of documents directly shared with user"""
    return list(DocumentShare.objects.filter(user=user).values_list("document_id", flat=True))


def _shared_web_clip_ids_for(user) -> List[int]:
    """Get IDs of web clips (articles) directly shared with user"""
    return list(WebClipShare.objects.filter(user=user).values_list("web_clip_id", flat=True))


def _get_all_descendant_folders(folder: Folder) -> List[Folder]:
    """Get all descendant folders recursively"""
    descendants = []
    children = Folder.objects.filter(parent=folder)
    for child in children:
        descendants.append(child)
        descendants.extend(_get_all_descendant_folders(child))
    return descendants


def _get_all_descendant_documents(folder: Folder) -> List[Document]:
    """Get all documents in folder and all descendant folders"""
    all_folders = [folder] + _get_all_descendant_folders(folder)
    return list(Document.objects.filter(folder__in=all_folders))


def _get_all_descendant_web_clips(folder: Folder) -> List[WebClip]:
    """Get all web clips (articles) in folder and all descendant folders"""
    all_folders = [folder] + _get_all_descendant_folders(folder)
    return list(WebClip.objects.filter(folder__in=all_folders))


def _get_ancestor_folders(folder: Folder) -> List[Folder]:
    """Get all ancestor folders by traversing the parent chain"""
    ancestors = []
    current = folder.parent
    while current:
        ancestors.append(current)
        current = current.parent
    return ancestors


def _share_folder_hierarchy(folder: Folder, user, role: str, can_reshare: bool, created_by):
    """
    Automatically create FolderShare records for the given folder and all its ancestors.
    This ensures that when a document is shared, the user can see the folder hierarchy.
    """
    folders_to_share = [folder] + _get_ancestor_folders(folder)

    for f in folders_to_share:
        # Use get_or_create to avoid duplicate shares
        FolderShare.objects.get_or_create(
            folder=f,
            user=user,
            defaults={
                'role': role,
                'can_reshare': can_reshare,
                'created_by': created_by
            }
        )


def _should_unshare_folder(folder: Folder, user):
    """
    Check if a folder should remain shared with a user.
    Returns False if there are any documents or subfolders still shared with the user.
    """
    # Check if any documents or web clips in this folder are shared with the user
    has_shared_docs = DocumentShare.objects.filter(
        document__folder=folder,
        user=user
    ).exists()

    if has_shared_docs:
        return False

    has_shared_clips = WebClipShare.objects.filter(
        web_clip__folder=folder,
        user=user
    ).exists()

    if has_shared_clips:
        return False

    # Check if any subfolders or their descendants are shared
    descendants = _get_all_descendant_folders(folder)
    for desc in descendants:
        if FolderShare.objects.filter(folder=desc, user=user).exists():
            return False
        if DocumentShare.objects.filter(document__folder=desc, user=user).exists():
            return False
        if WebClipShare.objects.filter(web_clip__folder=desc, user=user).exists():
            return False

    return True


def _queue_web_clip_processing(web_clip):
    """Queue summary + embeddings for a new web clip. A broker outage must not fail the clip."""
    from ..tasks import process_web_clip_task
    try:
        process_web_clip_task.delay(web_clip.id)
    except Exception:
        logger.exception("Failed to queue processing for web clip %s", web_clip.id)
        web_clip.processing_status = ProcessingStatus.FAILED
        web_clip.save(update_fields=['processing_status'])
