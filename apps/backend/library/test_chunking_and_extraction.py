"""
Phase 2 unit & integration tests for PDFium text extraction & cleanup,
academic sentence-aware chunking, contextualized embeddings, query-anchored
complete-sentence excerpts, and reembed syncing (specs/chunking-and-search.md Phase 2).
"""

import io
from unittest import mock

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.test import SimpleTestCase, TestCase, override_settings
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

from . import embedding_utils, tasks
from .models import Document, ProcessingStatus, WebClip
from .services import pdf_text, rag
from .testing import MockLLMMixin, make_pdf_bytes

User = get_user_model()


class PdfTextCleanupTests(SimpleTestCase):
    """Tests for library.services.pdf_text extraction and cleanup helpers."""

    def test_ligatures_and_control_chars_normalized(self):
        pages = pdf_text.clean_page_texts([
            "The \ufb01rst \ufb02owchart shows e\ufb00ective \ufb03ltering and o\ufb04ine \ufb05eps.\x00\ufeff",
        ])
        self.assertEqual(
            pages,
            ["The first flowchart shows effective ffiltering and offline steps."],
        )

    def test_line_end_dehyphenation_preserves_compounds_and_joins_broken_words(self):
        raw = (
            "We evaluate auto\x02regressive models with self\x02attention and "
            "per-\nformance gains on non-\nlinear tasks using GPT-\n4 benchmarks."
        )
        [cleaned] = pdf_text.clean_page_texts([raw])
        self.assertIn("autoregressive", cleaned)
        self.assertIn("self-attention", cleaned)
        self.assertIn("performance", cleaned)
        self.assertIn("non-linear", cleaned)
        self.assertIn("GPT-4", cleaned)
        self.assertNotIn("\x02", cleaned)

    def test_repeating_headers_footers_and_page_numbers_stripped_only_when_4_or_more_pages(self):
        # 5 pages with repeating running header, repeating footer, and bare page number
        bodies = [
            "Alpha section introduces the experimental apparatus.",
            "Bravo section details the statistical protocol.",
            "Charlie section reports benchmark latency numbers.",
            "Delta section evaluates cross-domain generalization.",
            "Echo section summarizes open research questions.",
        ]
        raw_pages = [
            f"Journal of Testing — Vol. 12\n\n{body}\nSecond body line for page {i}.\n\nPage {i} of 5\n{i}"
            for i, body in enumerate(bodies, start=1)
        ]
        cleaned = pdf_text.clean_page_texts(raw_pages)
        for i, (page, body) in enumerate(zip(cleaned, bodies), start=1):
            self.assertNotIn("Journal of Testing", page)
            self.assertNotIn(f"Page {i} of 5", page)
            self.assertIn(body, page)

        # Fewer than 4 pages: conservative — do not strip short top/bottom lines
        short_doc = [
            f"Header Line\n\nBody on page {i}.\n\n{i}"
            for i in range(1, 4)
        ]
        cleaned_short = pdf_text.clean_page_texts(short_doc)
        self.assertTrue(all("Header Line" in p for p in cleaned_short))

    def test_paragraph_preserving_line_unwrap(self):
        raw = (
            "1. Introduction\n"
            "This is the first line of a long paragraph that wraps cleanly\n"
            "onto the second line without a blank line between them.\n"
            "\n"
            "Second paragraph starts after an explicit blank line and\n"
            "continues on the next line.\n"
            "• Bullet point one\n"
            "• Bullet point two"
        )
        [cleaned] = pdf_text.clean_page_texts([raw])
        paragraphs = cleaned.split("\n\n")
        self.assertEqual(paragraphs[0], "1. Introduction")
        self.assertEqual(
            paragraphs[1],
            "This is the first line of a long paragraph that wraps cleanly onto the second line without a blank line between them.",
        )
        self.assertEqual(
            paragraphs[2],
            "Second paragraph starts after an explicit blank line and continues on the next line.",
        )
        self.assertEqual(paragraphs[3], "• Bullet point one")
        self.assertEqual(paragraphs[4], "• Bullet point two")

    def test_extract_pdf_pages_pypdfium2_and_pypdf_fallback(self):
        buf = io.BytesIO()
        c = canvas.Canvas(buf, pagesize=letter)
        c.drawString(72, 700, "First page with auto-")
        c.drawString(72, 680, "regressive modeling.")
        c.showPage()
        c.drawString(72, 700, "Second page results.")
        c.showPage()
        c.save()
        pdf_bytes = buf.getvalue()

        full_text, count, pages = pdf_text.extract_pdf_pages(pdf_bytes)
        self.assertEqual(count, 2)
        self.assertIn("autoregressive modeling.", pages[0])
        self.assertIn("Second page results.", pages[1])
        self.assertIn("Second page results.", full_text)

        # Simulate pypdfium2 raising -> falls back cleanly to pypdf
        with mock.patch.object(pdf_text, "_extract_with_pypdfium2", side_effect=RuntimeError("corrupt xref")):
            fb_full, fb_count, fb_pages = pdf_text.extract_pdf_pages(pdf_bytes)
        self.assertEqual(fb_count, 2)
        self.assertIn("Second page results.", fb_pages[1])
        self.assertIn("autoregressive", fb_full)

        # Simulate pypdfium2 returning empty on non-empty PDF -> uses pypdf fallback text
        with mock.patch.object(pdf_text, "_extract_with_pypdfium2", return_value=(2, ["", ""])):
            fb2_full, fb2_count, fb2_pages = pdf_text.extract_pdf_pages(pdf_bytes)
        self.assertEqual(fb2_count, 2)
        self.assertIn("Second page results.", fb2_pages[1])


class SentenceSplittingAndChunkingTests(SimpleTestCase):
    """Tests for academic sentence splitting and sentence-aware chunking."""

    def test_split_sentences_protects_academic_abbreviations_numbers_initials_and_dois(self):
        text = (
            "Vaswani et al. (2017) introduced Transformers. "
            "See Fig. 2 and Eq. (3) in Sec. 4.1 for details! "
            "Accuracy reached 98.4% (e.g. on GSM8K, p < .05, i.e. significant). "
            "Dr. J. R. Smith published doi:10.1098/rsos.202049 in Jan. 2024. "
            "See Appendix A. Next, we ablate each component."
        )
        sentences = embedding_utils.split_sentences(text)
        self.assertEqual(
            sentences,
            [
                "Vaswani et al. (2017) introduced Transformers.",
                "See Fig. 2 and Eq. (3) in Sec. 4.1 for details!",
                "Accuracy reached 98.4% (e.g. on GSM8K, p < .05, i.e. significant).",
                "Dr. J. R. Smith published doi:10.1098/rsos.202049 in Jan. 2024.",
                "See Appendix A.",
                "Next, we ablate each component.",
            ],
        )

    def test_split_sentences_keeps_numbered_prefixes_and_ellipses(self):
        text = "1. Introduction\n\nWait... what happens next? The baseline holds."
        sentences = embedding_utils.split_sentences(text)
        self.assertEqual(sentences, ["1. Introduction", "Wait... what happens next?", "The baseline holds."])

    def test_chunk_text_starts_on_complete_sentences_with_sentence_aligned_overlap(self):
        # 12 distinct sentences (~8 tokens each = ~96 tokens total); chunk_size=30, overlap=12
        sentences = [
            f"Sentence {i} discusses distinct retrieval experiments with clear empirical findings."
            for i in range(1, 13)
        ]
        text = " ".join(sentences)
        chunks = embedding_utils.chunk_text(text, chunk_size=30, overlap=12)
        self.assertGreaterEqual(len(chunks), 3)

        # Every chunk begins on a complete sentence ("Sentence N ...") and ends on "."
        for chunk_str, tok_count in chunks:
            self.assertTrue(chunk_str.startswith("Sentence "), f"Mid-sentence start: {chunk_str!r}")
            self.assertTrue(chunk_str.endswith("."), f"Mid-sentence end: {chunk_str!r}")
            self.assertGreater(tok_count, 0)

        # Consecutive chunks overlap by complete sentence(s) from the end of the previous chunk
        for (prev_str, _), (curr_str, _) in zip(chunks, chunks[1:]):
            prev_sents = embedding_utils.split_sentences(prev_str)
            curr_sents = embedding_utils.split_sentences(curr_str)
            self.assertEqual(curr_sents[0], prev_sents[-1])

    def test_chunk_text_handles_oversized_sentence_and_pathological_inputs(self):
        # Single long sentence with clauses exceeding chunk_size=15
        long_sentence = (
            "First clause with several words here, "
            "second clause adding more experimental metrics, "
            "third clause describing ablation outcomes, "
            "fourth clause summarizing computational cost."
        )
        chunks = embedding_utils.chunk_text(long_sentence, chunk_size=15, overlap=4)
        self.assertGreaterEqual(len(chunks), 2)
        for chunk_str, _ in chunks:
            self.assertTrue(chunk_str)

        # Pathological tiny chunk_size and unspaced giant word must terminate cleanly
        unspaced = "a" * 500
        tiny = embedding_utils.chunk_text(unspaced, chunk_size=1, overlap=10)
        self.assertTrue(len(tiny) >= 1)
        self.assertEqual("".join(c for c, _ in tiny), unspaced)

        # Empty / whitespace
        self.assertEqual(embedding_utils.chunk_text("   \n\n  "), [])

    def test_chunk_text_merges_tiny_trailing_orphan_without_duplicating_overlap(self):
        # 5 sentences of 10 words each + 1 tiny 3-word trailing sentence; chunk_size=32, overlap=10
        body = " ".join(
            f"Sentence {i} explains a concrete methodological detail in the study."
            for i in range(1, 6)
        )
        text = f"{body} Final short note."
        chunks = embedding_utils.chunk_text(text, chunk_size=32, overlap=10)
        # "Final short note." should be merged into the last chunk rather than standing alone
        self.assertNotEqual(chunks[-1][0].strip(), "Final short note.")
        self.assertTrue(chunks[-1][0].endswith("Final short note."))


class BestExcerptTests(SimpleTestCase):
    """Tests for rag.best_excerpt complete-sentence query/quote-anchored excerpts."""

    def test_short_chunk_returned_verbatim_without_ellipsis(self):
        text = "First sentence here.   Second sentence here."
        self.assertEqual(rag.best_excerpt(text, query="second", limit=200), "First sentence here. Second sentence here.")

    def test_centers_on_query_and_quote_match_with_complete_sentences(self):
        s1 = "First opening sentence gives broad historical background about early digital archives and museum collections."
        s2 = "Second sentence discusses cataloging standards, storage humidity controls, and archival preservation staffing."
        s3 = "Third sentence reports the key finding: 87 percent of classic video games remain commercially unavailable today."
        s4 = "Fourth sentence explains how copyright exemptions under DMCA Section 1201 limit remote library access."
        s5 = "Fifth closing sentence summarizes policy recommendations for national cultural heritage institutions."
        chunk = " ".join([s1, s2, s3, s4, s5])

        # Query matches s3/s4 -> should anchor on s3/s4, start/end on complete sentences, include leading …
        ex = rag.best_excerpt(chunk, query="percent commercially unavailable DMCA", limit=260)
        self.assertLessEqual(len(ex), 260)
        self.assertIn("87 percent of classic video games", ex)
        self.assertTrue(ex.startswith("… "))
        self.assertTrue(ex.endswith("…"))
        # Must not cut mid-word
        self.assertNotIn("unavail…", ex)

        # Quote takes priority over query (2x weight + verbatim bonus)
        ex_quote = rag.best_excerpt(
            chunk,
            query="museum collections",
            quote="DMCA Section 1201",
            limit=220,
        )
        self.assertIn("DMCA Section 1201", ex_quote)
        self.assertLessEqual(len(ex_quote), 220)

    def test_no_query_match_returns_opening_complete_sentences(self):
        s1 = "Alpha sentence explains the architecture clearly."
        s2 = "Beta sentence evaluates latency across benchmarks."
        s3 = "Gamma sentence discusses future hardware directions in detail."
        chunk = " ".join([s1, s2, s3])

        ex = rag.best_excerpt(chunk, query="unrelated xylophone", limit=110)
        self.assertLessEqual(len(ex), 110)
        self.assertFalse(ex.startswith("…"))
        self.assertEqual(ex, f"{s1} {s2}…")


@override_settings(LLM_API_KEY="test-key", ENABLE_EMBEDDINGS=True, CHUNK_SIZE=300, CHUNK_OVERLAP=50)
class ContextualEmbeddingAndReembedTests(MockLLMMixin, TestCase):
    """Contextual title prefix is embedded without polluting stored chunk text; reembed syncs full_text."""

    def setUp(self):
        super().setUp()
        self.user = User.objects.create_user(username="ctx_user", password="pw")

    def test_document_and_web_clip_contextual_embeddings_keep_clean_stored_text(self):
        doc = Document.objects.create(
            owner=self.user,
            title="paper.pdf",
            extracted_title="GameNGen: Diffusion Models Are Real-Time Game Engines",
            processing_status=ProcessingStatus.COMPLETED,
            file=SimpleUploadedFile(
                "gamengen.pdf",
                make_pdf_bytes(pages=["Diffusion models simulate DOOM at twenty frames per second."]),
                content_type="application/pdf",
            ),
        )
        self.addCleanup(lambda: doc.file.storage.delete(doc.file.name))

        count = tasks.generate_embeddings_for_document(
            doc,
            "Diffusion models simulate DOOM at twenty frames per second.",
            ["Diffusion models simulate DOOM at twenty frames per second."],
        )
        self.assertEqual(count, 1)
        stored = doc.chunks.get().text
        self.assertEqual(stored, "Diffusion models simulate DOOM at twenty frames per second.")
        self.assertNotIn("GameNGen", stored)

        # What was sent to the embedding provider includes the title prefix
        sent_input = self.llm.embed_calls[0].kwargs["input"][0]
        self.assertTrue(sent_input.startswith("GameNGen: Diffusion Models Are Real-Time Game Engines\n\n"))
        self.assertIn("Diffusion models simulate DOOM", sent_input)

        # WebClip respects settings.CHUNK_SIZE and contextualizes with clip.title
        clip_sentences = " ".join(
            f"Paragraph {i} analyzes video game preservation and emulation policy in detail."
            for i in range(1, 16)
        )
        clip = WebClip.objects.create(
            owner=self.user,
            url="https://example.com/preservation",
            title="Preserving Classic Video Games",
            extracted_text=clip_sentences,
        )
        self.llm.embed_calls.clear()
        with override_settings(CHUNK_SIZE=35, CHUNK_OVERLAP=10):
            clip_chunks = tasks.embed_web_clip(clip)
        self.assertGreater(clip_chunks, 1)
        for chunk_obj in clip.chunks.all():
            self.assertNotIn("Preserving Classic Video Games", chunk_obj.text)
        sent_clip_inputs = [inp for call in self.llm.embed_calls for inp in call.kwargs["input"]]
        self.assertTrue(all(inp.startswith("Preserving Classic Video Games\n\n") for inp in sent_clip_inputs))

    def test_reembed_syncs_full_text_and_respects_clip_chunk_settings(self):
        doc = Document.objects.create(
            owner=self.user,
            title="sync.pdf",
            full_text="stale pypdf text",
            processing_status=ProcessingStatus.COMPLETED,
            file=SimpleUploadedFile(
                "sync.pdf",
                make_pdf_bytes(pages=["Fresh PDFium extracted sentence one."]),
                content_type="application/pdf",
            ),
        )
        self.addCleanup(lambda: doc.file.storage.delete(doc.file.name))

        clip = WebClip.objects.create(
            owner=self.user,
            url="https://example.com/sync-clip",
            title="Sync Clip",
            extracted_text=" ".join(f"Sentence {i} contains enough words to split." for i in range(1, 12)),
        )

        out = io.StringIO()
        with override_settings(CHUNK_SIZE=25, CHUNK_OVERLAP=5):
            call_command("reembed", "--dry-run", "--all", stdout=out)
        dry_output = out.getvalue()
        self.assertIn("tokens", dry_output)
        doc.refresh_from_db()
        # Dry run must not mutate full_text
        self.assertEqual(doc.full_text, "stale pypdf text")

        out = io.StringIO()
        with override_settings(CHUNK_SIZE=25, CHUNK_OVERLAP=5):
            call_command("reembed", "--all", stdout=out)
        doc.refresh_from_db()
        clip.refresh_from_db()
        self.assertIn("Fresh PDFium extracted sentence one.", doc.full_text)
        self.assertTrue(doc.has_embeddings)
        self.assertGreater(clip.chunks.count(), 1)
