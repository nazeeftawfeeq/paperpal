"""The demo account's library: phrase geometry, seed_demo, the nightly reset and its guards."""
import re
import shutil
import tempfile
import uuid
from dataclasses import replace
from pathlib import Path
from unittest import mock

import requests
from django.contrib.auth.models import User
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import CommandError, call_command
from django.test import SimpleTestCase, TestCase, override_settings
from django.utils import timezone
from reportlab.lib.pagesizes import letter
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfgen import canvas
from rest_framework.test import APIClient

from accounts.demo import get_or_create_demo_user
from library.demo import content, seed
from library.demo.content import DEMO_PAPERS, Conversation, DemoPaper, Mark, Reading, Source
from library.demo.geometry import PdfText, PhraseNotFound, merge_line_rects, normalise
from library.models import (
    ANNOTATION_COLOR_MEANINGS,
    AIConversation,
    Annotation,
    AnnotationComment,
    AnnotationKind,
    ColorLabel,
    Document,
    DocumentNote,
    DocumentShare,
    Folder,
    ReadingState,
    Tag,
)
from library.services.rag import SOURCE_EXCERPT_CHARS
from library.testing import MockLLMMixin

PAGE_HEIGHT = letter[1]
LINES = [
    "Retrieval augmented generation grounds answers in sources.",
    "The quick brown fox jumps over the lazy dog near the river.",
    "Figure 1: a small diagram of the pipeline with three boxes.",
]


def paper_pdf(pages: int = 2) -> bytes:
    """Pages of known text: LINES at y = 700, 680, 660 (PDF space), then a page number."""
    import io

    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    for page in range(pages):
        c.setFont("Helvetica", 12)
        for i, line in enumerate(LINES):
            c.drawString(72, 700 - 20 * i, line)
        c.drawString(72, 100, f"Page {page + 1} of the test paper")
        c.showPage()
    c.save()
    return buf.getvalue()


class GeometryTests(SimpleTestCase):
    def setUp(self):
        self.pdf = PdfText(paper_pdf())
        self.addCleanup(self.pdf.close)

    def test_finds_a_phrase_in_page_space(self):
        match = self.pdf.find(0, "brown fox")
        self.assertEqual(len(match.rects), 1)
        x0, y0, x1, y1 = match.rects[0]
        expected_x0 = 72 + stringWidth("The quick ", "Helvetica", 12)
        self.assertAlmostEqual(x0, expected_x0, delta=1.5)
        self.assertAlmostEqual(x1 - x0, stringWidth("brown fox", "Helvetica", 12), delta=2)
        baseline = PAGE_HEIGHT - 680  # y goes down from the top of the page
        self.assertLess(y0, baseline)
        self.assertGreater(y1, baseline - 1)
        self.assertLess(y1 - y0, 16)

    def test_matching_ignores_case_and_whitespace(self):
        self.assertEqual(self.pdf.find(0, "BROWN   fox").rects, self.pdf.find(0, "brown fox").rects)

    def test_a_phrase_over_two_lines_has_a_rect_per_line(self):
        match = self.pdf.find(0, "in sources. The quick brown")
        self.assertEqual(len(match.rects), 2)
        self.assertLess(match.rects[0][1], match.rects[1][1])
        self.assertEqual(match.bounds[0], min(r[0] for r in match.rects))

    def test_missing_phrase_or_page(self):
        with self.assertRaises(PhraseNotFound):
            self.pdf.find(0, "not in this paper")
        with self.assertRaises(PhraseNotFound):
            self.pdf.find(5, "brown fox")

    def test_span_bounds_cover_both_ends_with_padding(self):
        start = self.pdf.find(0, "The quick")
        end = self.pdf.find(0, "three boxes.")
        x0, y0, x1, y1 = self.pdf.span_bounds(0, "The quick", "three boxes.", pad=4)
        self.assertLessEqual(x0, start.bounds[0] - 3)
        self.assertLessEqual(y0, start.bounds[1] - 3)
        self.assertGreaterEqual(x1, end.bounds[2] + 3)
        self.assertGreaterEqual(y1, end.bounds[3] + 3)

    def test_page_size(self):
        self.assertEqual(self.pdf.page_size(1), letter)

    def test_normalise_folds_ligatures_quotes_and_spaces(self):
        self.assertEqual(normalise("ﬁ ndings"), "findings")
        self.assertEqual(normalise("the ‘protein folding problem’"), normalise("the 'protein folding problem'"))

    def test_merge_line_rects_joins_touching_rects_on_a_line(self):
        merged = merge_line_rects([[10, 10, 20, 20], [21, 10, 30, 20], [10, 30, 20, 40], [200, 10, 210, 20]])
        self.assertEqual(merged, [[10, 10, 30, 20], [200, 10, 210, 20], [10, 30, 20, 40]])


class DemoContentTests(SimpleTestCase):
    """The shipped demo content is well formed (its phrases are checked against the real PDFs by seed_demo)."""

    def test_papers(self):
        self.assertGreaterEqual(len(DEMO_PAPERS), 3)
        keys = [paper.key for paper in DEMO_PAPERS]
        self.assertEqual(len(keys), len(set(keys)))
        for paper in DEMO_PAPERS:
            self.assertRegex(paper.key, r"^[a-z0-9-]+$")
            self.assertTrue(paper.pdf_urls and all(u.startswith("https://") for u in paper.pdf_urls))
            self.assertTrue(paper.licence.startswith("CC BY"), paper.key)
            self.assertLessEqual(len(paper.title), 255)
            self.assertLessEqual(len(paper.author), 500)

    def test_marks(self):
        kinds = set(AnnotationKind.values)
        palette = set(ANNOTATION_COLOR_MEANINGS) | {content.PEN_RED}
        for paper in DEMO_PAPERS:
            for mark in paper.marks:
                self.assertIn(mark.kind, kinds)
                self.assertIn(mark.color, palette)
                self.assertGreaterEqual(mark.page, 1)
                self.assertIsInstance(mark.tags, tuple)
                self.assertIsInstance(mark.replies, tuple)
                if mark.kind == AnnotationKind.AREA:
                    self.assertIsNotNone(mark.span)
                elif mark.kind == AnnotationKind.FREETEXT:
                    self.assertIsNotNone(mark.box)
                    self.assertTrue(mark.comment)
                else:
                    self.assertTrue(mark.phrase)
            for item in paper.note:
                if item[0] == "quote":
                    self.assertLess(item[1], len(paper.marks))

    def test_folders_and_reading_positions(self):
        filed = [paper for paper in DEMO_PAPERS if paper.folder]
        self.assertGreaterEqual(len(filed), 1)
        self.assertTrue(any(not paper.folder for paper in DEMO_PAPERS))  # some stay at the root
        for paper in filed:
            for name in paper.folder:
                self.assertTrue(name.strip())
                self.assertLessEqual(len(name), 255)
        reading = [paper for paper in DEMO_PAPERS if paper.reading]
        self.assertGreaterEqual(len(reading), 1)
        for paper in reading:
            # Continue reading lists papers past page 1 (and not on their last page)
            self.assertGreaterEqual(paper.reading.page, 2, paper.key)
            self.assertGreaterEqual(paper.reading.hours_ago, 0)

    def test_conversations_cite_their_sources(self):
        by_key = {paper.key: paper for paper in DEMO_PAPERS}
        for key in ("video-game-reissue-market", "video-games-well-being", "diffusion-game-engines"):
            self.assertIsNotNone(by_key[key].conversation, key)
            self.assertTrue(by_key[key].note, key)
        conversations = [paper.conversation for paper in DEMO_PAPERS if paper.conversation]
        self.assertGreaterEqual(len(conversations), 3)
        for conversation in conversations:
            cited = {int(n) for n in re.findall(r"\[(\d+)\]", conversation.answer)}
            self.assertEqual(cited, set(range(1, len(conversation.sources) + 1)))
            for source in conversation.sources:
                self.assertLessEqual(len(source.text), SOURCE_EXCERPT_CHARS)


TEST_PAPERS = (
    DemoPaper(
        key="test-paper",
        title="A Test Paper on Retrieval",
        author="Ada Lovelace, Alan Turing",
        year=2020,
        journal="Journal of Tests",
        doi="10.1234/test",
        url="https://example.org/test",
        licence="CC BY 4.0",
        pdf_urls=("https://example.org/test.pdf",),
        discipline="Testing",
        layout="Two pages.",
        marks=(
            Mark("highlight", 1, "brown fox", content.BLUE, comment="A definition.", tags=("key idea",)),
            Mark("underline", 2, "grounds answers in sources", content.GREEN, tags=("method", "key idea")),
            Mark("note", 1, "Retrieval augmented", content.BLUE, comment="Root comment.",
                 replies=("First reply.", "Second reply."), resolved=True),
            Mark("area", 1, color=content.PURPLE, span=("Figure 1:", "three boxes.")),
            Mark("ink", 2, "lazy dog", content.PEN_RED),
            Mark("freetext", 1, box=(72, 20, 300, 40), font_size=11, color=content.PEN_RED, comment="A text box."),
        ),
        conversation=Conversation(
            question="What does retrieval do?",
            answer="It grounds answers in sources [1].",
            sources=(Source(1, "Retrieval augmented generation grounds answers in sources."),),
        ),
        note=(("heading", "Notes"), ("quote", 0), ("bullets", ("one", "two"))),
        folder=("Tests", "Nested"),
        reading=Reading(page=2, hours_ago=3),
    ),
    DemoPaper(
        key="second-paper",
        title="A Second Paper",
        author="Grace Hopper",
        year=1999,
        journal="Proceedings of Tests",
        doi="10.1234/second",
        url="https://example.org/second",
        licence="CC BY 4.0",
        pdf_urls=("https://example.org/second.pdf",),
        discipline="Testing",
        layout="Two pages.",
        marks=(
            Mark("highlight", 1, "jumps over", content.YELLOW),
            Mark("highlight", 1, "words that are not in the paper", content.YELLOW),
        ),
        folder=("Tests",),
    ),
)


@override_settings(
    ENABLE_EMBEDDINGS=True, ENABLE_OCR=False, LLM_API_KEY="test-key", AI_ENABLED=True, AI_DAILY_BUDGET_USD=-1,
)
class SeedDemoTests(MockLLMMixin, TestCase):
    def setUp(self):
        super().setUp()
        media = tempfile.mkdtemp()
        self.papers_dir = Path(tempfile.mkdtemp())
        for path in (media, self.papers_dir):
            self.addCleanup(shutil.rmtree, path, ignore_errors=True)
        overrides = override_settings(MEDIA_ROOT=media, DEMO_PAPERS_DIR=self.papers_dir)
        overrides.enable()
        self.addCleanup(overrides.disable)
        for paper in TEST_PAPERS:
            (self.papers_dir / f"{paper.key}.pdf").write_bytes(paper_pdf())
        for target in ("library.demo.seed.DEMO_PAPERS", "library.management.commands.seed_demo.DEMO_PAPERS"):
            patcher = mock.patch(target, TEST_PAPERS)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.llm.set_chat('{"title": "LLM title", "author": "Someone Else", "year": 1900}')

    def seed(self, **kwargs):
        return seed.seed_demo_library(self.papers_dir, **kwargs)

    def ai_calls(self) -> int:
        return len(self.llm.chat_calls) + len(self.llm.embed_calls)

    def test_seed_adds_processed_papers_with_their_sample_content(self):
        report = self.seed()

        demo = User.objects.get(username="demo")
        self.assertFalse(demo.has_usable_password())
        documents = seed.demo_documents(demo)
        self.assertEqual(set(documents), {"test-paper", "second-paper"})
        paper = documents["test-paper"]
        self.assertEqual(paper.processing_status, "completed")
        self.assertTrue(paper.has_embeddings)
        self.assertGreater(paper.chunk_count, 0)
        # The real citation, not the LLM's reading of it
        self.assertEqual(
            (paper.title, paper.extracted_title, paper.author, paper.publication_year, paper.doi),
            ("A Test Paper on Retrieval", "A Test Paper on Retrieval", "Ada Lovelace, Alan Turing", 2020, "10.1234/test"),
        )

        rows = {a.kind: a for a in Annotation.objects.filter(document=paper)}
        self.assertEqual(set(rows), {"highlight", "underline", "note", "area", "ink", "freetext"})
        self.assertEqual(rows["highlight"].text, "brown fox")
        self.assertEqual(rows["underline"].page_index, 1)
        self.assertEqual(sorted(t.name for t in rows["underline"].tags.all()), ["key idea", "method"])
        self.assertEqual(
            list(AnnotationComment.objects.filter(annotation=rows["note"]).values_list("body", flat=True)),
            ["First reply.", "Second reply."],
        )
        self.assertIsNotNone(rows["note"].resolved_at)
        self.assertEqual(rows["note"].rects[0][2] - rows["note"].rects[0][0], content.NOTE_SIZE)
        self.assertLess(rows["note"].rects[0][2], 72)  # in the left margin
        self.assertEqual(len(rows["ink"].ink[0]["points"]), 40)
        self.assertEqual(rows["freetext"].comment, "A text box.")
        self.assertEqual(rows["freetext"].font_size, 11)
        self.assertEqual(Tag.objects.filter(user=demo).count(), 2)

        conversation = AIConversation.objects.get(document=paper, user=demo)
        self.assertEqual(conversation.sources, [{"index": 1, "page": 1, "text": TEST_PAPERS[0].conversation.sources[0].text}])
        self.assertEqual(conversation.ai_model, seed.SAMPLE_MODEL)

        note = DocumentNote.objects.get(document=paper, user=demo)
        quote = note.content["content"][1]
        self.assertEqual(quote["type"], "annotationQuote")
        self.assertEqual(quote["attrs"]["annotationId"], str(rows["highlight"].client_id))
        self.assertEqual(quote["attrs"]["author"], "Demo User")
        self.assertIn("brown fox", note.content_text)

        # A mark whose words aren't on the page is skipped, not fatal
        self.assertEqual(Annotation.objects.filter(document=documents["second-paper"]).count(), 1)
        self.assertEqual(len(report.skipped), 1)
        self.assertIn("second-paper mark 1", report.skipped[0])
        self.assertEqual((report.documents, report.annotations, report.comments), (2, 7, 2))

        # The sample folders, with the papers filed in them, and a reading position
        tests = Folder.objects.get(owner=demo, parent=None)
        nested = Folder.objects.get(owner=demo, parent=tests)
        self.assertEqual((tests.name, nested.name, nested.path), ("Tests", "Nested", "Tests/Nested"))
        self.assertEqual((paper.folder, documents["second-paper"].folder), (nested, tests))
        self.assertEqual(Folder.objects.filter(owner=demo).count(), 2)
        state = ReadingState.objects.get(user=demo)
        self.assertEqual((state.document, state.page_index), (paper, 1))
        hours = (timezone.now() - state.updated_at).total_seconds() / 3600
        self.assertAlmostEqual(hours, 3, delta=0.1)
        self.assertEqual((report.folders, report.reading_states), (2, 1))

    def test_the_library_index_shows_the_seeded_folders_and_reading_position(self):
        self.seed()
        demo = User.objects.get(username="demo")
        client = APIClient()
        client.force_authenticate(demo)
        index = client.get("/api/v1/library/index/").json()
        folders = {f["name"]: f for f in index["folders"]}
        self.assertEqual(set(folders), {"Tests", "Nested"})
        self.assertEqual(folders["Nested"]["parent"], folders["Tests"]["id"])
        docs = {d["title"]: d for d in index["documents"]}
        paper = docs["A Test Paper on Retrieval"]
        self.assertEqual((paper["folder"], paper["last_read_page"]), (folders["Nested"]["id"], 2))
        self.assertIsNotNone(paper["last_read_at"])
        self.assertTrue(paper["has_note"])
        self.assertEqual(paper["annotation_count"], 6)
        self.assertIsNone(docs["A Second Paper"]["last_read_at"])

    def test_a_reading_position_past_the_last_page_is_skipped(self):
        papers = (replace(TEST_PAPERS[0], reading=Reading(page=9)), TEST_PAPERS[1])
        with mock.patch("library.demo.seed.DEMO_PAPERS", papers):
            report = self.seed()
        self.assertEqual(report.reading_states, 0)
        self.assertFalse(ReadingState.objects.filter(user__username="demo").exists())
        self.assertTrue(any("reading position: page 9 of 2" in line for line in report.skipped), report.skipped)

    def test_seeding_again_downloads_and_processes_nothing(self):
        self.seed()
        calls = self.ai_calls()
        with mock.patch("library.demo.seed.requests.get") as get:
            self.seed()
        get.assert_not_called()
        self.assertEqual(self.ai_calls(), calls)
        self.assertEqual(Document.objects.filter(owner__username="demo").count(), 2)
        self.assertEqual(Annotation.objects.filter(document__owner__username="demo").count(), 7)

    def test_reprocess_runs_the_pipeline_again(self):
        self.seed()
        calls = self.ai_calls()
        self.seed(reprocess=True)
        self.assertGreater(self.ai_calls(), calls)

    def test_a_paper_whose_ai_steps_were_skipped_is_processed_on_the_next_seed(self):
        with override_settings(AI_ENABLED=False):
            self.seed()
        paper = seed.demo_documents(User.objects.get(username="demo"))["test-paper"]
        self.assertTrue(paper.ai_skipped)
        self.assertEqual(self.ai_calls(), 0)
        self.seed()
        paper.refresh_from_db()
        self.assertFalse(paper.ai_skipped)
        self.assertTrue(paper.has_embeddings)

    def test_reset_undoes_what_visitors_changed_without_ai(self):
        self.seed()
        demo = User.objects.get(username="demo")
        paper = seed.demo_documents(demo)["test-paper"]
        seeded = set(Annotation.objects.filter(document__owner=demo).values_list("client_id", flat=True))

        # A visitor's day in the demo
        Annotation.objects.filter(document=paper, kind="highlight").delete()
        Annotation.objects.create(document=paper, user=demo, client_id=uuid.uuid4(), kind="highlight",
                                  page_index=0, rects=[[1, 1, 2, 2]], text="mine")
        Tag.objects.create(user=demo, name="visitor tag")
        ColorLabel.objects.create(user=demo, color=content.YELLOW, label="Renamed")
        ReadingState.objects.filter(user=demo, document=paper).update(page_index=0, zoom=3)
        ReadingState.objects.create(user=demo, document=seed.demo_documents(demo)["second-paper"], page_index=1)
        DocumentNote.objects.filter(user=demo).update(content={"type": "doc", "content": []}, content_text="")
        AIConversation.objects.create(document=paper, user=demo, user_question="q?", ai_response="a")
        folder = Folder.objects.create(owner=demo, name="Visitor folder")
        Document.objects.filter(pk=paper.pk).update(title="Renamed by a visitor", folder=folder)
        stranger = User.objects.create_user(username="stranger", password="x")
        theirs = Document.objects.create(owner=stranger, title="Not for the demo",
                                         file=SimpleUploadedFile("t.pdf", paper_pdf(1)))
        DocumentShare.objects.create(document=theirs, user=demo, role="viewer", created_by=stranger)
        calls = self.ai_calls()

        seed.reset_demo_content()

        self.assertEqual(self.ai_calls(), calls)
        self.assertEqual(set(Annotation.objects.filter(document__owner=demo).values_list("client_id", flat=True)), seeded)
        paper.refresh_from_db()
        self.assertEqual((paper.title, paper.folder.path), ("A Test Paper on Retrieval", "Tests/Nested"))
        self.assertEqual(sorted(Folder.objects.filter(owner=demo).values_list("path", flat=True)), ["Tests", "Tests/Nested"])
        self.assertEqual(sorted(Tag.objects.filter(user=demo).values_list("name", flat=True)), ["key idea", "method"])
        self.assertFalse(ColorLabel.objects.filter(user=demo).exists())
        self.assertEqual(
            list(ReadingState.objects.filter(user=demo).values_list("document", "page_index", "zoom")), [(paper.id, 1, 1.0)],
        )
        self.assertEqual(AIConversation.objects.filter(user=demo).count(), 1)
        self.assertIn("brown fox", DocumentNote.objects.get(user=demo).content_text)
        self.assertFalse(DocumentShare.objects.filter(user=demo).exists())
        self.assertTrue(Document.objects.filter(pk=theirs.pk).exists())  # only the share goes

    def test_a_paper_dropped_from_the_list_is_deleted(self):
        demo = get_or_create_demo_user()
        stale = seed.create_paper_document(demo, replace(TEST_PAPERS[0], key="old-paper"), paper_pdf(1))
        self.seed()
        self.assertFalse(Document.objects.filter(pk=stale.pk).exists())
        self.assertEqual(set(seed.demo_documents(demo)), {"test-paper", "second-paper"})

    def test_reset_task_and_command(self):
        from library.tasks import reset_demo_account

        self.assertIsNone(reset_demo_account())  # no demo user yet: nothing to do
        with self.assertRaises(CommandError):
            call_command("seed_demo", "--reset-only", stdout=mock.MagicMock())
        call_command("seed_demo", "--papers-dir", str(self.papers_dir), stdout=mock.MagicMock())
        Annotation.objects.filter(document__owner__username="demo").delete()
        self.assertEqual(reset_demo_account(), {"documents": 2, "annotations": 7, "skipped": 1})
        call_command("seed_demo", "--reset-only", stdout=mock.MagicMock())
        self.assertEqual(Annotation.objects.filter(document__owner__username="demo").count(), 7)


class FetchPdfTests(SimpleTestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.dir, ignore_errors=True)
        self.paper = replace(TEST_PAPERS[0], pdf_urls=("https://a.example/x.pdf", "https://b.example/x.pdf"))

    def response(self, body: bytes, status: int = 200):
        response = requests.Response()
        response.status_code = status
        response._content = body
        return response

    def test_downloads_from_the_first_url_that_gives_a_pdf_and_caches_it(self):
        pdf = paper_pdf(1)
        with mock.patch("library.demo.seed.requests.get", side_effect=[self.response(b"<html>blocked</html>"), self.response(pdf)]) as get:
            self.assertEqual(seed.fetch_pdf(self.paper, self.dir, log=lambda _: None), pdf)
        self.assertEqual(get.call_count, 2)
        self.assertEqual((self.dir / "test-paper.pdf").read_bytes(), pdf)
        with mock.patch("library.demo.seed.requests.get") as get:
            self.assertEqual(seed.fetch_pdf(self.paper, self.dir), pdf)
        get.assert_not_called()

    def test_fails_clearly_when_no_url_works(self):
        with mock.patch("library.demo.seed.requests.get", side_effect=[requests.ConnectionError("down"), self.response(b"", 403)]):
            with self.assertRaisesRegex(seed.DemoSeedError, "by hand"):
                seed.fetch_pdf(self.paper, self.dir)


class DemoShareGuardTests(TestCase):
    def test_nothing_can_be_shared_with_the_demo_account(self):
        owner = User.objects.create_user(username="owner", password="x")
        demo = get_or_create_demo_user()
        document = Document.objects.create(owner=owner, title="Mine", file=SimpleUploadedFile("m.pdf", paper_pdf(1)))
        folder = Folder.objects.create(owner=owner, name="Folder")
        client = APIClient()
        client.force_authenticate(owner)
        for url, body in (
            ("/api/v1/library/document-shares/", {"document": document.id}),
            ("/api/v1/library/folder-shares/", {"folder": folder.id}),
        ):
            response = client.post(url, {**body, "user_id": demo.id, "role": "viewer"}, format="json")
            self.assertEqual(response.status_code, 400, response.data)
            self.assertIn("demo account", str(response.data))
        self.assertFalse(DocumentShare.objects.filter(user=demo).exists())


class DemoResetScheduleTests(SimpleTestCase):
    def test_beat_runs_the_reset_nightly(self):
        from config.celery import app

        app.finalize()
        entry = app.conf.beat_schedule["reset-demo-account"]
        self.assertEqual(entry["task"], "library.tasks.reset_demo_account")
