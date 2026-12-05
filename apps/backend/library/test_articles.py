"""Phase 1 tests: Articles (WebClip) filing/sharing, metadata preservation, streaming chat, citations."""

import json
import shutil
import tempfile
from unittest import mock

from django.contrib.auth.models import User
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from accounts.demo import get_or_create_demo_user
from library.demo.seed import reset_demo_content
from library.models import (
    AIConversation,
    Document,
    DocumentChunk,
    Folder,
    FolderShare,
    ProcessingStatus,
    ShareRole,
    UsageEvent,
    UsageKind,
    WebClip,
    WebClipChunk,
    WebClipShare,
)
from library.tasks import apply_metadata
from library.testing import MockLLMMixin, make_pdf_bytes, unit_vector

CLIP_URL = "/api/v1/library/documents/clip_from_web/"
CHAT_URL = "/api/v1/library/ai-conversations/chat_with_content/"
SEARCH_URL = "/api/v1/library/documents/semantic_search/"
WEB_CITE_URL = "/api/v1/library/citations/generate-web/"


def _parse_sse(raw_bytes: bytes) -> list[tuple[str, dict]]:
    events = []
    text = raw_bytes.decode("utf-8")
    for block in text.strip().split("\n\n"):
        if not block.strip():
            continue
        event_name = ""
        data_lines = []
        for line in block.splitlines():
            if line.startswith("event:"):
                event_name = line.split(":", 1)[1].strip()
            elif line.startswith("data:"):
                data_lines.append(line.split(":", 1)[1].strip())
        if event_name and data_lines:
            events.append((event_name, json.loads("\n".join(data_lines))))
    return events


class ArticleFilingAndSharingTestCase(TestCase):
    def setUp(self):
        self.owner = User.objects.create_user(
            username="art_owner", email="art_owner@example.com", password="pw",
            first_name="Ada", last_name="Lovelace",
        )
        self.recipient = User.objects.create_user(
            username="art_reader", email="art_reader@example.com", password="pw",
            first_name="Grace", last_name="Hopper",
        )
        self.stranger = User.objects.create_user(
            username="art_stranger", email="art_stranger@example.com", password="pw",
        )
        self.owner_client = APIClient()
        self.owner_client.force_authenticate(user=self.owner)
        self.recipient_client = APIClient()
        self.recipient_client.force_authenticate(user=self.recipient)
        self.stranger_client = APIClient()
        self.stranger_client.force_authenticate(user=self.stranger)

        delay_patcher = mock.patch("library.tasks.process_web_clip_task.delay")
        self.delay = delay_patcher.start()
        self.addCleanup(delay_patcher.stop)

    def test_reading_time_and_list_vs_detail_serializers(self):
        folder = Folder.objects.create(owner=self.owner, name="Blogs")
        r = self.owner_client.post(
            CLIP_URL,
            {
                "url": "https://lilianweng.github.io/posts/agents/",
                "title": "LLM Powered Autonomous Agents",
                "content": "word " * 660,  # ~3 min at 220 wpm
                "content_markdown": "# LLM Agents\n\nSome **markdown** prose.",
                "site_name": "Lil'Log",
                "published_date": "2023-06-23",
                "excerpt": "Building agents with LLMs as their core controller.",
                "folder": folder.id,
                "metadata": {"author": "Lilian Weng", "domain": "lilianweng.github.io"},
            },
            format="json",
        )
        self.assertEqual(r.status_code, 201, r.data)
        clip_id = r.data["id"]
        self.assertEqual(r.data["folder"], folder.id)
        self.assertEqual(r.data["folder_path"], "Blogs")
        self.assertEqual(r.data["site_name"], "Lil'Log")
        self.assertEqual(r.data["published_date"], "2023-06-23")
        self.assertEqual(r.data["reading_time_minutes"], 3)
        self.assertEqual(r.data["content_markdown"], "# LLM Agents\n\nSome **markdown** prose.")

        # List endpoint omits extracted_text and content_markdown
        list_res = self.owner_client.get(f"/api/v1/library/web-clips/?folder={folder.id}")
        self.assertEqual(list_res.status_code, 200)
        self.assertEqual(len(list_res.data), 1)
        row = list_res.data[0]
        self.assertNotIn("extracted_text", row)
        self.assertNotIn("content_markdown", row)
        self.assertEqual(row["site_name"], "Lil'Log")
        self.assertEqual(row["reading_time_minutes"], 3)

        # ?folder=null returns empty since clip is in folder
        root_res = self.owner_client.get("/api/v1/library/web-clips/?folder=null")
        self.assertEqual(root_res.data, [])

        # Detail endpoint includes both extracted_text and content_markdown
        detail_res = self.owner_client.get(f"/api/v1/library/web-clips/{clip_id}/")
        self.assertEqual(detail_res.status_code, 200)
        self.assertIn("extracted_text", detail_res.data)
        self.assertEqual(detail_res.data["content_markdown"], "# LLM Agents\n\nSome **markdown** prose.")

        # Folder serializer includes web_clips_count
        folder_res = self.owner_client.get(f"/api/v1/library/folders/{folder.id}/")
        self.assertEqual(folder_res.status_code, 200)
        self.assertEqual(folder_res.data["web_clips_count"], 1)

    def test_duplicate_clip_backfills_blank_markdown_and_rejects_foreign_folder(self):
        foreign_folder = Folder.objects.create(owner=self.recipient, name="NotMine")
        r_bad = self.owner_client.post(
            CLIP_URL,
            {"url": "https://example.com/f", "title": "T", "folder": foreign_folder.id},
            format="json",
        )
        self.assertEqual(r_bad.status_code, 400)

        # First save without markdown
        r1 = self.owner_client.post(
            CLIP_URL,
            {"url": "https://example.com/a", "title": "Article A", "content": "plain text"},
            format="json",
        )
        self.assertEqual(r1.status_code, 201)
        self.assertEqual(r1.data["content_markdown"], "")

        # Duplicate save with richer markdown backfills without creating a new clip
        r2 = self.owner_client.post(
            CLIP_URL,
            {
                "url": "https://example.com/a",
                "title": "Article A",
                "content": "plain text",
                "content_markdown": "# Article A\n\nRich body",
                "site_name": "Example Site",
                "published_date": "2026-01-01",
                "excerpt": "Summary excerpt",
            },
            format="json",
        )
        self.assertEqual(r2.status_code, 200)
        self.assertTrue(r2.data["is_duplicate"])
        clip = WebClip.objects.get(id=r1.data["id"])
        self.assertEqual(clip.content_markdown, "# Article A\n\nRich body")
        self.assertEqual(clip.site_name, "Example Site")
        self.assertEqual(clip.published_date, "2026-01-01")
        self.assertEqual(clip.excerpt, "Summary excerpt")

    def test_folder_share_fanout_inheritance_unshare_confirm_and_readonly(self):
        shared_folder = Folder.objects.create(owner=self.owner, name="SharedResearch")
        sub = Folder.objects.create(owner=self.owner, name="Sub", parent=shared_folder)
        private_folder = Folder.objects.create(owner=self.owner, name="Private")

        clip = WebClip.objects.create(
            owner=self.owner,
            folder=sub,
            url="https://example.com/shared-article",
            title="Shared Article",
            domain="example.com",
            extracted_text="Article text",
            content_markdown="Article **markdown**",
            processing_status=ProcessingStatus.COMPLETED,
        )

        # 1. Share parent folder -> cascades WebClipShare to clip in subfolder
        share_res = self.owner_client.post(
            "/api/v1/library/folder-shares/",
            {"folder": shared_folder.id, "user_id": self.recipient.id, "role": ShareRole.VIEWER},
            format="json",
        )
        self.assertEqual(share_res.status_code, 201)
        self.assertTrue(WebClipShare.objects.filter(web_clip=clip, user=self.recipient).exists())

        # Recipient can GET list/detail, but cannot PATCH, DELETE, or view chat_history
        self.assertEqual(
            self.recipient_client.get(f"/api/v1/library/web-clips/{clip.id}/").status_code, 200
        )
        self.assertEqual(
            self.recipient_client.patch(f"/api/v1/library/web-clips/{clip.id}/", {"title": "Hacked"}, format="json").status_code,
            403,
        )
        self.assertEqual(
            self.recipient_client.delete(f"/api/v1/library/web-clips/{clip.id}/").status_code, 403
        )
        self.assertEqual(
            self.recipient_client.get(f"/api/v1/library/web-clips/{clip.id}/chat_history/").status_code, 403
        )
        # Stranger gets 404
        self.assertEqual(
            self.stranger_client.get(f"/api/v1/library/web-clips/{clip.id}/").status_code, 404
        )

        # 2. New article clipped into shared folder inherits WebClipShare automatically
        r_new = self.owner_client.post(
            CLIP_URL,
            {
                "url": "https://example.com/inherited",
                "title": "Inherited Article",
                "content": "hello",
                "folder": shared_folder.id,
            },
            format="json",
        )
        self.assertEqual(r_new.status_code, 201)
        self.assertTrue(r_new.data["is_shared"])
        self.assertTrue(WebClipShare.objects.filter(web_clip_id=r_new.data["id"], user=self.recipient).exists())

        # 3. Moving shared article out of shared folder requires confirm_unshare=true
        r_move_warn = self.owner_client.patch(
            f"/api/v1/library/web-clips/{clip.id}/",
            {"folder": private_folder.id},
            format="json",
        )
        self.assertEqual(r_move_warn.status_code, 403)
        self.assertTrue(r_move_warn.data["requires_confirmation"])
        self.assertEqual(r_move_warn.data["share_count"], 1)

        r_move_ok = self.owner_client.patch(
            f"/api/v1/library/web-clips/{clip.id}/?confirm_unshare=true",
            {"folder": private_folder.id},
            format="json",
        )
        self.assertEqual(r_move_ok.status_code, 200)
        self.assertFalse(r_move_ok.data["is_shared"])
        self.assertFalse(WebClipShare.objects.filter(web_clip=clip).exists())

        # 4. Moving back into shared folder inherits shares again
        r_move_back = self.owner_client.patch(
            f"/api/v1/library/web-clips/{clip.id}/",
            {"folder": shared_folder.id},
            format="json",
        )
        self.assertEqual(r_move_back.status_code, 200)
        self.assertTrue(r_move_back.data["is_shared"])
        self.assertTrue(WebClipShare.objects.filter(web_clip=clip, user=self.recipient).exists())

        # 5. Recipient remove-my-access on web_clip
        rm_res = self.recipient_client.delete(
            f"/api/v1/library/web-clip-shares/web-clip/{clip.id}/remove-my-access/"
        )
        self.assertEqual(rm_res.status_code, 204)
        self.assertFalse(WebClipShare.objects.filter(web_clip=clip, user=self.recipient).exists())

        # 6. Deleting folder share cascades to remaining web_clip shares
        self.owner_client.delete(f"/api/v1/library/folder-shares/{share_res.data['id']}/")
        self.assertFalse(WebClipShare.objects.filter(web_clip_id=r_new.data["id"]).exists())

    def test_no_demo_sharing_and_demo_reset_cleans_web_clip_shares(self):
        demo = get_or_create_demo_user()
        clip = WebClip.objects.create(
            owner=self.owner, url="https://example.com/d", title="D", domain="example.com", extracted_text="x"
        )
        r = self.owner_client.post(
            "/api/v1/library/web-clip-shares/",
            {"web_clip": clip.id, "user_id": demo.id, "role": ShareRole.VIEWER},
            format="json",
        )
        self.assertEqual(r.status_code, 400)

        # Direct DB share onto demo is wiped by reset_demo_content
        WebClipShare.objects.create(web_clip=clip, user=demo, role=ShareRole.VIEWER, created_by=self.owner)
        reset_demo_content(demo)
        self.assertFalse(WebClipShare.objects.filter(user=demo).exists())

    def test_folder_delete_cascades_to_web_clips_and_chunks(self):
        folder = Folder.objects.create(owner=self.owner, name="CascadeFolder")
        clip = WebClip.objects.create(
            owner=self.owner, folder=folder, url="https://example.com/c", title="C", domain="example.com", extracted_text="x"
        )
        WebClipChunk.objects.create(
            web_clip=clip, chunk_index=0, text="chunk", embedding=unit_vector(1), token_count=5
        )
        r = self.owner_client.delete(f"/api/v1/library/folders/{folder.id}/")
        self.assertEqual(r.status_code, 204)
        self.assertFalse(WebClip.objects.filter(id=clip.id).exists())
        self.assertFalse(WebClipChunk.objects.filter(web_clip_id=clip.id).exists())


@override_settings(ENABLE_EMBEDDINGS=True, LLM_API_KEY="test-key")
class SemanticSearchArticlesTestCase(MockLLMMixin, TestCase):
    def setUp(self):
        super().setUp()
        self.owner = User.objects.create_user(username="ss_owner", password="pw")
        self.viewer = User.objects.create_user(username="ss_viewer", password="pw")
        self.f1 = Folder.objects.create(owner=self.owner, name="F1")
        self.f2 = Folder.objects.create(owner=self.owner, name="F2")
        self.clip_f1 = WebClip.objects.create(
            owner=self.owner, folder=self.f1, url="https://e.com/1", title="In F1", domain="e.com",
            extracted_text="alpha", has_embeddings=True, processing_status=ProcessingStatus.COMPLETED,
        )
        self.clip_f2 = WebClip.objects.create(
            owner=self.owner, folder=self.f2, url="https://e.com/2", title="In F2", domain="e.com",
            extracted_text="beta", has_embeddings=True, processing_status=ProcessingStatus.COMPLETED,
        )
        WebClipChunk.objects.create(web_clip=self.clip_f1, chunk_index=0, text="alpha chunk", embedding=unit_vector(1.0), token_count=3)
        WebClipChunk.objects.create(web_clip=self.clip_f2, chunk_index=0, text="beta chunk", embedding=unit_vector(1.0), token_count=3)
        FolderShare.objects.create(folder=self.f1, user=self.viewer, role=ShareRole.VIEWER, created_by=self.owner)
        WebClipShare.objects.create(web_clip=self.clip_f1, user=self.viewer, role=ShareRole.VIEWER, created_by=self.owner)
        self.llm.set_embeddings(default_vector=unit_vector(1.0))

    def test_folder_filter_and_shared_article_visibility(self):
        owner_client = APIClient()
        owner_client.force_authenticate(user=self.owner)
        r = owner_client.post(SEARCH_URL, {"query": "alpha", "folder_id": self.f1.id}, format="json")
        self.assertEqual(r.status_code, 200)
        clip_ids = [item["web_clip"]["id"] for item in r.data["web_clips"]]
        self.assertEqual(clip_ids, [self.clip_f1.id])
        # Search result uses light serializer (no extracted_text/content_markdown)
        self.assertNotIn("extracted_text", r.data["web_clips"][0]["web_clip"])

        viewer_client = APIClient()
        viewer_client.force_authenticate(user=self.viewer)
        r_v = viewer_client.post(SEARCH_URL, {"query": "alpha"}, format="json")
        self.assertEqual(r_v.status_code, 200)
        self.assertEqual([item["web_clip"]["id"] for item in r_v.data["web_clips"]], [self.clip_f1.id])


class MetadataPreservationTestCase(TestCase):
    def setUp(self):
        self._media_dir = tempfile.mkdtemp(prefix="paperpal-meta-test-")
        self._media_override = override_settings(MEDIA_ROOT=self._media_dir)
        self._media_override.enable()
        self.user = User.objects.create_user(username="meta_user", password="pw")

    def tearDown(self):
        self._media_override.disable()
        shutil.rmtree(self._media_dir, ignore_errors=True)

    def test_apply_metadata_preserves_presupplied_fields_and_supports_long_urls(self):
        long_url = "https://arxiv.org/abs/2408.14837?" + ("param=value&" * 30)
        doc = Document.objects.create(
            owner=self.user,
            title="Uploaded Paper",
            file=SimpleUploadedFile("p.pdf", make_pdf_bytes("hello"), content_type="application/pdf"),
            extracted_title="Authoritative Title",
            author="Jane Author",
            doi="10.48550/arXiv.2408.14837",
            url=long_url,
        )
        apply_metadata(doc, {
            "title": "LLM Hallucinated Title",
            "author": "Wrong Author",
            "doi": "10.0000/wrong",
            "url": "https://wrong.example.com/",
            "year": 2024,
            "journal": "NeurIPS",
            "publisher": "MIT Press",
        })
        doc.refresh_from_db()
        # Pre-supplied fields preserved
        self.assertEqual(doc.extracted_title, "Authoritative Title")
        self.assertEqual(doc.author, "Jane Author")
        self.assertEqual(doc.doi, "10.48550/arXiv.2408.14837")
        self.assertEqual(doc.url, long_url)
        # Previously blank fields filled
        self.assertEqual(doc.publication_year, 2024)
        self.assertEqual(doc.journal, "NeurIPS")
        self.assertEqual(doc.publisher, "MIT Press")


@override_settings(ENABLE_EMBEDDINGS=True, LLM_API_KEY="test-key", AI_ENABLED=True, AI_DAILY_BUDGET_USD=10.0)
class StreamingAndEphemeralPageChatTestCase(MockLLMMixin, TestCase):
    def setUp(self):
        super().setUp()
        self._media_dir = tempfile.mkdtemp(prefix="paperpal-chat-test-")
        self._media_override = override_settings(MEDIA_ROOT=self._media_dir)
        self._media_override.enable()

        self.owner = User.objects.create_user(username="chat_owner", password="pw")
        self.other = User.objects.create_user(username="chat_other", password="pw")
        self.client = APIClient()
        self.client.force_authenticate(user=self.owner)
        self.other_client = APIClient()
        self.other_client.force_authenticate(user=self.other)

        delay_patcher = mock.patch("library.tasks.process_web_clip_task.delay")
        self.delay = delay_patcher.start()
        self.addCleanup(delay_patcher.stop)

        # Related document on page index 3 (1-based page 4)
        self.doc = Document.objects.create(
            owner=self.owner,
            title="Related Paper",
            file=SimpleUploadedFile("r.pdf", make_pdf_bytes("related"), content_type="application/pdf"),
            has_embeddings=True,
        )
        DocumentChunk.objects.create(
            document=self.doc, chunk_index=0, page_number=3, text="Related paper chunk text",
            embedding=unit_vector(1.0), token_count=10,
        )
        self.llm.set_embeddings(default_vector=unit_vector(1.0))

    def tearDown(self):
        self._media_override.disable()
        shutil.rmtree(self._media_dir, ignore_errors=True)
        super().tearDown()

    def test_web_clip_id_mode_history_quote_and_non_owner_blocked(self):
        clip = WebClip.objects.create(
            owner=self.owner,
            url="https://example.com/reader-post",
            title="Reader Post",
            domain="example.com",
            extracted_text="Main body of the reader article.",
        )
        AIConversation.objects.create(
            web_clip=clip,
            user=self.owner,
            user_question="First question?",
            ai_response="First answer.",
        )

        # Non-owner is blocked even if clip is shared with them
        WebClipShare.objects.create(web_clip=clip, user=self.other, role=ShareRole.VIEWER, created_by=self.owner)
        r_forbidden = self.other_client.post(
            CHAT_URL, {"web_clip_id": clip.id, "query": "Can I chat?"}, format="json"
        )
        self.assertEqual(r_forbidden.status_code, 403)

        # Missing clip -> 404
        r_missing = self.client.post(CHAT_URL, {"web_clip_id": 999999, "query": "Hi"}, format="json")
        self.assertEqual(r_missing.status_code, 404)

        # Owner chats by web_clip_id without re-sending url/title/content
        self.llm.set_chat("Second answer.")
        r = self.client.post(
            CHAT_URL,
            {
                "web_clip_id": clip.id,
                "query": "Follow up?",
                "quote": "Main body",
                "include_history": True,
            },
            format="json",
        )
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["web_clip_id"], clip.id)
        self.assertFalse(r.data["is_new_clip"])
        self.assertEqual(r.data["related_documents"][0]["best_page"], 4)  # 1-based page!

        # Verify history & quote were passed into the LLM prompt
        user_msg = self.llm.last_chat_messages[1]["content"]
        self.assertIn("User: First question?\nAI: First answer.", user_msg)
        self.assertIn("Main body", user_msg)

        saved = AIConversation.objects.get(id=r.data["conversation_id"])
        self.assertEqual(saved.cited_text, "Main body")

    def test_ephemeral_mode_skips_clip_and_conversation_persistence(self):
        self.llm.set_chat("Ephemeral answer.")
        r = self.client.post(
            CHAT_URL,
            {
                "url": "https://example.com/unsaved",
                "title": "Unsaved Blog",
                "content": "Some temporary blog text.",
                "query": "What is the thesis?",
                "save_clip": False,
                "include_library": False,
                "history": [{"user_question": "Earlier?", "ai_response": "Earlier answer."}],
            },
            format="json",
        )
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["ai_response"], "Ephemeral answer.")
        self.assertIsNone(r.data["web_clip_id"])
        self.assertIsNone(r.data["conversation_id"])
        self.assertFalse(r.data["is_new_clip"])
        self.assertFalse(WebClip.objects.exists())
        self.assertFalse(AIConversation.objects.exists())
        self.assertFalse(UsageEvent.objects.filter(kind=UsageKind.CLIP).exists())
        self.assertIn("User: Earlier?\nAI: Earlier answer.", self.llm.last_chat_messages[1]["content"])

    def test_streaming_sse_events_and_early_abort_partial_usage(self):
        clip = WebClip.objects.create(
            owner=self.owner,
            url="https://example.com/stream",
            title="Streaming Article",
            domain="example.com",
            extracted_text="Streaming content here.",
        )
        self.llm.set_stream(["Hello ", "world!"])
        res = self.client.post(
            CHAT_URL,
            {"web_clip_id": clip.id, "query": "Summarize", "stream": True},
            format="json",
        )
        self.assertEqual(res.status_code, 200)
        self.assertIn("text/event-stream", res["Content-Type"])
        raw = b"".join(res.streaming_content)
        events = _parse_sse(raw)
        names = [e[0] for e in events]
        self.assertEqual(names, ["related", "delta", "delta", "done"])
        self.assertEqual(events[0][1]["related_documents"][0]["best_page"], 4)
        self.assertEqual(events[-1][1]["ai_response"], "Hello world!")
        self.assertIsNotNone(events[-1][1]["conversation_id"])
        self.assertEqual(AIConversation.objects.filter(web_clip=clip).count(), 1)

        # Early abort (Stop generating) records partial usage via finally -> llm_stream.close()
        UsageEvent.objects.all().delete()
        self.llm.set_stream(["Part one ", "part two ", "part three"])
        res_abort = self.client.post(
            CHAT_URL,
            {"web_clip_id": clip.id, "query": "Abort me", "stream": True, "include_library": False},
            format="json",
        )
        it = iter(res_abort.streaming_content)
        next(it)  # related
        next(it)  # first delta
        # Close generator without calling res_abort.close() (preserves test DB connection)
        res_abort._iterator.close()
        chat_events = list(UsageEvent.objects.filter(kind=UsageKind.CHAT, purpose="web_chat"))
        self.assertEqual(len(chat_events), 1)
        self.assertGreater(chat_events[0].output_tokens, 0)


class GenerateWebCitationTestCase(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="cite_user", password="pw")
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

    def test_returns_all_six_styles_with_academic_and_web_fields(self):
        r = self.client.post(
            WEB_CITE_URL,
            {
                "url": "https://arxiv.org/abs/1706.03762",
                "title": "Attention Is All You Need",
                "author": "Ashish Vaswani, Noam Shazeer",
                "publication_date": "2017-06-12",
                "access_date": "2026-12-05",
                "journal": "NeurIPS",
                "volume": "30",
                "pages": "5998-6008",
                "doi": "https://doi.org/10.48550/arXiv.1706.03762",
                "style": "apa",
            },
            format="json",
        )
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["style"], "apa")
        self.assertEqual(set(r.data["citations"].keys()), {"apa", "mla", "chicago", "ieee", "harvard", "bibtex"})
        self.assertEqual(r.data["citation"], r.data["citations"]["apa"])
        self.assertIn("(2017).", r.data["citations"]["apa"])
        self.assertIn("https://doi.org/10.48550/arXiv.1706.03762", r.data["citations"]["apa"])
        self.assertIn("@article{vaswani2017,", r.data["citations"]["bibtex"])
        self.assertIn("journal = {NeurIPS}", r.data["citations"]["bibtex"])

        # Blog post without journal uses site_name & @online
        r_blog = self.client.post(
            WEB_CITE_URL,
            {
                "url": "https://lilianweng.github.io/posts/agents/",
                "title": "LLM Powered Autonomous Agents",
                "author": "Lilian Weng",
                "publication_date": "2023-06-23",
                "access_date": "2026-12-05",
                "site_name": "Lil'Log",
                "style": "bibtex",
            },
            format="json",
        )
        self.assertEqual(r_blog.status_code, 200, r_blog.data)
        self.assertIn("Lil'Log", r_blog.data["citations"]["apa"])
        self.assertIn("@online{weng2023,", r_blog.data["citations"]["bibtex"])
        self.assertIn("urldate = {2026-12-05}", r_blog.data["citations"]["bibtex"])
