"""
Retrieval-augmented answering, shared by the two chat endpoints:

- document Q&A (``AIConversationViewSet.ask_ai``): retrieve chunks of one document,
  number them as sources ``[1]``…``[n]``, then answer in Markdown citing them inline as
  ``[n]``, with the user's own history, the document's terms and an optional quoted passage;
- page chat (``chat_with_content``, browser extension): answer from the posted page
  text, plus the closest documents from the user's library.

Flow: ``retrieve_chunks()`` -> ``build_document_messages()`` / ``build_page_messages()``
-> ``answer()``. All AI calls go through ``library.services.llm``.
"""

from __future__ import annotations

import functools
import logging
import operator
import re
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any, Iterable, Optional, Sequence

from django.contrib.postgres.search import SearchQuery, SearchRank
from django.db import DEFAULT_DB_ALIAS, connections, transaction
from django.db.models import Case, Exists, F, IntegerField, OuterRef, Q, QuerySet, Value, When, Window
from django.db.models.functions import RowNumber
from pgvector.django import CosineDistance

from ..models import DocumentChunk, DocumentShare, WebClipChunk, WebClipShare
from . import llm

logger = logging.getLogger(__name__)

# How much of the posted page text goes into the page-chat prompt (for unsaved/unembedded pages).
PAGE_CONTEXT_CHARS = 14_000
# Length of the library excerpts shown in page chat (prompt and API response).
EXCERPT_CHARS = 240
# Length of matching chunk snippets returned by library semantic_search.
SEARCH_EXCERPT_CHARS = 320
# Length of a source's excerpt as ask_ai returns and stores it (the prompt gets the whole chunk).
SOURCE_EXCERPT_CHARS = 650
# Inline citations in an answer: [1], [2, 3], [1-3]. Stripped from the history the model sees,
# because they point at the sources of an earlier question, not the current ones.
CITATION_MARK = re.compile(r"[ \t]?\[\d+(?:\s*[,–-]\s*\d+)*\]")


@dataclass(frozen=True)
class RetrievedChunk:
    document_id: int
    document_title: str
    document_extracted_title: str
    page_number: int  # 1-based
    text: str
    similarity: float  # 1 - cosine distance


@dataclass(frozen=True)
class RetrievedClipChunk:
    chunk_id: int
    chunk_index: int
    text: str
    similarity: float  # 1 - cosine distance


# ---------------------------------------------------------------------------
# Retrieval
# ---------------------------------------------------------------------------

def document_chunks(document, *, include_references: bool = True) -> QuerySet:
    """Chunks of a single document (the caller has already checked access)."""
    qs = DocumentChunk.objects.filter(document_id=document.id)
    if not include_references:
        qs = qs.filter(is_reference=False)
    return qs


# Lightweight intent check for single-document Q&A: when the reader explicitly asks
# about citations/references (e.g. "What is [14]?", "Who did they cite for X?"), include
# reference-section chunks; otherwise keep them out of normal topical answers.
_REFERENCE_INTENT_RE = re.compile(
    r"(?i:\b(?:references?|bibliography|works\s+cited|citations?|cit(?:e|ed|es|ing)|"
    r"et\s+al\.?|ref\.?\s*\d+)\b|\[\d{1,3}(?:\s*[,–-]\s*\d{1,3})*\])"
)


def query_asks_about_references(query: str, quote: str = "") -> bool:
    """True when a reader's question explicitly asks about references, citations, or ``[n]`` entries."""
    combined = f"{query or ''} {quote or ''}".strip()
    return bool(combined and _REFERENCE_INTENT_RE.search(combined))


def web_clip_chunks(web_clip) -> QuerySet:
    """Chunks of a single web clip (the caller has already checked access)."""
    return WebClipChunk.objects.filter(web_clip_id=web_clip.id)


# Only columns needed to construct a RetrievedChunk (avoids loading Document.full_text / embedding).
_CHUNK_ONLY_FIELDS = (
    "id",
    "document_id",
    "page_number",
    "chunk_index",
    "text",
    "document__id",
    "document__title",
    "document__extracted_title",
)

# Only columns needed to construct a RetrievedClipChunk (avoids loading embedding / search_vector).
_CLIP_CHUNK_ONLY_FIELDS = (
    "id",
    "web_clip_id",
    "chunk_index",
    "text",
)


def page_chunks(document, page_number: int, *, limit: int = 8) -> list[RetrievedChunk]:
    """
    Chunks from one 1-based ``page_number`` of ``document``, in reading order.

    Used by "Summarise this page" so the prompt gets the actual text of that page rather than
    relying on vector similarity for a generic prompt like "Summarise page 4."
    """
    if page_number < 1:
        return []
    rows = (
        DocumentChunk.objects.filter(document_id=document.id, page_number=page_number - 1)
        .order_by("chunk_index")
        .select_related("document")
        .only(*_CHUNK_ONLY_FIELDS)[:limit]
    )
    return [
        RetrievedChunk(
            document_id=row.document_id,
            document_title=row.document.title,
            document_extracted_title=row.document.extracted_title,
            page_number=row.page_number + 1,
            text=row.text,
            similarity=1.0,
        )
        for row in rows
    ]


def prioritize_terms(terms: Sequence[str], *texts: str, limit: int = 30) -> list[str]:
    """
    Return up to ``limit`` terms, putting any term that appears in ``texts`` first.

    Ensures a technical term the reader selected (e.g. for "Define") is always kept in the
    prompt's terminology list even when a paper has more than ``limit`` extracted terms.
    """
    if not terms or limit <= 0:
        return []
    haystack = " ".join(t for t in texts if t).lower()
    if not haystack:
        return list(terms[:limit])
    matched: list[str] = []
    rest: list[str] = []
    for term in terms:
        if term.lower() in haystack:
            matched.append(term)
        else:
            rest.append(term)
    return (matched + rest)[:limit]


def library_chunks(user, *, include_references: bool = False) -> QuerySet:
    """
    Embedded chunks of every document the user owns or that is shared with them directly.

    Excludes ``is_reference=True`` bibliography chunks by default so cross-library related
    papers and semantic library search surface substantive body/appendix passages.
    """
    shared = DocumentShare.objects.filter(user=user, document_id=OuterRef("document_id"))
    qs = DocumentChunk.objects.filter(
        Q(document__owner=user) | Exists(shared),
        document__has_embeddings=True,
    )
    if not include_references:
        qs = qs.filter(is_reference=False)
    return qs


def library_web_clip_chunks(user) -> QuerySet:
    """Embedded chunks of every article (web clip) the user owns or that is shared with them directly."""
    shared = WebClipShare.objects.filter(user=user, web_clip_id=OuterRef("web_clip_id"))
    return WebClipChunk.objects.filter(
        Q(web_clip__owner=user) | Exists(shared),
        web_clip__has_embeddings=True,
    )


# Standard Reciprocal Rank Fusion constant (Cormack et al.).
RRF_K = 60
# Weight for lexical FTS relative to dense vector search (1.0) in single-doc RRF fusion.
# Empirically calibrated on eval_set.json: dense Qwen3-8B outperforms single-doc OR-FTS
# (MRR@10 0.76 vs 0.55), so weighting FTS at 0.5 rescues exact-term/acronym hits without
# letting common query words displace top dense matches.
RRF_LEX_WEIGHT = 0.5
# Weights for library-wide hybrid search (across multiple papers, FTS is much more discriminative).
RRF_LIBRARY_LEX_WEIGHT = 0.65
RRF_META_WEIGHT = 0.35
# At most this many exact/regex quote-matching chunks are pinned ahead of RRF results.
MAX_QUOTE_ANCHORS = 2
# Boilerplate prompt/question words skipped when building the lexical FTS query.
_LEXICAL_STOPWORDS = frozenset({
    "define", "explain", "summarise", "summarize", "describe", "meaning", "mean", "means",
    "paper", "document", "passage", "section", "page", "article", "study", "work", "used",
    "what", "where", "when", "which", "who", "why", "how", "does", "did", "can", "could",
    "would", "should", "this", "that", "these", "those", "their", "there", "they", "them",
    "from", "with", "about", "into", "onto", "over", "under", "between", "within", "have",
    "has", "had", "been", "being", "were", "are", "was", "not", "but", "and", "for", "the",
    "also", "only", "such", "than", "then", "more", "most", "some", "any", "all",
})


def _row_to_chunk(row, *, similarity: Optional[float] = None) -> RetrievedChunk:
    dist = getattr(row, "distance", None)
    sim = similarity if similarity is not None else (float(1 - dist) if dist is not None else 0.0)
    return RetrievedChunk(
        document_id=row.document_id,
        document_title=row.document.title,
        document_extracted_title=row.document.extracted_title,
        page_number=row.page_number + 1,
        text=row.text,
        similarity=sim,
    )


def _row_to_clip_chunk(row, *, similarity: Optional[float] = None) -> RetrievedClipChunk:
    dist = getattr(row, "distance", None)
    sim = similarity if similarity is not None else (float(1 - dist) if dist is not None else 0.0)
    return RetrievedClipChunk(
        chunk_id=row.id,
        chunk_index=row.chunk_index,
        text=row.text,
        similarity=sim,
    )


def _quote_regex(quote: str) -> Optional[str]:
    """
    Build a PostgreSQL POSIX case-insensitive regex matching ``quote`` across whitespace,
    line breaks and hyphens (e.g. ``ad hoc`` matches ``ad hoc``, ``ad-hoc``, ``ad\\nhoc``).
    Uses up to the first 12 alphanumeric words; returns None if too short to anchor safely.
    """
    words = re.findall(r"[A-Za-z0-9]+", quote)[:12]
    if not words:
        return None
    if len(words) == 1 and len(words[0]) < 2:
        return None
    body = r"[\s\-–—]+".join(re.escape(w) for w in words)
    # Use Postgres word boundaries (\y) on short selections so "ad hoc" won't match inside other words.
    return rf"\y{body}\y" if len(words) <= 4 else body


def _lexical_search_query(query: str, quote: str) -> Optional[SearchQuery]:
    """
    Build an OR-combined PostgreSQL SearchQuery from meaningful terms in ``quote`` and ``query``,
    plus a phrase match for short quotes so exact phrases rank highest.
    """
    parts: list[SearchQuery] = []
    quote_words = re.findall(r"[A-Za-z0-9]+", quote)
    if 1 <= len(quote_words) <= 12:
        phrase = " ".join(quote_words)
        if len(phrase) >= 2:
            parts.append(SearchQuery(phrase, search_type="phrase", config="english"))

    seen: set[str] = set()
    for text in (quote, query):
        for token in re.findall(r"[A-Za-z0-9][A-Za-z0-9\-']*", text):
            low = token.lower().strip("-'")
            if len(low) < 2 or low in _LEXICAL_STOPWORDS or low in seen:
                continue
            seen.add(low)
            parts.append(SearchQuery(token, config="english"))
            if len(seen) >= 12:
                break
        if len(seen) >= 12:
            break

    if not parts:
        return None
    return functools.reduce(operator.or_, parts)


# pgvector 0.8 added iterative index scans (``hnsw.iterative_scan``).
ITERATIVE_SCAN_MIN_VERSION = (0, 8, 0)


def _version(text: str) -> tuple[int, ...]:
    return tuple(int(part) for part in re.findall(r"\d+", text or "")[:3])


@functools.lru_cache(maxsize=None)
def _iterative_scan_supported(using: str) -> bool:
    with connections[using].cursor() as cursor:
        cursor.execute("SELECT extversion FROM pg_extension WHERE extname = 'vector'")
        row = cursor.fetchone()
    supported = bool(row) and _version(row[0]) >= ITERATIVE_SCAN_MIN_VERSION
    if not supported:
        logger.warning(
            "pgvector %s has no iterative HNSW scans; filtered vector searches may return fewer rows",
            row[0] if row else "(not installed)",
        )
    return supported


@contextmanager
def vector_search(using: str = DEFAULT_DB_ALIAS):
    """
    Run the vector searches inside this block with HNSW iterative scans (``strict_order``).

    The chunk tables have one HNSW index over every user's chunks, and searches here are
    filtered (one document, or the documents a user can see). An HNSW scan returns only its
    ``hnsw.ef_search`` (40) nearest rows before the filter, so without this a user with a few
    documents in a big table could get fewer results than asked for, or none. With it the
    scan keeps going until the query has its ``LIMIT`` rows, in exact distance order.
    ``SET LOCAL`` lasts for this transaction only, which also suits connection poolers.
    Evaluate the querysets inside the block.
    """
    with transaction.atomic(using=using):
        if _iterative_scan_supported(using):
            with connections[using].cursor() as cursor:
                cursor.execute("SET LOCAL hnsw.iterative_scan = strict_order")
        yield


@vector_search()
def retrieve_chunks(query_embedding: Sequence[float], chunks: QuerySet, *, limit: int = 5) -> list[RetrievedChunk]:
    """The ``limit`` chunks from ``chunks`` closest to ``query_embedding``, best first."""
    rows = (
        chunks.annotate(distance=CosineDistance("embedding", query_embedding))
        .order_by("distance")
        .select_related("document")
        .only(*_CHUNK_ONLY_FIELDS)[:limit]
    )
    return [_row_to_chunk(row) for row in rows]


@vector_search()
def retrieve_related_documents(
    query_embedding: Sequence[float],
    chunks: QuerySet,
    *,
    limit: int = 5,
    min_similarity: Optional[float] = None,
    exclude_document_id: Optional[int] = None,
    include_references: bool = False,
) -> list[RetrievedChunk]:
    """
    Best single chunk per distinct document across ``chunks``, ordered by cosine similarity.

    Uses a SQL ``RowNumber()`` window partitioned by ``document_id`` so a single long paper
    can never crowd out other relevant papers, excludes bibliography chunks by default
    (``is_reference=False``), optionally excludes ``exclude_document_id`` (e.g. the paper
    currently open in ``ask_ai``), and drops papers below ``min_similarity`` (default
    ``settings.SEMANTIC_MIN_SIMILARITY``).
    """
    from django.conf import settings

    floor = float(settings.SEMANTIC_MIN_SIMILARITY if min_similarity is None else min_similarity)
    if not include_references and chunks.model is DocumentChunk:
        chunks = chunks.filter(is_reference=False)
    if exclude_document_id is not None:
        chunks = chunks.exclude(document_id=exclude_document_id)
    rows = (
        chunks.annotate(
            distance=CosineDistance("embedding", query_embedding),
            doc_rank=Window(
                expression=RowNumber(),
                partition_by=[F("document_id")],
                order_by=F("distance").asc(),
            ),
        )
        .filter(doc_rank=1)
        .order_by("distance")
        .select_related("document")
        .only(*_CHUNK_ONLY_FIELDS)[:limit]
    )
    return [
        chunk
        for row in rows
        if (chunk := _row_to_chunk(row)).similarity >= floor
    ]


@vector_search()
def hybrid_retrieve_chunks(
    query_embedding: Sequence[float],
    chunks: QuerySet,
    *,
    query: str = "",
    quote: str = "",
    quote_page: Optional[int] = None,
    limit: int = 5,
) -> list[RetrievedChunk]:
    """
    Hybrid single-document retrieval combining:
    1. Exact/hyphen-flexible regex anchors for ``quote`` (preferring ``quote_page`` when known,
       falling back to the closest chunk on ``quote_page`` if OCR/extraction differs);
    2. Dense semantic search (pgvector cosine distance);
    3. Lexical PostgreSQL full-text search (``SearchVector`` / ``SearchRank``);
    fused with Reciprocal Rank Fusion (RRF).

    Fixes the pure-vector blind spot where short quoted terms (e.g. "ad hoc", acronyms) get
    washed out inside 500-token chunk embeddings.
    """
    candidate_limit = max(limit * 3, 15)
    by_id: dict[int, RetrievedChunk] = {}

    # 1. Dense semantic candidates
    dense_rows = list(
        chunks.annotate(distance=CosineDistance("embedding", query_embedding))
        .order_by("distance")
        .select_related("document")
        .only(*_CHUNK_ONLY_FIELDS)[:candidate_limit]
    )
    if not dense_rows:
        return []
    dense_rank: dict[int, int] = {}
    for rank, row in enumerate(dense_rows, start=1):
        dense_rank[row.id] = rank
        by_id[row.id] = _row_to_chunk(row)

    # 2. Lexical FTS candidates (GIN-indexed stored english tsvector)
    lex_rank: dict[int, int] = {}
    sq = _lexical_search_query(query, quote)
    if sq is not None:
        lex_rows = list(
            chunks.filter(search_vector=sq)
            .annotate(
                rank=SearchRank(F("search_vector"), sq),
                distance=CosineDistance("embedding", query_embedding),
            )
            .order_by("-rank", "distance")
            .select_related("document")
            .only(*_CHUNK_ONLY_FIELDS)[:candidate_limit]
        )
        for rank, row in enumerate(lex_rows, start=1):
            lex_rank[row.id] = rank
            if row.id not in by_id:
                by_id[row.id] = _row_to_chunk(row)

    # 3. Quote anchor candidates (direct substring/hyphen match, preferring the selected page)
    anchor_ids: list[int] = []
    if quote.strip():
        pattern = _quote_regex(quote)
        if pattern:
            anchor_qs = chunks.filter(text__iregex=pattern).annotate(
                distance=CosineDistance("embedding", query_embedding),
            )
            if quote_page is not None and quote_page >= 1:
                anchor_qs = anchor_qs.annotate(
                    on_quote_page=Case(
                        When(page_number=quote_page - 1, then=Value(0)),
                        default=Value(1),
                        output_field=IntegerField(),
                    )
                ).order_by("on_quote_page", "distance")
            else:
                anchor_qs = anchor_qs.order_by("distance")
            for row in anchor_qs.select_related("document").only(*_CHUNK_ONLY_FIELDS)[:MAX_QUOTE_ANCHORS]:
                anchor_ids.append(row.id)
                if row.id not in by_id:
                    by_id[row.id] = _row_to_chunk(row)

        # Fallback if the quote text wasn't matched verbatim (e.g. OCR noise): include the best
        # chunk from the page where the reader selected the passage.
        if not anchor_ids and quote_page is not None and quote_page >= 1:
            page_row = (
                chunks.filter(page_number=quote_page - 1)
                .annotate(distance=CosineDistance("embedding", query_embedding))
                .order_by("distance")
                .select_related("document")
                .only(*_CHUNK_ONLY_FIELDS)
                .first()
            )
            if page_row is not None:
                anchor_ids.append(page_row.id)
                if page_row.id not in by_id:
                    by_id[page_row.id] = _row_to_chunk(page_row)

    # 4. Fuse remaining candidates with Reciprocal Rank Fusion
    def rrf_score(cid: int) -> tuple[float, int, int]:
        score = 0.0
        if cid in dense_rank:
            score += 1.0 / (RRF_K + dense_rank[cid])
        if cid in lex_rank:
            score += RRF_LEX_WEIGHT / (RRF_K + lex_rank[cid])
        # Higher score first; tie-break by better dense rank, then lexical rank.
        return (score, -(dense_rank.get(cid, 10**6)), -(lex_rank.get(cid, 10**6)))

    selected_ids: list[int] = list(anchor_ids[:limit])
    seen = set(selected_ids)
    remaining = [cid for cid in by_id if cid not in seen]
    remaining.sort(key=rrf_score, reverse=True)
    for cid in remaining:
        if len(selected_ids) >= limit:
            break
        selected_ids.append(cid)

    return [by_id[cid] for cid in selected_ids]


@vector_search()
def hybrid_retrieve_web_clip_chunks(
    query_embedding: Sequence[float],
    chunks: QuerySet,
    *,
    query: str = "",
    quote: str = "",
    limit: int = 6,
) -> list[RetrievedClipChunk]:
    """
    Hybrid single-article retrieval over ``WebClipChunk`` combining:
    1. Exact/hyphen-flexible regex anchors for ``quote``;
    2. Dense semantic search (pgvector cosine distance);
    3. Lexical PostgreSQL full-text search on the stored GIN-indexed ``search_vector``;
    fused with Reciprocal Rank Fusion (RRF).
    """
    candidate_limit = max(limit * 4, 24)
    by_id: dict[int, RetrievedClipChunk] = {}

    # 1. Dense semantic candidates
    dense_rows = list(
        chunks.annotate(distance=CosineDistance("embedding", query_embedding))
        .order_by("distance")
        .only(*_CLIP_CHUNK_ONLY_FIELDS)[:candidate_limit]
    )
    if not dense_rows:
        return []
    dense_rank: dict[int, int] = {}
    for rank, row in enumerate(dense_rows, start=1):
        dense_rank[row.id] = rank
        by_id[row.id] = _row_to_clip_chunk(row)

    # 2. Lexical FTS candidates (GIN-indexed stored english tsvector)
    lex_rank: dict[int, int] = {}
    sq = _lexical_search_query(query, quote)
    if sq is not None:
        lex_rows = list(
            chunks.filter(search_vector=sq)
            .annotate(
                rank=SearchRank(F("search_vector"), sq),
                distance=CosineDistance("embedding", query_embedding),
            )
            .order_by("-rank", "distance")
            .only(*_CLIP_CHUNK_ONLY_FIELDS)[:candidate_limit]
        )
        for rank, row in enumerate(lex_rows, start=1):
            lex_rank[row.id] = rank
            if row.id not in by_id:
                by_id[row.id] = _row_to_clip_chunk(row)

    # 3. Quote anchor candidates (direct substring/hyphen match)
    anchor_ids: list[int] = []
    if quote.strip():
        pattern = _quote_regex(quote)
        if pattern:
            anchor_qs = (
                chunks.filter(text__iregex=pattern)
                .annotate(distance=CosineDistance("embedding", query_embedding))
                .order_by("distance")
                .only(*_CLIP_CHUNK_ONLY_FIELDS)[:MAX_QUOTE_ANCHORS]
            )
            for row in anchor_qs:
                anchor_ids.append(row.id)
                if row.id not in by_id:
                    by_id[row.id] = _row_to_clip_chunk(row)

    # 4. Fuse remaining candidates with Reciprocal Rank Fusion
    def rrf_score(cid: int) -> tuple[float, int, int]:
        score = 0.0
        if cid in dense_rank:
            score += 1.0 / (RRF_K + dense_rank[cid])
        if cid in lex_rank:
            score += RRF_LEX_WEIGHT / (RRF_K + lex_rank[cid])
        return (score, -(dense_rank.get(cid, 10**6)), -(lex_rank.get(cid, 10**6)))

    selected_ids: list[int] = list(anchor_ids[:limit])
    seen = set(selected_ids)
    remaining = [cid for cid in by_id if cid not in seen]
    remaining.sort(key=rrf_score, reverse=True)
    for cid in remaining:
        if len(selected_ids) >= limit:
            break
        selected_ids.append(cid)

    return [by_id[cid] for cid in selected_ids]


def best_chunk_per_document(chunks: Iterable[RetrievedChunk]) -> list[RetrievedChunk]:
    """Keep the first (best) chunk of each document, preserving order."""
    seen: set[int] = set()
    result = []
    for chunk in chunks:
        if chunk.document_id not in seen:
            seen.add(chunk.document_id)
            result.append(chunk)
    return result


# ---------------------------------------------------------------------------
# Hybrid library search (dense vector + GIN FTS + title/author metadata RRF)
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class LibrarySearchHit:
    """One ranked document or web clip returned by ``hybrid_library_search``."""
    item_type: str  # "document" | "web_clip"
    item_id: int
    similarity_score: float  # calibrated [0, 1] score, monotonic with RRF rank
    cosine_similarity: float  # exact best-chunk cosine in [0, 1]
    best_page: Optional[int]  # 0-based page_number for documents; None for web clips
    matching_chunks: list[dict]  # [{text, page_number}] for docs; [{text}] for clips
    fts_matched: bool = False
    meta_matched: bool = False


def _metadata_match_score(query: str, q_tokens: set[str], *fields: str) -> float:
    """
    Lightweight lexical score in [0, 1.25] for title / extracted_title / author matching.
    Returns 0.0 when no meaningful query token matches.
    """
    if not q_tokens:
        return 0.0
    haystack = " ".join(f for f in fields if f).lower()
    if not haystack:
        return 0.0
    meta_tokens = _meaningful_tokens(haystack)
    matched = sum(
        1 for tok in q_tokens
        if tok in meta_tokens or (len(tok) >= 4 and tok in haystack)
    )
    if matched == 0:
        return 0.0
    coverage = matched / len(q_tokens)
    norm_q = " ".join(query.lower().split())
    phrase_bonus = 0.25 if len(norm_q) >= 3 and norm_q in haystack else 0.0
    return coverage + phrase_bonus


def _clamp01(value: float) -> float:
    return max(0.0, min(1.0, float(value)))


# Empirical Qwen3-8B cosine operating range for library search display calibration:
# off-topic noise peaks <= 0.28, relevant semantic matches span ~[0.30 .. 0.85].
_COSINE_DISPLAY_CEILING = 0.85
_DISPLAY_AT_FLOOR = 0.45
_DISPLAY_AT_CEILING = 0.97


def _calibrate_display_score(
    cosine: float,
    *,
    floor: float,
    fts_rank_pos: Optional[int],
    meta_score: float,
) -> float:
    """
    Map raw cosine similarity + lexical/metadata confirmation onto an intuitive ``[0, 1]`` scale:
    - Rescales Qwen3-8B's real ``[floor .. 0.85]`` cosine range onto ``[0.45 .. 0.97]`` so strong
      semantic matches read high while weak tangential matches sit near 45-60%;
    - Adds a bounded lift when GIN FTS or title/author metadata confirms the hit (starting from
      at least ``0.55`` so exact 1-word acronym/author hits read as strong matches).
    """
    cos = _clamp01(cosine)
    if cos >= 0.99:
        scaled = cos
    elif cos >= floor:
        span = max(0.05, _COSINE_DISPLAY_CEILING - floor)
        t = min(1.0, (cos - floor) / span)
        scaled = _DISPLAY_AT_FLOOR + t * (_DISPLAY_AT_CEILING - _DISPLAY_AT_FLOOR)
    else:
        scaled = cos * (_DISPLAY_AT_FLOOR / max(floor, 0.01))

    has_fts = fts_rank_pos is not None
    has_meta = meta_score > 0.0
    if has_fts or has_meta:
        score = max(scaled, 0.55)
        if has_fts and fts_rank_pos is not None:
            score += 0.25 / (1.0 + 0.35 * (fts_rank_pos - 1))
        if has_meta:
            score += 0.25 * min(1.0, meta_score)
        cap = 1.0 if cos >= 0.99 else 0.99
        return _clamp01(min(cap, score))
    return _clamp01(scaled)


def calibrate_related_score(cosine: float, floor: Optional[float] = None) -> float:
    """
    Calibrate a related-paper raw cosine similarity onto the same ``[0, 1]`` display scale
    used by ``hybrid_library_search`` so UI match tiers (Strong / Good / Related) match.
    """
    from django.conf import settings

    resolved_floor = float(settings.SEMANTIC_MIN_SIMILARITY if floor is None else floor)
    return round(
        _calibrate_display_score(cosine, floor=resolved_floor, fts_rank_pos=None, meta_score=0.0),
        4,
    )


def serialize_related_documents(
    chunks: Sequence[RetrievedChunk],
    *,
    query: str = "",
    quote: str = "",
    min_similarity: Optional[float] = None,
) -> list[dict]:
    """Serialize retrieved related library chunks into the API ``related_documents`` shape."""
    return [
        {
            "id": chunk.document_id,
            "title": chunk.document_title,
            "extracted_title": chunk.document_extracted_title,
            "type": "document",
            "similarity_score": calibrate_related_score(chunk.similarity, floor=min_similarity),
            "best_page": chunk.page_number,
            "excerpt": best_excerpt(chunk.text, query=query, quote=quote, limit=EXCERPT_CHARS),
        }
        for chunk in chunks
    ]


def hybrid_library_search(
    user,
    query: str,
    query_embedding: Sequence[float],
    *,
    folder_ids: Optional[Sequence[int]] = None,
    limit: int = 20,
    include_web_clips: bool = True,
    min_similarity: Optional[float] = None,
) -> list[LibrarySearchHit]:
    """
    Hybrid library-wide search over accessible ``DocumentChunk`` and ``WebClipChunk`` rows,
    fusing three signals via Reciprocal Rank Fusion (``k=60``) inside a single ``vector_search()``
    transaction with constant SQL query count (zero N+1, never selecting ``full_text`` /
    ``extracted_text`` / ``content_markdown``):

    1. **Dense vector search** (per-item top 2 chunks via SQL window function, exact cosine);
    2. **GIN-indexed chunk FTS** (stored ``search_vector`` column, also annotating exact cosine
       distance so FTS-only hits get a genuine cosine score in the same query);
    3. **Lightweight metadata boost** on joined title / extracted_title / author fields.

    Drops pure noise matches that fail **both** ``min_similarity`` (default
    ``settings.SEMANTIC_MIN_SIMILARITY``) and have zero FTS/metadata match, and returns a
    calibrated ``similarity_score`` in ``[0, 1]`` that preserves hybrid RRF ordering across
    clients that merge ``documents`` + ``web_clips`` by ``similarity_score``.
    """
    from django.conf import settings

    floor = float(settings.SEMANTIC_MIN_SIMILARITY if min_similarity is None else min_similarity)
    candidate_limit = max(limit * 2, 40)

    accessible_doc_chunks = library_chunks(user)
    if folder_ids is not None:
        accessible_doc_chunks = accessible_doc_chunks.filter(document__folder_id__in=folder_ids)

    accessible_clip_chunks = library_web_clip_chunks(user) if include_web_clips else None
    if accessible_clip_chunks is not None and folder_ids is not None:
        accessible_clip_chunks = accessible_clip_chunks.filter(web_clip__folder_id__in=folder_ids)

    sq = _lexical_search_query(query, "")
    q_tokens = _meaningful_tokens(query)

    doc_only = (
        "id",
        "document_id",
        "page_number",
        "text",
        "document__id",
        "document__title",
        "document__extracted_title",
        "document__author",
    )
    clip_only = (
        "id",
        "web_clip_id",
        "text",
        "web_clip__id",
        "web_clip__title",
        "web_clip__author",
    )

    with vector_search():
        dense_doc_rows = list(
            accessible_doc_chunks
            .annotate(
                distance=CosineDistance("embedding", query_embedding),
                doc_rank=Window(
                    expression=RowNumber(),
                    partition_by=[F("document_id")],
                    order_by=F("distance").asc(),
                ),
            )
            .filter(doc_rank__lte=2)
            .order_by("distance")
            .select_related("document")
            .only(*doc_only)[:candidate_limit]
        )
        fts_doc_rows = (
            list(
                accessible_doc_chunks
                .filter(search_vector=sq)
                .annotate(
                    fts_rank=SearchRank(F("search_vector"), sq),
                    distance=CosineDistance("embedding", query_embedding),
                    doc_fts_rank=Window(
                        expression=RowNumber(),
                        partition_by=[F("document_id")],
                        order_by=[F("fts_rank").desc(), F("distance").asc()],
                    ),
                )
                .filter(doc_fts_rank__lte=2)
                .order_by("-fts_rank", "distance")
                .select_related("document")
                .only(*doc_only)[:candidate_limit]
            )
            if sq is not None
            else []
        )

        if accessible_clip_chunks is not None:
            dense_clip_rows = list(
                accessible_clip_chunks
                .annotate(
                    distance=CosineDistance("embedding", query_embedding),
                    clip_rank=Window(
                        expression=RowNumber(),
                        partition_by=[F("web_clip_id")],
                        order_by=F("distance").asc(),
                    ),
                )
                .filter(clip_rank__lte=2)
                .order_by("distance")
                .select_related("web_clip")
                .only(*clip_only)[:candidate_limit]
            )
            fts_clip_rows = (
                list(
                    accessible_clip_chunks
                    .filter(search_vector=sq)
                    .annotate(
                        fts_rank=SearchRank(F("search_vector"), sq),
                        distance=CosineDistance("embedding", query_embedding),
                        clip_fts_rank=Window(
                            expression=RowNumber(),
                            partition_by=[F("web_clip_id")],
                            order_by=[F("fts_rank").desc(), F("distance").asc()],
                        ),
                    )
                    .filter(clip_fts_rank__lte=2)
                    .order_by("-fts_rank", "distance")
                    .select_related("web_clip")
                    .only(*clip_only)[:candidate_limit]
                )
                if sq is not None
                else []
            )
        else:
            dense_clip_rows = []
            fts_clip_rows = []

    # Aggregate candidates per (item_type, item_id)
    # Each entry tracks best cosine, best FTS rank score, metadata match score, and per-chunk signals.
    items: dict[tuple[str, int], dict[str, Any]] = {}

    def ensure_item(item_type: str, item_id: int, meta_fields: tuple[str, ...]) -> dict[str, Any]:
        key = (item_type, item_id)
        entry = items.get(key)
        if entry is None:
            entry = {
                "type": item_type,
                "id": item_id,
                "dense_best_cos": None,
                "best_cos": 0.0,
                "best_fts": 0.0,
                "meta_score": _metadata_match_score(query, q_tokens, *meta_fields),
                "chunks": {},  # chunk_id -> {text, page_number, cos, fts_rank, dense_pos, fts_pos}
            }
            items[key] = entry
        return entry

    def ingest_dense(rows, item_type: str):
        for pos, row in enumerate(rows, start=1):
            cos = _clamp01(1.0 - float(row.distance))
            if item_type == "document":
                entry = ensure_item(
                    "document",
                    row.document_id,
                    (row.document.extracted_title, row.document.title, row.document.author),
                )
                page_no = row.page_number
            else:
                entry = ensure_item(
                    "web_clip",
                    row.web_clip_id,
                    (row.web_clip.title, row.web_clip.author),
                )
                page_no = None
            if entry["dense_best_cos"] is None or cos > entry["dense_best_cos"]:
                entry["dense_best_cos"] = cos
            if cos > entry["best_cos"]:
                entry["best_cos"] = cos
            c = entry["chunks"].setdefault(
                row.id,
                {"text": row.text, "page_number": page_no, "cos": cos, "fts_rank": 0.0, "dense_pos": None, "fts_pos": None},
            )
            c["cos"] = max(c["cos"], cos)
            if c["dense_pos"] is None:
                c["dense_pos"] = pos

    def ingest_fts(rows, item_type: str):
        for pos, row in enumerate(rows, start=1):
            cos = _clamp01(1.0 - float(row.distance))
            fts_val = float(row.fts_rank or 0.0)
            if item_type == "document":
                entry = ensure_item(
                    "document",
                    row.document_id,
                    (row.document.extracted_title, row.document.title, row.document.author),
                )
                page_no = row.page_number
            else:
                entry = ensure_item(
                    "web_clip",
                    row.web_clip_id,
                    (row.web_clip.title, row.web_clip.author),
                )
                page_no = None
            if cos > entry["best_cos"]:
                entry["best_cos"] = cos
            if fts_val > entry["best_fts"]:
                entry["best_fts"] = fts_val
            c = entry["chunks"].setdefault(
                row.id,
                {"text": row.text, "page_number": page_no, "cos": cos, "fts_rank": fts_val, "dense_pos": None, "fts_pos": None},
            )
            c["cos"] = max(c["cos"], cos)
            c["fts_rank"] = max(c["fts_rank"], fts_val)
            if c["fts_pos"] is None:
                c["fts_pos"] = pos

    ingest_dense(dense_doc_rows, "document")
    ingest_dense(dense_clip_rows, "web_clip")
    ingest_fts(fts_doc_rows, "document")
    ingest_fts(fts_clip_rows, "web_clip")

    # Filter out pure noise that fails the cosine floor AND has neither FTS nor metadata match.
    surviving = [
        entry for entry in items.values()
        if entry["best_cos"] >= floor or entry["best_fts"] > 0.0 or entry["meta_score"] > 0.0
    ]
    if not surviving:
        return []

    # Joint ranks across documents and web clips so scores compete fairly on one scale.
    dense_candidates = sorted(
        (e for e in surviving if e["dense_best_cos"] is not None),
        key=lambda e: (-e["dense_best_cos"], e["type"], e["id"]),
    )
    dense_rank_map = {(e["type"], e["id"]): rank for rank, e in enumerate(dense_candidates, start=1)}

    fts_candidates = sorted(
        (e for e in surviving if e["best_fts"] > 0.0),
        key=lambda e: (-e["best_fts"], -e["best_cos"], e["type"], e["id"]),
    )
    fts_rank_map = {(e["type"], e["id"]): rank for rank, e in enumerate(fts_candidates, start=1)}

    meta_candidates = sorted(
        (e for e in surviving if e["meta_score"] > 0.0),
        key=lambda e: (-e["meta_score"], -e["best_cos"], e["type"], e["id"]),
    )
    meta_rank_map = {(e["type"], e["id"]): rank for rank, e in enumerate(meta_candidates, start=1)}

    for entry in surviving:
        key = (entry["type"], entry["id"])
        rrf = 0.0
        d_rank = dense_rank_map.get(key)
        f_rank = fts_rank_map.get(key)
        m_rank = meta_rank_map.get(key)
        if d_rank is not None:
            rrf += 1.0 / (RRF_K + d_rank)
        if f_rank is not None:
            rrf += RRF_LIBRARY_LEX_WEIGHT / (RRF_K + f_rank)
        if m_rank is not None:
            rrf += RRF_META_WEIGHT / (RRF_K + m_rank)
        entry["rrf"] = rrf
        entry["fts_rank_pos"] = f_rank

    surviving.sort(
        key=lambda e: (e["rrf"], e["best_cos"], e["best_fts"], e["meta_score"]),
        reverse=True,
    )
    top_entries = surviving[:limit]

    # Calibrate similarity_score in [0, 1] using Qwen3-8B's real operating range plus
    # FTS/metadata confirmation lift, then enforce monotonicity along RRF rank so clients
    # (web api.ts & extension LibraryTab.tsx) that merge & sort by similarity_score preserve
    # our hybrid RRF ranking.
    calibrated: list[float] = [
        _calibrate_display_score(
            entry["best_cos"],
            floor=floor,
            fts_rank_pos=entry["fts_rank_pos"],
            meta_score=entry["meta_score"],
        )
        for entry in top_entries
    ]

    for i in range(len(calibrated) - 2, -1, -1):
        if calibrated[i] < calibrated[i + 1]:
            calibrated[i] = min(1.0, calibrated[i + 1] + 0.005)

    hits: list[LibrarySearchHit] = []
    for entry, display_score in zip(top_entries, calibrated):
        # Order this item's chunks by chunk-level RRF so the exact FTS-matching passage/page
        # surfaces first (and becomes best_page), breaking ties by cosine similarity.
        def chunk_key(c: dict[str, Any]) -> tuple[float, float]:
            c_rrf = 0.0
            if c["dense_pos"] is not None:
                c_rrf += 1.0 / (RRF_K + c["dense_pos"])
            if c["fts_pos"] is not None:
                c_rrf += RRF_LIBRARY_LEX_WEIGHT / (RRF_K + c["fts_pos"])
            return (c_rrf, c["cos"])

        ordered_chunks = sorted(entry["chunks"].values(), key=chunk_key, reverse=True)[:2]
        matching_chunks = []
        for c in ordered_chunks:
            snippet = best_excerpt(c["text"], query=query, limit=SEARCH_EXCERPT_CHARS)
            if entry["type"] == "document":
                matching_chunks.append({"text": snippet, "page_number": c["page_number"]})
            else:
                matching_chunks.append({"text": snippet})

        best_page = ordered_chunks[0]["page_number"] if (entry["type"] == "document" and ordered_chunks) else None
        hits.append(
            LibrarySearchHit(
                item_type=entry["type"],
                item_id=entry["id"],
                similarity_score=round(display_score, 4),
                cosine_similarity=round(entry["best_cos"], 4),
                best_page=best_page,
                matching_chunks=matching_chunks,
                fts_matched=entry["best_fts"] > 0.0,
                meta_matched=entry["meta_score"] > 0.0,
            )
        )
    return hits


# ---------------------------------------------------------------------------
# Prompts
# ---------------------------------------------------------------------------

def excerpt(text: str, limit: int = SOURCE_EXCERPT_CHARS) -> str:
    """``text`` with its whitespace collapsed, cut to ``limit`` characters at a word boundary."""
    flat = " ".join(text.split())
    if len(flat) <= limit:
        return flat
    cut = flat[: limit - 1]
    space = cut.rfind(" ")
    if space > limit // 2:
        cut = cut[:space]
    return cut.rstrip() + "…"


def _meaningful_tokens(text: str) -> set[str]:
    if not text:
        return set()
    tokens: set[str] = set()
    for raw in re.findall(r"[A-Za-z0-9][A-Za-z0-9\-']*", text):
        low = raw.lower().strip("-'")
        if len(low) >= 2 and low not in _LEXICAL_STOPWORDS:
            tokens.add(low)
    return tokens


def best_excerpt(
    text: str,
    *,
    query: str = "",
    quote: str = "",
    limit: int = SOURCE_EXCERPT_CHARS,
) -> str:
    """
    Pick a complete-sentence, query/quote-anchored excerpt from ``text`` within ``limit`` chars.

    - If the entire chunk fits within ``limit``, returns it verbatim (whitespace-collapsed, no ``…``).
    - Otherwise splits into complete sentences, scores each sentence against meaningful tokens in
      ``quote`` (2× weight + verbatim substring bonus) and ``query`` (1× weight), and expands
      outward from the top-scoring sentence taking contiguous complete sentences up to ``limit``.
    - Falls back to the opening complete sentences when no query/quote terms match, and only
      cuts a single oversized sentence at a word boundary with ``…``.
    """
    from ..embedding_utils import split_sentences

    flat = " ".join((text or "").split())
    if not flat:
        return ""
    if len(flat) <= limit:
        return flat

    sentences = split_sentences(text)
    if not sentences:
        return excerpt(flat, limit=limit)

    quote_tokens = _meaningful_tokens(quote)
    query_tokens = _meaningful_tokens(query)
    norm_quote = " ".join((quote or "").lower().split())

    scores: list[float] = []
    for sent in sentences:
        sent_tokens = _meaningful_tokens(sent)
        score = 2.0 * len(sent_tokens & quote_tokens) + 1.0 * len(sent_tokens & query_tokens)
        if len(norm_quote) >= 4 and norm_quote in sent.lower():
            score += 3.0
        scores.append(score)

    best_score = max(scores)
    anchor = scores.index(best_score) if best_score > 0 else 0

    def render(lo: int, hi: int) -> str:
        prefix = "… " if lo > 0 else ""
        suffix = "…" if hi < len(sentences) - 1 else ""
        return f"{prefix}{' '.join(sentences[lo:hi + 1])}{suffix}"

    # Single best sentence itself exceeds limit: trim cleanly at a word boundary.
    if len(render(anchor, anchor)) > limit:
        prefix = "… " if anchor > 0 else ""
        avail = max(10, limit - len(prefix))
        trimmed = excerpt(sentences[anchor], limit=avail)
        if not trimmed.endswith("…") and anchor < len(sentences) - 1 and len(prefix) + len(trimmed) + 1 <= limit:
            trimmed += "…"
        return f"{prefix}{trimmed}"

    lo = hi = anchor
    while True:
        can_right = hi + 1 < len(sentences) and len(render(lo, hi + 1)) <= limit
        can_left = lo - 1 >= 0 and len(render(lo - 1, hi)) <= limit
        if not can_right and not can_left:
            break
        if can_right and can_left:
            # Prefer higher-scoring neighbor; break ties forward (reads naturally left-to-right).
            if scores[lo - 1] > scores[hi + 1]:
                lo -= 1
            else:
                hi += 1
        elif can_right:
            hi += 1
        else:
            lo -= 1

    return render(lo, hi)


def sources_for(
    chunks: Sequence[RetrievedChunk],
    *,
    query: str = "",
    quote: str = "",
) -> list[dict]:
    """The retrieved chunks as numbered sources, in prompt order: what ``[n]`` in an answer means."""
    return [
        {
            "index": i,
            "page": chunk.page_number,
            "text": best_excerpt(chunk.text, query=query, quote=quote, limit=SOURCE_EXCERPT_CHARS),
        }
        for i, chunk in enumerate(chunks, start=1)
    ]


def clip_sources_for(
    chunks: Sequence[RetrievedClipChunk],
    *,
    query: str = "",
    quote: str = "",
) -> list[dict]:
    """The retrieved saved-article chunks as numbered sources, in prompt order (``page`` is None)."""
    return [
        {
            "index": i,
            "page": None,
            "text": best_excerpt(chunk.text, query=query, quote=quote, limit=SOURCE_EXCERPT_CHARS),
        }
        for i, chunk in enumerate(chunks, start=1)
    ]


def _split_page_paragraphs(content: str, *, max_block_chars: int = 1200) -> list[str]:
    """
    Split ``content`` into paragraphs, subdividing giant single blocks (e.g. scraped pages
    without blank lines) into sentence groups so paragraph selection can pinpoint deep passages.
    """
    from ..embedding_utils import split_sentences

    raw_blocks = [b.strip() for b in re.split(r"\n\s*\n+", content.strip()) if b.strip()]
    paragraphs: list[str] = []

    def emit_sentence_groups(block: str) -> None:
        sentences = split_sentences(block)
        if len(sentences) <= 1:
            # No sentence boundaries found: slice into fixed windows at word boundaries.
            rest = block
            while len(rest) > max_block_chars:
                cut = rest.rfind(" ", max_block_chars // 2, max_block_chars)
                split_at = cut if cut > 0 else max_block_chars
                paragraphs.append(rest[:split_at].strip())
                rest = rest[split_at:].strip()
            if rest:
                paragraphs.append(rest)
            return

        buf: list[str] = []
        buf_len = 0
        for sent in sentences:
            add_len = len(sent) + (1 if buf else 0)
            if buf and buf_len + add_len > max_block_chars:
                paragraphs.append(" ".join(buf))
                buf = [sent]
                buf_len = len(sent)
            else:
                buf.append(sent)
                buf_len += add_len
        if buf:
            paragraphs.append(" ".join(buf))

    for block in raw_blocks:
        if len(block) <= max_block_chars:
            paragraphs.append(block)
            continue
        lines = [ln.strip() for ln in block.splitlines() if ln.strip()]
        if len(lines) > 1:
            # Group short single-newline lines into medium paragraphs; sub-split oversized lines.
            buf: list[str] = []
            buf_len = 0
            for ln in lines:
                if len(ln) > max_block_chars:
                    if buf:
                        paragraphs.append("\n".join(buf))
                        buf, buf_len = [], 0
                    emit_sentence_groups(ln)
                    continue
                add_len = len(ln) + (1 if buf else 0)
                if buf and buf_len + add_len > max_block_chars:
                    paragraphs.append("\n".join(buf))
                    buf = [ln]
                    buf_len = len(ln)
                else:
                    buf.append(ln)
                    buf_len += add_len
            if buf:
                paragraphs.append("\n".join(buf))
        else:
            emit_sentence_groups(block)

    return paragraphs


def select_page_context(
    content: str,
    *,
    query: str = "",
    quote: str = "",
    max_chars: int = PAGE_CONTEXT_CHARS,
) -> str:
    """
    Choose up to ``max_chars`` of ``content`` for unsaved or unembedded page chat:
    - Returns ``content`` verbatim when it already fits within ``max_chars``.
    - Otherwise keeps opening paragraphs up to ~25% of the budget (title/intro/thesis),
      scores the remaining paragraphs by meaningful token overlap with ``quote`` (2× + verbatim
      substring bonus) and ``query`` (1×), greedily selects the top-scoring paragraphs up to
      ``max_chars``, and re-sorts them into original reading order with ``[…]`` markers between
      non-contiguous gaps.
    """
    if not content:
        return ""
    if len(content) <= max_chars:
        return content

    max_block_chars = max(400, min(1200, max_chars // 4))
    paragraphs = _split_page_paragraphs(content, max_block_chars=max_block_chars)
    if not paragraphs:
        return content[:max_chars]

    gap_sep = "\n\n[…]\n\n"
    adj_sep = "\n\n"
    opening_budget = max(250, max_chars // 4)

    selected_indices: list[int] = []
    used = 0

    # 1. Always reserve opening context (up to ~25% of budget)
    for idx, para in enumerate(paragraphs):
        sep_cost = len(adj_sep) if selected_indices else 0
        if selected_indices and used + sep_cost + len(para) > opening_budget:
            break
        if not selected_indices and len(para) > max_chars:
            return para[:max_chars]
        selected_indices.append(idx)
        used += sep_cost + len(para)

    selected_set = set(selected_indices)

    # 2. Score remaining paragraphs against quote (2x + substring bonus) and query (1x)
    quote_tokens = _meaningful_tokens(quote)
    query_tokens = _meaningful_tokens(query)
    norm_quote = " ".join((quote or "").lower().split())
    norm_query = " ".join((query or "").lower().split())

    scored: list[tuple[float, int]] = []
    for idx in range(len(paragraphs)):
        if idx in selected_set:
            continue
        para = paragraphs[idx]
        p_tokens = _meaningful_tokens(para)
        score = 2.0 * len(p_tokens & quote_tokens) + 1.0 * len(p_tokens & query_tokens)
        if len(norm_quote) >= 4 or len(norm_query) >= 4:
            p_norm = " ".join(para.lower().split())
            if len(norm_quote) >= 4 and norm_quote in p_norm:
                score += 5.0
            if len(norm_query) >= 4 and norm_query in p_norm:
                score += 1.5
        scored.append((score, idx))

    # Higher score first; ties keep earlier reading order.
    scored.sort(key=lambda pair: (-pair[0], pair[1]))

    # 3. Greedily add highest-scoring paragraphs while staying strictly within max_chars
    # Reserve len(gap_sep) per added paragraph as a safe upper bound for non-contiguous joins.
    for _score, idx in scored:
        para = paragraphs[idx]
        added_cost = len(gap_sep) + len(para)
        if used + added_cost <= max_chars:
            selected_indices.append(idx)
            used += added_cost

    # 4. Re-sort into original reading order and join with [...] between gaps
    selected_indices.sort()
    pieces: list[str] = []
    prev_idx: Optional[int] = None
    for idx in selected_indices:
        if prev_idx is not None:
            pieces.append(adj_sep if idx == prev_idx + 1 else gap_sep)
        pieces.append(paragraphs[idx])
        prev_idx = idx

    result = "".join(pieces)
    if len(result) > max_chars:
        result = result[:max_chars]
    return result


def strip_citations(text: str) -> str:
    """``text`` without its inline citation marks (``[1]``, ``[2, 3]``)."""
    return CITATION_MARK.sub("", text)


def format_history(conversations: Iterable[Any]) -> str:
    """'User: ... / AI: ...' lines for AIConversation rows or {user_question, ai_response} dicts, oldest first."""
    lines = []
    for conv in conversations:
        if isinstance(conv, dict):
            q = conv.get("user_question", "")
            a = conv.get("ai_response", "")
        else:
            q = conv.user_question
            a = conv.ai_response
        lines.append(f"User: {q}")
        lines.append(f"AI: {strip_citations(a)}")
    return "\n".join(lines)


def build_document_messages(
    document,
    chunks: Sequence[RetrievedChunk],
    question: str,
    *,
    history: str = "",
    terms: Sequence[str] = (),
    quote: str = "",
    related: Sequence[RetrievedChunk] = (),
) -> list[dict]:
    """
    Messages for answering ``question`` about ``document`` from its retrieved ``chunks``.

    The chunks are numbered ``[1]``…``[n]`` in order (``sources_for`` gives the same numbers)
    and the model is asked to cite them inline. ``quote`` is a passage the reader selected.
    When ``related`` library papers are supplied, they are appended in a clearly separated
    section and referenced by title only (never with ``[n]`` numbers).
    """
    technical_terms_section = ""
    if terms:
        technical_terms_section = (
            f"\nKey terminology from this document: {', '.join(terms)}\n"
            "Please use these exact terms when they appear in the document "
            "(e.g., use 'SLIDESPEECH' not 'slide speech').\n"
        )

    grounding_guideline = (
        "- Answer primarily from the current paper's excerpts (citing them as [1], [2], …), "
        "and note relevant connections or contrasts from the related library papers when helpful"
        if related
        else "- Answer based ONLY on the information in the provided excerpts"
    )

    system_prompt = f"""You are an AI assistant helping users understand a research document.

Document: "{document.title}"
{f"Author: {document.author}" if document.author else ""}
{f"Year: {document.publication_year}" if document.publication_year else ""}
{technical_terms_section}
Your role is to answer questions based on the provided excerpts from this document.

Citations are required. The excerpts are numbered [1], [2] and so on. After every sentence or
list item that uses an excerpt, write that excerpt's number in square brackets. The reader
clicks these numbers to see the passage, so an answer without them is incomplete. Example:

- **Curated sources**: verifiability depended on the sources, not the checker [2].
- The authors compared a pipeline against LLM judges [1][4].

Use only the numbers of the excerpts you were given, and don't end with a list of sources.

Guidelines:
{grounding_guideline}
- If the answer cannot be found in the excerpts, say so clearly
- Be concise but thorough
- Use a helpful, academic tone
- Use the exact terminology from the document (don't paraphrase technical terms)
- Format the answer in Markdown: short paragraphs, lists where they help, **bold** for key
  terms, a table only for comparisons, and no headings in a short answer"""

    context = "\n\n".join(
        f"[{i}] (page {chunk.page_number}): {chunk.text}" for i, chunk in enumerate(chunks, start=1)
    )
    related_section = ""
    if related:
        related_lines = [
            f"- {chunk.document_extracted_title or chunk.document_title}: "
            f"{best_excerpt(chunk.text, query=question, quote=quote, limit=EXCERPT_CHARS)}"
            for chunk in related
        ]
        related_section = (
            "Related papers from the user's library (for cross-checking; mention by title when "
            "relevant, and reserve [1], [2], … strictly for excerpts from the current paper):\n"
            + "\n".join(related_lines)
            + "\n\n"
        )
    history_section = f"Previous conversation with this user:\n{history}\n" if history else ""
    quote_section = (
        f'The reader selected this passage in the document and is asking about it:\n"""\n{quote}\n"""\n\n'
        if quote else ""
    )
    user_prompt = f"""Relevant excerpts from the document:

{context}

{related_section}{history_section}
{quote_section}Current question: {question}

Answer from the excerpts above. Cite them as [1], [2] and so on after each sentence or list item that uses them."""

    return [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_prompt},
    ]


def build_page_messages(
    *,
    title: str,
    url: str,
    content: str,
    question: str,
    related: Sequence[RetrievedChunk] = (),
    history: str = "",
    quote: str = "",
    chunks: Sequence[RetrievedClipChunk] = (),
) -> list[dict]:
    """
    Messages for answering ``question`` about a web article/page, with optional saved-article
    hybrid RAG ``chunks`` (cited inline as ``[1]``, ``[2]``, …) and related library documents.
    """
    if chunks:
        related_guideline = (
            "- Answer primarily from the article's excerpts (citing them as [1], [2], …), "
            "and note relevant connections or contrasts from the related library papers by title "
            "(never use [n] numbers for library papers).\n"
            if related
            else "- Answer based on the provided excerpts from this article.\n"
        )
        system_prompt = (
            "You are a helpful research assistant helping the user understand a saved web article.\n\n"
            f'Article: "{title}" ({url})\n\n'
            "Citations are required. The excerpts from this article are numbered [1], [2] and so on. "
            "After every sentence or list item that uses an excerpt, write that excerpt's number in "
            "square brackets so the reader can jump straight to the passage. Example:\n\n"
            "- **Archival risk**: 87% of classic titles are no longer commercially available [2].\n"
            "- The author contrasts museum lending with digital storefronts [1][3].\n\n"
            "Use only the numbers of the article excerpts you were given, and don't end with a list of sources.\n\n"
            "Guidelines:\n"
            f"{related_guideline}"
            "- Be concise, accurate, and grounded in the provided text.\n"
            "- If the answer cannot be found in the excerpts, say so clearly.\n"
            "- Format the answer in Markdown: short paragraphs, lists where they help, **bold** for key terms, "
            "a table only for comparisons, and no headings in a short answer."
        )
        context = "\n\n".join(
            f"[{i}]: {chunk.text}" for i, chunk in enumerate(chunks, start=1)
        )
        parts = [f"Relevant excerpts from {title} ({url}):\n\n{context}"]
        if related:
            lines = [
                f"- {chunk.document_extracted_title or chunk.document_title}: "
                f"{best_excerpt(chunk.text, query=question, quote=quote, limit=EXCERPT_CHARS)}"
                for chunk in related
            ]
            parts.append(
                "Related papers from the user's library (for cross-checking; mention by title when "
                "relevant, and reserve [1], [2], … strictly for excerpts from this article):\n"
                + "\n".join(lines)
            )
        if history:
            parts.append(f"Previous conversation with this user:\n{history}")
        if quote:
            parts.append(
                f'The reader selected this passage and is asking about it:\n"""\n{quote}\n"""'
            )
        parts.append(
            f"Question: {question}\n\n"
            "Answer from the excerpts above. Cite them as [1], [2] and so on after each sentence or list item that uses them."
        )
        return [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": "\n\n".join(parts)},
        ]

    system_prompt = (
        "You are a helpful research assistant. "
        "Answer the user's question based on the provided content and any related papers from their library.\n"
        "- Be concise, accurate, and grounded in the provided text.\n"
        "- If the answer cannot be found in the content, say so clearly.\n"
        "- Format the answer in Markdown: short paragraphs, lists where they help, **bold** for key terms, "
        "a table only for comparisons, and no headings in a short answer."
    )
    selected_content = select_page_context(
        content, query=question, quote=quote, max_chars=PAGE_CONTEXT_CHARS
    )
    parts = [f"Content from {title} ({url}):\n{selected_content}"]
    if related:
        lines = [
            f"- {chunk.document_title}: {best_excerpt(chunk.text, query=question, quote=quote, limit=EXCERPT_CHARS)}"
            for chunk in related
        ]
        parts.append("Related documents from user's library:\n" + "\n".join(lines))
    if history:
        parts.append(f"Previous conversation with this user:\n{history}")
    if quote:
        parts.append(
            f'The reader selected this passage and is asking about it:\n"""\n{quote}\n"""'
        )
    parts.append(f"Question: {question}")

    return [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": "\n\n".join(parts)},
    ]


# ---------------------------------------------------------------------------
# Answer
# ---------------------------------------------------------------------------

ANSWER_TEMPERATURE = 0.7


def answer(
    messages: list[dict], *, purpose: str, user: Optional[Any], max_tokens: int, model: Optional[str] = None,
) -> llm.ChatResult:
    """``model`` is for the eval (eval_models); the app always uses the configured default."""
    return llm.chat(
        messages, purpose=purpose, user=user, model=model, temperature=ANSWER_TEMPERATURE, max_tokens=max_tokens,
    )


def answer_stream(messages: list[dict], *, purpose: str, user: Optional[Any], max_tokens: int) -> llm.ChatStream:
    return llm.chat_stream(messages, purpose=purpose, user=user, temperature=ANSWER_TEMPERATURE, max_tokens=max_tokens)
