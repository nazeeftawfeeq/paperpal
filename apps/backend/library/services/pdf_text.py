"""
PDF text extraction and cleanup shared by document ingestion, ``manage.py reembed``,
and ``library/eval/runner.py`` (specs/chunking-and-search.md Phase 2).

Uses ``pypdfium2`` (the same PDFium engine as the EmbedPDF web viewer) as the primary
extractor so backend chunks and viewer passage searches agree on reading order and
word spelling, with a clean ``pypdf`` fallback for malformed PDFs.
"""

from __future__ import annotations

import io
import logging
import math
import re
import statistics
from collections import Counter
from pathlib import Path
from typing import BinaryIO, Union

import pypdf
import pypdfium2 as pdfium

logger = logging.getLogger(__name__)

PdfSource = Union[bytes, bytearray, str, Path, BinaryIO]

# Common Latin typographic ligatures emitted by PDF font tables.
_LIGATURES = str.maketrans({
    "ﬀ": "ff",
    "ﬁ": "fi",
    "ﬂ": "fl",
    "ﬃ": "ffi",
    "ﬄ": "ffl",
    "ﬅ": "st",
    "ﬆ": "st",
    "\u00a0": " ",
})

# Strip invisible control artifacts that break tokenisation / PDFium search.
_STRIP_CHARS = re.compile(r"[\x00\ufeff\u200b]")

# Compound prefixes that almost always keep their hyphen when broken across lines
# (e.g. "self-\nattention" -> "self-attention", whereas "per-\nformance" -> "performance").
_KEEP_HYPHEN_PREFIXES = frozenset({
    "self", "non", "cross", "multi", "anti", "pseudo", "well", "high", "low",
    "real", "long", "short", "fine", "open", "full", "half", "two", "three",
    "zero", "few", "state", "end", "co", "sub", "quasi", "semi", "post",
})

# PDFium line-end soft hyphens (\x02, \ufffe, \u00ad), optionally followed by a newline.
_SOFT_HYPHEN_RE = re.compile(r"([A-Za-z]{2,})[\x02\ufffe\u00ad](?:[ \t]*\n[ \t]*)?([A-Za-z][A-Za-z0-9]*)")
# Explicit ASCII hyphen at end of line followed by a continuation word/number on the next line.
_LINE_HYPHEN_RE = re.compile(r"([A-Za-z]{2,})-[ \t]*\n[ \t]*([A-Za-z0-9]+)")
_STRAY_SOFT_HYPHENS = re.compile(r"[\x02\ufffe\u00ad]")

# Running header/footer normalization: digits become "#" so "Page 4 — Journal" == "Page 5 — Journal".
_DIGITS_RE = re.compile(r"\d+")
_BARE_PAGE_NUM_RE = re.compile(r"^(?:[-–—]\s*)?\d{1,4}(?:\s*[-–—])?$")
_HEADER_MAX_CHARS = 90

# Paragraph-break heuristics when unwrapping wrapped PDF lines.
_BULLET_RE = re.compile(r"^(?:[•◦▪▫–—\-\*]|\(?\d{1,2}[.)]|[a-zA-Z][.)])\s+")
_SECTION_HEADING_RE = re.compile(
    r"^(?:\d+(?:\.\d+)*\.?\s+[A-Z]|[IVXLCDM]+\.\s+[A-Z]|(?:ABSTRACT|INTRODUCTION|BACKGROUND|"
    r"METHODS|METHODOLOGY|RESULTS|DISCUSSION|CONCLUSION|CONCLUSIONS|REFERENCES|"
    r"ACKNOWLEDGMENTS|ACKNOWLEDGEMENTS|APPENDIX)\b)"
)
_SENTENCE_END_RE = re.compile(r'[.!?]["\'\u201d\u2019)\]]*(?:\[\d+(?:\s*[,–-]\s*\d+)*\])?$')
_MULTI_SPACE_RE = re.compile(r"[ \t]{2,}")


def _dehyphenate_match(match: re.Match[str]) -> str:
    left, right = match.group(1), match.group(2)
    if left.lower() in _KEEP_HYPHEN_PREFIXES or right[0].isupper() or right[0].isdigit():
        return f"{left}-{right}"
    return f"{left}{right}"


def _normalize_page_unicode(text: str) -> str:
    if not text:
        return ""
    text = _STRIP_CHARS.sub("", text)
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = text.translate(_LIGATURES)
    text = _SOFT_HYPHEN_RE.sub(_dehyphenate_match, text)
    text = _LINE_HYPHEN_RE.sub(_dehyphenate_match, text)
    text = _STRAY_SOFT_HYPHENS.sub("", text)
    return text


def _header_template(line: str) -> str:
    collapsed = " ".join(line.split()).lower()
    return _DIGITS_RE.sub("#", collapsed)


def _strip_running_headers_and_footers(pages: list[str]) -> list[str]:
    """
    Conservatively strip repeating running headers/footers and bare page numbers when a
    document has at least 4 pages. Inspects only the first 2 and last 2 non-empty lines.
    """
    if len(pages) < 4:
        return pages

    threshold = math.ceil(len(pages) * 0.5)
    top_counts: Counter[str] = Counter()
    bottom_counts: Counter[str] = Counter()
    page_lines: list[list[str]] = [p.split("\n") for p in pages]
    page_nonempty_idx: list[list[int]] = []

    for lines in page_lines:
        nonempty = [idx for idx, ln in enumerate(lines) if ln.strip()]
        page_nonempty_idx.append(nonempty)
        if len(nonempty) < 3:
            continue
        top_slice = nonempty[:2] if len(nonempty) >= 5 else nonempty[:1]
        bottom_slice = nonempty[-2:] if len(nonempty) >= 5 else nonempty[-1:]

        seen_top: set[str] = set()
        for idx in top_slice:
            stripped = lines[idx].strip()
            if len(stripped) <= _HEADER_MAX_CHARS:
                seen_top.add(_header_template(stripped))
        top_counts.update(seen_top)

        seen_bottom: set[str] = set()
        for idx in bottom_slice:
            stripped = lines[idx].strip()
            if len(stripped) <= _HEADER_MAX_CHARS:
                seen_bottom.add(_header_template(stripped))
        bottom_counts.update(seen_bottom)

    repeating_top = {tpl for tpl, count in top_counts.items() if count >= threshold}
    repeating_bottom = {tpl for tpl, count in bottom_counts.items() if count >= threshold}

    cleaned_pages: list[str] = []
    for lines, nonempty in zip(page_lines, page_nonempty_idx):
        if len(nonempty) < 3:
            cleaned_pages.append("\n".join(lines))
            continue

        drop: set[int] = set()
        first_idx = nonempty[0]
        last_idx = nonempty[-1]
        if _BARE_PAGE_NUM_RE.match(lines[first_idx].strip()):
            drop.add(first_idx)
        if _BARE_PAGE_NUM_RE.match(lines[last_idx].strip()):
            drop.add(last_idx)

        top_slice = nonempty[:2] if len(nonempty) >= 5 else nonempty[:1]
        bottom_slice = nonempty[-2:] if len(nonempty) >= 5 else nonempty[-1:]
        for idx in top_slice:
            stripped = lines[idx].strip()
            if len(stripped) <= _HEADER_MAX_CHARS and _header_template(stripped) in repeating_top:
                drop.add(idx)

        for idx in bottom_slice:
            stripped = lines[idx].strip()
            if len(stripped) <= _HEADER_MAX_CHARS and _header_template(stripped) in repeating_bottom:
                drop.add(idx)

        # Safety guard: never strip every line off a page.
        if drop and len(drop) < len(nonempty):
            kept = [ln for idx, ln in enumerate(lines) if idx not in drop]
            cleaned_pages.append("\n".join(kept))
        else:
            cleaned_pages.append("\n".join(lines))

    return cleaned_pages


def _looks_like_heading(line: str, next_line: str | None) -> bool:
    stripped = line.strip()
    if not stripped or len(stripped) > 85:
        return False
    if stripped.endswith((",", ";", ":")):
        return False
    if _SECTION_HEADING_RE.match(stripped) and not stripped.endswith("."):
        return True
    # Standalone short all-caps heading (e.g. "RELATED WORK"), at least 3 alpha chars
    alpha = [c for c in stripped if c.isalpha()]
    if len(alpha) >= 3 and all(c.isupper() for c in alpha) and len(stripped) <= 60:
        return True
    # Short title-like heading without terminal period followed by a sentence starting uppercase
    if (
        next_line
        and len(stripped) <= 60
        and len(stripped.split()) <= 8
        and stripped[0].isupper()
        and not _SENTENCE_END_RE.search(stripped)
        and next_line.strip()[:1].isupper()
        and len(next_line.strip()) > len(stripped)
    ):
        # Require at least half the words to look capitalized or numeric to avoid short wrapped fragments
        words = stripped.split()
        cap_words = sum(1 for w in words if w[0].isupper() or w[0].isdigit())
        if cap_words >= max(2, math.ceil(len(words) * 0.6)):
            return True
    return False


def _unwrap_page_paragraphs(text: str) -> str:
    """
    Preserve genuine paragraph breaks (blank lines, headings, bullets, short sentence-ending
    lines) as ``\\n\\n``, while joining wrapped lines within a paragraph into single spaces.
    """
    if not text or not text.strip():
        return ""

    raw_lines = [_MULTI_SPACE_RE.sub(" ", ln.strip()) for ln in text.split("\n")]
    nonempty_lengths = [len(ln) for ln in raw_lines if ln]
    if not nonempty_lengths:
        return ""

    median_len = statistics.median(nonempty_lengths) if len(nonempty_lengths) >= 4 else 0.0
    short_para_end_cutoff = median_len * 0.72 if median_len >= 45 else 0.0

    paragraphs: list[str] = []
    current: list[str] = []

    def flush():
        if current:
            paragraphs.append(" ".join(current))
            current.clear()

    total_lines = len(raw_lines)
    for idx, line in enumerate(raw_lines):
        if not line:
            flush()
            continue

        next_line = None
        for lookahead in range(idx + 1, total_lines):
            if raw_lines[lookahead]:
                next_line = raw_lines[lookahead]
                break

        if _looks_like_heading(line, next_line):
            flush()
            paragraphs.append(line)
            continue

        if _BULLET_RE.match(line):
            flush()
            current.append(line)
            continue

        current.append(line)

        # Short line ending in sentence punctuation strongly signals a paragraph boundary in PDFs.
        if (
            short_para_end_cutoff > 0
            and len(line) < short_para_end_cutoff
            and _SENTENCE_END_RE.search(line)
        ):
            flush()

    flush()
    return "\n\n".join(paragraphs)


def clean_page_texts(raw_pages: list[str]) -> list[str]:
    """
    Clean raw per-page PDF text: normalize ligatures/Unicode, rejoin broken line-end hyphens,
    conservatively remove repeating running headers/footers and bare page numbers, and unwrap
    wrapped lines while keeping paragraph boundaries.
    """
    if not raw_pages:
        return []
    normalized = [_normalize_page_unicode(page or "") for page in raw_pages]
    stripped = _strip_running_headers_and_footers(normalized)
    return [_unwrap_page_paragraphs(page) for page in stripped]


def _read_pdf_bytes(source: PdfSource) -> bytes:
    if isinstance(source, (bytes, bytearray)):
        return bytes(source)
    if isinstance(source, (str, Path)):
        return Path(source).read_bytes()
    data = source.read()
    return bytes(data) if isinstance(data, bytearray) else data


def _extract_with_pypdfium2(raw_bytes: bytes) -> tuple[int, list[str]]:
    pdf = pdfium.PdfDocument(raw_bytes)
    try:
        page_count = len(pdf)
        raw_pages: list[str] = []
        for i in range(page_count):
            page = pdf[i]
            try:
                textpage = page.get_textpage()
                try:
                    raw_pages.append(textpage.get_text_range() or "")
                finally:
                    textpage.close()
            finally:
                page.close()
        return page_count, raw_pages
    finally:
        pdf.close()


def _extract_with_pypdf(raw_bytes: bytes) -> tuple[int, list[str]]:
    reader = pypdf.PdfReader(io.BytesIO(raw_bytes))
    page_count = len(reader.pages)
    raw_pages = [page.extract_text() or "" for page in reader.pages]
    return page_count, raw_pages


def extract_pdf_pages(source: PdfSource) -> tuple[str, int, list[str]]:
    """
    Extract cleaned per-page text and page count from a PDF using ``pypdfium2`` with a
    ``pypdf`` fallback.

    Returns:
        ``(full_text, page_count, cleaned_page_texts)``
    """
    raw_bytes = _read_pdf_bytes(source)
    if not raw_bytes:
        return "", 0, []

    page_count = 0
    raw_pages: list[str] = []
    used_fallback = False

    try:
        page_count, raw_pages = _extract_with_pypdfium2(raw_bytes)
    except Exception as exc:
        logger.warning("pypdfium2 extraction failed (%s); falling back to pypdf", exc)
        used_fallback = True
        page_count, raw_pages = _extract_with_pypdf(raw_bytes)

    # If pypdfium2 returned zero text on a non-empty PDF, check whether pypdf can read it.
    if not used_fallback and page_count > 0 and not any(p.strip() for p in raw_pages):
        try:
            fb_count, fb_pages = _extract_with_pypdf(raw_bytes)
            if any(p.strip() for p in fb_pages):
                logger.info("pypdfium2 returned empty text; using pypdf fallback text")
                page_count, raw_pages = fb_count, fb_pages
        except Exception:
            pass

    cleaned_pages = clean_page_texts(raw_pages)
    full_text = "\n\n".join(cleaned_pages)
    return full_text, page_count, cleaned_pages
