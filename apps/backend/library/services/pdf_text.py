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
from typing import BinaryIO, Sequence, Union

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


# ---------------------------------------------------------------------------
# Reference / bibliography chunk classification (zero-LLM, deterministic)
# ---------------------------------------------------------------------------

_TOC_LEADER_RE = re.compile(r"(?:\.\s*){3,}|[·…]{2,}")
_REF_HEADING_RE = re.compile(
    r"^(?:(?:\d+(?:\.\d+)*\.?|[IVXLCDM]+\.)\s+)?"
    r"(?:references|reference\s+list|bibliography|selected\s+bibliography|"
    r"works\s+cited|literature\s+cited|references\s+and\s+notes|notes\s+and\s+references)"
    r"\s*[:.]?$",
    re.IGNORECASE,
)
_REF_INLINE_PREFIX_RE = re.compile(
    r"^(?:(?:\d+(?:\.\d+)*\.?|[IVXLCDM]+\.)\s+)?"
    r"(?:references|bibliography|works\s+cited|literature\s+cited)\s+"
    r"(?=(?:\[\d{1,3}\]|\d{1,3}\.\s+[A-Z]|[A-Z][a-zA-Z'\-]+,\s+[A-Z]\.))",
    re.IGNORECASE,
)
_POST_REF_HEADING_RE = re.compile(
    r"^(?:(?:[A-Z](?:\.\d+)?\.?|\d+(?:\.\d+)*\.?|[IVXLCDM]+\.)\s+)?"
    r"(?:appendix(?:\s+[A-Z0-9]+)?|appendices|"
    r"supplementary\s+(?:material|materials|information|data|figures?|tables?|methods?|notes?|text)|"
    r"supplemental\s+(?:material|materials|information|data|methods?|text)|"
    r"supporting\s+information|online\s+appendix|"
    r"extended\s+data(?:\s+(?:figures?|tables?))?|"
    r"broader\s+impact|ethics\s+statement|reproducibility\s+statement)\b",
    re.IGNORECASE,
)
_LETTERED_APPENDIX_RE = re.compile(
    r"^[A-G](?:\.\d+)?\.?\s+[A-Z][A-Za-z0-9\-\s,:()/&]{3,65}$"
)

_REF_YEAR_RE = re.compile(r"\b(?:19|20)\d{2}[a-z]?\b")
_REF_YEAR_PAREN_DOT_RE = re.compile(r"\(\s*(?:19|20)\d{2}[a-z]?\s*\)\.")
_REF_AUTHOR_INITIAL_RE = re.compile(
    r"(?:\b[A-Z][a-zA-Z'\-]{1,22},\s*(?:[A-Z]\.\s*){1,3}|"
    r"\b(?:[A-Z]\.\s*){1,3}[A-Z][a-zA-Z'\-]{2,22})"
)
_REF_BIB_MARKER_RE = re.compile(
    r"(?i:\b(?:doi|arxiv|pp\.|vol\.|no\.|isbn|issn|eds?\.|et al\.|"
    r"proceedings of|in proc\.|journal of|transactions on|university press|"
    r"retrieved from|available at|preprint)\b|"
    r"10\.\d{4,9}/\S+|"
    r"\b\d{1,4}\(\d{1,4}\)\s*[:,]\s*\d+|"
    r"\b\d{1,4}[–-]\d{1,4}\.)"
)
_REF_NUMBERED_ENTRY_RE = re.compile(
    r"(?:\[\d{1,3}\]\s+[A-Z]|(?:^|\n)\s*\d{1,3}\.\s+[A-Z][a-zA-Z'\-]+,\s+[A-Z]\.)"
)


def is_reference_heading(line: str) -> bool:
    """True when ``line`` is a standalone References / Bibliography section heading."""
    stripped = " ".join((line or "").split()).strip()
    if not stripped or len(stripped) > 70 or _TOC_LEADER_RE.search(stripped):
        return False
    return bool(_REF_HEADING_RE.match(stripped))


def is_post_reference_heading(line: str) -> bool:
    """
    True when ``line`` opens a substantive post-bibliography section (Appendix,
    Supplementary Material, Extended Data, or lettered appendix heading like
    ``A. Experimental Details``).
    """
    stripped = " ".join((line or "").split()).strip()
    if not stripped or len(stripped) > 90 or _TOC_LEADER_RE.search(stripped):
        return False
    # Never confuse a bibliography entry mentioning "Appendix" or a paper year with a heading.
    if _REF_YEAR_RE.search(stripped) or "et al." in stripped.lower() or "doi" in stripped.lower():
        return False
    if _POST_REF_HEADING_RE.match(stripped) and not stripped.endswith((".", ",", ";")):
        return True
    # Allow short "Appendix A." / "Appendix." style titles
    if re.match(r"^(?:appendix(?:\s+[A-Z0-9]+)?|appendices)\.?$", stripped, re.IGNORECASE):
        return True
    # Lettered appendix heading ("A. Experimental Details", "B Hyperparameters")
    if _LETTERED_APPENDIX_RE.match(stripped) and not re.search(r",\s*[A-Z]\.", stripped):
        # Guard against short author/city lines: require at least 2 words after the letter prefix
        rest = stripped.split(None, 1)[1] if " " in stripped else ""
        if len(rest.split()) >= 2 and not stripped.endswith("."):
            return True
    return False


def _bib_signal_counts(text: str) -> tuple[int, int, int, int, int]:
    years = len(_REF_YEAR_RE.findall(text))
    year_parens_dot = len(_REF_YEAR_PAREN_DOT_RE.findall(text))
    author_initials = len(_REF_AUTHOR_INITIAL_RE.findall(text))
    bib_markers = len(_REF_BIB_MARKER_RE.findall(text))
    numbered_entries = len(_REF_NUMBERED_ENTRY_RE.findall(text))
    return years, year_parens_dot, author_initials, bib_markers, numbered_entries


def looks_like_reference_chunk(text: str) -> bool:
    """
    High-precision bibliography-density check for a single chunk.

    Designed to catch reference-list chunks (APA, IEEE, Frontiers, PLOS, arXiv, Nature, etc.)
    without false-positiving on Related Work prose that cites multiple papers inline.
    """
    if not text or len(text.strip()) < 60:
        return False
    years, year_parens_dot, author_initials, bib_markers, numbered_entries = _bib_signal_counts(text)
    if numbered_entries >= 3 and years >= 2:
        return True
    if years >= 3 and year_parens_dot >= 2 and author_initials >= 3:
        return True
    if years >= 3 and author_initials >= 4 and bib_markers >= 2:
        return True
    if years >= 3 and bib_markers >= 4:
        return True
    return False


def _has_any_bib_signal(text: str) -> bool:
    years, year_parens_dot, author_initials, bib_markers, numbered_entries = _bib_signal_counts(text)
    return (
        years >= 2
        or year_parens_dot >= 1
        or author_initials >= 2
        or bib_markers >= 2
        or numbered_entries >= 2
    )


def classify_reference_chunks(
    chunks: Sequence[tuple[str, int]],
    *,
    total_pages: int | None = None,
) -> list[bool]:
    """
    Classify ordered ``(chunk_text, page_number)`` pairs (0-based ``page_number``) as
    reference/bibliography chunks (``True``) or substantive body/appendix chunks (``False``).

    Combines document-level heading tracking (``References`` -> ``True``, post-reference
    ``Appendix``/``Supplementary`` -> ``False``) with a high-precision back-half density
    fallback for papers whose References heading was stripped or OCR-corrupted.
    """
    if not chunks:
        return []

    max_page = max((p for _, p in chunks), default=0)
    effective_pages = max(total_pages or 0, max_page + 1)

    flags: list[bool] = []
    in_references = False
    prose_streak = 0

    for text, page_num in chunks:
        paragraphs = [p.strip() for p in re.split(r"\n\s*\n+", text or "") if p.strip()]
        if not paragraphs:
            flags.append(in_references)
            continue

        # Never trigger a References heading on page 1 of a multi-page doc (TOC guard).
        # On long docs (>= 6 pages), require either >= 25% into the paper or reference-like tail.
        allow_heading_start = effective_pages == 1 or page_num >= 1
        early_page = effective_pages >= 6 and page_num < max(1, int(effective_pages * 0.25))

        ref_start_idx: int | None = None
        post_ref_idx: int | None = None

        for idx, para in enumerate(paragraphs):
            lines = [ln.strip() for ln in para.splitlines() if ln.strip()]
            first_line = lines[0] if lines else para
            if (
                not in_references
                and ref_start_idx is None
                and allow_heading_start
                and (is_reference_heading(para) or is_reference_heading(first_line) or bool(_REF_INLINE_PREFIX_RE.match(para)))
            ):
                tail = "\n\n".join(paragraphs[idx:])
                if not early_page or looks_like_reference_chunk(tail):
                    ref_start_idx = idx
            elif (in_references or ref_start_idx is not None) and (
                is_post_reference_heading(para) or is_post_reference_heading(first_line)
            ):
                if ref_start_idx is None or idx > ref_start_idx:
                    post_ref_idx = idx

        if ref_start_idx is not None and post_ref_idx is None:
            before_chars = sum(len(p) for p in paragraphs[:ref_start_idx])
            after_chars = sum(len(p) for p in paragraphs[ref_start_idx + 1:])
            # If substantial body prose precedes the heading in this chunk, keep this chunk as body
            # and flip subsequent chunks to reference.
            chunk_is_ref = not (before_chars >= 180 and before_chars >= after_chars)
            in_references = True
            prose_streak = 0
            flags.append(chunk_is_ref)
            continue

        if post_ref_idx is not None:
            before_chars = sum(len(p) for p in paragraphs[:post_ref_idx])
            after_chars = sum(len(p) for p in paragraphs[post_ref_idx + 1:])
            in_references = False
            prose_streak = 0
            # Keep the boundary chunk as body if the appendix dominates it, else reference.
            chunk_is_ref = ref_start_idx is None and before_chars >= 200 and before_chars > after_chars
            flags.append(chunk_is_ref)
            continue

        if in_references:
            if _has_any_bib_signal(text):
                prose_streak = 0
                flags.append(True)
            else:
                prose_streak += 1
                if prose_streak >= 2 and len(text.strip()) >= 200:
                    in_references = False
                    flags.append(False)
                else:
                    flags.append(True)
            continue

        # Not yet in references: high-precision density fallback for back-half pages.
        in_back_half = effective_pages == 1 or page_num >= int(effective_pages * 0.4)
        if in_back_half and looks_like_reference_chunk(text):
            flags.append(True)
        else:
            flags.append(False)

    return flags
