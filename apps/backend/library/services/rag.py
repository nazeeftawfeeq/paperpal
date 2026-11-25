"""
Retrieval-augmented answering, shared by the two chat endpoints:

- document Q&A (``AIConversationViewSet.ask_ai``): retrieve chunks of one document,
  then answer with page citations, the user's own history and the document's terms;
- page chat (``chat_with_content``, browser extension): answer from the posted page
  text, plus the closest documents from the user's library.

Flow: ``retrieve_chunks()`` -> ``build_document_messages()`` / ``build_page_messages()``
-> ``answer()``. All AI calls go through ``library.services.llm``.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Iterable, Optional, Sequence

from django.db.models import Q, QuerySet
from pgvector.django import CosineDistance

from ..models import DocumentChunk, DocumentShare
from . import llm

# How much of the posted page text goes into the page-chat prompt.
PAGE_CONTEXT_CHARS = 5000
# Length of the library excerpts shown in page chat (prompt and API response).
EXCERPT_CHARS = 200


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


def library_chunks(user) -> QuerySet:
    """Embedded chunks of every document the user owns or that is shared with them directly."""
    shared_ids = list(DocumentShare.objects.filter(user=user).values_list("document_id", flat=True))
    visible = Q(document__owner=user)
    if shared_ids:
        visible |= Q(document_id__in=shared_ids)
    return DocumentChunk.objects.filter(visible, document__has_embeddings=True)


def retrieve_chunks(query_embedding: Sequence[float], chunks: QuerySet, *, limit: int = 5) -> list[RetrievedChunk]:
    """The ``limit`` chunks from ``chunks`` closest to ``query_embedding``, best first."""
    rows = (
        chunks.annotate(distance=CosineDistance("embedding", query_embedding))
        .order_by("distance")
        .select_related("document")[:limit]
    )
    return [
        RetrievedChunk(
            document_id=row.document_id,
            document_title=row.document.title,
            document_extracted_title=row.document.extracted_title,
            page_number=row.page_number + 1,
            text=row.text,
            similarity=float(1 - row.distance),
        )
        for row in rows
    ]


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

def format_history(conversations: Iterable[Any]) -> str:
    """'User: ... / AI: ...' lines for AIConversation rows, oldest first."""
    lines = []
    for conv in conversations:
        lines.append(f"User: {conv.user_question}")
        lines.append(f"AI: {conv.ai_response}")
    return "\n".join(lines)


def build_document_messages(
    document,
    chunks: Sequence[RetrievedChunk],
    question: str,
    *,
    history: str = "",
    terms: Sequence[str] = (),
) -> list[dict]:
    """Messages for answering ``question`` about ``document`` from its retrieved ``chunks``."""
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

Guidelines:
- Answer based ONLY on the information in the provided excerpts
- Cite page numbers when referencing specific information (e.g., "According to page 5...")
- If the answer cannot be found in the excerpts, say so clearly
- Be concise but thorough
- Use a helpful, academic tone
- Use the exact terminology from the document (don't paraphrase technical terms)"""

    context = "\n\n".join(f"[Page {chunk.page_number}]: {chunk.text}" for chunk in chunks)
    history_section = f"Previous conversation with this user:\n{history}\n" if history else ""
    user_prompt = f"""Relevant excerpts from the document:

{context}

{history_section}
Current question: {question}

Please provide a helpful answer based on the excerpts above."""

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
) -> list[dict]:
    """Messages for answering ``question`` about a web page, with related library documents."""
    system_prompt = (
        "You are a helpful research assistant. "
        "Answer the user's question based on the provided content."
    )
    context = f"Content from {title} ({url}):\n{content[:PAGE_CONTEXT_CHARS]}"
    if related:
        lines = [f"- {chunk.document_title}: {chunk.text[:EXCERPT_CHARS]}" for chunk in related]
        context += "\n\nRelated documents from user's library:\n" + "\n".join(lines)

    return [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": f"{context}\n\nQuestion: {question}"},
    ]


# ---------------------------------------------------------------------------
# Answer
# ---------------------------------------------------------------------------

def answer(messages: list[dict], *, purpose: str, user: Optional[Any], max_tokens: int) -> llm.ChatResult:
    return llm.chat(messages, purpose=purpose, user=user, temperature=0.7, max_tokens=max_tokens)
