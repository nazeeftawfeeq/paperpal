"""Tests for GET /api/v1/library/index/ and N+1 guards on DocumentViewSet / FolderViewSet."""

import shutil
import tempfile
import uuid
from datetime import timedelta
from unittest import mock

from django.contrib.auth.models import User
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.test import TestCase, override_settings
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.demo import get_or_create_demo_user
from library.models import (
    Annotation,
    AnnotationKind,
    Document,
    DocumentNote,
    DocumentShare,
    Folder,
    FolderShare,
    ProcessingStatus,
    ReadingState,
    ShareRole,
    WebClip,
    WebClipShare,
)
from library.testing import make_pdf_bytes

INDEX_URL = "/api/v1/library/index/"


class LibraryIndexTestCase(TestCase):
    def setUp(self):
        self._media_dir = tempfile.mkdtemp(prefix="paperpal-index-test-")
        self._media_override = override_settings(MEDIA_ROOT=self._media_dir)
        self._media_override.enable()

        self.owner = User.objects.create_user(
            username="alice",
            email="alice@example.com",
            password="pass",
            first_name="Alice",
            last_name="Researcher",
        )
        self.commenter = User.objects.create_user(
            username="bob",
            email="bob@example.com",
            password="pass",
            first_name="Bob",
            last_name="Collab",
        )
        self.viewer = User.objects.create_user(
            username="carol",
            email="carol@example.com",
            password="pass",
        )
        self.pdf_bytes = make_pdf_bytes("Sample research paper")

    def tearDown(self):
        self._media_override.disable()
        shutil.rmtree(self._media_dir, ignore_errors=True)

    def _client_for(self, user: User) -> APIClient:
        client = APIClient()
        client.force_authenticate(user=user)
        return client

    def _make_doc(
        self,
        owner: User,
        title: str,
        *,
        folder: Folder | None = None,
        status: str = ProcessingStatus.COMPLETED,
        ai_skipped: bool = False,
        processing_error: str = "",
        extracted_title: str = "",
        author: str = "",
        publication_year: int | None = None,
        journal: str = "",
        doi: str = "",
        page_count: int = 10,
    ) -> Document:
        return Document.objects.create(
            owner=owner,
            folder=folder,
            title=title,
            file=SimpleUploadedFile(f"{title}.pdf", self.pdf_bytes, content_type="application/pdf"),
            processing_status=status,
            ai_skipped=ai_skipped,
            processing_error=processing_error,
            extracted_title=extracted_title,
            author=author,
            publication_year=publication_year,
            journal=journal,
            doi=doi,
            page_count=page_count,
            summary="Long summary that must not be serialized in index",
            full_text="Full text that must not be serialized in index",
        )

    def test_requires_authentication(self):
        res = APIClient().get(INDEX_URL)
        self.assertEqual(res.status_code, 401)

    def test_owner_sees_all_statuses_and_exact_payload_shape(self):
        folder = Folder.objects.create(owner=self.owner, name="Thesis")
        sub = Folder.objects.create(owner=self.owner, name="Chapter 1", parent=folder)

        docs = {}
        for st in ProcessingStatus.values:
            docs[st] = self._make_doc(
                self.owner,
                f"paper-{st}",
                folder=sub if st == ProcessingStatus.COMPLETED else None,
                status=st,
                ai_skipped=(st == ProcessingStatus.COMPLETED),
                processing_error="OCR timed out" if st == ProcessingStatus.FAILED else "",
                extracted_title=f"Extracted {st}",
                author="Wei et al.",
                publication_year=2024,
                journal="NeurIPS",
                doi="10.1234/test",
                page_count=42,
            )

        res = self._client_for(self.owner).get(INDEX_URL)
        self.assertEqual(res.status_code, 200)
        data = res.json()

        self.assertIn("generated_at", data)
        self.assertTrue(data["generated_at"].endswith("Z"))

        folders_by_id = {f["id"]: f for f in data["folders"]}
        self.assertEqual(set(folders_by_id.keys()), {folder.id, sub.id})
        self.assertEqual(
            set(folders_by_id[folder.id].keys()),
            {"id", "name", "parent", "my_role", "is_shared", "owner_name", "created_at"},
        )
        self.assertIsNone(folders_by_id[folder.id]["parent"])
        self.assertEqual(folders_by_id[sub.id]["parent"], folder.id)
        self.assertEqual(folders_by_id[folder.id]["my_role"], "owner")
        self.assertIsNone(folders_by_id[folder.id]["owner_name"])
        self.assertFalse(folders_by_id[folder.id]["is_shared"])

        docs_by_id = {d["id"]: d for d in data["documents"]}
        self.assertEqual(set(docs_by_id.keys()), {d.id for d in docs.values()})

        completed = docs_by_id[docs[ProcessingStatus.COMPLETED].id]
        expected_doc_keys = {
            "id",
            "title",
            "extracted_title",
            "author",
            "publication_year",
            "journal",
            "doi",
            "url",
            "folder",
            "created_at",
            "updated_at",
            "my_role",
            "is_shared",
            "owner_name",
            "processing_status",
            "ai_skipped",
            "processing_error",
            "page_count",
            "size_bytes",
            "last_read_at",
            "last_read_page",
            "annotation_count",
            "has_note",
        }
        self.assertEqual(set(completed.keys()), expected_doc_keys)
        self.assertEqual(completed["folder"], sub.id)
        self.assertEqual(completed["extracted_title"], "Extracted completed")
        self.assertEqual(completed["author"], "Wei et al.")
        self.assertEqual(completed["publication_year"], 2024)
        self.assertEqual(completed["journal"], "NeurIPS")
        self.assertEqual(completed["doi"], "10.1234/test")
        self.assertEqual(completed["my_role"], "owner")
        self.assertIsNone(completed["owner_name"])
        self.assertFalse(completed["is_shared"])
        self.assertTrue(completed["ai_skipped"])
        self.assertEqual(completed["page_count"], 42)
        self.assertIsNone(completed["last_read_at"])
        self.assertIsNone(completed["last_read_page"])
        self.assertEqual(completed["annotation_count"], 0)
        self.assertFalse(completed["has_note"])

        failed = docs_by_id[docs[ProcessingStatus.FAILED].id]
        self.assertEqual(failed["processing_status"], ProcessingStatus.FAILED)
        self.assertEqual(failed["processing_error"], "OCR timed out")

    def test_shared_visibility_nested_roots_and_no_private_folder_leak(self):
        private_root = Folder.objects.create(owner=self.owner, name="Private Root")
        shared_sub = Folder.objects.create(owner=self.owner, name="Shared Sub", parent=private_root)
        nested_child = Folder.objects.create(owner=self.owner, name="Nested Child", parent=shared_sub)

        doc_in_shared_sub = self._make_doc(self.owner, "in-shared-sub", folder=shared_sub)
        doc_single_nested = self._make_doc(self.owner, "single-nested", folder=private_root)
        doc_pending_shared = self._make_doc(
            self.owner, "pending-shared", folder=shared_sub, status=ProcessingStatus.PENDING
        )
        doc_failed_shared = self._make_doc(
            self.owner, "failed-shared", folder=shared_sub, status=ProcessingStatus.FAILED
        )
        doc_private = self._make_doc(self.owner, "private-doc", folder=private_root)

        # Share shared_sub + nested_child + docs with commenter, but NOT private_root
        fs_sub = FolderShare.objects.create(
            folder=shared_sub, user=self.commenter, role=ShareRole.COMMENTER, created_by=self.owner
        )
        FolderShare.objects.create(
            folder=nested_child, user=self.commenter, role=ShareRole.COMMENTER, created_by=self.owner
        )
        ds_in_sub = DocumentShare.objects.create(
            document=doc_in_shared_sub, user=self.commenter, role=ShareRole.COMMENTER, created_by=self.owner
        )
        DocumentShare.objects.create(
            document=doc_single_nested, user=self.commenter, role=ShareRole.VIEWER, created_by=self.owner
        )
        DocumentShare.objects.create(
            document=doc_pending_shared, user=self.commenter, role=ShareRole.COMMENTER, created_by=self.owner
        )
        DocumentShare.objects.create(
            document=doc_failed_shared, user=self.commenter, role=ShareRole.COMMENTER, created_by=self.owner
        )

        # Give the share records distinct timestamps in the future to verify shared created_at
        share_ts = timezone.now() + timedelta(days=2)
        FolderShare.objects.filter(pk=fs_sub.pk).update(created_at=share_ts)
        DocumentShare.objects.filter(pk=ds_in_sub.pk).update(created_at=share_ts)

        # Share single_nested with viewer (who has username-only owner check on carol too)
        DocumentShare.objects.create(
            document=doc_single_nested, user=self.viewer, role=ShareRole.VIEWER, created_by=self.owner
        )

        # Commenter check
        res = self._client_for(self.commenter).get(INDEX_URL)
        self.assertEqual(res.status_code, 200)
        data = res.json()

        folders_by_id = {f["id"]: f for f in data["folders"]}
        self.assertEqual(set(folders_by_id.keys()), {shared_sub.id, nested_child.id})
        # Private parent ID MUST NOT leak
        self.assertNotIn(private_root.id, folders_by_id)
        self.assertIsNone(folders_by_id[shared_sub.id]["parent"])
        self.assertEqual(folders_by_id[nested_child.id]["parent"], shared_sub.id)
        self.assertEqual(folders_by_id[shared_sub.id]["my_role"], ShareRole.COMMENTER)
        self.assertTrue(folders_by_id[shared_sub.id]["is_shared"])
        self.assertEqual(folders_by_id[shared_sub.id]["owner_name"], "Alice Researcher")
        self.assertEqual(
            folders_by_id[shared_sub.id]["created_at"],
            share_ts.isoformat().replace("+00:00", "Z"),
        )

        docs_by_id = {d["id"]: d for d in data["documents"]}
        # Only COMPLETED shared documents appear; private, pending, and failed are excluded
        self.assertEqual(set(docs_by_id.keys()), {doc_in_shared_sub.id, doc_single_nested.id})
        self.assertNotIn(doc_private.id, docs_by_id)
        self.assertNotIn(doc_pending_shared.id, docs_by_id)
        self.assertNotIn(doc_failed_shared.id, docs_by_id)

        # Nested shared doc whose parent is invisible appears at root (folder=None)
        self.assertIsNone(docs_by_id[doc_single_nested.id]["folder"])
        self.assertEqual(docs_by_id[doc_single_nested.id]["my_role"], ShareRole.VIEWER)
        self.assertTrue(docs_by_id[doc_single_nested.id]["is_shared"])
        self.assertEqual(docs_by_id[doc_single_nested.id]["owner_name"], "Alice Researcher")

        # Doc inside visible shared_sub keeps its folder id and uses share created_at
        self.assertEqual(docs_by_id[doc_in_shared_sub.id]["folder"], shared_sub.id)
        self.assertEqual(docs_by_id[doc_in_shared_sub.id]["my_role"], ShareRole.COMMENTER)
        self.assertEqual(
            docs_by_id[doc_in_shared_sub.id]["created_at"],
            share_ts.isoformat().replace("+00:00", "Z"),
        )

        # Owner still sees is_shared=True on shared items and False on unshared private items
        owner_data = self._client_for(self.owner).get(INDEX_URL).json()
        owner_docs = {d["id"]: d for d in owner_data["documents"]}
        owner_folders = {f["id"]: f for f in owner_data["folders"]}
        self.assertFalse(owner_folders[private_root.id]["is_shared"])
        self.assertTrue(owner_folders[shared_sub.id]["is_shared"])
        self.assertFalse(owner_docs[doc_private.id]["is_shared"])
        self.assertTrue(owner_docs[doc_single_nested.id]["is_shared"])

        # Viewer sees only the doc shared with them, with folder=None
        viewer_data = self._client_for(self.viewer).get(INDEX_URL).json()
        self.assertEqual(viewer_data["folders"], [])
        self.assertEqual([d["id"] for d in viewer_data["documents"]], [doc_single_nested.id])
        self.assertIsNone(viewer_data["documents"][0]["folder"])
        self.assertEqual(viewer_data["documents"][0]["my_role"], ShareRole.VIEWER)

    def test_reading_state_notes_isolation_and_annotation_count(self):
        doc = self._make_doc(self.owner, "shared-study", page_count=20)
        DocumentShare.objects.create(
            document=doc, user=self.commenter, role=ShareRole.COMMENTER, created_by=self.owner
        )
        DocumentShare.objects.create(
            document=doc, user=self.viewer, role=ShareRole.VIEWER, created_by=self.owner
        )

        # Owner has reading state on page index 4 (1-based page 5) and a non-empty note
        ReadingState.objects.create(user=self.owner, document=doc, page_index=4)
        DocumentNote.objects.create(
            user=self.owner,
            document=doc,
            content={"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Key"}]}]},
            content_text="Key",
        )

        # Commenter has an EMPTY note and reading state on page index 1 (page 2)
        ReadingState.objects.create(user=self.commenter, document=doc, page_index=1)
        DocumentNote.objects.create(
            user=self.commenter,
            document=doc,
            content={"type": "doc", "content": []},
            content_text="",
        )

        # Annotations by both owner and commenter
        Annotation.objects.create(
            document=doc, user=self.owner, client_id=uuid.uuid4(), kind=AnnotationKind.HIGHLIGHT, page_index=0
        )
        Annotation.objects.create(
            document=doc, user=self.commenter, client_id=uuid.uuid4(), kind=AnnotationKind.NOTE, page_index=1
        )
        Annotation.objects.create(
            document=doc, user=self.commenter, client_id=uuid.uuid4(), kind=AnnotationKind.HIGHLIGHT, page_index=2
        )

        owner_doc = self._client_for(self.owner).get(INDEX_URL).json()["documents"][0]
        self.assertEqual(owner_doc["last_read_page"], 5)
        self.assertIsNotNone(owner_doc["last_read_at"])
        self.assertTrue(owner_doc["has_note"])
        self.assertEqual(owner_doc["annotation_count"], 3)

        commenter_doc = self._client_for(self.commenter).get(INDEX_URL).json()["documents"][0]
        self.assertEqual(commenter_doc["last_read_page"], 2)
        self.assertIsNotNone(commenter_doc["last_read_at"])
        self.assertFalse(commenter_doc["has_note"])  # empty content_text -> False
        self.assertEqual(commenter_doc["annotation_count"], 3)

        viewer_doc = self._client_for(self.viewer).get(INDEX_URL).json()["documents"][0]
        self.assertIsNone(viewer_doc["last_read_page"])
        self.assertIsNone(viewer_doc["last_read_at"])
        self.assertFalse(viewer_doc["has_note"])
        self.assertEqual(viewer_doc["annotation_count"], 3)

    def test_demo_user_index_access(self):
        demo = get_or_create_demo_user()
        folder = Folder.objects.create(owner=demo, name="Demo Folder")
        doc = self._make_doc(demo, "demo-paper", folder=folder)
        ReadingState.objects.create(user=demo, document=doc, page_index=2)

        res = self._client_for(demo).get(INDEX_URL)
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(len(data["folders"]), 1)
        self.assertEqual(len(data["documents"]), 1)
        self.assertEqual(data["documents"][0]["last_read_page"], 3)

    def test_constant_query_count_scales_flat_and_skips_file_url(self):
        # Seed 1 owned folder, 1 owned doc, 1 shared folder, 1 shared doc
        f1 = Folder.objects.create(owner=self.owner, name="F1")
        d1 = self._make_doc(self.owner, "D1", folder=f1)
        ReadingState.objects.create(user=self.owner, document=d1, page_index=1)
        DocumentNote.objects.create(user=self.owner, document=d1, content={"type": "doc"}, content_text="Hi")
        Annotation.objects.create(
            document=d1, user=self.owner, client_id=uuid.uuid4(), kind=AnnotationKind.HIGHLIGHT, page_index=0
        )

        sf1 = Folder.objects.create(owner=self.commenter, name="SF1")
        sd1 = self._make_doc(self.commenter, "SD1", folder=sf1)
        FolderShare.objects.create(folder=sf1, user=self.owner, role=ShareRole.VIEWER, created_by=self.commenter)
        DocumentShare.objects.create(document=sd1, user=self.owner, role=ShareRole.VIEWER, created_by=self.commenter)

        client = self._client_for(self.owner)

        # Ensure file storage .url is never called (zero R2 presigning)
        with mock.patch("django.core.files.storage.FileSystemStorage.url", side_effect=AssertionError("Must not sign URLs")):
            with CaptureQueriesContext(connection) as small_ctx:
                res_small = client.get(INDEX_URL)
        self.assertEqual(res_small.status_code, 200)
        small_queries = len(small_ctx)
        self.assertEqual(small_queries, 6)

        # Add 15 more folders, 50 more documents, and 20 web clips (mix of owned & shared)
        for i in range(15):
            f = Folder.objects.create(owner=self.owner, name=f"ExtraFolder-{i}", parent=f1 if i % 2 else None)
            if i % 3 == 0:
                FolderShare.objects.create(folder=f, user=self.commenter, role=ShareRole.VIEWER, created_by=self.owner)
        for i in range(40):
            doc = self._make_doc(self.owner, f"ExtraDoc-{i}", folder=f1 if i % 2 else None)
            if i % 2 == 0:
                ReadingState.objects.create(user=self.owner, document=doc, page_index=i % 5)
            if i % 3 == 0:
                DocumentNote.objects.create(user=self.owner, document=doc, content={"type": "doc"}, content_text=f"Note {i}")
            if i % 4 == 0:
                Annotation.objects.create(
                    document=doc, user=self.owner, client_id=uuid.uuid4(), kind=AnnotationKind.HIGHLIGHT, page_index=0
                )
            if i % 5 == 0:
                DocumentShare.objects.create(document=doc, user=self.commenter, role=ShareRole.VIEWER, created_by=self.owner)
        for i in range(10):
            sdoc = self._make_doc(self.commenter, f"SharedExtra-{i}", folder=sf1)
            DocumentShare.objects.create(document=sdoc, user=self.owner, role=ShareRole.COMMENTER, created_by=self.commenter)
        for i in range(15):
            clip = WebClip.objects.create(
                owner=self.owner,
                folder=f1 if i % 2 else None,
                url=f"https://example.com/article-{i}",
                title=f"Owned Article {i}",
                domain="example.com",
                extracted_text="Some article prose " * 30,
                content_markdown="# Heading\n\nSome article prose",
                processing_status=ProcessingStatus.COMPLETED,
            )
            if i % 3 == 0:
                WebClipShare.objects.create(web_clip=clip, user=self.commenter, role=ShareRole.VIEWER, created_by=self.owner)
        for i in range(5):
            sclip = WebClip.objects.create(
                owner=self.commenter,
                folder=sf1,
                url=f"https://example.org/shared-{i}",
                title=f"Shared Article {i}",
                domain="example.org",
                extracted_text="Shared article prose " * 20,
                processing_status=ProcessingStatus.COMPLETED,
            )
            WebClipShare.objects.create(web_clip=sclip, user=self.owner, role=ShareRole.VIEWER, created_by=self.commenter)

        with mock.patch("django.core.files.storage.FileSystemStorage.url", side_effect=AssertionError("Must not sign URLs")):
            with CaptureQueriesContext(connection) as large_ctx:
                res_large = client.get(INDEX_URL)
        self.assertEqual(res_large.status_code, 200)
        self.assertEqual(len(res_large.json()["documents"]), 52)
        self.assertEqual(len(res_large.json()["web_clips"]), 20)
        self.assertEqual(len(large_ctx), small_queries)

    def test_web_clips_in_index_visibility_and_payload_shape(self):
        private_root = Folder.objects.create(owner=self.owner, name="Private")
        shared_folder = Folder.objects.create(owner=self.owner, name="Shared", parent=private_root)
        FolderShare.objects.create(
            folder=shared_folder, user=self.viewer, role=ShareRole.VIEWER, created_by=self.owner
        )

        clip_in_shared = WebClip.objects.create(
            owner=self.owner,
            folder=shared_folder,
            url="https://blog.example.com/post-1",
            title="Post One",
            author="Jane Doe",
            domain="blog.example.com",
            site_name="Example Blog",
            published_date="2025-01-15",
            excerpt="Short excerpt",
            extracted_text="word " * 440,
            content_markdown="# Post One\n\nBody",
            processing_status=ProcessingStatus.COMPLETED,
            has_embeddings=True,
        )
        clip_in_private_shared = WebClip.objects.create(
            owner=self.owner,
            folder=private_root,
            url="https://blog.example.com/post-2",
            title="Post Two",
            domain="blog.example.com",
            extracted_text="hello world",
            processing_status=ProcessingStatus.COMPLETED,
        )
        clip_pending_shared = WebClip.objects.create(
            owner=self.owner,
            folder=shared_folder,
            url="https://blog.example.com/post-3",
            title="Post Pending",
            domain="blog.example.com",
            extracted_text="pending",
            processing_status=ProcessingStatus.PENDING,
        )
        clip_private = WebClip.objects.create(
            owner=self.owner,
            folder=private_root,
            url="https://blog.example.com/private",
            title="Private Note",
            domain="blog.example.com",
            extracted_text="secret",
            processing_status=ProcessingStatus.FAILED,
        )

        ws1 = WebClipShare.objects.create(
            web_clip=clip_in_shared, user=self.viewer, role=ShareRole.VIEWER, created_by=self.owner
        )
        WebClipShare.objects.create(
            web_clip=clip_in_private_shared, user=self.viewer, role=ShareRole.VIEWER, created_by=self.owner
        )
        WebClipShare.objects.create(
            web_clip=clip_pending_shared, user=self.viewer, role=ShareRole.VIEWER, created_by=self.owner
        )
        share_ts = timezone.now() + timedelta(days=3)
        WebClipShare.objects.filter(pk=ws1.pk).update(created_at=share_ts)

        # Owner sees all 4 articles (including pending & failed) and payload omits heavy fields
        owner_clips = {c["id"]: c for c in self._client_for(self.owner).get(INDEX_URL).json()["web_clips"]}
        self.assertEqual(
            set(owner_clips.keys()),
            {clip_in_shared.id, clip_in_private_shared.id, clip_pending_shared.id, clip_private.id},
        )
        expected_clip_keys = {
            "id", "url", "title", "author", "domain", "site_name", "published_date",
            "excerpt", "reading_time_minutes", "folder", "created_at", "my_role",
            "is_shared", "owner_name", "processing_status", "has_embeddings",
        }
        self.assertEqual(set(owner_clips[clip_in_shared.id].keys()), expected_clip_keys)
        self.assertNotIn("extracted_text", owner_clips[clip_in_shared.id])
        self.assertNotIn("content_markdown", owner_clips[clip_in_shared.id])
        self.assertEqual(owner_clips[clip_in_shared.id]["reading_time_minutes"], 2)
        self.assertTrue(owner_clips[clip_in_shared.id]["is_shared"])
        self.assertFalse(owner_clips[clip_private.id]["is_shared"])

        # Viewer sees only COMPLETED shared articles; private folder id is nulled
        viewer_clips = {c["id"]: c for c in self._client_for(self.viewer).get(INDEX_URL).json()["web_clips"]}
        self.assertEqual(set(viewer_clips.keys()), {clip_in_shared.id, clip_in_private_shared.id})
        self.assertEqual(viewer_clips[clip_in_shared.id]["folder"], shared_folder.id)
        self.assertEqual(
            viewer_clips[clip_in_shared.id]["created_at"],
            share_ts.isoformat().replace("+00:00", "Z"),
        )
        self.assertEqual(viewer_clips[clip_in_shared.id]["owner_name"], "Alice Researcher")
        self.assertIsNone(viewer_clips[clip_in_private_shared.id]["folder"])

    def test_document_and_folder_viewsets_avoid_n_plus_1(self):
        root_folder = Folder.objects.create(owner=self.owner, name="Root-0")
        Folder.objects.create(owner=self.owner, name="Child-0", parent=root_folder)
        doc0 = self._make_doc(self.owner, "Doc-0")
        DocumentShare.objects.create(document=doc0, user=self.commenter, role=ShareRole.VIEWER, created_by=self.owner)
        FolderShare.objects.create(folder=root_folder, user=self.commenter, role=ShareRole.VIEWER, created_by=self.owner)

        owner_client = self._client_for(self.owner)
        commenter_client = self._client_for(self.commenter)

        with CaptureQueriesContext(connection) as small_docs_ctx:
            r = owner_client.get("/api/v1/library/documents/?view=all")
        self.assertEqual(r.status_code, 200)
        small_doc_q = len(small_docs_ctx)

        with CaptureQueriesContext(connection) as small_folders_ctx:
            r = owner_client.get("/api/v1/library/folders/?parent=null")
        self.assertEqual(r.status_code, 200)
        small_folder_q = len(small_folders_ctx)

        with CaptureQueriesContext(connection) as small_shared_folders_ctx:
            r = commenter_client.get("/api/v1/library/folders/?view=shared-with-me")
        self.assertEqual(r.status_code, 200)
        small_shared_folder_q = len(small_shared_folders_ctx)

        # Add 15 more folders + 15 more documents (owned + shared)
        for i in range(1, 16):
            f = Folder.objects.create(owner=self.owner, name=f"Root-{i}")
            child = Folder.objects.create(owner=self.owner, name=f"Child-{i}", parent=f)
            d = self._make_doc(self.owner, f"Doc-{i}", folder=f)
            FolderShare.objects.create(folder=f, user=self.commenter, role=ShareRole.COMMENTER, created_by=self.owner)
            FolderShare.objects.create(folder=child, user=self.commenter, role=ShareRole.COMMENTER, created_by=self.owner)
            DocumentShare.objects.create(document=d, user=self.commenter, role=ShareRole.COMMENTER, created_by=self.owner)

        with CaptureQueriesContext(connection) as large_docs_ctx:
            r_docs = owner_client.get("/api/v1/library/documents/?view=all")
        self.assertEqual(r_docs.status_code, 200)
        self.assertEqual(len(r_docs.json()), 16)
        self.assertEqual(len(large_docs_ctx), small_doc_q)

        with CaptureQueriesContext(connection) as large_folders_ctx:
            r_folders = owner_client.get("/api/v1/library/folders/?parent=null")
        self.assertEqual(r_folders.status_code, 200)
        self.assertEqual(len(r_folders.json()), 16)
        self.assertEqual(len(large_folders_ctx), small_folder_q)
        for row in r_folders.json():
            self.assertEqual(row["children_count"], 1)
            self.assertTrue(row["is_shared"])
            self.assertEqual(row["share_count"], 1)

        with CaptureQueriesContext(connection) as large_shared_folders_ctx:
            r_sfolders = commenter_client.get("/api/v1/library/folders/?view=shared-with-me")
        self.assertEqual(r_sfolders.status_code, 200)
        self.assertEqual(len(large_shared_folders_ctx), small_shared_folder_q)

    def test_document_move_into_shared_folder_returns_fresh_share_fields(self):
        shared_folder = Folder.objects.create(owner=self.owner, name="SharedTarget")
        FolderShare.objects.create(
            folder=shared_folder, user=self.commenter, role=ShareRole.VIEWER, created_by=self.owner
        )
        doc = self._make_doc(self.owner, "UnsharedPaper")

        res = self._client_for(self.owner).patch(
            f"/api/v1/library/documents/{doc.id}/",
            {"folder": shared_folder.id},
            format="json",
        )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertTrue(body["is_shared"])
        self.assertEqual(body["share_count"], 1)
