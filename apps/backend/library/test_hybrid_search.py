"""
Phase 3 tests: stored Postgres tsvector + GIN indexes, hybrid RRF library search
(relevance floor, calibrated similarity_score, exact acronym/title/author boost),
chat_with_content multi-paper diversity + short-query title enrichment, and
retrieval eval helpers (specs/chunking-and-search.md Phase 3).
"""

import uuid
from unittest import mock

from django.contrib.auth import get_user_model
from django.contrib.postgres.search import SearchQuery
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.test import TestCase, override_settings
from django.test.utils import CaptureQueriesContext
from rest_framework.test import APIClient

from .eval import retrieval as eval_retrieval
from .eval import runner as eval_runner
from .models import Document, DocumentChunk, ProcessingStatus, WebClip, WebClipChunk
from .services import rag
from .testing import MockLLMMixin, make_pdf_bytes, unit_vector

User = get_user_model()
SEARCH_URL = "/api/v1/library/documents/semantic_search/"
CHAT_URL = "/api/v1/library/ai-conversations/chat_with_content/"


class StoredSearchVectorAndFtsTestCase(TestCase):
    """Stored GeneratedField tsvector + GIN index on DocumentChunk & WebClipChunk."""

    def setUp(self):
        self.owner = User.objects.create_user(username="gin_owner", password="pw")
        self.doc = Document.objects.create(
            owner=self.owner,
            title="GIN Paper",
            processing_status=ProcessingStatus.COMPLETED,
            has_embeddings=True,
            file=SimpleUploadedFile("gin.pdf", make_pdf_bytes("GIN Paper"), content_type="application/pdf"),
        )
        self.addCleanup(lambda: self.doc.file.storage.delete(self.doc.file.name))
        self.clip = WebClip.objects.create(
            owner=self.owner,
            url=f"https://example.com/{uuid.uuid4().hex}",
            title="GIN Article",
            domain="example.com",
            extracted_text="Article text about neural rendering.",
            processing_status=ProcessingStatus.COMPLETED,
            has_embeddings=True,
        )

    def test_search_vector_populated_automatically_and_used_by_hybrid_retrieve_chunks(self):
        c1 = DocumentChunk.objects.create(
            document=self.doc,
            chunk_index=0,
            page_number=0,
            text="Background overview of video games and archival research.",
            embedding=unit_vector(1.0, 0.0),
            token_count=9,
        )
        c2 = DocumentChunk.objects.create(
            document=self.doc,
            chunk_index=1,
            page_number=3,
            text="The DMCA exemption governs archival access to classic games.",
            embedding=unit_vector(0.5, 0.866),
            token_count=10,
        )
        wc = WebClipChunk.objects.create(
            web_clip=self.clip,
            chunk_index=0,
            text="GameNGen renders interactive DOOM frames at 20 fps.",
            embedding=unit_vector(1.0, 0.0),
            token_count=9,
        )

        # Stored generated columns match SearchQuery immediately on both tables
        self.assertEqual(
            list(DocumentChunk.objects.filter(search_vector=SearchQuery("DMCA", config="english")).values_list("id", flat=True)),
            [c2.id],
        )
        self.assertEqual(
            list(WebClipChunk.objects.filter(search_vector=SearchQuery("GameNGen", config="english")).values_list("id", flat=True)),
            [wc.id],
        )

        # hybrid_retrieve_chunks queries stored "search_vector" (never runtime to_tsvector)
        with CaptureQueriesContext(connection) as ctx:
            results = rag.hybrid_retrieve_chunks(
                unit_vector(1.0, 0.0),
                rag.document_chunks(self.doc),
                query="What does the DMCA exemption cover?",
                limit=2,
            )

        self.assertEqual({r.page_number for r in results}, {1, 4})
        fts_sqls = [q["sql"] for q in ctx if "ts_rank" in q["sql"]]
        self.assertEqual(len(fts_sqls), 1)
        self.assertIn('"search_vector"', fts_sqls[0])
        self.assertNotIn("to_tsvector", fts_sqls[0])

        # Verify PostgreSQL planner can use the GIN index when seqscan is discouraged
        with connection.cursor() as cursor:
            cursor.execute("SET LOCAL enable_seqscan = off")
            cursor.execute(
                "EXPLAIN SELECT id FROM library_documentchunk "
                "WHERE search_vector @@ plainto_tsquery('english', %s)",
                ["DMCA"],
            )
            plan = "\n".join(row[0] for row in cursor.fetchall())
        self.assertIn("doc_chunk_search_gin", plan)
        self.assertNotEqual(c1.id, c2.id)


@override_settings(ENABLE_EMBEDDINGS=True, LLM_API_KEY="test-key", SEMANTIC_MIN_SIMILARITY=0.30)
class HybridLibrarySearchTestCase(MockLLMMixin, TestCase):
    """Hybrid RRF library search: FTS boost, metadata boost, relevance floor, calibrated scores."""

    def setUp(self):
        super().setUp()
        cache.clear()
        self.addCleanup(cache.clear)
        self.owner = User.objects.create_user(username="hybrid_owner", password="pw")
        self.client = APIClient()
        self.client.force_authenticate(self.owner)

    def _make_doc(self, title, *, extracted_title="", author="", chunks=()):
        doc = Document.objects.create(
            owner=self.owner,
            title=title,
            extracted_title=extracted_title or title,
            author=author,
            processing_status=ProcessingStatus.COMPLETED,
            has_embeddings=True,
            file=SimpleUploadedFile(f"{title}.pdf", make_pdf_bytes(title), content_type="application/pdf"),
        )
        self.addCleanup(lambda: doc.file.storage.delete(doc.file.name))
        DocumentChunk.objects.bulk_create([
            DocumentChunk(
                document=doc,
                chunk_index=idx,
                page_number=page,
                text=text,
                embedding=vec,
                token_count=max(1, len(text.split())),
            )
            for idx, (page, text, vec) in enumerate(chunks)
        ])
        return doc

    def _make_clip(self, title, *, author="", chunks=()):
        clip = WebClip.objects.create(
            owner=self.owner,
            url=f"https://example.com/{uuid.uuid4().hex}",
            title=title,
            author=author,
            domain="example.com",
            extracted_text=" ".join(t for t, _ in chunks),
            processing_status=ProcessingStatus.COMPLETED,
            has_embeddings=True,
        )
        WebClipChunk.objects.bulk_create([
            WebClipChunk(
                web_clip=clip,
                chunk_index=idx,
                text=text,
                embedding=vec,
                token_count=max(1, len(text.split())),
            )
            for idx, (text, vec) in enumerate(chunks)
        ])
        return clip

    def test_off_topic_noise_below_floor_without_fts_is_filtered_out(self):
        # All chunks have cosine ~0.15 (< 0.30) and zero lexical/metadata overlap with query
        self._make_doc(
            "Video Games Study",
            chunks=[(0, "Virtual reality headset immersion and presence.", unit_vector(0.15, 0.9886))],
        )
        self._make_clip(
            "Gaming Preservation",
            chunks=[("Archival libraries collect classic cartridges.", unit_vector(0.10, 0.995))],
        )

        with mock.patch("library.embedding_utils.generate_embedding", return_value=unit_vector(1.0, 0.0)):
            r = self.client.post(
                SEARCH_URL,
                {"query": "sourdough bread fermentation starter temperature"},
                format="json",
            )
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["count"], 0)
        self.assertEqual(r.data["documents"], [])
        self.assertEqual(r.data["web_clips"], [])

    def test_exact_acronym_fts_hit_beats_dense_only_distractor_and_jumps_to_fts_page(self):
        # Distractor has slightly higher dense cosine (0.65) but no FTS match.
        # Target paper has lower dense cosine (0.55) on page 0 and an exact "DMCA" FTS chunk on page 4.
        distractor = self._make_doc(
            "General Software Economics",
            chunks=[(0, "Digital marketplaces evolve rapidly across regions.", unit_vector(0.65, 0.76))],
        )
        target = self._make_doc(
            "Reissue Market Survey",
            chunks=[
                (0, "Introduction to commercial reissues of classic titles.", unit_vector(0.55, 0.835)),
                (4, "Section 1201 of the DMCA creates hurdles for game preservation libraries.", unit_vector(0.50, 0.866)),
            ],
        )

        with mock.patch("library.embedding_utils.generate_embedding", return_value=unit_vector(1.0, 0.0)):
            r = self.client.post(SEARCH_URL, {"query": "DMCA", "include_web_clips": False}, format="json")

        self.assertEqual(r.status_code, 200, r.data)
        docs = r.data["documents"]
        self.assertEqual([d["id"] for d in docs], [target.id, distractor.id])
        # Target's best_page is page 4 (0-based), where DMCA actually appears!
        self.assertEqual(docs[0]["best_page"], 4)
        self.assertIn("DMCA", docs[0]["matching_chunks"][0]["text"])
        # Calibrated scores stay in [0, 1] and remain strictly monotonic with RRF rank
        self.assertGreater(docs[0]["similarity_score"], docs[1]["similarity_score"])
        self.assertLessEqual(docs[0]["similarity_score"], 1.0)
        self.assertGreaterEqual(docs[1]["similarity_score"], 0.30)

    def test_fts_only_hit_below_cosine_floor_is_still_surfaced_with_calibrated_score(self):
        # Even with low cosine (0.10 < 0.30), an exact FTS hit is kept and gets a sensible score
        target = self._make_doc(
            "Benchmark Notes",
            chunks=[(2, "The SLIDESPEECH corpus evaluates audiovisual speech recognition.", unit_vector(0.10, 0.995))],
        )

        with mock.patch("library.embedding_utils.generate_embedding", return_value=unit_vector(1.0, 0.0)):
            r = self.client.post(SEARCH_URL, {"query": "SLIDESPEECH", "include_web_clips": False}, format="json")

        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual([d["id"] for d in r.data["documents"]], [target.id])
        score = r.data["documents"][0]["similarity_score"]
        self.assertGreaterEqual(score, 0.30)
        self.assertLessEqual(score, 1.0)
        self.assertEqual(r.data["documents"][0]["best_page"], 2)

    def test_author_and_title_metadata_boost_lifts_matching_paper(self):
        # Both papers have identical dense cosine (0.60) and neither chunk mentions "Zendle"
        other = self._make_doc(
            "Behavioral Economics Review",
            author="Alice Smith",
            chunks=[(0, "Consumer spending patterns in digital ecosystems.", unit_vector(0.60, 0.80))],
        )
        zendle = self._make_doc(
            "Loot Box Replication",
            author="David Zendle, Paul Cairns",
            chunks=[(0, "Microtransaction spending correlates with problem gambling.", unit_vector(0.60, 0.80))],
        )

        with mock.patch("library.embedding_utils.generate_embedding", return_value=unit_vector(1.0, 0.0)):
            r = self.client.post(SEARCH_URL, {"query": "Zendle", "include_web_clips": False}, format="json")

        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual([d["id"] for d in r.data["documents"]], [zendle.id, other.id])
        self.assertGreater(r.data["documents"][0]["similarity_score"], r.data["documents"][1]["similarity_score"])

    def test_pure_semantic_query_uses_calibrated_operating_range_score(self):
        # Pure semantic hits rescale from Qwen3-8B's [0.30..0.85] cosine range onto [0.45..0.97],
        # preserving monotonic ordering without artificial FTS inflation.
        strong = self._make_doc(
            "Neural Rendering",
            chunks=[(0, "Interactive frame generation from diffusion models.", unit_vector(0.75, 0.6614))],
        )
        moderate = self._make_doc(
            "Rasterization History",
            chunks=[(0, "Triangle raster pipelines evolved over decades.", unit_vector(0.45, 0.893))],
        )
        with mock.patch("library.embedding_utils.generate_embedding", return_value=unit_vector(1.0, 0.0)):
            r = self.client.post(
                SEARCH_URL,
                {"query": "procedural graphics simulation", "include_web_clips": False},
                format="json",
            )
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual([d["id"] for d in r.data["documents"]], [strong.id, moderate.id])
        strong_score = r.data["documents"][0]["similarity_score"]
        mod_score = r.data["documents"][1]["similarity_score"]
        self.assertGreaterEqual(strong_score, 0.85)
        self.assertLessEqual(strong_score, 0.99)
        self.assertGreaterEqual(mod_score, 0.55)
        self.assertLess(mod_score, 0.70)

    def test_mixed_docs_and_articles_joint_ranking_and_monotonic_scores(self):
        # Article matches both FTS ("GameNGen") and strong cosine (0.72);
        # Paper has high cosine (0.74) with no FTS; another paper has cosine 0.45.
        paper_high = self._make_doc(
            "Simulation Architecture",
            chunks=[(0, "Real-time neural simulators predict next frames.", unit_vector(0.74, 0.6726))],
        )
        article_exact = self._make_clip(
            "Inside GameNGen",
            chunks=[("GameNGen simulates DOOM frames using a diffusion backbone.", unit_vector(0.72, 0.694))],
        )
        paper_low = self._make_doc(
            "Graphics History",
            chunks=[(0, "Rasterization pipelines evolved over four decades.", unit_vector(0.45, 0.893))],
        )

        with mock.patch("library.embedding_utils.generate_embedding", return_value=unit_vector(1.0, 0.0)):
            r = self.client.post(SEARCH_URL, {"query": "GameNGen"}, format="json")

        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["count"], 3)
        # Re-merge the exact way web api.ts and extension LibraryTab.tsx do (by similarity_score desc)
        merged = (
            [("document", d["id"], d["similarity_score"]) for d in r.data["documents"]]
            + [("web_clip", c["web_clip"]["id"], c["similarity_score"]) for c in r.data["web_clips"]]
        )
        merged.sort(key=lambda x: x[2], reverse=True)
        # The GameNGen article (dense + FTS + title) ranks #1 even after frontend similarity_score sort!
        self.assertEqual(merged[0][:2], ("web_clip", article_exact.id))
        self.assertEqual(merged[1][:2], ("document", paper_high.id))
        self.assertEqual(merged[2][:2], ("document", paper_low.id))
        for _, _, s in merged:
            self.assertGreaterEqual(s, 0.0)
            self.assertLessEqual(s, 1.0)


@override_settings(ENABLE_EMBEDDINGS=True, LLM_API_KEY="test-key")
class ChatWithContentLibraryPolishTestCase(MockLLMMixin, TestCase):
    """chat_with_content: 15-chunk pool for multi-paper diversity + short-query title enrichment."""

    def setUp(self):
        super().setUp()
        cache.clear()
        self.addCleanup(cache.clear)
        self.owner = User.objects.create_user(username="chat_polish_owner", password="pw")
        self.client = APIClient()
        self.client.force_authenticate(self.owner)
        self.llm.set_chat("Grounded answer.")

    def _make_doc(self, title, *, vec, chunks=1):
        doc = Document.objects.create(
            owner=self.owner,
            title=title,
            extracted_title=title,
            processing_status=ProcessingStatus.COMPLETED,
            has_embeddings=True,
            file=SimpleUploadedFile(f"{title}.pdf", make_pdf_bytes(title), content_type="application/pdf"),
        )
        self.addCleanup(lambda: doc.file.storage.delete(doc.file.name))
        DocumentChunk.objects.bulk_create([
            DocumentChunk(
                document=doc,
                chunk_index=i,
                page_number=i,
                text=f"{title} sentence {i}. Detailed evidence about game engines.",
                embedding=vec,
                token_count=10,
            )
            for i in range(chunks)
        ])
        return doc

    def test_multi_paper_diversity_across_long_paper_and_relevance_floor(self):
        # Paper A has 25 top-scoring chunks; Paper B and Paper C have 1 relevant chunk each;
        # Paper D is off-topic (cosine 0.15 < SEMANTIC_MIN_SIMILARITY).
        # SQL per-document RowNumber() prevents Paper A from crowding out B and C, while dropping D!
        doc_a = self._make_doc("Long Paper A", vec=unit_vector(1.0, 0.0), chunks=25)
        doc_b = self._make_doc("Paper B", vec=unit_vector(0.95, 0.3122), chunks=1)
        doc_c = self._make_doc("Paper C", vec=unit_vector(0.60, 0.80), chunks=1)
        doc_off_topic = self._make_doc("Unrelated Paper D", vec=unit_vector(0.15, 0.9887), chunks=1)
        # Saved WebClip must NOT leak into related_documents (extension v1.0.1 expects type='document')
        clip = WebClip.objects.create(
            owner=self.owner,
            url="https://example.com/other-article",
            title="Other Article",
            domain="example.com",
            extracted_text="Article text",
            processing_status=ProcessingStatus.COMPLETED,
            has_embeddings=True,
        )
        WebClipChunk.objects.create(
            web_clip=clip,
            chunk_index=0,
            text="Other article chunk.",
            embedding=unit_vector(1.0, 0.0),
            token_count=4,
        )

        with mock.patch("library.embedding_utils.generate_embedding", return_value=unit_vector(1.0, 0.0)):
            r = self.client.post(
                CHAT_URL,
                {
                    "url": "https://example.com/page",
                    "title": "Neural Game Engines",
                    "content": "Discussion of diffusion-based game simulation.",
                    "query": "How does this relate to my library?",
                    "save_clip": False,
                },
                format="json",
            )

        self.assertEqual(r.status_code, 200, r.data)
        related = r.data["related_documents"]
        self.assertEqual([d["id"] for d in related], [doc_a.id, doc_b.id, doc_c.id])
        self.assertNotIn(doc_off_topic.id, [d["id"] for d in related])
        for entry in related:
            self.assertEqual(entry["type"], "document")
            self.assertGreaterEqual(entry["best_page"], 1)
            self.assertLessEqual(len(entry["excerpt"]), rag.EXCERPT_CHARS)

    def test_short_generic_query_prepends_article_title_to_library_embedding(self):
        self._make_doc("Related Paper", vec=unit_vector(1.0, 0.0), chunks=1)

        with mock.patch("library.embedding_utils.generate_embedding", return_value=unit_vector(1.0, 0.0)) as embed_mock:
            # 1. Short query (< 60 chars) without quote -> includes article title
            r1 = self.client.post(
                CHAT_URL,
                {
                    "url": "https://example.com/p1",
                    "title": "Preserving Classic Video Games",
                    "content": "Article body.",
                    "query": "How does this relate to my library?",
                    "save_clip": False,
                },
                format="json",
            )
            self.assertEqual(r1.status_code, 200)
            self.assertEqual(
                embed_mock.call_args_list[0].args[0],
                "Preserving Classic Video Games\nHow does this relate to my library?",
            )

            # 2. Query with a quote -> uses query + quote (not title)
            r2 = self.client.post(
                CHAT_URL,
                {
                    "url": "https://example.com/p2",
                    "title": "Preserving Classic Video Games",
                    "content": "Article body.",
                    "query": "Explain this?",
                    "quote": "Section 1201 exemptions",
                    "save_clip": False,
                },
                format="json",
            )
            self.assertEqual(r2.status_code, 200)
            self.assertEqual(
                embed_mock.call_args_list[1].args[0],
                "Explain this?\n\nSection 1201 exemptions",
            )

            # 3. Long specific query (>= 60 chars) without quote -> uses query as-is
            long_q = "Compare the legal barriers for museum game archiving against commercial digital reissues."
            r3 = self.client.post(
                CHAT_URL,
                {
                    "url": "https://example.com/p3",
                    "title": "Preserving Classic Video Games",
                    "content": "Article body.",
                    "query": long_q,
                    "save_clip": False,
                },
                format="json",
            )
            self.assertEqual(r3.status_code, 200)
            self.assertEqual(embed_mock.call_args_list[2].args[0], long_q)


class RetrievalEvalHelpersTestCase(TestCase):
    """Unit tests for library/eval/retrieval.py scoring and RRF helpers."""

    def test_chunk_answers_question_patterns(self):
        self.assertTrue(eval_retrieval.chunk_answers_question("Our big model achieves 28.4 BLEU on WMT14.", "t1"))
        self.assertFalse(eval_retrieval.chunk_answers_question("Our base model achieves 27.3 BLEU.", "t1"))
        self.assertTrue(
            eval_retrieval.chunk_answers_question("We mask 15% of WordPiece tokens and replace 80% with [MASK].", "b2")
        )
        self.assertTrue(
            eval_retrieval.chunk_answers_question("The bottleneck building block uses 1x1, 3x3, and 1x1 convolutions.", "r5")
        )

    def test_rrf_fuse_and_evaluate_mode(self):
        fused = eval_retrieval.rrf_fuse([0, 1, 2], [2, 0], lex_weight=0.5)
        self.assertEqual(fused[0], 0)  # rank 1 dense + rank 2 lex
        self.assertEqual(fused[1], 2)  # rank 3 dense + rank 1 lex beats rank 2 dense alone

        paper = eval_runner.Paper(
            key="transformer",
            arxiv_id="1706.03762",
            title="Attention Is All You Need",
            questions=(
                eval_runner.Question(id="t1", question="BLEU?", reference="28.4", answerable=True),
                eval_runner.Question(id="t9", question="Cost in USD?", reference="N/A", answerable=False),
            ),
        )
        chunks = [
            rag.RetrievedChunk(0, paper.title, paper.title, 1, "Unrelated intro text.", 0.5),
            rag.RetrievedChunk(0, paper.title, paper.title, 8, "The big Transformer reaches 28.4 BLEU.", 0.8),
        ]
        prep = eval_runner.PreparedPaper(paper=paper, full_text="", chunks=chunks, regex_terms=[], excerpts={})
        metrics = eval_retrieval.evaluate_mode("test", [prep], lambda _p, _q: ([0, 1], [0.5, 0.8]))
        self.assertEqual(metrics.total, 1)  # ignores answerable=False
        self.assertEqual(metrics.hit1, 0)
        self.assertEqual(metrics.hit3, 1)
        self.assertEqual(metrics.mrr10, 0.5)
