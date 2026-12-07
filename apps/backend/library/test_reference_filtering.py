"""
Tests for deterministic reference/bibliography chunk classification, backfill command,
and RAG/search filtering (DocumentChunk.is_reference).
"""

import io
from unittest import mock

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.test import TestCase
from rest_framework.test import APIClient

from .models import Document, DocumentChunk, ProcessingStatus
from .services import pdf_text, rag
from .tasks import generate_embeddings_for_document
from .testing import MockLLMMixin, make_pdf_bytes, unit_vector

User = get_user_model()
ASK_AI_URL = "/api/v1/library/ai-conversations/ask_ai/"
SEARCH_URL = "/api/v1/library/documents/semantic_search/"


class ReferenceClassifierUnitTestCase(TestCase):
    """Pure unit tests for pdf_text.classify_reference_chunks & helpers."""

    def test_heading_detection_and_toc_guard(self):
        self.assertTrue(pdf_text.is_reference_heading("References"))
        self.assertTrue(pdf_text.is_reference_heading("7. References"))
        self.assertTrue(pdf_text.is_reference_heading("VI. REFERENCES"))
        self.assertTrue(pdf_text.is_reference_heading("Bibliography"))
        self.assertTrue(pdf_text.is_reference_heading("Works Cited"))
        self.assertTrue(pdf_text.is_reference_heading("Literature Cited:"))

        # TOC dot leaders or prose sentences must not trigger
        self.assertFalse(pdf_text.is_reference_heading("References ............... 14"))
        self.assertFalse(pdf_text.is_reference_heading("References to prior work show a strong trend."))
        self.assertFalse(pdf_text.is_reference_heading("Abstract"))

    def test_post_reference_appendix_headings(self):
        self.assertTrue(pdf_text.is_post_reference_heading("Appendix"))
        self.assertTrue(pdf_text.is_post_reference_heading("Appendix A"))
        self.assertTrue(pdf_text.is_post_reference_heading("Appendix A: Experimental Details"))
        self.assertTrue(pdf_text.is_post_reference_heading("Supplementary Material"))
        self.assertTrue(pdf_text.is_post_reference_heading("Extended Data Figures"))
        self.assertTrue(pdf_text.is_post_reference_heading("A. Hyperparameter Sweeps"))

        # Must not confuse a bibliography entry with a lettered appendix heading
        self.assertFalse(pdf_text.is_post_reference_heading("A. Smith (2020). Neural games."))
        self.assertFalse(pdf_text.is_post_reference_heading("B. Jones, C. Lee, et al. Appendix notes."))

    def test_related_work_prose_is_not_flagged_as_reference_chunk(self):
        related_work = (
            "Prior studies have examined loot boxes and gambling behavior across large cohorts "
            "(Zendle & Cairns, 2018; Drummond & Sauer, 2018; Brooks & Clark, 2019). For example, "
            "Zendle et al. (2019) surveyed 1,155 adult gamers and found a robust correlation between "
            "loot box expenditure and problem gambling severity. Similarly, Kristiansen and Severin (2020) "
            "observed that adolescents who purchased loot boxes exhibited higher rates of at-risk behavior."
        )
        self.assertFalse(pdf_text.looks_like_reference_chunk(related_work))

    def test_apa_and_ieee_reference_chunks_are_detected(self):
        apa_refs = (
            "Zendle, D., & Cairns, P. (2018). Video game loot boxes are linked to problem gambling: "
            "Results of a large-scale survey. PLOS ONE, 13(11), e0206767. "
            "https://doi.org/10.1371/journal.pone.0206767.\n"
            "Drummond, A., & Sauer, J. D. (2018). Video game loot boxes are psychologically akin to gambling. "
            "Nature Human Behaviour, 2(8), 530-532.\n"
            "Brooks, G. A., & Clark, L. (2019). Associations between loot box use, problematic gaming "
            "and gambling. Addictive Behaviors, 96, 26-34."
        )
        ieee_refs = (
            "[1] A. Smith and B. Jones, 'Real-time neural game simulation,' in Proceedings of ICLR, "
            "2024, pp. 10-22. doi:10.1000/xyz.\n"
            "[2] C. Lee, D. Patel, et al., 'Diffusion models for interactive worlds,' arXiv preprint "
            "arXiv:2408.14837, 2024.\n"
            "[3] E. Kim, 'Latent dynamics models,' Journal of Machine Learning, vol. 12, pp. 44-59, 2022."
        )
        self.assertTrue(pdf_text.looks_like_reference_chunk(apa_refs))
        self.assertTrue(pdf_text.looks_like_reference_chunk(ieee_refs))

    def test_classify_paper_with_references_followed_by_appendix(self):
        chunks = [
            ("Abstract\n\nWe train a diffusion model that simulates DOOM at 20 fps.", 0),
            ("1. Introduction\n\nTable of Contents: References ... 5.", 0),
            ("2. Method\n\nWe condition the UNet on past frames and actions.", 2),
            (
                "5. Conclusion\n\n"
                + ("Our results confirm real-time simulation is feasible on a single TPU chip. " * 4)
                + "\n\nReferences",
                4,
            ),
            (
                "References\n\n"
                "[1] J. Ho et al. Denoising diffusion probabilistic models. NeurIPS, 2020.\n"
                "[2] R. Rombach et al. High-resolution image synthesis. CVPR, 2022.\n"
                "[3] D. Ha and J. Schmidhuber. World models. arXiv:1803.10122, 2018.",
                5,
            ),
            (
                "[4] A. Dosovitskiy et al. Learning to act by predicting the future. ICLR, 2017.\n"
                "[5] M. Janner et al. Planning with diffusion. ICML, 2022.",
                6,
            ),
            (
                "Appendix A: Hyperparameters\n\n"
                "We use AdamW with learning rate 2e-5, batch size 128, and cosine decay over 700k steps.",
                7,
            ),
            (
                "Table A.1 lists ablation numbers across context lengths from 16 to 64 frames.",
                8,
            ),
        ]
        flags = pdf_text.classify_reference_chunks(chunks, total_pages=9)
        self.assertEqual(flags, [False, False, False, False, True, True, False, False])

    def test_density_fallback_catches_back_half_refs_without_heading(self):
        chunks = [
            ("1. Introduction\n\nWe study video game preservation.", 0),
            ("2. Findings\n\n87% of classic games are commercially unavailable.", 1),
            (
                "Newman, J. (2012). Best Before: Videogames, Supersession and Obsolescence. "
                "Routledge Press, pp. 12-40.\n"
                "Kaltman, E., & Wardrip-Fruin, N. (2016). Game citation standards. "
                "Journal of Digital Preservation, 4(2), 18-30. doi:10.1000/123.\n"
                "Salvador, P. (2023). Survey of the reissue market. Zenodo, pp. 1-55.",
                3,
            ),
        ]
        flags = pdf_text.classify_reference_chunks(chunks, total_pages=4)
        self.assertEqual(flags, [False, False, True])

    def test_query_asks_about_references(self):
        self.assertTrue(rag.query_asks_about_references("What is reference [14]?"))
        self.assertTrue(rag.query_asks_about_references("Who did they cite for diffusion?"))
        self.assertTrue(rag.query_asks_about_references("Check the bibliography for Zendle"))
        self.assertTrue(rag.query_asks_about_references("Explain [23]"))
        self.assertTrue(rag.query_asks_about_references("What does Smith et al. say?"))
        self.assertFalse(rag.query_asks_about_references("What learning rate did they use?"))
        self.assertFalse(rag.query_asks_about_references("Summarize the main findings"))


class ReferenceFilteringIntegrationTestCase(MockLLMMixin, TestCase):
    """Integration tests: related papers, library search, ask_ai, ingestion, and backfill."""

    def setUp(self):
        self.owner = User.objects.create_user(username="ref_owner", password="pw")
        self.client = APIClient()
        self.client.force_authenticate(user=self.owner)

        self.doc_a = Document.objects.create(
            owner=self.owner,
            title="Primary Diffusion Paper",
            page_count=10,
            processing_status=ProcessingStatus.COMPLETED,
            has_embeddings=True,
            file=SimpleUploadedFile("a.pdf", make_pdf_bytes("Primary"), content_type="application/pdf"),
        )
        self.doc_b = Document.objects.create(
            owner=self.owner,
            title="Related Architecture Paper",
            page_count=12,
            processing_status=ProcessingStatus.COMPLETED,
            has_embeddings=True,
            file=SimpleUploadedFile("b.pdf", make_pdf_bytes("Related"), content_type="application/pdf"),
        )
        self.doc_c_only_ref_match = Document.objects.create(
            owner=self.owner,
            title="Unrelated Cooking Paper",
            page_count=10,
            processing_status=ProcessingStatus.COMPLETED,
            has_embeddings=True,
            file=SimpleUploadedFile("c.pdf", make_pdf_bytes("Cooking"), content_type="application/pdf"),
        )
        for d in (self.doc_a, self.doc_b, self.doc_c_only_ref_match):
            self.addCleanup(lambda doc=d: doc.file.storage.delete(doc.file.name))

        # Doc A: body chunk (page 1) and reference chunk (page 9)
        DocumentChunk.objects.create(
            document=self.doc_a,
            chunk_index=0,
            page_number=1,
            text="Our diffusion engine generates interactive DOOM frames at 20 fps.",
            embedding=unit_vector(0.9, 0.436),
            token_count=12,
            is_reference=False,
        )
        DocumentChunk.objects.create(
            document=self.doc_a,
            chunk_index=1,
            page_number=9,
            text="[14] J. Ho et al. (2020). Denoising diffusion probabilistic models. NeurIPS.",
            embedding=unit_vector(1.0, 0.0),
            token_count=15,
            is_reference=True,
        )

        # Doc B: reference chunk (page 11) is slightly closer than body chunk (page 2)
        DocumentChunk.objects.create(
            document=self.doc_b,
            chunk_index=0,
            page_number=2,
            text="Latent diffusion models compress visual tokens for fast frame rollout.",
            embedding=unit_vector(0.85, 0.526),
            token_count=12,
            is_reference=False,
        )
        DocumentChunk.objects.create(
            document=self.doc_b,
            chunk_index=1,
            page_number=11,
            text="Valevski, D. (2024). Diffusion Models Are Real-Time Game Engines. arXiv:2408.14837.",
            embedding=unit_vector(0.99, 0.14),
            token_count=16,
            is_reference=True,
        )

        # Doc C: unrelated body chunk, but bibliography happens to cite a diffusion paper
        DocumentChunk.objects.create(
            document=self.doc_c_only_ref_match,
            chunk_index=0,
            page_number=1,
            text="Sourdough fermentation depends on flour hydration and ambient kitchen temperature.",
            embedding=unit_vector(0.0, 1.0),
            token_count=12,
            is_reference=False,
        )
        DocumentChunk.objects.create(
            document=self.doc_c_only_ref_match,
            chunk_index=1,
            page_number=9,
            text="Smith, J. (2024). Diffusion models for real-time game engines. ICLR.",
            embedding=unit_vector(0.98, 0.19),
            token_count=14,
            is_reference=True,
        )

    def test_retrieve_related_documents_excludes_references(self):
        q_vec = unit_vector(1.0, 0.0)
        related = rag.retrieve_related_documents(
            q_vec,
            rag.library_chunks(self.owner),
            limit=5,
            exclude_document_id=self.doc_a.id,
        )
        # Doc B should surface from its BODY page (page 3 = 0-based 2), NOT page 12 (References).
        # Doc C (whose only match was a reference chunk) must NOT appear at all.
        self.assertEqual([c.document_id for c in related], [self.doc_b.id])
        self.assertEqual(related[0].page_number, 3)

    def test_hybrid_library_search_excludes_references(self):
        q_vec = unit_vector(1.0, 0.0)
        hits = rag.hybrid_library_search(
            self.owner,
            "diffusion models game engines",
            q_vec,
            include_web_clips=False,
        )
        doc_hits = {h.item_id: h for h in hits if h.item_type == "document"}
        self.assertIn(self.doc_a.id, doc_hits)
        self.assertIn(self.doc_b.id, doc_hits)
        self.assertNotIn(self.doc_c_only_ref_match.id, doc_hits)
        # Doc B's best_page must be its body page (0-based 2), not its reference page (11).
        self.assertEqual(doc_hits[self.doc_b.id].best_page, 2)

    def test_ask_ai_excludes_references_by_default_and_includes_on_citation_query(self):
        q_vec = unit_vector(1.0, 0.0)
        with (
            mock.patch("library.embedding_utils.generate_embedding", return_value=q_vec),
            self.mock_chat("Grounded answer [1]."),
        ):
            # Normal topical question -> should NOT pull page 10 (References)
            res_normal = self.client.post(
                ASK_AI_URL,
                {"document_id": self.doc_a.id, "query": "How fast does the engine generate frames?"},
                format="json",
            )
            self.assertEqual(res_normal.status_code, 201)
            pages_normal = [s["page"] for s in res_normal.data["sources"]]
            self.assertEqual(pages_normal, [2])

            # Citation question -> SHOULD include reference page 10
            res_ref = self.client.post(
                ASK_AI_URL,
                {"document_id": self.doc_a.id, "query": "What is reference [14]?"},
                format="json",
            )
            self.assertEqual(res_ref.status_code, 201)
            pages_ref = [s["page"] for s in res_ref.data["sources"]]
            self.assertIn(10, pages_ref)

    def test_ask_ai_falls_back_when_document_has_only_reference_chunks(self):
        bib_only = Document.objects.create(
            owner=self.owner,
            title="Reading List",
            page_count=1,
            processing_status=ProcessingStatus.COMPLETED,
            has_embeddings=True,
            file=SimpleUploadedFile("bib.pdf", make_pdf_bytes("Reading List"), content_type="application/pdf"),
        )
        self.addCleanup(lambda: bib_only.file.storage.delete(bib_only.file.name))
        DocumentChunk.objects.create(
            document=bib_only,
            chunk_index=0,
            page_number=0,
            text="[1] Smith, J. (2022). Classic survey. Journal of Games, pp. 1-10.",
            embedding=unit_vector(1.0, 0.0),
            token_count=12,
            is_reference=True,
        )
        with (
            mock.patch("library.embedding_utils.generate_embedding", return_value=unit_vector(1.0, 0.0)),
            self.mock_chat("Reading list item [1]."),
        ):
            res = self.client.post(
                ASK_AI_URL,
                {"document_id": bib_only.id, "query": "What topics are covered?"},
                format="json",
            )
        self.assertEqual(res.status_code, 201)
        self.assertEqual(len(res.data["sources"]), 1)

    def test_generate_embeddings_sets_is_reference_and_backfill_command_updates_chunks(self):
        doc = Document.objects.create(
            owner=self.owner,
            title="Full Paper",
            page_count=3,
            processing_status=ProcessingStatus.COMPLETED,
            file=SimpleUploadedFile("full.pdf", make_pdf_bytes("Full"), content_type="application/pdf"),
        )
        self.addCleanup(lambda: doc.file.storage.delete(doc.file.name))

        pages = [
            "Introduction\n\nVideo games represent interactive cultural artifacts worth preserving.",
            "References\n\n[1] Smith, A. (2020). Archival games. Journal of Preservation, 5(1), 10-20.",
            "Appendix A: Dataset Schema\n\nTable A.1 defines all database columns and data types.",
        ]
        with mock.patch(
            "library.embedding_utils.generate_embeddings_batch",
            side_effect=lambda texts, **kw: [unit_vector(1.0, 0.0) for _ in texts],
        ):
            count = generate_embeddings_for_document(doc, "\n\n".join(pages), pages)

        self.assertEqual(count, 3)
        flags = list(doc.chunks.order_by("chunk_index").values_list("is_reference", flat=True))
        self.assertEqual(flags, [False, True, False])

        # Reset flags to False to simulate pre-migration rows and verify tag_reference_chunks backfill
        doc.chunks.update(is_reference=False)
        out = io.StringIO()
        call_command("tag_reference_chunks", document_id=doc.id, dry_run=True, stdout=out)
        self.assertIn("Dry run:", out.getvalue())
        self.assertEqual(list(doc.chunks.order_by("chunk_index").values_list("is_reference", flat=True)), [False, False, False])

        out = io.StringIO()
        call_command("tag_reference_chunks", document_id=doc.id, stdout=out)
        self.assertEqual(list(doc.chunks.order_by("chunk_index").values_list("is_reference", flat=True)), [False, True, False])
