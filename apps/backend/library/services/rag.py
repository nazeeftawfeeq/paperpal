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

from django.contrib.postgres.search import SearchQuery, SearchRank, SearchVector
from django.db import DEFAULT_DB_ALIAS, connections, transaction
from django.db.models import Case, Exists, IntegerField, OuterRef, Q, QuerySet, Value, When
from pgvector.django import CosineDistance

from ..models import DocumentChunk, DocumentShare, WebClipChunk, WebClipShare
from . import llm

logger = logging.getLogger(__name__)

# How much of the posted page text goes into the page-chat prompt.
PAGE_CONTEXT_CHARS = 5000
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


# ---------------------------------------------------------------------------
# Retrieval
# ---------------------------------------------------------------------------

def document_chunks(document) -> QuerySet:
    """Chunks of a single document (the caller has already checked access)."""
    return DocumentChunk.objects.filter(document_id=document.id)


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


def library_chunks(user) -> QuerySet:
    """Embedded chunks of every document the user owns or that is shared with them directly."""
    shared = DocumentShare.objects.filter(user=user, document_id=OuterRef("document_id"))
    return DocumentChunk.objects.filter(
        Q(document__owner=user) | Exists(shared),
        document__has_embeddings=True,
    )


def library_web_clip_chunks(user) -> QuerySet:
    """Embedded chunks of every article (web clip) the user owns or that is shared with them directly."""
    shared = WebClipShare.objects.filter(user=user, web_clip_id=OuterRef("web_clip_id"))
    return WebClipChunk.objects.filter(
        Q(web_clip__owner=user) | Exists(shared),
        web_clip__has_embeddings=True,
    )


# Standard Reciprocal Rank Fusion constant (Cormack et al.).
RRF_K = 60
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

    # 2. Lexical FTS candidates (PostgreSQL english tsvector, fast on single-doc chunk sets)
    lex_rank: dict[int, int] = {}
    sq = _lexical_search_query(query, quote)
    if sq is not None:
        lex_rows = list(
            chunks.annotate(
                rank=SearchRank(SearchVector("text", config="english"), sq),
                distance=CosineDistance("embedding", query_embedding),
            )
            .filter(rank__gt=0)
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
            score += 1.0 / (RRF_K + lex_rank[cid])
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
) -> list[dict]:
    """
    Messages for answering ``question`` about ``document`` from its retrieved ``chunks``.

    The chunks are numbered ``[1]``…``[n]`` in order (``sources_for`` gives the same numbers)
    and the model is asked to cite them inline. ``quote`` is a passage the reader selected.
    """
    technical_terms_section = ""
    if terms:
        technical_terms_section = (
            f"\nKey terminology from this document: {', '.join(terms)}\n"
            "Please use these exact terms when they appear in the document "
            "(e.g., use 'SLIDESPEECH' not 'slide speech').\n"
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
- Answer based ONLY on the information in the provided excerpts
- If the answer cannot be found in the excerpts, say so clearly
- Be concise but thorough
- Use a helpful, academic tone
- Use the exact terminology from the document (don't paraphrase technical terms)
- Format the answer in Markdown: short paragraphs, lists where they help, **bold** for key
  terms, a table only for comparisons, and no headings in a short answer"""

    context = "\n\n".join(
        f"[{i}] (page {chunk.page_number}): {chunk.text}" for i, chunk in enumerate(chunks, start=1)
    )
    history_section = f"Previous conversation with this user:\n{history}\n" if history else ""
    quote_section = (
        f'The reader selected this passage in the document and is asking about it:\n"""\n{quote}\n"""\n\n'
        if quote else ""
    )
    user_prompt = f"""Relevant excerpts from the document:

{context}

{history_section}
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
) -> list[dict]:
    """Messages for answering ``question`` about a web article/page, with related library documents."""
    system_prompt = (
        "You are a helpful research assistant. "
        "Answer the user's question based on the provided content and any related papers from their library.\n"
        "- Be concise, accurate, and grounded in the provided text.\n"
        "- If the answer cannot be found in the content, say so clearly.\n"
        "- Format the answer in Markdown: short paragraphs, lists where they help, **bold** for key terms, "
        "a table only for comparisons, and no headings in a short answer."
    )
    parts = [f"Content from {title} ({url}):\n{content[:PAGE_CONTEXT_CHARS]}"]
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
