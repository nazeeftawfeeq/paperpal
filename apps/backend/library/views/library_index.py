from datetime import timezone as dt_timezone

from django.db.models import Count, Exists, IntegerField, OuterRef, Q, Subquery, Value
from django.db.models.functions import Coalesce
from django.utils import timezone
from rest_framework import permissions
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.serializers import user_display_name

from ..models import (
    Annotation,
    Document,
    DocumentNote,
    DocumentShare,
    Folder,
    FolderShare,
    ProcessingStatus,
    ReadingState,
    WebClip,
    WebClipShare,
)


def _iso_utc(dt) -> str | None:
    if dt is None:
        return None
    if timezone.is_aware(dt):
        dt = dt.astimezone(dt_timezone.utc)
    return dt.isoformat().replace("+00:00", "Z")


class LibraryIndexView(APIView):
    """
    Lightweight, constant-query snapshot of every folder, document, and article (`WebClip`)
    visible to the authenticated user (`GET /api/v1/library/index/`).

    Query budget: 6 SQL queries total regardless of library size (FolderShare, Folder,
    DocumentShare, Document, WebClipShare, WebClip). Zero AI calls and zero R2 presigned URL signing.
    """

    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        u = request.user
        generated_at = _iso_utc(timezone.now())

        # 1. Shared folder map: {folder_id: (role, share_created_at)}
        folder_shares = {
            folder_id: (role, created_at)
            for folder_id, role, created_at in FolderShare.objects.filter(user=u).values_list(
                "folder_id", "role", "created_at"
            )
        }

        # 2. All owned + shared folders in one query
        folder_filter = Q(owner=u)
        if folder_shares:
            folder_filter |= Q(id__in=folder_shares.keys())

        folders_qs = (
            Folder.objects.filter(folder_filter)
            .select_related("owner")
            .only(
                "id",
                "name",
                "parent_id",
                "owner_id",
                "owner__username",
                "owner__first_name",
                "owner__last_name",
                "created_at",
            )
            .annotate(
                has_shares=Exists(FolderShare.objects.filter(folder=OuterRef("pk"))),
            )
            .order_by("name", "id")
        )
        folder_rows = list(folders_qs)
        visible_folder_ids = {f.id for f in folder_rows}

        folders_payload = []
        for f in folder_rows:
            is_owner = f.owner_id == u.id
            if is_owner:
                my_role = "owner"
                owner_name = None
                created_at = f.created_at
            else:
                share_role, share_created_at = folder_shares[f.id]
                my_role = share_role
                owner_name = user_display_name(f.owner)
                created_at = share_created_at

            folders_payload.append(
                {
                    "id": f.id,
                    "name": f.name,
                    "parent": f.parent_id if f.parent_id in visible_folder_ids else None,
                    "my_role": my_role,
                    "is_shared": bool(f.has_shares) or not is_owner,
                    "owner_name": owner_name,
                    "created_at": _iso_utc(created_at),
                }
            )

        # 3. Shared document map: {document_id: (role, share_created_at)}
        doc_shares = {
            document_id: (role, created_at)
            for document_id, role, created_at in DocumentShare.objects.filter(user=u).values_list(
                "document_id", "role", "created_at"
            )
        }

        # 4. All owned documents (every status) + shared COMPLETED documents in one query
        doc_filter = Q(owner=u)
        if doc_shares:
            doc_filter |= Q(id__in=doc_shares.keys(), processing_status=ProcessingStatus.COMPLETED)

        docs_qs = (
            Document.objects.filter(doc_filter)
            .select_related("owner")
            .only(
                "id",
                "owner_id",
                "owner__username",
                "owner__first_name",
                "owner__last_name",
                "folder_id",
                "title",
                "extracted_title",
                "author",
                "publication_year",
                "journal",
                "doi",
                "url",
                "created_at",
                "updated_at",
                "processing_status",
                "ai_skipped",
                "processing_error",
                "page_count",
                "size_bytes",
            )
            .annotate(
                has_shares=Exists(DocumentShare.objects.filter(document=OuterRef("pk"))),
                last_read_at=Subquery(
                    ReadingState.objects.filter(user=u, document=OuterRef("pk")).values("updated_at")[:1]
                ),
                last_read_page_index=Subquery(
                    ReadingState.objects.filter(user=u, document=OuterRef("pk")).values("page_index")[:1]
                ),
                has_note=Exists(
                    DocumentNote.objects.filter(user=u, document=OuterRef("pk")).exclude(content_text="")
                ),
                annotation_count=Coalesce(
                    Subquery(
                        Annotation.objects.filter(document=OuterRef("pk"))
                        .values("document")
                        .annotate(c=Count("id"))
                        .values("c")[:1],
                        output_field=IntegerField(),
                    ),
                    Value(0),
                    output_field=IntegerField(),
                ),
            )
            .order_by("-created_at", "-id")
        )

        documents_payload = []
        for d in docs_qs:
            is_owner = d.owner_id == u.id
            if is_owner:
                my_role = "owner"
                owner_name = None
                created_at = d.created_at
            else:
                share_role, share_created_at = doc_shares[d.id]
                my_role = share_role
                owner_name = user_display_name(d.owner)
                created_at = share_created_at

            last_read_page = (
                d.last_read_page_index + 1 if d.last_read_page_index is not None else None
            )

            documents_payload.append(
                {
                    "id": d.id,
                    "title": d.title,
                    "extracted_title": d.extracted_title,
                    "author": d.author,
                    "publication_year": d.publication_year,
                    "journal": d.journal,
                    "doi": d.doi,
                    "url": d.url,
                    "folder": d.folder_id if d.folder_id in visible_folder_ids else None,
                    "created_at": _iso_utc(created_at),
                    "updated_at": _iso_utc(d.updated_at),
                    "my_role": my_role,
                    "is_shared": bool(d.has_shares) or not is_owner,
                    "owner_name": owner_name,
                    "processing_status": d.processing_status,
                    "ai_skipped": d.ai_skipped,
                    "processing_error": d.processing_error,
                    "page_count": d.page_count,
                    "size_bytes": d.size_bytes,
                    "last_read_at": _iso_utc(d.last_read_at),
                    "last_read_page": last_read_page,
                    "annotation_count": int(d.annotation_count),
                    "has_note": bool(d.has_note),
                }
            )

        # 5. Shared web clip (article) map: {web_clip_id: (role, share_created_at)}
        web_clip_shares = {
            clip_id: (role, created_at)
            for clip_id, role, created_at in WebClipShare.objects.filter(user=u).values_list(
                "web_clip_id", "role", "created_at"
            )
        }

        # 6. All owned articles (every status) + shared COMPLETED articles in one query
        clip_filter = Q(owner=u)
        if web_clip_shares:
            clip_filter |= Q(id__in=web_clip_shares.keys(), processing_status=ProcessingStatus.COMPLETED)

        clips_qs = (
            WebClip.objects.filter(clip_filter)
            .select_related("owner")
            .only(
                "id",
                "owner_id",
                "owner__username",
                "owner__first_name",
                "owner__last_name",
                "folder_id",
                "url",
                "title",
                "author",
                "domain",
                "site_name",
                "published_date",
                "excerpt",
                "reading_time_minutes",
                "created_at",
                "processing_status",
                "has_embeddings",
            )
            .annotate(
                has_shares=Exists(WebClipShare.objects.filter(web_clip=OuterRef("pk"))),
            )
            .order_by("-created_at", "-id")
        )

        web_clips_payload = []
        for c in clips_qs:
            is_owner = c.owner_id == u.id
            if is_owner:
                my_role = "owner"
                owner_name = None
                created_at = c.created_at
            else:
                share_role, share_created_at = web_clip_shares[c.id]
                my_role = share_role
                owner_name = user_display_name(c.owner)
                created_at = share_created_at

            web_clips_payload.append(
                {
                    "id": c.id,
                    "url": c.url,
                    "title": c.title,
                    "author": c.author,
                    "domain": c.domain,
                    "site_name": c.site_name,
                    "published_date": c.published_date,
                    "excerpt": c.excerpt,
                    "reading_time_minutes": c.reading_time_minutes,
                    "folder": c.folder_id if c.folder_id in visible_folder_ids else None,
                    "created_at": _iso_utc(created_at),
                    "my_role": my_role,
                    "is_shared": bool(c.has_shares) or not is_owner,
                    "owner_name": owner_name,
                    "processing_status": c.processing_status,
                    "has_embeddings": c.has_embeddings,
                }
            )

        return Response(
            {
                "generated_at": generated_at,
                "folders": folders_payload,
                "documents": documents_payload,
                "web_clips": web_clips_payload,
            }
        )
