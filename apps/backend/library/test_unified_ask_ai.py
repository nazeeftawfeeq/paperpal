"""
Phase 1 tests for Unified Ask AI (specs/unified-ask-ai.md):
- ask_ai optional cross-library check (include_library), self-exclusion, calibrated scores, SSE + persistence
- chat_with_content hybrid WebClipChunk RAG + [n] sources, single embedding reuse
- select_page_context smart 14k-char lexical context for unsaved/long pages
- bulk POST /api/v1/library/ai-conversations/clear/ isolation & validation
"""

import json
import shutil
import tempfile
import uuid
from unittest import mock

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from .models import (
    AIConversation,
    Document,
    DocumentChunk,
    ProcessingStatus,
    WebClip,
    WebClipChunk,
)
from .services import llm, rag
from .testing import MockLLMMixin, make_pdf_bytes, unit_vector

User = get_user_model()
ASK_AI_URL = "/api/v1/library/ai-conversations/ask_ai/"
CHAT_URL = "/api/v1/library/ai-conversations/chat_with_content/"
CLEAR_URL = "/api/v1/library/ai-conversations/clear/"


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


class SelectPageContextAndCalibrationTestCase(TestCase):
    """Pure unit tests for select_page_context() and calibrate_related_score()."""

    def test_short_content_returned_verbatim(self):
        short = "Intro paragraph.\n\nSecond paragraph."
        self.assertEqual(rag.select_page_context(short, query="intro"), short)

    def test_long_page_preserves_opening_and_relevant_tail_in_reading_order(self):
        intro = "Opening thesis: archival preservation of software faces copyright hurdles."
        filler = [
            f"Filler section {i}: " + ("general background commentary on hardware clocks and buses. " * 12)
            for i in range(30)
        ]
        target_tail = (
            "Crucial finding at the very end: the Triennial DMCA Section 1201 rulemaking "
            "rejected remote museum access for classic cartridges in October 2024."
        )
        content = "\n\n".join([intro, *filler, target_tail])
        self.assertGreater(len(content), 20_000)

        selected = rag.select_page_context(
            content,
            query="What happened in the Triennial DMCA Section 1201 rulemaking?",
            max_chars=rag.PAGE_CONTEXT_CHARS,
        )
        self.assertLessEqual(len(selected), rag.PAGE_CONTEXT_CHARS)
        self.assertIn(intro, selected)
        self.assertIn("Triennial DMCA Section 1201 rulemaking", selected)
        # Reading order preserved: opening precedes tail with ellipsis separator between gaps
        self.assertLess(selected.index(intro), selected.index("Triennial DMCA Section 1201"))
        self.assertIn("[…]", selected)

    def test_giant_single_block_without_blank_lines_still_finds_quoted_tail(self):
        intro = "Start of a single-block essay about neural graphics engines."
        middle = " ".join(
            f"Sentence {i} discusses rasterization history and frame buffers." for i in range(400)
        )
        tail = "The final conclusion shows GameNGen achieves 20 fps on a single TPU chip."
        content = f"{intro} {middle} {tail}"
        self.assertGreater(len(content), 25_000)

        selected = rag.select_page_context(
            content,
            query="How fast is it?",
            quote="GameNGen achieves 20 fps",
            max_chars=6000,
        )
        self.assertLessEqual(len(selected), 6000)
        self.assertIn("Start of a single-block essay", selected)
        self.assertIn("GameNGen achieves 20 fps", selected)

    @override_settings(SEMANTIC_MIN_SIMILARITY=0.30)
    def test_calibrate_related_score_aligns_with_semantic_match_tiers(self):
        # Strong cosine (0.75) -> Strong match (>= 0.72)
        strong = rag.calibrate_related_score(0.75)
        self.assertGreaterEqual(strong, 0.72)
        self.assertLessEqual(strong, 1.0)
        # Moderate cosine (0.50) -> Good match (0.55..0.72)
        good = rag.calibrate_related_score(0.50)
        self.assertGreaterEqual(good, 0.55)
        self.assertLess(good, 0.72)
        # Weak cosine near floor (0.35) -> Related (< 0.55)
        weak = rag.calibrate_related_score(0.35)
        self.assertGreaterEqual(weak, 0.45)
        self.assertLess(weak, 0.55)


@override_settings(
    ENABLE_EMBEDDINGS=True,
    LLM_API_KEY="test-key",
    AI_ENABLED=True,
    AI_DAILY_BUDGET_USD=10.0,
    SEMANTIC_MIN_SIMILARITY=0.30,
)
class UnifiedAskAITestCase(MockLLMMixin, TestCase):
    def setUp(self):
        super().setUp()
        cache.clear()
        self.addCleanup(cache.clear)
        self._media_dir = tempfile.mkdtemp(prefix="paperpal-unified-ai-")
        self._media_override = override_settings(MEDIA_ROOT=self._media_dir)
        self._media_override.enable()

        self.owner = User.objects.create_user(username="uni_owner", password="pw")
        self.other = User.objects.create_user(username="uni_other", password="pw")
        self.client = APIClient()
        self.client.force_authenticate(user=self.owner)
        self.other_client = APIClient()
        self.other_client.force_authenticate(user=self.other)

        self.doc = self._make_doc(
            self.owner,
            "Current Paper",
            extracted_title="Current Paper on Neural Game Engines",
            chunks=[
                (0, "Current paper introduces diffusion-based frame generation.", unit_vector(1.0, 0.0)),
                (2, "Evaluation shows stable 20 fps gameplay across levels.", unit_vector(0.95, 0.3122)),
            ],
        )
        self.related_doc = self._make_doc(
            self.owner,
            "Sibling Paper",
            extracted_title="World Models for Interactive Simulation",
            chunks=[
                (4, "World models learn latent dynamics for interactive environments.", unit_vector(0.80, 0.60)),
            ],
        )
        self.off_topic_doc = self._make_doc(
            self.owner,
            "Sourdough Baking",
            chunks=[
                (0, "Fermentation kinetics of wild yeast starters.", unit_vector(0.10, 0.995)),
            ],
        )
        self.stranger_doc = self._make_doc(
            self.other,
            "Other User Private Paper",
            chunks=[
                (0, "Private neural simulation secret benchmark.", unit_vector(1.0, 0.0)),
            ],
        )
        self.llm.set_embeddings(default_vector=unit_vector(1.0, 0.0))

    def tearDown(self):
        self._media_override.disable()
        shutil.rmtree(self._media_dir, ignore_errors=True)
        super().tearDown()

    def _make_doc(self, user, title, *, extracted_title="", chunks=()):
        doc = Document.objects.create(
            owner=user,
            title=title,
            extracted_title=extracted_title or title,
            processing_status=ProcessingStatus.COMPLETED,
            has_embeddings=True,
            page_count=max((p for p, _, _ in chunks), default=0) + 1,
            file=SimpleUploadedFile(f"{uuid.uuid4().hex}.pdf", make_pdf_bytes(title), content_type="application/pdf"),
        )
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

    def test_ask_ai_default_include_library_false_keeps_paper_only_behavior(self):
        self.llm.set_chat("Paper-only answer [1].")
        with mock.patch.object(rag, "retrieve_related_documents", wraps=rag.retrieve_related_documents) as rel_spy:
            r = self.client.post(
                ASK_AI_URL,
                {"document_id": self.doc.id, "query": "How fast is frame generation?"},
                format="json",
            )
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(rel_spy.call_count, 0)
        self.assertEqual(r.data["related_documents"], [])
        self.assertIn("Answer based ONLY on the information in the provided excerpts", self.llm.last_chat_messages[0]["content"])
        self.assertNotIn("Related papers from the user's library", self.llm.last_chat_messages[1]["content"])

    def test_ask_ai_include_library_true_excludes_self_persists_and_streams_related_docs(self):
        # Non-streaming check
        self.llm.set_chat("This paper runs at 20 fps [1], complementing World Models for Interactive Simulation.")
        r = self.client.post(
            ASK_AI_URL,
            {
                "document_id": self.doc.id,
                "query": "How does this compare to world models?",
                "include_library": True,
            },
            format="json",
        )
        self.assertEqual(r.status_code, 201, r.data)
        related = r.data["related_documents"]
        self.assertEqual([d["id"] for d in related], [self.related_doc.id])
        self.assertEqual(related[0]["best_page"], 5)  # 0-based page 4 -> 1-based 5
        self.assertEqual(related[0]["type"], "document")
        # Cosine 0.80 calibrates into Strong match (>= 0.72)
        self.assertGreaterEqual(related[0]["similarity_score"], 0.72)
        self.assertLessEqual(related[0]["similarity_score"], 1.0)
        # Persisted on AIConversation
        saved = AIConversation.objects.get(id=r.data["id"])
        self.assertEqual(len(saved.related_documents), 1)
        self.assertEqual(saved.related_documents[0]["id"], self.related_doc.id)
        # Prompt separates [n] citations from related library papers
        user_prompt = self.llm.last_chat_messages[1]["content"]
        self.assertIn("Related papers from the user's library", user_prompt)
        self.assertIn("World Models for Interactive Simulation", user_prompt)
        self.assertNotIn("Other User Private Paper", user_prompt)

        # Streaming check: SSE sources event + done.conversation both include related_documents
        self.llm.set_stream(["Streamed ", "comparison [1]."])
        res_stream = self.client.post(
            ASK_AI_URL,
            {
                "document_id": self.doc.id,
                "query": "Compare architectures",
                "include_library": True,
                "stream": True,
            },
            format="json",
        )
        self.assertEqual(res_stream.status_code, 200)
        events = _parse_sse(b"".join(res_stream.streaming_content))
        self.assertEqual([e[0] for e in events], ["sources", "delta", "delta", "done"])
        self.assertEqual([d["id"] for d in events[0][1]["related_documents"]], [self.related_doc.id])
        self.assertEqual([d["id"] for d in events[-1][1]["conversation"]["related_documents"]], [self.related_doc.id])

    def test_ask_ai_page_number_with_include_library_embeds_title_and_respects_ai_unavailable(self):
        self.llm.set_chat("Page 1 summary [1].")
        with mock.patch("library.embedding_utils.generate_embedding", return_value=unit_vector(1.0, 0.0)) as embed_mock:
            r = self.client.post(
                ASK_AI_URL,
                {
                    "document_id": self.doc.id,
                    "query": "Summarise this page",
                    "page_number": 1,
                    "include_library": True,
                },
                format="json",
            )
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(embed_mock.call_count, 1)
        self.assertIn("Current Paper on Neural Game Engines", embed_mock.call_args.args[0])
        self.assertEqual([d["id"] for d in r.data["related_documents"]], [self.related_doc.id])

        # AIUnavailable from embedding propagates as 503 ai_unavailable
        with mock.patch(
            "library.embedding_utils.generate_embedding",
            side_effect=llm.AIUnavailable("disabled", "AI is paused"),
        ):
            r_unavail = self.client.post(
                ASK_AI_URL,
                {
                    "document_id": self.doc.id,
                    "query": "Summarise this page",
                    "page_number": 1,
                    "include_library": True,
                },
                format="json",
            )
        self.assertEqual(r_unavail.status_code, 503)

    def test_chat_with_content_saved_article_uses_hybrid_web_clip_rag_and_single_embedding(self):
        long_intro = "Opening commentary about game preservation. " * 400  # > 16,000 chars
        tail_fact = "Deep archival conclusion: the VGHF 2024 survey found 87% of classic games are endangered."
        clip = WebClip.objects.create(
            owner=self.owner,
            url="https://example.com/long-preservation-essay",
            title="Preserving Video Game History",
            domain="example.com",
            extracted_text=long_intro + "\n\n" + tail_fact,
            processing_status=ProcessingStatus.COMPLETED,
            has_embeddings=True,
        )
        WebClipChunk.objects.create(
            web_clip=clip,
            chunk_index=0,
            text="Intro chunk about archival collections and museum budgets.",
            embedding=unit_vector(0.4, 0.9165),
            token_count=12,
        )
        WebClipChunk.objects.create(
            web_clip=clip,
            chunk_index=1,
            text=tail_fact,
            embedding=unit_vector(0.95, 0.3122),
            token_count=18,
        )

        # JSON response: single embedding call reused for BOTH WebClipChunk RAG and related library docs
        self.llm.set_chat("The VGHF 2024 survey reports 87% of classic games are endangered [1].")
        with mock.patch("library.embedding_utils.generate_embedding", return_value=unit_vector(1.0, 0.0)) as embed_mock:
            r = self.client.post(
                CHAT_URL,
                {
                    "web_clip_id": clip.id,
                    "query": "What percentage of classic games did the VGHF 2024 survey find endangered?",
                    "include_library": True,
                },
                format="json",
            )
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(embed_mock.call_count, 1)
        self.assertEqual(len(r.data["sources"]), 2)
        self.assertIsNone(r.data["sources"][0]["page"])
        self.assertEqual(r.data["sources"][0]["index"], 1)
        self.assertIn("87% of classic games are endangered", r.data["sources"][0]["text"])
        self.assertGreaterEqual(len(r.data["related_documents"]), 1)

        # Persisted on AIConversation.sources
        saved = AIConversation.objects.get(id=r.data["conversation_id"])
        self.assertEqual(saved.sources, r.data["sources"])

        # Prompt cites [1]..[n] from article and separates related library papers
        user_msg = self.llm.last_chat_messages[1]["content"]
        self.assertIn("[1]: Deep archival conclusion", user_msg)
        self.assertIn("Related papers from the user's library", user_msg)

        # SSE stream emits sources on both related and done events
        self.llm.set_stream(["Streamed ", "87% [1]."])
        with mock.patch("library.embedding_utils.generate_embedding", return_value=unit_vector(1.0, 0.0)) as embed_stream:
            res_stream = self.client.post(
                CHAT_URL,
                {
                    "web_clip_id": clip.id,
                    "query": "VGHF 2024 percentage?",
                    "include_library": True,
                    "stream": True,
                },
                format="json",
            )
        self.assertEqual(res_stream.status_code, 200)
        self.assertEqual(embed_stream.call_count, 1)
        events = _parse_sse(b"".join(res_stream.streaming_content))
        self.assertEqual([e[0] for e in events], ["related", "delta", "delta", "done"])
        self.assertEqual(len(events[0][1]["sources"]), 2)
        self.assertIsNone(events[0][1]["sources"][0]["page"])
        self.assertEqual(events[-1][1]["sources"], events[0][1]["sources"])

    def test_chat_with_content_ephemeral_25k_page_selects_opening_and_tail_paragraph(self):
        intro = "Introduction: understanding modern GPU architectures."
        filler = "\n\n".join(
            f"Section {i}: " + ("general discussion of shader pipelines and caches. " * 14)
            for i in range(35)
        )
        tail = "Appendix Z: The QuantumVoxel benchmark peaked at 412 TFLOPS on FP8 tensor cores."
        body = f"{intro}\n\n{filler}\n\n{tail}"
        self.assertGreater(len(body), 25_000)

        self.llm.set_chat("QuantumVoxel reached 412 TFLOPS.")
        r = self.client.post(
            CHAT_URL,
            {
                "url": "https://example.com/long-gpu-post",
                "title": "Modern GPU Deep Dive",
                "content": body,
                "query": "What did the QuantumVoxel benchmark peak at?",
                "save_clip": False,
                "include_library": False,
            },
            format="json",
        )
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["sources"], [])
        prompt_user = self.llm.last_chat_messages[1]["content"]
        self.assertIn("understanding modern GPU architectures", prompt_user)
        self.assertIn("QuantumVoxel benchmark peaked at 412 TFLOPS", prompt_user)

    def test_clear_conversation_endpoint_isolation_and_validation(self):
        clip_a = WebClip.objects.create(
            owner=self.owner, url="https://example.com/ca", title="Clip A", domain="example.com", extracted_text="a"
        )
        clip_b = WebClip.objects.create(
            owner=self.owner, url="https://example.com/cb", title="Clip B", domain="example.com", extracted_text="b"
        )
        # Owner has 2 turns on self.doc, 1 turn on self.related_doc, 2 turns on clip_a, 1 on clip_b
        AIConversation.objects.create(document=self.doc, user=self.owner, user_question="q1", ai_response="a1")
        AIConversation.objects.create(document=self.doc, user=self.owner, user_question="q2", ai_response="a2")
        keep_doc_turn = AIConversation.objects.create(
            document=self.related_doc, user=self.owner, user_question="q_other_doc", ai_response="a"
        )
        # Other user also has a turn on self.doc — must NOT be deleted!
        other_user_turn = AIConversation.objects.create(
            document=self.doc, user=self.other, user_question="other_q", ai_response="other_a"
        )
        AIConversation.objects.create(web_clip=clip_a, user=self.owner, user_question="cq1", ai_response="ca1")
        AIConversation.objects.create(web_clip=clip_a, user=self.owner, user_question="cq2", ai_response="ca2")
        keep_clip_turn = AIConversation.objects.create(
            web_clip=clip_b, user=self.owner, user_question="cq_other", ai_response="ca"
        )

        # Validation: neither or both -> 400
        self.assertEqual(self.client.post(CLEAR_URL, {}, format="json").status_code, 400)
        self.assertEqual(
            self.client.post(CLEAR_URL, {"document_id": self.doc.id, "web_clip_id": clip_a.id}, format="json").status_code,
            400,
        )

        # Clear self.doc for owner -> deletes only owner's 2 turns on self.doc
        r_doc = self.client.post(CLEAR_URL, {"document_id": self.doc.id}, format="json")
        self.assertEqual(r_doc.status_code, 200, r_doc.data)
        self.assertEqual(r_doc.data, {"deleted": 2})
        self.assertFalse(AIConversation.objects.filter(document=self.doc, user=self.owner).exists())
        self.assertTrue(AIConversation.objects.filter(id=other_user_turn.id).exists())
        self.assertTrue(AIConversation.objects.filter(id=keep_doc_turn.id).exists())

        # Clear clip_a for owner -> deletes only owner's 2 turns on clip_a
        r_clip = self.client.post(CLEAR_URL, {"web_clip_id": clip_a.id}, format="json")
        self.assertEqual(r_clip.status_code, 200, r_clip.data)
        self.assertEqual(r_clip.data, {"deleted": 2})
        self.assertFalse(AIConversation.objects.filter(web_clip=clip_a, user=self.owner).exists())
        self.assertTrue(AIConversation.objects.filter(id=keep_clip_turn.id).exists())
