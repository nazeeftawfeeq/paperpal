"""
Utilities for sentence-aware text chunking and embedding generation for semantic search.

Chunk sizes are counted with tiktoken's cl100k_base encoding (OpenAI's), which only
approximates the embedding model's own tokenizer (Qwen3); that is close enough for sizing
300-token chunks well inside the model's 32k-token input limit.
"""
import functools
import hashlib
import logging
import re
import time
from typing import List, Tuple
import tiktoken
from django.conf import settings
from django.core.cache import cache

from .services import llm

logger = logging.getLogger(__name__)

# Abbreviations that end in "." and must not trigger an academic sentence split.
_ABBREVIATIONS = frozenset({
    "al", "fig", "figs", "eq", "eqs", "sec", "secs", "tab", "tabs", "table",
    "ref", "refs", "ch", "chap", "dr", "prof", "mr", "mrs", "ms", "jr", "sr",
    "vs", "etc", "cf", "no", "nos", "vol", "vols", "pp", "p", "st", "ed", "eds",
    "rev", "est", "approx", "dept", "univ", "inc", "ltd", "co", "corp",
    "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec",
    "e.g", "i.e", "u.s", "u.k", "ph.d", "m.s", "b.s", "a.m", "p.m",
})

# Words before a single uppercase letter + "." that indicate a label ("Appendix A. Next...")
# rather than a person's initial ("J. Smith").
_NON_INITIAL_PRECEDERS = frozenset({
    "appendix", "section", "sec", "table", "tab", "figure", "fig", "method", "group",
    "type", "model", "phase", "class", "part", "step", "case", "option", "variant",
    "grade", "version", "level", "panel", "experiment", "condition", "dataset",
    "benchmark", "system", "algorithm", "hypothesis", "theorem", "lemma", "definition",
    "category", "cluster", "factor", "task", "track", "set", "plan", "tier", "stage",
    "study", "trial", "run", "test", "class", "column", "row",
})

_SENTENCE_CANDIDATE_RE = re.compile(
    r'([.!?])(["\'\u201d\u2019)\]]*(?:\[\d+(?:\s*[,–-]\s*\d+)*\])?)\s+(?=[A-Z0-9"\'\u201c\u2018(\[$\\])'
)
_BARE_NUMBER_PREFIX_RE = re.compile(r"^\(?\d+(?:\.\d+)*$")
_PARAGRAPH_SPLIT_RE = re.compile(r"\n\s*\n+")
_CLAUSE_SPLIT_RE = re.compile(r"(?<=[;:,—])\s+")


@functools.lru_cache(maxsize=4)
def _get_encoding(model: str = "text-embedding-3-small"):
    try:
        return tiktoken.encoding_for_model(model)
    except KeyError:
        return tiktoken.get_encoding("cl100k_base")


def count_tokens(text: str, model: str = "text-embedding-3-small") -> int:
    """
    Count the number of tokens in a text string.

    Args:
        text: The text to count tokens for
        model: The model to use for encoding (default: text-embedding-3-small)

    Returns:
        Number of tokens in the text
    """
    if not text:
        return 0
    return len(_get_encoding(model).encode(text))


def _split_paragraph_sentences(paragraph: str) -> List[str]:
    """Split a single paragraph (with internal whitespace collapsed) into academic sentences."""
    flat = " ".join(paragraph.split())
    if not flat:
        return []

    sentences: List[str] = []
    start = 0
    for match in _SENTENCE_CANDIDATE_RE.finditer(flat):
        punct = match.group(1)
        punct_pos = match.start(1)
        split_at = match.end(2)

        # Skip ellipses ("..." / "..")
        if punct == "." and (
            (punct_pos > 0 and flat[punct_pos - 1] == ".")
            or (punct_pos + 1 < len(flat) and flat[punct_pos + 1] == ".")
        ):
            continue

        if punct == ".":
            prefix = flat[start:punct_pos]
            # Token immediately before the period
            raw_tokens = prefix.split()
            if not raw_tokens:
                continue
            token = raw_tokens[-1].lstrip("\"'(\u201c\u2018[")
            low = token.lower()

            # Protected abbreviations (including multi-dot like e.g. / i.e. / U.S.)
            if low in _ABBREVIATIONS:
                continue
            # Bare section or list number at the start of the sentence ("1. First item")
            if len(raw_tokens) == 1 and len(token) <= 10 and _BARE_NUMBER_PREFIX_RE.match(token):
                continue
            # Single-letter personal initials ("J. Smith", "A. B. Jones"), unless preceded by a label
            if len(token) == 1 and token.isupper():
                prev_word = raw_tokens[-2].strip("\"'(\u201c\u2018[.,;:").lower() if len(raw_tokens) >= 2 else ""
                if prev_word not in _NON_INITIAL_PRECEDERS:
                    continue

        piece = flat[start:split_at].strip()
        if piece:
            sentences.append(piece)
        start = match.end()

    tail = flat[start:].strip()
    if tail:
        sentences.append(tail)
    return sentences


def split_sentences(text: str) -> List[str]:
    """
    Split text into complete academic sentences while preserving paragraph boundaries.

    Protects common academic abbreviations (``et al.``, ``Fig.``, ``Eq.``, ``Sec.``,
    ``e.g.``, ``i.e.``, ``Dr.``, ``vs.``, months, etc.), decimal numbers, initials,
    ellipses, numbered list prefixes, and URLs/DOIs.
    """
    if not text or not text.strip():
        return []
    out: List[str] = []
    for paragraph in _PARAGRAPH_SPLIT_RE.split(text.strip()):
        out.extend(_split_paragraph_sentences(paragraph))
    return out


def _split_oversized_sentence(sentence: str, chunk_size: int) -> List[str]:
    """
    Split a single sentence/table row that exceeds ``chunk_size`` tokens at clause boundaries
    first, then word boundaries, and finally character slices for pathological unspaced strings.
    """
    if count_tokens(sentence) <= chunk_size:
        return [sentence]

    # Try clause boundaries first
    clauses = [c.strip() for c in _CLAUSE_SPLIT_RE.split(sentence) if c.strip()]
    units: List[str] = []
    for clause in clauses if len(clauses) > 1 else [sentence]:
        if count_tokens(clause) <= chunk_size:
            units.append(clause)
            continue
        # Fall back to word boundaries
        words = clause.split()
        cur: List[str] = []
        for word in words:
            if count_tokens(word) > chunk_size:
                if cur:
                    units.append(" ".join(cur))
                    cur = []
                # Pathological single unspaced token (e.g. huge URL/base64): slice cleanly by chars
                step = max(1, chunk_size * 3)
                for pos in range(0, len(word), step):
                    piece = word[pos:pos + step]
                    if piece:
                        units.append(piece)
                continue
            candidate = " ".join(cur + [word]) if cur else word
            if cur and count_tokens(candidate) > chunk_size:
                units.append(" ".join(cur))
                cur = [word]
            else:
                cur.append(word)
        if cur:
            units.append(" ".join(cur))

    # Pack resulting smaller units up to chunk_size so we don't emit tiny fragments
    packed: List[str] = []
    buf: List[str] = []
    for unit in units:
        candidate = " ".join(buf + [unit]) if buf else unit
        if buf and count_tokens(candidate) > chunk_size:
            packed.append(" ".join(buf))
            buf = [unit]
        else:
            buf.append(unit)
    if buf:
        packed.append(" ".join(buf))
    return packed or [sentence]


def _join_units(units: List[Tuple[str, int, int]]) -> str:
    """Join ``(text, para_idx, tokens)`` units with ``' '`` within paragraphs and ``'\\n\\n'`` across them."""
    if not units:
        return ""
    parts: List[str] = [units[0][0]]
    prev_para = units[0][1]
    for text, para_idx, _ in units[1:]:
        parts.append("\n\n" if para_idx != prev_para else " ")
        parts.append(text)
        prev_para = para_idx
    return "".join(parts)


def chunk_text(
    text: str,
    chunk_size: int = 300,
    overlap: int = 50
) -> List[Tuple[str, int]]:
    """
    Split text into paragraph- and sentence-aware overlapping chunks bounded by ``chunk_size`` tokens.

    Packs whole sentences up to ``chunk_size`` (splitting an individual sentence only if it alone
    exceeds ``chunk_size``), overlaps consecutive chunks by repeating the last 1–2 complete
    sentences up to ``overlap`` tokens, and merges tiny trailing orphan chunks into the previous
    chunk when they fit comfortably (≤ 1.25× ``chunk_size``).

    Args:
        text: The text to chunk
        chunk_size: Target maximum size of each chunk in tokens (default: 300)
        overlap: Maximum overlap between consecutive chunks in tokens (default: 50)

    Returns:
        List of tuples (chunk_text, token_count)
    """
    if not text or not text.strip():
        return []

    chunk_size = max(1, int(chunk_size))
    overlap = max(0, min(int(overlap), chunk_size - 1)) if chunk_size > 1 else 0

    cleaned = text.strip()
    total_tokens = count_tokens(cleaned)
    if total_tokens <= chunk_size:
        return [(cleaned, total_tokens)]

    # Build sentence units tagged with paragraph index so paragraph breaks survive inside chunks
    units: List[Tuple[str, int, int]] = []
    for para_idx, paragraph in enumerate(_PARAGRAPH_SPLIT_RE.split(cleaned)):
        for sentence in _split_paragraph_sentences(paragraph):
            sent_tokens = count_tokens(sentence)
            if sent_tokens <= chunk_size:
                units.append((sentence, para_idx, sent_tokens))
            else:
                for piece in _split_oversized_sentence(sentence, chunk_size):
                    units.append((piece, para_idx, count_tokens(piece)))

    if not units:
        return []

    # Pack whole units into chunks with sentence-aligned overlap and guaranteed forward progress
    ranges: List[Tuple[int, int]] = []
    n = len(units)
    i = 0
    while i < n:
        j = i
        approx_tokens = 0
        while j < n:
            u_tokens = units[j][2]
            if j > i and approx_tokens + u_tokens > chunk_size:
                break
            approx_tokens += u_tokens
            j += 1

        # Verify actual joined token count (paragraph breaks can add 1-2 tokens); trim if needed
        while j > i + 1 and count_tokens(_join_units(units[i:j])) > chunk_size:
            j -= 1

        ranges.append((i, j))
        if j >= n:
            break

        # Carry over up to the last 2 complete sentences whose combined tokens <= overlap,
        # strictly advancing past `i` so forward progress is always guaranteed.
        next_i = j
        if overlap > 0:
            carry_tokens = 0
            carried = 0
            for k in range(j - 1, i, -1):
                if carried >= 2:
                    break
                cand_tokens = carry_tokens + units[k][2]
                if cand_tokens <= overlap:
                    carry_tokens = cand_tokens
                    carried += 1
                    next_i = k
                else:
                    break
        i = next_i

    # Merge a tiny trailing orphan chunk into the previous chunk without duplicating overlap
    if len(ranges) >= 2:
        last_start, last_end = ranges[-1]
        last_text = _join_units(units[last_start:last_end])
        orphan_threshold = min(40, max(1, chunk_size // 4))
        if count_tokens(last_text) < orphan_threshold:
            prev_start, _ = ranges[-2]
            merged_text = _join_units(units[prev_start:last_end])
            if count_tokens(merged_text) <= int(chunk_size * 1.25):
                ranges[-2] = (prev_start, last_end)
                ranges.pop()

    chunks: List[Tuple[str, int]] = []
    for start_idx, end_idx in ranges:
        chunk_str = _join_units(units[start_idx:end_idx]).strip()
        if chunk_str:
            chunks.append((chunk_str, count_tokens(chunk_str)))

    logger.info("Split text into %d sentence-aware chunk(s)", len(chunks))
    return chunks


def chunk_text_with_pages(
    page_texts: List[str],
    chunk_size: int = 300,
    overlap: int = 50
) -> List[Tuple[str, int, int]]:
    """
    Split page-based text into overlapping chunks while tracking page numbers.

    Args:
        page_texts: List of text strings, one per page
        chunk_size: Target size of each chunk in tokens
        overlap: Number of tokens to overlap between chunks

    Returns:
        List of tuples (chunk_text, token_count, page_number)
    """
    if not page_texts:
        return []

    chunks_with_pages = []

    for page_num, page_text in enumerate(page_texts):
        if not page_text or not page_text.strip():
            continue

        # Chunk this page's text
        page_chunks = chunk_text(page_text, chunk_size, overlap)

        # Add page number to each chunk
        for text, token_count in page_chunks:
            chunks_with_pages.append((text, token_count, page_num))

    logger.info(f"Created {len(chunks_with_pages)} chunks across {len(page_texts)} pages")
    return chunks_with_pages


# Attempts per embeddings request, with 1 s, 2 s, ... waits between them. Hosts answer 429 to bursts.
EMBED_MAX_ATTEMPTS = 3


def _embed_with_retries(texts: List[str], *, purpose: str, user, input_type: str) -> List[List[float]]:
    """One ``llm.embed`` request, tried up to ``EMBED_MAX_ATTEMPTS`` times with exponential backoff."""
    for attempt in range(EMBED_MAX_ATTEMPTS):
        try:
            return llm.embed(texts, purpose=purpose, user=user, input_type=input_type)
        except llm.AIUnavailable:
            raise  # AI is off or over budget: retrying won't help
        except Exception as e:
            if attempt == EMBED_MAX_ATTEMPTS - 1:
                logger.error(f"Embedding request ({len(texts)} texts) failed after {EMBED_MAX_ATTEMPTS} attempts: {e}")
                raise
            wait_time = 2 ** attempt
            logger.warning(f"Embedding attempt {attempt + 1} failed: {e}. Retrying in {wait_time}s...")
            time.sleep(wait_time)
    raise AssertionError("unreachable")


def _query_embedding_cache_key(normalized_query: str) -> str:
    """SHA-256 key so raw queries are never stored in plaintext in Redis."""
    payload = "|".join((
        str(settings.EMBED_MODEL),
        str(settings.EMBED_DIMENSIONS),
        str(settings.EMBED_QUERY_INSTRUCTION),
        normalized_query,
    ))
    digest = hashlib.sha256(payload.encode("utf-8")).hexdigest()
    return f"qemb:v1:{digest}"


def generate_embedding(
    text: str, *, purpose: str = "query_embedding", user=None, input_type: str = "query"
) -> List[float]:
    """
    Embed one text, by default as a search query (``llm.query_input`` adds the model's
    query instruction). Returns a unit vector of ``settings.EMBED_DIMENSIONS`` floats.

    Single-query embeddings (``input_type="query"``) are cached in Django's cache under a
    SHA-256 key for ``settings.EMBED_QUERY_CACHE_TTL`` seconds (0 disables).

    Raises:
        ValueError: for empty text.
        Exception: the provider's error if every attempt fails.
    """
    if not text or not text.strip():
        raise ValueError("Cannot generate embedding for empty text")
    cleaned = text.strip()
    ttl = getattr(settings, "EMBED_QUERY_CACHE_TTL", 0)
    use_cache = input_type == "query" and ttl > 0
    cache_key = None
    if use_cache:
        normalized = " ".join(cleaned.lower().split())
        cache_key = _query_embedding_cache_key(normalized)
        try:
            cached = cache.get(cache_key)
        except Exception:
            logger.warning("Failed to read query embedding cache", exc_info=True)
            cached = None
        if isinstance(cached, list) and len(cached) == settings.EMBED_DIMENSIONS:
            return cached

    vector = _embed_with_retries([cleaned], purpose=purpose, user=user, input_type=input_type)[0]
    if use_cache and cache_key:
        try:
            cache.set(cache_key, vector, timeout=ttl)
        except Exception:
            logger.warning("Failed to write query embedding cache", exc_info=True)
    return vector


def generate_embeddings_batch(
    texts: List[str], *, purpose: str = "document_embeddings", user=None, input_type: str = "document"
) -> List[List[float]]:
    """
    Embed many texts (by default document chunks, with no instruction), in requests of
    ``settings.EMBED_BATCH_SIZE`` texts, each retried on its own, so a failure late in a long
    document doesn't pay for the earlier batches again.

    Empty texts are dropped, so pass only non-empty ones to keep the result aligned with the input.

    Raises:
        ValueError: if no text is left.
        Exception: the provider's error if every attempt at one batch fails.
    """
    if not texts:
        return []

    valid_texts = [t.strip() for t in texts if t and t.strip()]
    if not valid_texts:
        raise ValueError("Cannot generate embeddings for empty texts")

    batch_size = settings.EMBED_BATCH_SIZE
    embeddings: List[List[float]] = []
    for start in range(0, len(valid_texts), batch_size):
        batch = valid_texts[start:start + batch_size]
        embeddings.extend(_embed_with_retries(batch, purpose=purpose, user=user, input_type=input_type))
    logger.info(f"Generated {len(embeddings)} embeddings in {-(-len(valid_texts) // batch_size)} request(s)")
    return embeddings
