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
    Split text into overlapping chunks based on token count.
    Attempts to split on sentence boundaries when possible.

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
        encoding = tiktoken.encoding_for_model("text-embedding-3-small")
    except KeyError:
        encoding = tiktoken.get_encoding("cl100k_base")

    # Encode the full text
    tokens = encoding.encode(text)
    total_tokens = len(tokens)

    if total_tokens <= chunk_size:
        # Text is small enough to be a single chunk
        return [(text, total_tokens)]

    chunks = []
    start_idx = 0

    while start_idx < total_tokens:
        # Get chunk tokens
        end_idx = min(start_idx + chunk_size, total_tokens)
        chunk_tokens = tokens[start_idx:end_idx]
        chunk_text = encoding.decode(chunk_tokens)

        # Try to find a good breaking point (sentence boundary)
        # Only if we're not at the end and the chunk is near full size
        if end_idx < total_tokens and len(chunk_tokens) >= chunk_size * 0.9:
            # Look for sentence endings in the last 20% of the chunk
            last_portion = chunk_text[int(len(chunk_text) * 0.8):]

            # Try to find sentence endings (period, question mark, exclamation)
            for separator in ['. ', '.\n', '? ', '?\n', '! ', '!\n']:
                split_pos = last_portion.rfind(separator)
                if split_pos != -1:
                    # Found a good split point
                    actual_end = int(len(chunk_text) * 0.8) + split_pos + len(separator)
                    chunk_text = chunk_text[:actual_end]
                    chunk_tokens = encoding.encode(chunk_text)
                    break

        chunks.append((chunk_text.strip(), len(chunk_tokens)))

        # Move start position forward, accounting for overlap
        start_idx = start_idx + len(chunk_tokens) - overlap

        # Ensure we make progress (avoid infinite loop)
        if start_idx <= chunks[-1][1] if len(chunks) > 1 else 0:
            start_idx = end_idx

    logger.info(f"Split text ({total_tokens} tokens) into {len(chunks)} chunks")
    return chunks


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
