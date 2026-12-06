"""
Phase 1 search & RAG performance, caching, latency-routing, and subtree-filter tests
(specs/chunking-and-search.md Phase 1).
"""

import uuid
from decimal import Decimal
from unittest import mock

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.test import TestCase, override_settings
from django.test.utils import CaptureQueriesContext
from rest_framework.test import APIClient

from . import embedding_utils, quotas
from .models import (
    Document,
    DocumentChunk,
    DocumentShare,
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
from .services import llm, rag
from .testing import MockLLMMixin, make_pdf_bytes, unit_vector

User = get_user_model()
SEARCH_URL = "/api/v1/library/documents/semantic_search/"
ASK_AI_URL = "/api/v1/library/ai-conversations/ask_ai/"


@override_settings(ENABLE_EMBEDDINGS=True, LLM_API_KEY="test-key")
class SemanticSearchPerformanceTestCase(MockLLMMixin, TestCase):
    """Constant SQL query count, zero R2 presigning, subtree folder scope, and per-doc diversity."""

    def setUp(self):
        super().setUp()
        cache.clear()
        self.addCleanup(cache.clear)
        self.owner = User.objects.create_user(username="perf_owner", password="pw")
        self.recipient = User.objects.create_user(username="perf_recipient", password="pw")
        self.owner_client = APIClient()
        self.owner_client.force_authenticate(self.owner)
        self.recipient_client = APIClient()
        self.recipient_client.force_authenticate(self.recipient)

    def _make_doc(self, owner, title, *, folder=None, vec=None, chunks=1, full_text="X" * 5000):
        doc = Document.objects.create(
            owner=owner,
            folder=folder,
            title=title,
            extracted_title=title,
            full_text=full_text,
            technical_terms={"all": ["term1"], "concepts": ["term1"]},
            suggested_questions=["Question 1?"],
            processing_status=ProcessingStatus.COMPLETED,
            has_embeddings=True,
            file=SimpleUploadedFile(f"{title}.pdf", make_pdf_bytes(title), content_type="application/pdf"),
        )
        self.addCleanup(lambda: doc.file.storage.delete(doc.file.name))
        emb = vec if vec is not None else unit_vector(1.0)
        DocumentChunk.objects.bulk_create([
            DocumentChunk(
                document=doc,
                chunk_index=i,
                page_number=i,
                text=f"{title} chunk {i} discussing retrieval quality.",
                embedding=emb,
                token_count=10,
            )
            for i in range(chunks)
        ])
        return doc

    def _make_clip(self, owner, title, *, folder=None, vec=None, chunks=1):
        clip = WebClip.objects.create(
            owner=owner,
            folder=folder,
            url=f"https://example.com/{uuid.uuid4().hex}",
            title=title,
            domain="example.com",
            extracted_text="Y" * 5000,
            content_markdown="Z" * 5000,
            processing_status=ProcessingStatus.COMPLETED,
            has_embeddings=True,
        )
        emb = vec if vec is not None else unit_vector(1.0)
        WebClipChunk.objects.bulk_create([
            WebClipChunk(
                web_clip=clip,
                chunk_index=i,
                text=f"{title} article chunk {i}.",
                embedding=emb,
                token_count=8,
            )
            for i in range(chunks)
        ])
        return clip

    def test_constant_query_count_and_no_presigning_or_full_text(self):
        # Seed 1 owned doc + 1 owned clip
        f = Folder.objects.create(owner=self.owner, name="Root")
        self._make_doc(self.owner, "Doc-0", folder=f, chunks=3)
        self._make_clip(self.owner, "Clip-0", folder=f, chunks=2)

        # Warm the lru_cache for _iterative_scan_supported so the first measurement doesn't include it
        with rag.vector_search():
            pass

        with mock.patch("django.core.files.storage.FileSystemStorage.url", side_effect=AssertionError("Must not sign URLs")), \
                mock.patch("library.embedding_utils.generate_embedding", return_value=unit_vector(1.0)):
            with CaptureQueriesContext(connection) as small_ctx:
                r_small = self.owner_client.post(SEARCH_URL, {"query": "retrieval", "limit": 20}, format="json")

        self.assertEqual(r_small.status_code, 200, r_small.data)
        self.assertEqual(len(r_small.data["documents"]), 1)
        self.assertEqual(len(r_small.data["web_clips"]), 1)
        self.assertEqual(r_small.data["documents"][0]["file_url"], "")
        self.assertEqual(r_small.data["documents"][0]["file"], "")
        small_queries = len(small_ctx)

        # Ensure full_text, extracted_text, and content_markdown were never selected in SQL
        for q in small_ctx:
            sql = q["sql"]
            self.assertNotIn('"full_text"', sql)
            self.assertNotIn('"extracted_text"', sql)
            self.assertNotIn('"content_markdown"', sql)

        # Now add 10 more docs (some shared) and 10 more clips (some shared)
        for i in range(1, 11):
            d = self._make_doc(self.owner, f"Doc-{i}", folder=f, chunks=3)
            if i % 2 == 0:
                DocumentShare.objects.create(document=d, user=self.recipient, role=ShareRole.VIEWER, created_by=self.owner)
            c = self._make_clip(self.owner, f"Clip-{i}", folder=f, chunks=2)
            if i % 2 == 0:
                WebClipShare.objects.create(web_clip=c, user=self.recipient, role=ShareRole.VIEWER, created_by=self.owner)

        with mock.patch("django.core.files.storage.FileSystemStorage.url", side_effect=AssertionError("Must not sign URLs")), \
                mock.patch("library.embedding_utils.generate_embedding", return_value=unit_vector(1.0)):
            with CaptureQueriesContext(connection) as large_ctx:
                r_large = self.owner_client.post(SEARCH_URL, {"query": "retrieval", "limit": 20}, format="json")

        self.assertEqual(r_large.status_code, 200, r_large.data)
        self.assertEqual(r_large.data["count"], 20)
        self.assertEqual(
            len(large_ctx),
            small_queries,
            f"semantic_search queries grew with result count: {small_queries} -> {len(large_ctx)}",
        )
        for q in large_ctx:
            sql = q["sql"]
            self.assertNotIn('"full_text"', sql)
            self.assertNotIn('"extracted_text"', sql)
            self.assertNotIn('"content_markdown"', sql)

    def test_folder_subtree_filter_and_share_boundaries(self):
        parent = Folder.objects.create(owner=self.owner, name="Parent")
        child = Folder.objects.create(owner=self.owner, name="Child", parent=parent)
        grandchild = Folder.objects.create(owner=self.owner, name="Grandchild", parent=child)
        private_sub = Folder.objects.create(owner=self.owner, name="PrivateSub", parent=parent)
        outside = Folder.objects.create(owner=self.owner, name="Outside")

        doc_parent = self._make_doc(self.owner, "InParent", folder=parent)
        doc_child = self._make_doc(self.owner, "InChild", folder=child)
        doc_grand = self._make_doc(self.owner, "InGrand", folder=grandchild)
        doc_priv = self._make_doc(self.owner, "InPrivSub", folder=private_sub)
        doc_out = self._make_doc(self.owner, "OutsideDoc", folder=outside)
        clip_grand = self._make_clip(self.owner, "ClipInGrand", folder=grandchild)
        clip_out = self._make_clip(self.owner, "ClipOutside", folder=outside)

        # Owner searching `parent` finds parent + child + grandchild + private_sub, NOT outside
        with mock.patch("library.embedding_utils.generate_embedding", return_value=unit_vector(1.0)):
            r_owner = self.owner_client.post(
                SEARCH_URL, {"query": "q", "folder_id": parent.id, "limit": 20}, format="json"
            )
        self.assertEqual(r_owner.status_code, 200)
        owner_doc_ids = {d["id"] for d in r_owner.data["documents"]}
        owner_clip_ids = {c["web_clip"]["id"] for c in r_owner.data["web_clips"]}
        self.assertEqual(owner_doc_ids, {doc_parent.id, doc_child.id, doc_grand.id, doc_priv.id})
        self.assertNotIn(doc_out.id, owner_doc_ids)
        self.assertEqual(owner_clip_ids, {clip_grand.id})
        self.assertNotIn(clip_out.id, owner_clip_ids)

        # Share parent + child + grandchild (NOT private_sub) with recipient
        for f in (parent, child, grandchild):
            FolderShare.objects.create(folder=f, user=self.recipient, role=ShareRole.VIEWER, created_by=self.owner)
        for d in (doc_parent, doc_child, doc_grand):
            DocumentShare.objects.create(document=d, user=self.recipient, role=ShareRole.VIEWER, created_by=self.owner)
        WebClipShare.objects.create(web_clip=clip_grand, user=self.recipient, role=ShareRole.VIEWER, created_by=self.owner)
        # Even if doc_priv were directly shared, private_sub itself is not shared so folder subtree excludes it
        DocumentShare.objects.create(document=doc_priv, user=self.recipient, role=ShareRole.VIEWER, created_by=self.owner)

        with mock.patch("library.embedding_utils.generate_embedding", return_value=unit_vector(1.0)):
            r_rec = self.recipient_client.post(
                SEARCH_URL, {"query": "q", "folder_id": parent.id, "limit": 20}, format="json"
            )
        self.assertEqual(r_rec.status_code, 200)
        rec_doc_ids = {d["id"] for d in r_rec.data["documents"]}
        self.assertEqual(rec_doc_ids, {doc_parent.id, doc_child.id, doc_grand.id})
        self.assertNotIn(doc_priv.id, rec_doc_ids)
        self.assertEqual({c["web_clip"]["id"] for c in r_rec.data["web_clips"]}, {clip_grand.id})

    def test_per_document_diversity_prevents_crowding(self):
        # Paper A has 20 identical high-scoring chunks; Paper B has 1 slightly lower-scoring chunk.
        # With limit=2, Paper A must NOT crowd out Paper B!
        doc_a = self._make_doc(self.owner, "LongPaper", vec=unit_vector(1.0, 0.0), chunks=20)
        doc_b = self._make_doc(self.owner, "ShortPaper", vec=unit_vector(0.9, 0.43589), chunks=1)

        with mock.patch("library.embedding_utils.generate_embedding", return_value=unit_vector(1.0, 0.0)):
            r = self.owner_client.post(
                SEARCH_URL, {"query": "topic", "limit": 2, "include_web_clips": False}, format="json"
            )
        self.assertEqual(r.status_code, 200)
        doc_ids = [d["id"] for d in r.data["documents"]]
        self.assertEqual(doc_ids, [doc_a.id, doc_b.id])
        self.assertEqual(len(r.data["documents"][0]["matching_chunks"]), 2)

    def test_ask_ai_and_rag_defer_full_text(self):
        doc = self._make_doc(self.owner, "BigPaper", chunks=2)
        with mock.patch("library.embedding_utils.generate_embedding", return_value=unit_vector(1.0)):
            with CaptureQueriesContext(connection) as ctx:
                r = self.owner_client.post(
                    ASK_AI_URL, {"document_id": doc.id, "query": "What is retrieval quality?"}, format="json"
                )
        self.assertEqual(r.status_code, 201, r.data)
        for q in ctx:
            self.assertNotIn('"full_text"', q["sql"])


@override_settings(
    LLM_BASE_URL="https://openrouter.ai/api/v1",
    LLM_API_KEY="test-key",
    EMBED_MODEL="qwen/qwen3-embedding-8b",
    EMBED_DIMENSIONS=4,
    EMBED_QUERY_INSTRUCTION="Find the passage",
    EMBED_QUERY_CACHE_TTL=3600,
    LLM_PROVIDER_PREFERENCES={"sort": "price", "data_collection": "deny"},
    EMBED_QUERY_PROVIDER_PREFERENCES={"sort": "latency", "data_collection": "deny"},
)
class QueryEmbeddingCacheAndRoutingTestCase(MockLLMMixin, TestCase):
    """SHA-256 Redis query-embedding cache and latency-sorted OpenRouter routing for queries."""

    llm_defaults = {"embedding": [1.0, 0.0, 0.0, 0.0]}

    def setUp(self):
        super().setUp()
        cache.clear()
        self.addCleanup(cache.clear)

    def test_query_embedding_cache_hit_miss_and_key_isolation(self):
        # First call misses and calls OpenRouter
        v1 = embedding_utils.generate_embedding("  Attention   Mechanism  ")
        self.assertEqual(len(self.llm.embed_calls), 1)

        # Normalized equivalent hits cache (0 new OpenRouter calls, 0 new usages)
        v2 = embedding_utils.generate_embedding("attention mechanism")
        self.assertEqual(v1, v2)
        self.assertEqual(len(self.llm.embed_calls), 1)

        # Cache key is hashed (no plaintext query stored in key)
        key = embedding_utils._query_embedding_cache_key("attention mechanism")
        self.assertTrue(key.startswith("qemb:v1:"))
        self.assertNotIn("attention", key)
        self.assertIsNotNone(cache.get(key))

        # Changing EMBED_MODEL misses
        with override_settings(EMBED_MODEL="other/embed-model"):
            embedding_utils.generate_embedding("attention mechanism")
        self.assertEqual(len(self.llm.embed_calls), 2)

        # Changing EMBED_QUERY_INSTRUCTION misses
        with override_settings(EMBED_QUERY_INSTRUCTION="Different instruction"):
            embedding_utils.generate_embedding("attention mechanism")
        self.assertEqual(len(self.llm.embed_calls), 3)

        # Changing EMBED_DIMENSIONS misses
        self.llm.set_embeddings(default_vector=[1.0, 0.0, 0.0, 0.0, 0.0, 0.0])
        with override_settings(EMBED_DIMENSIONS=6):
            v_dim = embedding_utils.generate_embedding("attention mechanism")
        self.assertEqual(len(v_dim), 6)
        self.assertEqual(len(self.llm.embed_calls), 4)

        # input_type="document" bypasses query cache
        embedding_utils.generate_embedding("attention mechanism", input_type="document")
        embedding_utils.generate_embedding("attention mechanism", input_type="document")
        self.assertEqual(len(self.llm.embed_calls), 6)

        # TTL=0 bypasses query cache
        with override_settings(EMBED_QUERY_CACHE_TTL=0):
            embedding_utils.generate_embedding("attention mechanism")
        self.assertEqual(len(self.llm.embed_calls), 7)

    def test_embed_uses_latency_routing_for_queries_and_price_routing_for_documents(self):
        llm.embed(["search query"], purpose="query_embedding", input_type="query")
        llm.embed(["doc chunk"], purpose="document_embeddings", input_type="document")

        query_extra = self.llm.embed_calls[0].kwargs["extra_body"]
        doc_extra = self.llm.embed_calls[1].kwargs["extra_body"]
        self.assertEqual(query_extra, {"provider": {"sort": "latency", "data_collection": "deny"}})
        self.assertEqual(doc_extra, {"provider": {"sort": "price", "data_collection": "deny"}})

        with override_settings(LLM_BASE_URL="https://api.openai.com/v1"):
            llm.embed(["q"], purpose="query_embedding", input_type="query")
        self.assertNotIn("extra_body", self.llm.embed_calls[2].kwargs)


@override_settings(AI_SPEND_CACHE_TTL=60)
class SpentTodayCacheTestCase(TestCase):
    """spent_today() caches in Redis and immediately invalidates when record_usage logs cost > 0."""

    def setUp(self):
        super().setUp()
        cache.clear()
        self.addCleanup(cache.clear)
        self.user = User.objects.create_user(username="spend_user", password="pw")

    def test_spent_today_caches_and_invalidates_on_record_usage(self):
        # First call hits DB and caches 0
        with CaptureQueriesContext(connection) as first:
            self.assertEqual(quotas.spent_today(), Decimal("0"))
        self.assertEqual(len(first), 1)

        # Second call hits cache (0 SQL queries!)
        with CaptureQueriesContext(connection) as second:
            self.assertEqual(quotas.spent_today(), Decimal("0"))
        self.assertEqual(len(second), 0)

        # record_usage with cost > 0 immediately invalidates the cache
        quotas.record_usage(llm.Usage(
            kind="chat",
            purpose="rag",
            provider="openrouter",
            model="deepseek/deepseek-v4.1-flash",
            input_tokens=100,
            output_tokens=50,
            user_id=self.user.id,
            cost_usd=0.0025,
        ))
        with CaptureQueriesContext(connection) as after_spend:
            self.assertEqual(quotas.spent_today(), Decimal("0.0025"))
        self.assertEqual(len(after_spend), 1)

        # Subsequent call hits cache again
        with CaptureQueriesContext(connection) as cached_again:
            self.assertEqual(quotas.spent_today(), Decimal("0.0025"))
        self.assertEqual(len(cached_again), 0)

        # Passing an explicit `now` bypasses cache
        with CaptureQueriesContext(connection) as explicit_now:
            self.assertEqual(quotas.spent_today(now=quotas.day_start()), Decimal("0.0025"))
        self.assertEqual(len(explicit_now), 1)
