"""
Utilities for text chunking and embedding generation for semantic search.
"""
import logging
import time
from typing import List, Tuple
import tiktoken
from openai import OpenAI
from django.conf import settings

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


def generate_embedding(text: str) -> List[float]:
    """
    Generate an embedding vector for the given text using OpenAI API.

    Args:
        text: The text to generate an embedding for

    Returns:
        List of floats representing the embedding vector (1536 dimensions)

    Raises:
        Exception: If embedding generation fails after retries
    """
    if not text or not text.strip():
        raise ValueError("Cannot generate embedding for empty text")

    client = OpenAI(api_key=settings.OPENAI_API_KEY)

    # Retry logic with exponential backoff
    max_retries = 3
    for attempt in range(max_retries):
        try:
            response = client.embeddings.create(
                model=settings.EMBEDDING_MODEL,
                input=text.strip(),
                encoding_format="float"
            )

            embedding = response.data[0].embedding
            logger.debug(f"Generated embedding with {len(embedding)} dimensions")
            return embedding

        except Exception as e:
            if attempt == max_retries - 1:
                logger.error(f"Failed to generate embedding after {max_retries} attempts: {e}")
                raise

            wait_time = 2 ** attempt
            logger.warning(f"Embedding generation attempt {attempt + 1} failed: {e}. Retrying in {wait_time}s...")
            time.sleep(wait_time)


def generate_embeddings_batch(texts: List[str]) -> List[List[float]]:
    """
    Generate embeddings for multiple texts in a single API call.
    More efficient than calling generate_embedding() multiple times.

    OpenAI allows up to 2048 inputs per request for text-embedding-3-small.

    Args:
        texts: List of texts to generate embeddings for

    Returns:
        List of embedding vectors, one for each input text

    Raises:
        Exception: If batch embedding generation fails after retries
    """
    if not texts:
        return []

    # Filter out empty texts
    valid_texts = [t.strip() for t in texts if t and t.strip()]
    if not valid_texts:
        raise ValueError("Cannot generate embeddings for empty texts")

    # OpenAI limit is 2048 inputs per request, but we'll use 100 as a safe batch size
    batch_size = 100
    if len(valid_texts) > batch_size:
        logger.warning(
            f"Batch size ({len(valid_texts)}) exceeds recommended limit ({batch_size}). "
            f"Consider splitting into multiple batches."
        )

    client = OpenAI(api_key=settings.OPENAI_API_KEY)

    # Retry logic with exponential backoff
    max_retries = 3
    for attempt in range(max_retries):
        try:
            response = client.embeddings.create(
                model=settings.EMBEDDING_MODEL,
                input=valid_texts,
                encoding_format="float"
            )

            # Extract embeddings in order
            embeddings = [item.embedding for item in response.data]
            logger.info(f"Generated {len(embeddings)} embeddings in batch")
            return embeddings

        except Exception as e:
            if attempt == max_retries - 1:
                logger.error(f"Failed to generate batch embeddings after {max_retries} attempts: {e}")
                raise

            wait_time = 2 ** attempt
            logger.warning(f"Batch embedding attempt {attempt + 1} failed: {e}. Retrying in {wait_time}s...")
            time.sleep(wait_time)
