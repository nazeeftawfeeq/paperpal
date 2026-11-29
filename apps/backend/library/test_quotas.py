"""
AI cost limits and abuse protection (specs/ai-cost-limits.md, Layers 2 and 3):
the UsageEvent ledger, per-user quotas, upload and processing caps, the AI kill switch and
daily budget, site-wide upload switches, rate limits and GET /api/v1/accounts/usage/.

Every AI call is mocked (MockLLMMixin); Celery tasks are run inline or their .delay patched.
"""

import json
import uuid
from datetime import timedelta
from decimal import Decimal
from unittest import mock

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.demo import get_or_create_demo_user

from . import quotas
from .models import (
    AIConversation,
    Document,
    DocumentChunk,
    ProcessingStatus,
    UsageEvent,
    UsageKind,
    WebClip,
    WebClipChunk,
)
from .services import llm
from .testing import MockLLMMixin, make_pdf_bytes, unit_vector
from .throttling import UserScopedRateThrottle

User = get_user_model()

ASK_AI_URL = "/api/v1/library/ai-conversations/ask_ai/"
CHAT_URL = "/api/v1/library/ai-conversations/chat_with_content/"
VOICE_URL = "/api/v1/library/voice-query/"
UPLOAD_URL = "/api/v1/library/documents/"
BULK_URL = "/api/v1/library/documents/bulk_upload/"
SEARCH_URL = "/api/v1/library/documents/semantic_search/"
CLIP_URL = "/api/v1/library/documents/clip_from_web/"
USAGE_URL = "/api/v1/accounts/usage/"
MB = 1024 * 1024


def pdf_upload(name="paper.pdf", size=None):
    """A PDF upload; with ``size`` its content is exactly that many bytes (not a parseable PDF)."""
    content = make_pdf_bytes("hello") if size is None else b"%PDF-1.4\n" + b"0" * (size - 9)
    return SimpleUploadedFile(name, content, content_type="application/pdf")


def audio_upload():
    return SimpleUploadedFile("q.webm", b"fake webm audio", content_type="audio/webm")


def usage_event(user, kind=UsageKind.CHAT, purpose="rag", cost="0", when=None, **fields):
    return UsageEvent.objects.create(
        user=user, kind=kind, purpose=purpose, cost_usd=Decimal(cost),
        created_at=when or timezone.now(), **fields,
    )


def yesterday():
    return quotas.day_start() - timedelta(hours=1)


class QuotaTestBase(MockLLMMixin, TestCase):
    """A user with an API client, Celery .delay patched, and an empty throttle cache."""

    def setUp(self):
        super().setUp()
        cache.clear()
        self.addCleanup(cache.clear)
        self.user = User.objects.create_user(username=f"q_{uuid.uuid4().hex[:8]}", password="x")
        self.client = self.client_for(self.user)
        self.delays = {}
        for target in ("library.tasks.process_document_task.delay", "library.tasks.process_web_clip_task.delay"):
            patcher = mock.patch(target, return_value=mock.MagicMock(id="task-1"))
            self.delays[target.split(".")[2]] = patcher.start()
            self.addCleanup(patcher.stop)

    def client_for(self, user, **defaults):
        client = APIClient(**defaults)
        client.force_authenticate(user=user)
        return client

    def make_user(self, **fields):
        return User.objects.create_user(username=f"u_{uuid.uuid4().hex[:8]}", password="x", **fields)

    def make_document(self, owner=None, *, chunks=True, content=None, **fields):
        doc = Document.objects.create(
            owner=owner or self.user,
            title=fields.pop("title", f"doc-{uuid.uuid4().hex[:6]}"),
            file=SimpleUploadedFile("d.pdf", content or make_pdf_bytes("d"), content_type="application/pdf"),
            has_embeddings=chunks,
            **fields,
        )
        self.addCleanup(lambda: doc.file.storage.delete(doc.file.name))
        if chunks:
            DocumentChunk.objects.create(
                document=doc, chunk_index=0, page_number=1, text="Attention is all you need.",
                embedding=unit_vector(1.0), token_count=5,
            )
        return doc

    def cleanup_uploads(self):
        """Delete the files of documents the API created during a test."""
        def _delete():
            for doc in Document.objects.all():
                doc.file.storage.delete(doc.file.name)
        self.addCleanup(_delete)

    def ask(self, client=None, document=None, **body):
        document = document or self.doc
        return (client or self.client).post(
            ASK_AI_URL, {"document_id": document.id, "query": "What is the thesis?", **body}, format="json",
        )


# ---------------------------------------------------------------------------
# Usage ledger
# ---------------------------------------------------------------------------

class UsageLedgerTestCase(QuotaTestBase):
    """quotas.record_usage (an llm.py usage hook) writes one UsageEvent per provider call."""

    def test_chat_call_records_the_cost_openrouter_reported(self):
        self.llm.set_chat("hi", cost=0.0012, host="Nebius", prompt_tokens=30, completion_tokens=12)
        llm.chat([{"role": "user", "content": "hi"}], purpose="rag", user=self.user)
        event = UsageEvent.objects.get()
        self.assertEqual(
            (event.user_id, event.kind, event.purpose, event.provider, event.host, event.input_tokens, event.output_tokens),
            (self.user.id, "chat", "rag", "openrouter", "Nebius", 30, 12),
        )
        self.assertEqual(event.cost_usd, Decimal("0.0012"))
        self.assertFalse(event.cost_estimated)

    @override_settings(AI_ESTIMATE_CHAT_INPUT_USD_PER_MTOK=1.0, AI_ESTIMATE_CHAT_OUTPUT_USD_PER_MTOK=2.0)
    def test_a_cost_the_provider_did_not_report_is_estimated_from_tokens(self):
        self.llm.set_chat("hi", cost=None, prompt_tokens=30, completion_tokens=12)
        llm.chat([{"role": "user", "content": "hi"}], purpose="summary", user=self.user)
        event = UsageEvent.objects.get()
        self.assertEqual(event.cost_usd, Decimal("0.000054"))  # (30 * 1 + 12 * 2) / 1e6
        self.assertTrue(event.cost_estimated)

    def test_embeddings_transcription_and_local_ocr_are_recorded(self):
        self.llm.set_embeddings(cost=0.0001, prompt_tokens=8)
        llm.embed(["a", "b"], purpose="document_embeddings", user=self.user)
        self.llm.set_transcript("hello", duration=4.5)
        llm.transcribe(audio_upload(), user=self.user)
        llm.report_local_ocr_usage(pages=4, engine="tesseract", user=self.user)

        embed, transcribe, ocr = UsageEvent.objects.order_by("id")
        self.assertEqual((embed.kind, embed.items, embed.input_tokens, embed.cost_usd), ("embed", 2, 8, Decimal("0.0001")))
        # Groq's free tier and local OCR cost nothing, and that isn't an estimate.
        self.assertEqual((transcribe.kind, transcribe.provider, transcribe.audio_seconds), ("transcribe", "groq", 4.5))
        self.assertEqual((transcribe.cost_usd, transcribe.cost_estimated), (Decimal("0"), False))
        self.assertEqual((ocr.kind, ocr.provider, ocr.pages, ocr.cost_usd), ("ocr", "local", 4, Decimal("0")))

    def test_a_stopped_stream_still_counts_as_estimated_partial_usage(self):
        self.llm.set_stream(["Hello ", "there ", "reader"])
        stream = llm.chat_stream([{"role": "user", "content": "x" * 400}], purpose="rag", user=self.user)
        next(iter(stream))  # the reader pressed Stop after the first token
        stream.close()
        event = UsageEvent.objects.get()
        self.assertEqual((event.purpose, event.input_tokens, event.output_tokens), ("rag", 100, 2))
        self.assertTrue(event.cost_estimated)
        self.assertGreater(event.cost_usd, 0)

    def test_a_finished_stream_is_recorded_once_with_the_reported_usage(self):
        self.llm.set_stream(["a", "b"], prompt_tokens=40, completion_tokens=2, cost=0.0003)
        stream = llm.chat_stream([{"role": "user", "content": "hi"}], purpose="rag", user=self.user)
        self.assertEqual("".join(stream), "ab")
        stream.close()
        event = UsageEvent.objects.get()
        self.assertEqual((event.input_tokens, event.output_tokens, event.cost_usd), (40, 2, Decimal("0.0003")))
        self.assertFalse(event.cost_estimated)

    def test_a_failing_ledger_never_breaks_the_paid_call(self):
        with mock.patch("library.quotas.UsageEvent.objects.create", side_effect=RuntimeError("db down")), \
                self.assertLogs("library.services.llm", "ERROR"):
            result = llm.chat([{"role": "user", "content": "hi"}], purpose="rag", user=self.user)
        self.assertEqual(result.text, "fake answer")

    def test_usage_for_a_deleted_user_is_still_recorded(self):
        llm.chat([{"role": "user", "content": "hi"}], purpose="eval", user=987654321)
        self.assertEqual(UsageEvent.objects.get().user_id, 987654321)


# ---------------------------------------------------------------------------
# AI questions per day
# ---------------------------------------------------------------------------

@override_settings(QUOTA_AI_QUESTIONS_PER_DAY=2)
class AIQuestionQuotaTestCase(QuotaTestBase):

    def setUp(self):
        super().setUp()
        self.doc = self.make_document()

    def test_ask_ai_is_refused_after_the_daily_quota_without_calling_the_model(self):
        self.assertEqual(self.ask().status_code, 201)
        self.assertEqual(self.ask().status_code, 201)
        calls = len(self.llm.chat_calls)

        r = self.ask()
        self.assertEqual(r.status_code, 429)
        self.assertEqual(
            (r.data["code"], r.data["quota"], r.data["used"], r.data["limit"], r.data["shared"]),
            ("quota_exceeded", "ai_questions", 2, 2, False),
        )
        self.assertIn("2 of today's AI questions", r.data["detail"])
        self.assertTrue(r.data["resets_at"].endswith("T00:00:00Z"))
        self.assertGreater(int(r["Retry-After"]), 0)
        self.assertEqual(len(self.llm.chat_calls), calls)

    def test_yesterdays_questions_do_not_count(self):
        usage_event(self.user, when=yesterday())
        usage_event(self.user, when=yesterday())
        self.assertEqual(self.ask().status_code, 201)

    def test_deleting_conversations_does_not_give_questions_back(self):
        self.ask(), self.ask()
        AIConversation.objects.filter(user=self.user).delete()
        self.assertEqual(self.ask().status_code, 429)

    def test_other_ai_calls_are_not_questions(self):
        for purpose in ("summary", "metadata", "terms", "web_clip_summary"):
            usage_event(self.user, purpose=purpose)
        usage_event(self.user, kind=UsageKind.EMBED, purpose="query_embedding")
        self.assertEqual(self.ask().status_code, 201)

    def test_streamed_questions_and_page_chat_share_the_quota(self):
        self.llm.set_stream(["An ", "answer"])
        streamed = self.ask(stream=True)
        self.assertEqual(streamed.status_code, 200)
        b"".join(streamed.streaming_content)  # read the answer to the end
        self.llm.set_chat("page answer")
        chat = self.client.post(CHAT_URL, {
            "url": "https://example.com/a", "title": "A", "content": "page text", "query": "What?",
        }, format="json")
        self.assertEqual(chat.status_code, 200, chat.data)
        self.assertEqual(self.ask().status_code, 429)

    def test_a_stopped_stream_still_uses_a_question(self):
        self.llm.set_stream(["An ", "answer", " that ", "goes ", "on"])
        streamed = self.ask(stream=True)
        content = iter(streamed.streaming_content)
        next(content), next(content)  # sources, then the first token
        # The reader pressed Stop: close the test client's wrapper around the stream, which
        # closes the response the way a disconnect does (and keeps the test's DB connection).
        streamed._iterator.close()
        self.assertEqual(UsageEvent.objects.get(kind=UsageKind.CHAT).output_tokens, 1)  # partial, estimated
        self.llm.set_chat("answer")
        self.assertEqual(self.ask().status_code, 201)
        self.assertEqual(self.ask().status_code, 429)

    @override_settings(QUOTA_AI_QUESTIONS_PER_DAY=0)
    def test_staff_are_exempt(self):
        staff = self.make_user(is_staff=True)
        doc = self.make_document(owner=staff)
        self.assertEqual(self.ask(self.client_for(staff), doc).status_code, 201)
        self.assertEqual(self.ask().status_code, 429)

    @override_settings(QUOTA_DEMO_AI_QUESTIONS_PER_DAY=1, QUOTA_AI_QUESTIONS_PER_DAY=50)
    def test_the_demo_account_is_one_pool_shared_by_every_visitor(self):
        demo = get_or_create_demo_user()
        doc = self.make_document(owner=demo)
        visitor_a = self.client_for(demo, REMOTE_ADDR="10.0.0.1")
        visitor_b = self.client_for(demo, REMOTE_ADDR="10.0.0.2")
        self.assertEqual(self.ask(visitor_a, doc).status_code, 201)
        r = self.ask(visitor_b, doc)
        self.assertEqual(r.status_code, 429)
        self.assertTrue(r.data["shared"])
        self.assertIn("demo", r.data["detail"])

    def test_the_question_quota_is_checked_after_validation_and_access(self):
        usage_event(self.user), usage_event(self.user)
        self.assertEqual(self.client.post(ASK_AI_URL, {"query": "x"}, format="json").status_code, 400)
        stranger_doc = self.make_document(owner=self.make_user())
        self.assertEqual(self.ask(document=stranger_doc).status_code, 403)


@override_settings(QUOTA_AI_QUESTIONS_PER_DAY=10, QUOTA_CLIPS_PER_DAY=1)
class ChatWithContentQuotaTestCase(QuotaTestBase):

    def chat(self, url):
        return self.client.post(CHAT_URL, {
            "url": url, "title": "Page", "content": "page text", "query": "What?", "include_library": False,
        }, format="json")

    def test_a_page_not_clipped_before_needs_a_clip_left(self):
        self.assertEqual(self.chat("https://example.com/one").status_code, 200)
        self.assertEqual(UsageEvent.objects.filter(kind=UsageKind.CLIP).count(), 1)

        r = self.chat("https://example.com/two")
        self.assertEqual((r.status_code, r.data["quota"]), (429, "clips"))
        self.assertFalse(WebClip.objects.filter(url="https://example.com/two").exists())

        # The page clipped already can still be discussed.
        self.assertEqual(self.chat("https://example.com/one").status_code, 200)


# ---------------------------------------------------------------------------
# Web clips and voice per day
# ---------------------------------------------------------------------------

@override_settings(QUOTA_CLIPS_PER_DAY=2)
class ClipQuotaTestCase(QuotaTestBase):

    def clip(self, url):
        return self.client.post(CLIP_URL, {"url": url, "title": "Page", "content": "text"}, format="json")

    def test_new_clips_are_limited_per_day_and_duplicates_are_free(self):
        first = self.clip("https://example.com/1")
        self.assertEqual(first.status_code, 201)
        self.assertEqual(self.clip("https://example.com/2").status_code, 201)
        duplicate = self.clip("https://example.com/1")
        self.assertEqual((duplicate.status_code, duplicate.data["is_duplicate"]), (200, True))

        r = self.clip("https://example.com/3")
        self.assertEqual((r.status_code, r.data["code"], r.data["quota"]), (429, "quota_exceeded", "clips"))
        self.assertEqual(self.delays["process_web_clip_task"].call_count, 2)

    def test_deleting_a_clip_does_not_reset_the_quota(self):
        first = self.clip("https://example.com/1")
        self.clip("https://example.com/2")
        self.assertEqual(self.client.delete(f"/api/v1/library/web-clips/{first.data['id']}/").status_code, 204)
        self.assertEqual(self.clip("https://example.com/3").status_code, 429)


@override_settings(QUOTA_VOICE_PER_DAY=1, MAX_VOICE_SECONDS=30)
class VoiceQuotaTestCase(QuotaTestBase):

    def setUp(self):
        super().setUp()
        self.doc = self.make_document(chunks=False)

    def voice(self, client=None, document=None):
        return (client or self.client).post(
            VOICE_URL, {"document_id": (document or self.doc).id, "audio": audio_upload()}, format="multipart",
        )

    def test_voice_questions_are_limited_per_day(self):
        self.assertEqual(self.voice().status_code, 200)
        r = self.voice()
        self.assertEqual((r.status_code, r.data["quota"]), (429, "voice"))
        self.assertIn("type your question", r.data["detail"])
        self.assertEqual(len(self.llm.transcribe_calls), 1)

    def test_a_transcript_far_over_max_voice_seconds_is_refused_and_still_counts(self):
        self.llm.set_transcript("a very long ramble", duration=180)
        r = self.voice()
        self.assertEqual(r.status_code, 400)
        self.assertIn("30 seconds", r.data["error"])
        self.assertEqual(self.voice().status_code, 429)

    @override_settings(QUOTA_DEMO_VOICE_PER_DAY=2, QUOTA_VOICE_PER_DAY=0)
    def test_the_demo_has_its_own_shared_voice_pool(self):
        demo = get_or_create_demo_user()
        doc = self.make_document(owner=demo, chunks=False)
        client = self.client_for(demo)
        self.assertEqual(self.voice(client, doc).status_code, 200)
        self.assertEqual(self.voice(client, doc).status_code, 200)
        self.assertEqual(self.voice(client, doc).status_code, 429)


# ---------------------------------------------------------------------------
# Uploads: size, documents, storage, bulk
# ---------------------------------------------------------------------------

class UploadLimitsTestCase(QuotaTestBase):

    def setUp(self):
        super().setUp()
        self.cleanup_uploads()

    def upload(self, file=None, client=None):
        return (client or self.client).post(
            UPLOAD_URL, {"title": "Paper", "file": file or pdf_upload()}, format="multipart",
        )

    def bulk(self, files, client=None):
        return (client or self.client).post(
            BULK_URL, {"files": files, "paths": [f.name for f in files], "root_folder_id": "null"}, format="multipart",
        )

    def test_size_bytes_is_the_uploaded_file_size(self):
        r = self.upload(pdf_upload(size=5000))
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(Document.objects.get(id=r.data["id"]).size_bytes, 5000)

    @override_settings(MAX_UPLOAD_MB=0.01)  # 10,485 bytes
    def test_a_pdf_over_max_upload_mb_is_refused(self):
        r = self.upload(pdf_upload("big.pdf", size=20_000))
        self.assertEqual((r.status_code, r.data["code"]), (400, "file_too_large"))
        self.assertIn("0.01 MB", r.data["detail"])
        self.assertFalse(Document.objects.exists())
        self.delays["process_document_task"].assert_not_called()

    @override_settings(MAX_UPLOAD_MB=0.01)
    def test_a_body_too_big_for_the_limits_is_refused_before_it_is_read(self):
        with mock.patch("library.views.documents.DocumentViewSet.get_serializer") as get_serializer:
            r = self.upload(pdf_upload("huge.pdf", size=int(1.2 * MB)))
            bulk = self.bulk([pdf_upload("huge.pdf", size=int(1.2 * MB))])
        self.assertEqual((r.status_code, r.data["code"]), (413, "request_too_large"))
        self.assertEqual(bulk.status_code, 413)
        get_serializer.assert_not_called()

    @override_settings(MAX_UPLOAD_MB=1, MAX_BULK_MB=0.5)
    def test_a_bulk_body_over_max_bulk_mb_is_refused_before_it_is_read(self):
        # 2.4 MB > max(MAX_BULK_MB, MAX_UPLOAD_MB) + 1 MB multipart overhead, well under 20 files x 1 MB
        files = [pdf_upload(f"{i}.pdf", size=int(0.6 * MB)) for i in range(4)]
        r = self.bulk(files)
        self.assertEqual((r.status_code, r.data["code"]), (413, "request_too_large"))
        self.assertIn("1 MB", r.data["detail"])  # max(MAX_BULK_MB, MAX_UPLOAD_MB)
        self.assertFalse(Document.objects.exists())

    @override_settings(MAX_UPLOAD_MB=1, MAX_BULK_MB=0.5)
    def test_one_pdf_bigger_than_max_bulk_mb_may_still_go_alone(self):
        r = self.bulk([pdf_upload("alone.pdf", size=int(0.9 * MB))])
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual([c["title"] for c in r.data["created"]], ["alone"])

    @override_settings(MAX_BULK_MB=90)
    def test_max_bulk_mb_does_not_limit_single_uploads(self):
        self.assertEqual(quotas.max_bulk_bytes(), 90 * MB)
        self.assertEqual(self.upload().status_code, 201)

    @override_settings(QUOTA_MAX_DOCUMENTS=1)
    def test_the_document_quota_refuses_a_single_upload(self):
        self.make_document(chunks=False)
        r = self.upload()
        self.assertEqual((r.status_code, r.data["quota"], r.data["limit"]), (429, "documents", 1))
        self.assertIsNone(r.data["resets_at"])  # a total quota doesn't reset
        self.assertNotIn("Retry-After", r)

    def test_the_storage_quota_counts_what_the_user_already_stores(self):
        existing = self.make_document(chunks=False, content=b"%PDF-1.4\n" + b"0" * 6000)
        with override_settings(QUOTA_MAX_STORAGE_MB=(existing.size_bytes + 4000) / MB):
            self.assertEqual(self.upload(pdf_upload(size=3000)).status_code, 201)
            r = self.upload(pdf_upload(size=3000))
        self.assertEqual((r.status_code, r.data["quota"]), (429, "storage"))
        self.assertIn("storage", r.data["detail"])

    @override_settings(QUOTA_MAX_DOCUMENTS=2)
    def test_bulk_upload_skips_the_files_past_the_document_quota(self):
        r = self.bulk([pdf_upload("a.pdf"), pdf_upload("b.pdf"), pdf_upload("c.pdf")])
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual([c["title"] for c in r.data["created"]], ["a", "b"])
        [skipped] = r.data["skipped"]
        self.assertEqual((skipped["name"], skipped["code"]), ("c.pdf", "quota_exceeded"))
        self.assertIn("limit of 2 documents", skipped["reason"])
        self.assertEqual(self.delays["process_document_task"].call_count, 2)

    @override_settings(QUOTA_MAX_DOCUMENTS=1)
    def test_a_file_that_fails_to_save_gives_its_room_back(self):
        from django.core.files.storage import default_storage

        def delete_user_files():
            folder = f"documents/user_{self.user.id}"
            if default_storage.exists(folder):
                for name in default_storage.listdir(folder)[1]:
                    default_storage.delete(f"{folder}/{name}")
        self.addCleanup(delete_user_files)

        with mock.patch("library.views.documents.inherit_shares_for_document", side_effect=[RuntimeError("boom"), None]):
            r = self.bulk([pdf_upload("a.pdf"), pdf_upload("b.pdf")])
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual([c["title"] for c in r.data["created"]], ["b"])
        self.assertEqual(r.data["skipped"], [{"name": "a.pdf", "reason": "Upload failed"}])

    @override_settings(QUOTA_MAX_DOCUMENTS=1)
    def test_bulk_upload_is_refused_with_no_document_left(self):
        self.make_document(chunks=False)
        r = self.bulk([pdf_upload("a.pdf")])
        self.assertEqual((r.status_code, r.data["quota"]), (429, "documents"))

    @override_settings(MAX_UPLOAD_MB=0.01)
    def test_bulk_upload_skips_oversized_files(self):
        r = self.bulk([pdf_upload("big.pdf", size=20_000), pdf_upload("small.pdf", size=1000)])
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual([c["title"] for c in r.data["created"]], ["small"])
        self.assertEqual(r.data["skipped"][0]["code"], "file_too_large")

    @override_settings(MAX_BULK_FILES=2)
    def test_bulk_upload_accepts_at_most_max_bulk_files(self):
        r = self.bulk([pdf_upload(f"{i}.pdf") for i in range(3)])
        self.assertEqual(r.status_code, 400)
        self.assertIn("2", r.data["detail"])
        self.assertFalse(Document.objects.exists())

    @override_settings(QUOTA_MAX_DOCUMENTS=0, QUOTA_MAX_STORAGE_MB=0)
    def test_staff_have_no_document_or_storage_quota(self):
        staff = self.make_user(is_staff=True)
        self.assertEqual(self.upload(client=self.client_for(staff)).status_code, 201)
        self.assertEqual(self.upload().status_code, 429)


class SiteUploadSwitchesTestCase(QuotaTestBase):
    """UPLOADS_ENABLED and MAX_TOTAL_STORAGE_MB apply to everyone, staff included."""

    def setUp(self):
        super().setUp()
        self.cleanup_uploads()

    def upload(self, client=None, size=2000):
        return (client or self.client).post(
            UPLOAD_URL, {"title": "Paper", "file": pdf_upload(size=size)}, format="multipart",
        )

    @override_settings(UPLOADS_ENABLED=False)
    def test_the_kill_switch_pauses_uploads_but_not_the_library(self):
        doc = self.make_document(chunks=False)
        r = self.upload()
        self.assertEqual((r.status_code, r.data["code"], r.data["reason"]), (503, "uploads_unavailable", "disabled"))
        bulk = self.client.post(BULK_URL, {"files": [pdf_upload()], "root_folder_id": "null"}, format="multipart")
        self.assertEqual(bulk.status_code, 503)
        self.assertEqual(self.upload(client=self.client_for(self.make_user(is_staff=True))).status_code, 503)
        # Reading keeps working.
        self.assertEqual(self.client.get(f"{UPLOAD_URL}{doc.id}/").status_code, 200)

    def test_uploads_pause_when_site_storage_is_full(self):
        other = self.make_document(owner=self.make_user(), chunks=False, content=b"%PDF-1.4\n" + b"0" * 5000)
        with override_settings(MAX_TOTAL_STORAGE_MB=other.size_bytes / MB):
            r = self.upload()
        self.assertEqual((r.status_code, r.data["reason"]), (503, "storage_full"))

    def test_an_upload_that_would_overfill_site_storage_is_refused(self):
        other = self.make_document(owner=self.make_user(), chunks=False, content=b"%PDF-1.4\n" + b"0" * 5000)
        with override_settings(MAX_TOTAL_STORAGE_MB=(other.size_bytes + 3000) / MB):
            self.assertEqual(self.upload(size=2000).status_code, 201)
            r = self.upload(size=2000)
            bulk = self.client.post(BULK_URL, {
                "files": [pdf_upload("x.pdf", size=2000)], "root_folder_id": "null",
            }, format="multipart")
        self.assertEqual((r.status_code, r.data["reason"]), (503, "storage_full"))
        self.assertEqual(bulk.data["skipped"][0]["code"], "uploads_unavailable")


# ---------------------------------------------------------------------------
# Processing: page cap, OCR quota, AI paused
# ---------------------------------------------------------------------------

LONG = "This sentence is long enough to count as real extracted text on a page. "


@override_settings(LLM_API_KEY="test-key", ENABLE_OCR=True, OCR_STRATEGY="smart", OCR_MIN_CHARS_PER_PAGE=10)
class ProcessingLimitsTestCase(QuotaTestBase):

    def make_pdf_document(self, pages, owner=None):
        doc = Document.objects.create(
            owner=owner or self.user, title=f"p-{uuid.uuid4().hex[:6]}",
            file=SimpleUploadedFile("p.pdf", make_pdf_bytes(pages=pages), content_type="application/pdf"),
        )
        # The pipeline may replace the file (OCR), so delete whatever it ends up as.
        self.addCleanup(lambda: Document.objects.filter(id=doc.id).exists()
                        and doc.file.storage.delete(Document.objects.get(id=doc.id).file.name))
        return doc

    def run_task(self, doc, raises=None):
        from .tasks import process_document_task
        if raises:
            with self.assertRaises(raises):
                process_document_task(doc.id)
        else:
            process_document_task(doc.id)
        doc.refresh_from_db()
        return doc

    def fake_ocr(self, pages_written):
        def _ocr(input_path, output_path, **kwargs):
            with open(output_path, "wb") as out:
                out.write(make_pdf_bytes(pages=[f"Recognised text on scanned page {i}. {LONG}" for i in range(pages_written)]))
        return _ocr

    @override_settings(MAX_PAGES_PER_DOC=2)
    def test_only_the_first_max_pages_are_summarised_and_embedded(self):
        self.llm.set_chat_responder(lambda messages, kw: '{"title": "T"}' if kw.get("response_format") else "Summary.")
        doc = self.run_task(self.make_pdf_document([f"Alpha {LONG}", f"Bravo {LONG}", f"Zulu {LONG}"]))

        self.assertEqual((doc.processing_status, doc.page_count), (ProcessingStatus.COMPLETED, 3))
        self.assertIn("Zulu", doc.full_text)  # still readable and searchable in the viewer
        chunk_text = " ".join(DocumentChunk.objects.filter(document=doc).values_list("text", flat=True))
        self.assertIn("Bravo", chunk_text)
        self.assertNotIn("Zulu", chunk_text)
        for call in self.llm.chat_calls:
            self.assertNotIn("Zulu", call.kwargs["messages"][-1]["content"])
        self.assertIn("first 2 of 3 pages", doc.processing_note)
        self.assertFalse(doc.ai_skipped)

    @override_settings(QUOTA_OCR_PAGES=3)
    def test_ocr_is_skipped_once_the_owners_ocr_quota_is_used_up(self):
        usage_event(self.user, kind=UsageKind.OCR, purpose="document_ocr", pages=3, when=yesterday())
        from .tasks import ProcessingError
        with mock.patch("library.tasks.ocrmypdf.ocr") as ocr:
            doc = self.run_task(self.make_pdf_document(["", ""]), raises=ProcessingError)
        ocr.assert_not_called()
        self.assertEqual(doc.processing_status, ProcessingStatus.FAILED)
        self.assertIn("3 pages of OCR are used up", doc.processing_error)

    @override_settings(QUOTA_OCR_PAGES=3, OCR_MAX_PAGES=60)
    def test_ocr_stops_at_the_pages_left_in_the_quota(self):
        usage_event(self.user, kind=UsageKind.OCR, purpose="document_ocr", pages=1)
        with mock.patch("library.tasks.ocrmypdf.ocr", side_effect=self.fake_ocr(4)) as ocr:
            doc = self.run_task(self.make_pdf_document(["", "", "", ""]))
        self.assertEqual(ocr.call_args.kwargs["pages"], "1-2")
        self.assertEqual(UsageEvent.objects.filter(kind=UsageKind.OCR).latest("id").pages, 2)
        self.assertEqual(doc.processing_status, ProcessingStatus.COMPLETED)
        self.assertIn("first 2 pages were OCR'd", doc.processing_note)
        self.assertEqual(quotas.ocr_pages_left(self.user), 0)

    @override_settings(QUOTA_OCR_PAGES=0)
    def test_staff_ocr_is_not_limited_by_the_quota(self):
        staff = self.make_user(is_staff=True)
        with mock.patch("library.tasks.ocrmypdf.ocr", side_effect=self.fake_ocr(1)) as ocr:
            doc = self.run_task(self.make_pdf_document([""], owner=staff))
        ocr.assert_called_once()
        self.assertNotIn("pages", ocr.call_args.kwargs)
        self.assertTrue(doc.was_ocr_processed)

    def test_size_bytes_follows_the_ocrd_file(self):
        doc = self.make_pdf_document([""])
        before = doc.size_bytes
        with mock.patch("library.tasks.ocrmypdf.ocr", side_effect=self.fake_ocr(3)):
            doc = self.run_task(doc)
        self.assertNotEqual(doc.size_bytes, before)
        self.assertEqual(doc.size_bytes, doc.file.size)

    @override_settings(AI_ENABLED=False)
    def test_with_ai_off_processing_completes_without_the_ai_steps(self):
        doc = self.run_task(self.make_pdf_document([f"Alpha {LONG}"]))
        self.assertEqual(doc.processing_status, ProcessingStatus.COMPLETED)
        self.assertTrue(doc.ai_skipped)
        self.assertIn("AI is paused", doc.processing_note)
        self.assertEqual((doc.summary, doc.has_embeddings), ("", False))
        self.assertIn("Alpha", doc.full_text)
        self.llm.assert_not_called()

    @override_settings(AI_DAILY_BUDGET_USD=0.001)
    def test_the_budget_tripping_mid_pipeline_skips_the_remaining_ai_steps(self):
        self.llm.set_chat('{"title": "Budget paper"}', cost=0.01)
        doc = self.run_task(self.make_pdf_document([f"Alpha {LONG}"]))
        self.assertEqual(len(self.llm.chat_calls), 1)  # metadata ran, then the breaker opened
        self.llm.client.embeddings.create.assert_not_called()
        self.assertEqual(doc.extracted_title, "Budget paper")
        self.assertEqual((doc.processing_status, doc.ai_skipped), (ProcessingStatus.COMPLETED, True))

    def test_retry_runs_the_ai_steps_of_a_skipped_document_once_ai_is_back(self):
        doc = self.make_document(chunks=False, processing_status=ProcessingStatus.COMPLETED, ai_skipped=True,
                                 processing_note="skipped")
        url = f"/api/v1/library/documents/{doc.id}/retry_processing/"
        with override_settings(AI_ENABLED=False):
            r = self.client.post(url)
        self.assertEqual((r.status_code, r.data["code"]), (503, "ai_unavailable"))

        self.assertEqual(self.client.post(url).status_code, 200)
        doc.refresh_from_db()
        self.assertEqual((doc.processing_status, doc.ai_skipped, doc.processing_note), ("pending", False, ""))
        self.delays["process_document_task"].assert_called_once_with(doc.id)

        # A completed document whose AI steps ran can't be retried.
        done = self.make_document(chunks=False, processing_status=ProcessingStatus.COMPLETED)
        self.assertEqual(self.client.post(f"/api/v1/library/documents/{done.id}/retry_processing/").status_code, 400)

    @override_settings(AI_ENABLED=False)
    def test_with_ai_off_a_web_clip_is_saved_without_summary_or_chunks(self):
        from .tasks import process_web_clip_task
        clip = WebClip.objects.create(owner=self.user, url="https://example.com/a", title="A", domain="example.com",
                                      extracted_text="Some article text.")
        self.assertEqual(process_web_clip_task(clip.id)["status"], "ai_skipped")
        clip.refresh_from_db()
        self.assertEqual((clip.processing_status, clip.summary), (ProcessingStatus.COMPLETED, ""))
        self.assertFalse(WebClipChunk.objects.filter(web_clip=clip).exists())
        self.llm.assert_not_called()


# ---------------------------------------------------------------------------
# Circuit breaker: AI_ENABLED and AI_DAILY_BUDGET_USD
# ---------------------------------------------------------------------------

class CircuitBreakerTestCase(QuotaTestBase):

    def setUp(self):
        super().setUp()
        self.doc = self.make_document()

    @override_settings(AI_ENABLED=False)
    def test_the_kill_switch_turns_every_ai_endpoint_off(self):
        responses = {
            "ask_ai": self.ask(),
            "chat_with_content": self.client.post(CHAT_URL, {
                "url": "https://example.com/a", "title": "A", "content": "text", "query": "q",
            }, format="json"),
            "voice": self.client.post(VOICE_URL, {"document_id": self.doc.id, "audio": audio_upload()}, format="multipart"),
            "semantic_search": self.client.post(SEARCH_URL, {"query": "attention"}, format="json"),
        }
        for name, r in responses.items():
            with self.subTest(name):
                self.assertEqual((r.status_code, r.data["code"], r.data["reason"]), (503, "ai_unavailable", "disabled"))
                self.assertIn("switched off", r.data["detail"])
                self.assertIsNone(r.data["resets_at"])
        self.llm.assert_not_called()
        # Reading and annotating keep working.
        self.assertEqual(self.client.get(f"{UPLOAD_URL}{self.doc.id}/").status_code, 200)
        self.assertEqual(self.client.get(f"{UPLOAD_URL}{self.doc.id}/annotations/").status_code, 200)

    @override_settings(AI_DAILY_BUDGET_USD=0.50)
    def test_the_daily_budget_turns_ai_off_until_midnight_utc(self):
        usage_event(self.make_user(), purpose="summary", cost="0.30")
        usage_event(None, purpose="eval", cost="0.25", cost_estimated=True)  # estimates count too
        r = self.ask()
        self.assertEqual((r.status_code, r.data["reason"]), (503, "budget"))
        self.assertIn("until 00:00 UTC", r.data["detail"])
        self.assertTrue(r.data["resets_at"].endswith("T00:00:00Z"))
        self.assertGreater(int(r["Retry-After"]), 0)
        self.llm.assert_not_called()

    @override_settings(AI_DAILY_BUDGET_USD=0.50)
    def test_yesterdays_spend_does_not_count(self):
        usage_event(self.user, purpose="summary", cost="5.00", when=yesterday())
        self.assertEqual(self.ask().status_code, 201)

    @override_settings(AI_DAILY_BUDGET_USD=-1)
    def test_a_negative_budget_turns_the_breaker_off(self):
        usage_event(self.user, purpose="summary", cost="100")
        self.assertEqual(self.ask().status_code, 201)

    @override_settings(AI_DAILY_BUDGET_USD=0.10)
    def test_tripping_the_budget_logs_one_warning_per_day(self):
        usage_event(self.user, purpose="summary", cost="0.20")
        with self.assertLogs("library.quotas", "WARNING") as logs:
            self.ask(), self.ask()
        self.assertEqual(len([line for line in logs.output if "budget reached" in line]), 1)

    @override_settings(AI_DAILY_BUDGET_USD=0.10)
    def test_the_guard_blocks_every_provider_call_not_just_the_views(self):
        usage_event(self.user, purpose="summary", cost="0.20")
        for call in (
            lambda: llm.chat([{"role": "user", "content": "hi"}], purpose="summary"),
            lambda: llm.chat_stream([{"role": "user", "content": "hi"}], purpose="rag"),
            lambda: llm.embed(["text"], purpose="document_embeddings"),
            lambda: llm.transcribe(audio_upload()),
        ):
            with self.assertRaises(llm.AIUnavailable) as caught:
                call()
            self.assertEqual(caught.exception.reason, "budget")
        self.llm.assert_not_called()

    def test_ai_going_off_during_a_stream_ends_it_with_an_error_event(self):
        # On for the view's check and the query embedding, off by the time the answer starts.
        with mock.patch("library.quotas.ai_unavailable_reason", side_effect=[None, None, "budget"]):
            r = self.ask(stream=True)
            body = b"".join(r.streaming_content).decode()
        self.assertIn("event: error", body)
        self.assertIn("ai_unavailable", body)
        self.assertIn("spending limit", body)
        self.assertFalse(AIConversation.objects.exists())


# ---------------------------------------------------------------------------
# GET /api/v1/accounts/usage/
# ---------------------------------------------------------------------------

class UsageEndpointTestCase(QuotaTestBase):

    def test_requires_login(self):
        self.assertEqual(APIClient().get(USAGE_URL).status_code, 401)

    def test_reports_todays_usage_and_the_limits(self):
        doc = self.make_document(chunks=False)
        for _ in range(3):
            usage_event(self.user)
        usage_event(self.user, when=yesterday())
        usage_event(self.user, kind=UsageKind.TRANSCRIBE, purpose="voice_query")
        usage_event(self.user, kind=UsageKind.CLIP, purpose="web_clip")
        usage_event(self.user, kind=UsageKind.OCR, purpose="document_ocr", pages=7, when=yesterday())
        usage_event(self.make_user())  # someone else's

        data = self.client.get(USAGE_URL).data
        q = data["quotas"]
        self.assertEqual(q["ai_questions"], {"used": 3, "limit": 30, "remaining": 27, "period": "day"})
        self.assertEqual((q["voice"]["used"], q["voice"]["limit"]), (1, 15))
        self.assertEqual((q["clips"]["used"], q["clips"]["limit"]), (1, 10))
        self.assertEqual(q["documents"], {"used": 1, "limit": 15, "remaining": 14, "period": "total"})
        self.assertEqual((q["storage"]["used"], q["storage"]["limit"], q["storage"]["unit"]),
                         (doc.size_bytes, 100 * MB, "bytes"))
        self.assertEqual((q["ocr_pages"]["used"], q["ocr_pages"]["period"]), (7, "total"))
        self.assertEqual(data["ai"], {"enabled": True, "reason": None, "message": None})
        self.assertTrue(data["uploads"]["enabled"])
        self.assertEqual((data["exempt"], data["shared_pool"]), (False, False))
        self.assertTrue(data["resets_at"].endswith("T00:00:00Z"))
        self.assertEqual(data["limits"]["max_upload_mb"], 20)
        self.assertEqual(data["limits"]["max_voice_seconds"], 30)
        self.assertEqual(data["limits"]["max_bulk_mb"], 90)
        self.assertNotIn("budget", data)  # site-wide spend is for staff only

    def test_staff_are_unlimited_and_see_the_sites_spend(self):
        usage_event(self.make_user(), purpose="summary", cost="0.12")
        data = self.client_for(self.make_user(is_staff=True)).get(USAGE_URL).data
        self.assertTrue(data["exempt"])
        self.assertEqual((data["quotas"]["ai_questions"]["limit"], data["quotas"]["ai_questions"]["remaining"]), (None, None))
        self.assertEqual(data["budget"], {"spent_usd": 0.12, "limit_usd": 0.1})

    def test_the_demo_sees_its_shared_pool(self):
        data = self.client_for(get_or_create_demo_user()).get(USAGE_URL).data
        self.assertTrue(data["shared_pool"])
        self.assertEqual(data["quotas"]["ai_questions"]["limit"], 100)

    @override_settings(AI_ENABLED=False, UPLOADS_ENABLED=False)
    def test_reports_when_ai_and_uploads_are_off(self):
        data = self.client.get(USAGE_URL).data
        self.assertEqual((data["ai"]["enabled"], data["ai"]["reason"]), (False, "disabled"))
        self.assertIn("switched off", data["ai"]["message"])
        self.assertEqual((data["uploads"]["enabled"], data["uploads"]["reason"]), (False, "disabled"))

    @override_settings(AI_DAILY_BUDGET_USD=0.01)
    def test_reports_the_budget_reason(self):
        usage_event(self.user, purpose="summary", cost="0.02")
        self.assertEqual(self.client.get(USAGE_URL).data["ai"]["reason"], "budget")


# ---------------------------------------------------------------------------
# Rate limits (library/throttling.py)
# ---------------------------------------------------------------------------

RATES = {"ai": "2/min", "voice": "1/min", "upload": "1/hour", "search": "1/min", "clip": "1/min"}


@mock.patch.object(UserScopedRateThrottle, "THROTTLE_RATES", RATES)
class ThrottleTestCase(QuotaTestBase):

    def setUp(self):
        super().setUp()
        self.doc = self.make_document()

    def test_ai_questions_are_rate_limited_per_user(self):
        self.assertEqual(self.ask().status_code, 201)
        self.assertEqual(self.ask().status_code, 201)
        r = self.ask()
        self.assertEqual((r.status_code, r.data["code"]), (429, "throttled"))
        self.assertIn("going a bit fast", r.data["detail"])
        self.assertGreater(int(r["Retry-After"]), 0)
        self.assertGreater(r.data["retry_after"], 0)

        other = self.make_user()
        self.assertEqual(self.ask(self.client_for(other), self.make_document(owner=other)).status_code, 201)

    def test_the_shared_demo_account_is_rate_limited_per_visitor(self):
        demo = get_or_create_demo_user()
        doc = self.make_document(owner=demo)
        visitor_a = self.client_for(demo, REMOTE_ADDR="10.0.0.1")
        visitor_b = self.client_for(demo, REMOTE_ADDR="10.0.0.2")
        self.assertEqual(self.ask(visitor_a, doc).status_code, 201)
        self.assertEqual(self.ask(visitor_a, doc).status_code, 201)
        self.assertEqual(self.ask(visitor_a, doc).status_code, 429)
        self.assertEqual(self.ask(visitor_b, doc).status_code, 201)

    def test_voice_upload_search_and_clip_have_their_own_limits(self):
        self.cleanup_uploads()
        requests = {
            "voice": lambda: self.client.post(
                VOICE_URL, {"document_id": self.doc.id, "audio": audio_upload()}, format="multipart"),
            "upload": lambda: self.client.post(
                UPLOAD_URL, {"title": "P", "file": pdf_upload()}, format="multipart"),
            "search": lambda: self.client.post(SEARCH_URL, {"query": "attention"}, format="json"),
            "clip": lambda: self.client.post(CLIP_URL, {
                "url": f"https://example.com/{uuid.uuid4().hex}", "title": "A", "content": "t"}, format="json"),
        }
        for scope, send in requests.items():
            with self.subTest(scope):
                self.assertLess(send().status_code, 400)
                self.assertEqual(send().status_code, 429)
        # bulk_upload shares the upload limit
        bulk = self.client.post(BULK_URL, {"files": [pdf_upload()], "root_folder_id": "null"}, format="multipart")
        self.assertEqual(bulk.status_code, 429)

    def test_reading_and_annotating_are_not_rate_limited(self):
        for _ in range(5):
            self.assertEqual(self.client.get(f"{UPLOAD_URL}{self.doc.id}/").status_code, 200)
            self.assertEqual(self.client.get("/api/v1/library/ai-conversations/").status_code, 200)
