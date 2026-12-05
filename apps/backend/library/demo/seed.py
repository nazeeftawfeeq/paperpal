"""
Seed and reset the public demo account's library (specs: ai-cost-limits.md, "Demo account").

``seed_demo_library`` (``manage.py seed_demo``) downloads the papers in ``content.DEMO_PAPERS``,
stores them as the demo user's documents and runs the normal processing pipeline on them
(metadata, summary, embeddings, terms: a cent or two of AI), saves the web articles in
``content.DEMO_ARTICLES`` (from ``articles/<key>.md``, with hand-written summaries) and embeds
them (a hundredth of a cent), then calls ``reset_demo_content``. Run it again at any time: it
only downloads, processes and embeds what is missing or unfinished.

``reset_demo_content`` (also run nightly by ``tasks.reset_demo_account``) throws away whatever
visitors changed (annotations, comments, tags, colour meanings, notebooks, reading positions,
AI conversations, folders, renamed or moved papers, articles they saved) and puts the sample
folders, reading positions, annotations, notebook pages, articles and AI conversations back.
The seeded articles and their search chunks are kept (found by their url), so it makes no AI
calls and never downloads anything.
"""
from __future__ import annotations

import logging
import math
import re
import uuid
from dataclasses import dataclass, field
from datetime import timedelta
from pathlib import Path
from typing import Callable, Optional

import requests
from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.files.base import ContentFile
from django.db import transaction
from django.utils import timezone

from accounts.demo import get_or_create_demo_user
from accounts.models import ExtensionToken
from library.models import (
    AIConversation,
    Annotation,
    AnnotationComment,
    AnnotationKind,
    ColorLabel,
    Document,
    DocumentNote,
    DocumentShare,
    Folder,
    FolderShare,
    ProcessingStatus,
    ReadingState,
    Tag,
    WebClip,
    WebClipChunk,
    WebClipShare,
)
from library.serializers import extract_tiptap_text
from library.services import llm

from .content import DEMO_ARTICLES, DEMO_PAPERS, NOTE_GAP, NOTE_SIZE, DemoArticle, DemoPaper, Mark, Reading
from .geometry import PdfText, PhraseNotFound, Rect

logger = logging.getLogger(__name__)
User = get_user_model()

FILE_PREFIX = "demo-"  # stored as documents/user_<id>/<uuid>__demo-<key>.pdf
MAX_PDF_BYTES = 30 * 1024 * 1024
DOWNLOAD_TIMEOUT = 120
USER_AGENT = "PaperPal-demo-seed/1.0 (downloads a few open-access papers once)"
CLIENT_ID_NAMESPACE = uuid.UUID("6f1d3c55-1b5e-4a51-9d0e-2b8f3f7a9c10")
SAMPLE_MODEL = "sample"  # AIConversation.ai_model of the seeded conversation: written by hand
ARTICLES_DIR = Path(__file__).resolve().parent / "articles"  # <DemoArticle.key>.md


class DemoSeedError(RuntimeError):
    pass


@dataclass
class ResetReport:
    documents: int = 0
    annotations: int = 0
    comments: int = 0
    conversations: int = 0
    notes: int = 0
    folders: int = 0
    reading_states: int = 0
    articles: int = 0
    skipped: list[str] = field(default_factory=list)  # marks whose words weren't found, ...


def demo_user():
    """The demo user, or None if it doesn't exist yet."""
    return User.objects.filter(username=settings.DEMO_USERNAME).first()


def paper_key(document: Document) -> Optional[str]:
    """The ``DemoPaper.key`` a seeded document was stored under (its file name), else None."""
    name = Path(document.file.name or "").name
    marker = f"__{FILE_PREFIX}"
    if marker not in name or not name.endswith(".pdf"):
        return None
    return name.split(marker, 1)[1][: -len(".pdf")]


def demo_documents(user) -> dict[str, Document]:
    """The demo user's seeded documents by paper key."""
    found = {}
    for document in Document.objects.filter(owner=user).order_by("id"):
        key = paper_key(document)
        if key and key not in found:
            found[key] = document
    return found


def demo_articles(user) -> dict[str, WebClip]:
    """The demo user's seeded articles by article key (matched by url)."""
    keys = {article.url: article.key for article in DEMO_ARTICLES}
    return {keys[clip.url]: clip for clip in WebClip.objects.filter(owner=user, url__in=keys)}


# ---------------------------------------------------------------------------
# PDFs
# ---------------------------------------------------------------------------

def _valid_pdf(data: bytes) -> bool:
    return data.startswith(b"%PDF-") and len(data) <= MAX_PDF_BYTES


def fetch_pdf(paper: DemoPaper, papers_dir: Path, *, log: Callable[[str], None] = logger.info) -> bytes:
    """The paper's PDF: from ``papers_dir`` if it is there, else downloaded (and saved there)."""
    papers_dir = Path(papers_dir)
    path = papers_dir / f"{paper.key}.pdf"
    if path.exists():
        data = path.read_bytes()
        if _valid_pdf(data):
            return data
        log(f"{path} is not a usable PDF; downloading it again")
    errors = []
    for url in paper.pdf_urls:
        try:
            response = requests.get(url, timeout=DOWNLOAD_TIMEOUT, headers={"User-Agent": USER_AGENT})
            response.raise_for_status()
            data = response.content
        except requests.RequestException as exc:
            errors.append(f"{url}: {exc}")
            continue
        if not _valid_pdf(data):
            errors.append(f"{url}: not a PDF (or over {MAX_PDF_BYTES // 2**20} MB)")
            continue
        papers_dir.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        log(f"Downloaded {paper.key} ({len(data) // 1024} KB) from {url}")
        return data
    raise DemoSeedError(
        f"Couldn't get the PDF for {paper.key!r}. Put it at {path} by hand and run seed_demo again. "
        + "; ".join(errors)
    )


def _document_pdf(document: Document) -> bytes:
    with document.file.open("rb") as handle:
        return handle.read()


# ---------------------------------------------------------------------------
# Seeding
# ---------------------------------------------------------------------------

def needs_processing(document: Document) -> bool:
    """Not yet completed, or completed without its AI steps (AI was off or over budget)."""
    return (
        document.processing_status != ProcessingStatus.COMPLETED
        or document.ai_skipped
        or not document.has_embeddings
    )


def apply_paper_metadata(document: Document, paper: DemoPaper, folder: Optional[Folder] = None) -> None:
    """The paper's real title and citation (not the LLM's reading of it), in ``folder`` (or the root)."""
    document.title = paper.title[:255]
    document.extracted_title = paper.title[:500]
    document.author = paper.author[:500]
    document.publication_year = paper.year
    document.journal = paper.journal[:300]
    document.volume = paper.volume
    document.issue = paper.issue
    document.pages = paper.pages
    document.doi = paper.doi
    document.url = paper.url
    document.publisher = paper.publisher
    document.folder = folder
    update_fields = [
        "title", "extracted_title", "author", "publication_year", "journal", "volume", "issue",
        "pages", "doi", "url", "publisher", "folder", "updated_at",
    ]
    if paper.suggested_questions:
        document.suggested_questions = list(paper.suggested_questions)
        update_fields.append("suggested_questions")
    document.save(update_fields=update_fields)


def create_paper_document(user, paper: DemoPaper, data: bytes) -> Document:
    document = Document(
        owner=user,
        title=paper.title[:255],
        mime="application/pdf",
        size_bytes=len(data),
        processing_status=ProcessingStatus.PENDING,
    )
    document.file.save(f"{FILE_PREFIX}{paper.key}.pdf", ContentFile(data), save=False)
    document.save()
    return document


def process_now(document: Document) -> None:
    """Run the processing pipeline on ``document`` here and now (not on a worker)."""
    from library.tasks import process_document_task

    process_document_task.apply(args=(document.id,))
    document.refresh_from_db()


def seed_demo_library(
    papers_dir: Optional[Path] = None,
    *,
    reprocess: bool = False,
    log: Callable[[str], None] = logger.info,
) -> ResetReport:
    """
    Make sure the demo user has every paper in ``DEMO_PAPERS``, processed, and every article in
    ``DEMO_ARTICLES``, embedded, then reset its sample content (the report is the reset's).
    Seeded documents of papers no longer listed, and articles not listed, are deleted.
    """
    papers_dir = Path(papers_dir or settings.DEMO_PAPERS_DIR)
    user = get_or_create_demo_user()
    existing = demo_documents(user)
    wanted = {paper.key for paper in DEMO_PAPERS}
    for key, document in existing.items():
        if key not in wanted:
            log(f"Deleting {document.title!r}: {key!r} is no longer a demo paper")
            document.delete()

    for paper in DEMO_PAPERS:
        document = existing.get(paper.key)
        if document is None:
            document = create_paper_document(user, paper, fetch_pdf(paper, papers_dir, log=log))
            log(f"Added {paper.title!r}")
        if reprocess or needs_processing(document):
            log(f"Processing {paper.title!r} (AI: metadata, summary, embeddings, terms)")
            process_now(document)
    seed_demo_articles(user, reembed=reprocess, log=log)
    return reset_demo_content(user)


# ---------------------------------------------------------------------------
# Articles
# ---------------------------------------------------------------------------

_IMAGE_OR_LINK = re.compile(r"!?\[([^\]]*)\]\([^)]*\)")


def article_markdown(article: DemoArticle) -> str:
    """The article's stored Markdown (``articles/<key>.md``)."""
    path = ARTICLES_DIR / article.markdown_file
    try:
        return path.read_text(encoding="utf-8").strip() + "\n"
    except OSError as exc:
        raise DemoSeedError(f"Can't read the demo article {article.key!r} from {path}: {exc}") from exc


def markdown_to_text(markdown: str) -> str:
    """Plain text for ``WebClip.extracted_text`` (what page chat reads and embeddings are made from)."""
    blocks = []
    for block in re.split(r"\n\s*\n", markdown):
        lines = []
        for line in block.splitlines():
            line = line.strip()
            if not line or re.fullmatch(r"[-*_]{3,}", line):
                continue
            line = re.sub(r"^#{1,6}\s+", "", line)
            line = re.sub(r"^>\s?", "", line)
            line = _IMAGE_OR_LINK.sub(r"\1", line)
            line = line.replace("**", "").replace("*", "")
            lines.append(line)
        if lines:
            blocks.append("\n".join(lines))
    return "\n\n".join(blocks)


def article_fields(article: DemoArticle, markdown: str) -> dict:
    """The ``WebClip`` fields the seeded article has (all but its owner, url and folder)."""
    text = markdown_to_text(markdown)
    return {
        "title": article.title[:500],
        "author": article.author[:500],
        "domain": article.domain[:200],
        "site_name": article.site_name[:200],
        "published_date": article.published_date[:32],
        "excerpt": article.excerpt[:600],
        "summary": article.summary,
        "content_markdown": markdown,
        "extracted_text": text,
        "reading_time_minutes": WebClip.compute_reading_time(text),
        "processing_status": ProcessingStatus.COMPLETED,
    }


def embed_article(clip: WebClip, *, log: Callable[[str], None] = logger.info) -> bool:
    """Chunk and embed a seeded article (AI cost: a few chunks). False if AI or embeddings are off."""
    from library.tasks import embed_web_clip

    if not settings.ENABLE_EMBEDDINGS:
        log(f"Embeddings are off: {clip.title!r} is saved without AI search")
        return False
    try:
        count = embed_web_clip(clip)
    except llm.AIUnavailable as exc:
        log(f"AI is unavailable ({exc.reason}): {clip.title!r} is saved without AI search; run seed_demo again later")
        return False
    log(f"Embedded {clip.title!r} ({count} chunks)")
    return True


def seed_demo_articles(user, *, reembed: bool = False, log: Callable[[str], None] = logger.info) -> None:
    """
    Save every article in ``DEMO_ARTICLES`` for ``user`` and embed the ones without chunks (or
    whose text changed, or all of them with ``reembed``). The demo user's other articles go.
    """
    WebClip.objects.filter(owner=user).exclude(url__in=[a.url for a in DEMO_ARTICLES]).delete()
    existing = demo_articles(user)
    for article in DEMO_ARTICLES:
        fields = article_fields(article, article_markdown(article))
        clip = existing.get(article.key)
        changed = False
        if clip is None:
            clip = WebClip.objects.create(owner=user, url=article.url, **fields)
            log(f"Added the article {article.title!r}")
        elif clip.extracted_text != fields["extracted_text"]:
            for name, value in fields.items():
                setattr(clip, name, value)
            clip.has_embeddings = False
            clip.save()
            WebClipChunk.objects.filter(web_clip=clip).delete()  # made from the old text
            changed = True
            log(f"Updated the text of {article.title!r}")
        if reembed or changed or not clip.has_embeddings or not clip.chunks.exists():
            embed_article(clip, log=log)


def _restore_articles(user, folders: dict[tuple[str, ...], Folder], documents: dict[str, Document], report: ResetReport) -> None:
    """
    Put each seeded article back as it was seeded (a missing one is saved again, without search
    chunks until the next seed_demo) with its sample conversation. No AI calls.
    """
    existing = demo_articles(user)
    for article in DEMO_ARTICLES:
        try:
            fields = article_fields(article, article_markdown(article))
        except DemoSeedError as exc:
            report.skipped.append(str(exc))
            continue
        fields["folder"] = folders.get(article.folder)
        clip = existing.get(article.key)
        if clip is None:
            clip = WebClip.objects.create(owner=user, url=article.url, **fields)
        else:
            if clip.extracted_text != fields["extracted_text"]:
                # Its chunks were made from other text: drop them until seed_demo embeds it again.
                WebClipChunk.objects.filter(web_clip=clip).delete()
                fields["has_embeddings"] = False
            WebClip.objects.filter(pk=clip.pk).update(**fields, access_count=0)
        if not WebClipChunk.objects.filter(web_clip=clip).exists():
            report.skipped.append(f"article {article.key}: no search chunks (run seed_demo to embed it)")
        report.articles += 1
        conversation = article.conversation
        if conversation is None:
            continue
        related = []
        for item in conversation.related:
            document = documents.get(item.paper_key)
            if document is None:
                report.skipped.append(f"article {article.key}: related paper {item.paper_key!r} isn't seeded")
                continue
            related.append({
                "id": document.id,
                "title": document.title,
                "extracted_title": document.extracted_title,
                "type": "document",
                "similarity_score": 1.0,
                "best_page": item.page,
                "excerpt": item.excerpt,
            })
        AIConversation.objects.create(
            web_clip=clip,
            user=user,
            user_question=conversation.question,
            ai_response=conversation.answer,
            related_documents=related,
            ai_model=SAMPLE_MODEL,
            token_count=0,
        )
        report.conversations += 1


# ---------------------------------------------------------------------------
# Reset
# ---------------------------------------------------------------------------

def _client_id(paper: DemoPaper, index: int) -> uuid.UUID:
    return uuid.uuid5(CLIENT_ID_NAMESPACE, f"{paper.key}:{index}")


def _note_rect(match_rects: list[Rect], side: str, page_width: float) -> Rect:
    """A comment pin in the margin beside the first line of the words it points at."""
    top = match_rects[0][1] + (match_rects[0][3] - match_rects[0][1]) / 2 - NOTE_SIZE / 2
    if side == "right":
        x0 = min(max(r[2] for r in match_rects) + NOTE_GAP, page_width - NOTE_SIZE)
    else:
        x0 = max(min(r[0] for r in match_rects) - NOTE_GAP - NOTE_SIZE, 0.0)
    return [round(x0, 2), round(max(top, 0.0), 2), round(x0 + NOTE_SIZE, 2), round(max(top, 0.0) + NOTE_SIZE, 2)]


def _ring(bounds: Rect, width: float = 1.6, steps: int = 36) -> tuple[list[dict], Rect]:
    """A hand-drawn-looking ring around ``bounds``: a slightly tilted ellipse that overshoots its start."""
    x0, y0, x1, y1 = bounds
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    rx, ry = (x1 - x0) / 2 + 7, (y1 - y0) / 2 + 5
    tilt = math.radians(-4)
    points = []
    for step in range(steps + 4):
        angle = 2 * math.pi * step / steps + math.radians(200)
        wobble = 1 + 0.04 * math.sin(3 * angle) + 0.03 * step / steps
        x, y = rx * wobble * math.cos(angle), ry * wobble * math.sin(angle)
        points.append([
            round(cx + x * math.cos(tilt) - y * math.sin(tilt), 2),
            round(cy + x * math.sin(tilt) + y * math.cos(tilt), 2),
        ])
    xs, ys = [p[0] for p in points], [p[1] for p in points]
    pad = width / 2
    box = [round(min(xs) - pad, 2), round(min(ys) - pad, 2), round(max(xs) + pad, 2), round(max(ys) + pad, 2)]
    return [{"points": points, "width": width}], box


def mark_geometry(pdf: PdfText, mark: Mark) -> dict:
    """The ``Annotation`` fields that place ``mark`` on its page (raises ``PhraseNotFound``)."""
    page_index = mark.page - 1
    if mark.kind in (AnnotationKind.HIGHLIGHT, AnnotationKind.UNDERLINE, AnnotationKind.STRIKEOUT, AnnotationKind.SQUIGGLY):
        match = pdf.find(page_index, mark.phrase)
        return {"rects": match.rects, "text": mark.phrase}
    if mark.kind == AnnotationKind.NOTE:
        match = pdf.find(page_index, mark.phrase)
        return {"rects": [_note_rect(match.rects, mark.side, pdf.page_size(page_index)[0])]}
    if mark.kind == AnnotationKind.INK:
        ink, box = _ring(pdf.find(page_index, mark.phrase).bounds)
        return {"rects": [box], "ink": ink}
    if mark.kind == AnnotationKind.AREA:
        return {"rects": [pdf.span_bounds(page_index, *mark.span)]}
    if mark.kind == AnnotationKind.FREETEXT:
        pdf.page_size(page_index)  # the page must exist
        return {"rects": [list(mark.box)], "font_size": mark.font_size or 12}
    raise ValueError(f"The demo seed can't place a {mark.kind!r} annotation")


def _tags(user, names) -> list[Tag]:
    return [Tag.objects.get_or_create(user=user, name=name)[0] for name in names]


def _quote_node(annotation: Annotation, author: str) -> dict:
    x0, y0, x1, y1 = annotation.rects[0] if annotation.rects else (0, 0, 0, 0)
    for rect in annotation.rects[1:]:
        x0, y0, x1, y1 = min(x0, rect[0]), min(y0, rect[1]), max(x1, rect[2]), max(y1, rect[3])
    text_markup = annotation.kind in (AnnotationKind.HIGHLIGHT, AnnotationKind.UNDERLINE, AnnotationKind.STRIKEOUT, AnnotationKind.SQUIGGLY)
    return {
        "type": "annotationQuote",
        "attrs": {
            "annotationId": str(annotation.client_id),
            "pageIndex": annotation.page_index,
            "rect": {"x": x0, "y": y0, "width": x1 - x0, "height": y1 - y0},
            "kind": annotation.kind,
            "color": annotation.color,
            "quote": annotation.text.strip() if text_markup else "",
            "comment": annotation.comment.strip(),
            "author": author,
        },
    }


def _note_content(paper: DemoPaper, made: dict[int, Annotation], author: str) -> Optional[dict]:
    def text(value: str) -> list[dict]:
        return [{"type": "text", "text": value}]

    blocks = []
    for item in paper.note:
        kind, value = item
        if kind == "heading":
            blocks.append({"type": "heading", "attrs": {"level": 2}, "content": text(value)})
        elif kind == "paragraph":
            blocks.append({"type": "paragraph", "content": text(value)})
        elif kind == "bullets":
            blocks.append({"type": "bulletList", "content": [
                {"type": "listItem", "content": [{"type": "paragraph", "content": text(entry)}]} for entry in value
            ]})
        elif kind == "quote" and value in made:
            blocks.append(_quote_node(made[value], author))
    return {"type": "doc", "content": blocks} if blocks else None


def _verify_sources(pdf: PdfText, paper: DemoPaper, report: ResetReport) -> None:
    for number, source in enumerate(paper.conversation.sources, start=1):
        try:
            pdf.find(source.page - 1, source.text)
        except PhraseNotFound as exc:
            # The answer still shows; its citation chip goes to the page instead of the passage.
            report.skipped.append(f"{paper.key} source [{number}]: {exc}")


def _create_folders(user, items, report: ResetReport) -> dict[tuple[str, ...], Folder]:
    """Every folder ``items`` (papers and articles) are filed in (and their parents), by path."""
    folders: dict[tuple[str, ...], Folder] = {}
    for item in items:
        for depth in range(1, len(item.folder) + 1):
            path = item.folder[:depth]
            if path not in folders:
                folders[path] = Folder.objects.create(owner=user, name=path[-1], parent=folders.get(path[:-1]))
                report.folders += 1
    return folders


def _create_reading_state(user, document: Document, paper: DemoPaper, reading: Reading, report: ResetReport) -> None:
    pages = document.page_count or 0
    if pages and reading.page > pages:
        report.skipped.append(f"{paper.key} reading position: page {reading.page} of {pages}")
        return
    state = ReadingState.objects.create(user=user, document=document, page_index=reading.page - 1)
    if reading.hours_ago:
        # updated_at is auto_now, so it is set with an update rather than on create
        ReadingState.objects.filter(pk=state.pk).update(updated_at=timezone.now() - timedelta(hours=reading.hours_ago))
    report.reading_states += 1


def _clear_visitor_changes(user) -> None:
    Annotation.objects.filter(document__owner=user).delete()  # with their comment threads
    Annotation.objects.filter(user=user).delete()
    AnnotationComment.objects.filter(user=user).delete()
    for model in (Tag, ColorLabel, ReadingState, DocumentNote, AIConversation):
        model.objects.filter(user=user).delete()
    # The seeded articles stay (with their search chunks, so the reset needs no AI); any other goes.
    WebClip.objects.filter(owner=user).exclude(url__in=[a.url for a in DEMO_ARTICLES]).delete()
    ExtensionToken.objects.filter(user=user).delete()
    # Nothing may be shared with or by the demo account (every visitor would see it).
    DocumentShare.objects.filter(user=user).delete()
    FolderShare.objects.filter(user=user).delete()
    WebClipShare.objects.filter(user=user).delete()
    DocumentShare.objects.filter(document__owner=user).delete()
    FolderShare.objects.filter(folder__owner=user).delete()
    WebClipShare.objects.filter(web_clip__owner=user).delete()
    Document.objects.filter(owner=user).update(folder=None)
    WebClip.objects.filter(owner=user).update(folder=None)  # deleting a folder deletes its articles
    Folder.objects.filter(owner=user).delete()


def reset_demo_content(user=None) -> Optional[ResetReport]:
    """
    Put the demo library back to its seeded state (see the module docstring). Returns None when
    there is no demo user. A sample annotation whose words can't be found is skipped and listed.
    """
    user = user or demo_user()
    if user is None:
        return None
    report = ResetReport()
    author = f"{user.first_name} {user.last_name}".strip() or user.username
    documents = demo_documents(user)
    with transaction.atomic():
        _clear_visitor_changes(user)
        folders = _create_folders(user, [p for p in DEMO_PAPERS if p.key in documents] + list(DEMO_ARTICLES), report)
        for paper in DEMO_PAPERS:
            document = documents.get(paper.key)
            if document is None:
                continue
            report.documents += 1
            apply_paper_metadata(document, paper, folders.get(paper.folder))
            if paper.reading:
                _create_reading_state(user, document, paper, paper.reading, report)
            try:
                pdf = PdfText(_document_pdf(document))
            except Exception as exc:  # a missing or unreadable file: keep the document as it is
                report.skipped.append(f"{paper.key}: can't read its PDF ({exc})")
                continue
            with pdf:
                made = _create_marks(user, document, paper, pdf, report)
                if paper.conversation:
                    _verify_sources(pdf, paper, report)
            if paper.conversation:
                conversation = paper.conversation
                AIConversation.objects.create(
                    document=document,
                    user=user,
                    user_question=conversation.question,
                    ai_response=conversation.answer,
                    sources=[
                        {"index": number, "page": source.page, "text": source.text}
                        for number, source in enumerate(conversation.sources, start=1)
                    ],
                    ai_model=SAMPLE_MODEL,
                    token_count=0,
                )
                report.conversations += 1
            content = _note_content(paper, made, author)
            if content:
                DocumentNote.objects.create(
                    document=document, user=user, content=content, content_text=extract_tiptap_text(content),
                )
                report.notes += 1
        _restore_articles(user, folders, documents, report)
    return report


def _create_marks(user, document: Document, paper: DemoPaper, pdf: PdfText, report: ResetReport) -> dict[int, Annotation]:
    made: dict[int, Annotation] = {}
    for index, mark in enumerate(paper.marks):
        try:
            placed = mark_geometry(pdf, mark)
        except PhraseNotFound as exc:
            report.skipped.append(f"{paper.key} mark {index} ({mark.kind}, p. {mark.page}): {exc}")
            continue
        annotation = Annotation.objects.create(
            document=document,
            user=user,
            client_id=_client_id(paper, index),
            kind=mark.kind,
            page_index=mark.page - 1,
            color=mark.color,
            comment=mark.comment,
            resolved_at=timezone.now() if mark.resolved else None,
            resolved_by=user if mark.resolved else None,
            **placed,
        )
        if mark.tags:
            annotation.tags.set(_tags(user, mark.tags))
        for body in mark.replies:
            AnnotationComment.objects.create(annotation=annotation, user=user, body=body)
            report.comments += 1
        made[index] = annotation
        report.annotations += 1
    return made
