"""
Utilities for text chunking and embedding generation for semantic search.

Chunk sizes are counted with tiktoken's cl100k_base encoding (OpenAI's), which only
approximates the embedding model's own tokenizer (Qwen3); that is close enough for sizing
500-token chunks well inside the model's 32k-token input limit.
"""
import logging
import time
from typing import List, Tuple
import tiktoken
from django.conf import settings

from .services import llm

logger = logging.getLogger(__name__)


def count_tokens(text: str, model: str = "text-embedding-3-small") -> int:
    """
    Count the number of tokens in a text string.

    Args:
        text: The text to count tokens for
        model: The model to use for encoding (default: text-embedding-3-small)

    Returns:
        Number of tokens in the text
    """
    try:
        encoding = tiktoken.encoding_for_model(model)
    except KeyError:
        # Fallback to cl100k_base encoding if model not found
        encoding = tiktoken.get_encoding("cl100k_base")

    return len(encoding.encode(text))


def chunk_text(
    text: str,
    chunk_size: int = 500,
    overlap: int = 50
) -> List[Tuple[str, int]]:
    """
    Split text into overlapping chunks based on approximate token count.
    Uses character-based chunking with token counting for accuracy.

    Args:
        text: The text to chunk
        chunk_size: Target size of each chunk in tokens
        overlap: Number of tokens to overlap between chunks

    Returns:
        List of tuples (chunk_text, token_count)
    """
    if not text or not text.strip():
        return []

    # Get token encoding
    try:
        logger.info("Loading tiktoken encoding...")
        encoding = tiktoken.encoding_for_model("text-embedding-3-small")
        logger.info("Tiktoken encoding loaded successfully")
    except KeyError:
        logger.warning("Model encoding not found, using cl100k_base")
        encoding = tiktoken.get_encoding("cl100k_base")
    except Exception as e:
        logger.error(f"Failed to load tiktoken encoding: {e}")
        raise

    # Count total tokens
    logger.info(f"Counting tokens for text of length {len(text)} characters...")
    total_tokens = count_tokens(text)
    logger.info(f"Text has {total_tokens} tokens")

    if total_tokens <= chunk_size:
        # Text is small enough to be a single chunk
        logger.info("Text fits in single chunk, returning")
        return [(text, total_tokens)]

    # Use character-based chunking with approximate token count
    # Rough estimate: 1 token ≈ 4 characters for English text
    chars_per_token = len(text) / total_tokens if total_tokens > 0 else 4
    target_chars = int(chunk_size * chars_per_token)
    overlap_chars = int(overlap * chars_per_token)

    logger.info(f"Splitting text using {target_chars} chars/chunk with {overlap_chars} chars overlap...")

    chunks = []
    start = 0

    while start < len(text):
        # Get chunk end position
        end = min(start + target_chars, len(text))

        # Try to break at sentence boundary (only if not at the end)
        if end < len(text):
            # Look for sentence ending in the last 20% of chunk
            search_start = int(start + target_chars * 0.8)
            search_text = text[search_start:end]

            for separator in ['. ', '.\n', '? ', '?\n', '! ', '!\n']:
                pos = search_text.rfind(separator)
                if pos != -1:
                    end = search_start + pos + len(separator)
                    break

        chunk_text = text[start:end].strip()

        # Count actual tokens for this chunk
        chunk_token_count = count_tokens(chunk_text)
        chunks.append((chunk_text, chunk_token_count))

        # Move to next chunk with overlap
        start = end - overlap_chars if end < len(text) else end

        logger.info(f"Created chunk {len(chunks)}: {chunk_token_count} tokens, {len(chunk_text)} chars")

    logger.info(f"Split text into {len(chunks)} chunks")
    return chunks


def chunk_text_with_pages(
    page_texts: List[str],
    chunk_size: int = 500,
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


def generate_embedding(
    text: str, *, purpose: str = "query_embedding", user=None, input_type: str = "query"
) -> List[float]:
    """
    Embed one text, by default as a search query (``llm.query_input`` adds the model's
    query instruction). Returns a unit vector of ``settings.EMBED_DIMENSIONS`` floats.

    Raises:
        ValueError: for empty text.
        Exception: the provider's error if every attempt fails.
    """
    if not text or not text.strip():
        raise ValueError("Cannot generate embedding for empty text")
    return _embed_with_retries([text.strip()], purpose=purpose, user=user, input_type=input_type)[0]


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
