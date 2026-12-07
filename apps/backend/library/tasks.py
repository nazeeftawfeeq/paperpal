import os
import json
import tempfile
import logging
from pathlib import Path
from typing import Optional, Dict, Any
from datetime import datetime, timedelta

import botocore.exceptions
import django.db
import openai
from celery import shared_task
from django.conf import settings
from django.db import transaction
from django.utils import timezone
from django.core.exceptions import ValidationError
from django.core.files.base import ContentFile, File
from tenacity import retry, stop_after_attempt, wait_exponential

import pypdf
import ocrmypdf
from . import quotas
from .services import llm, pdf_text

from .models import Document, DocumentChunk, ProcessingStatus, Annotation, AnnotationKind, WebClip, WebClipChunk

logger = logging.getLogger(__name__)


# ============================================================================
# HELPER FUNCTIONS
# ============================================================================

# AI provider errors worth retrying: network problems, timeouts, rate limits and 5xx.
# Anything else (bad input, auth, our own bugs) fails the same way on every retry.
TRANSIENT_AI_ERRORS = (
    openai.APIConnectionError,  # includes APITimeoutError
    openai.RateLimitError,
    openai.InternalServerError,
)

# Errors that may succeed on a later attempt: the above, plus network trouble reaching
# storage (R2) or the database. Tasks retry only these, so a deterministic failure
# doesn't re-run (and re-pay for) the AI steps.
TRANSIENT_ERRORS = TRANSIENT_AI_ERRORS + (
    ConnectionError,
    TimeoutError,
    botocore.exceptions.ConnectionError,  # includes EndpointConnectionError, timeouts
    django.db.OperationalError,
)


def update_status(document: Document, status: str, progress: int):
    """Update document processing status and progress."""
    document.processing_status = status
    document.processing_progress = progress
    document.save(update_fields=['processing_status', 'processing_progress'])
    logger.info(f"Document {document.id}: {status} ({progress}%)")


def extract_text_with_page_count(document: Document) -> tuple[str, int, list[str]]:
    """
    Extract cleaned per-page text from a PDF using ``pypdfium2`` (with ``pypdf`` fallback).

    Returns:
        tuple[str, int, list[str]]: (extracted_text, page_count, page_texts)
    """
    try:
        with document.file.open('rb') as f:
            full_text, page_count, page_texts = pdf_text.extract_pdf_pages(f)
        chars_per_page = len(full_text) / page_count if page_count > 0 else 0
        logger.info(
            f"Document {document.id}: Extracted {len(full_text)} characters "
            f"from {page_count} pages ({chars_per_page:.1f} chars/page)"
        )
        return full_text, page_count, page_texts
    except Exception as e:
        logger.error(f"Document {document.id}: PDF text extraction failed: {e}")
        return "", 0, []


def should_run_ocr(extracted_text: str, page_count: int) -> tuple[bool, str]:
    """
    Determine if OCR is needed based on text quality metrics.

    Args:
        extracted_text: Text extracted via pypdf
        page_count: Number of pages in PDF

    Returns:
        tuple[bool, str]: (should_run_ocr, reason)
    """
    # Strategy: Always OCR
    if settings.OCR_STRATEGY == 'always':
        return True, "strategy_always"

    # Strategy: Never OCR
    if settings.OCR_STRATEGY == 'never':
        return False, "strategy_never"

    # Strategy: Smart (default)
    if not extracted_text.strip():
        return True, "no_text_found"

    if page_count == 0:
        return True, "no_pages_detected"

    # Calculate characters per page
    chars_per_page = len(extracted_text) / page_count
    min_threshold = settings.OCR_MIN_CHARS_PER_PAGE

    if chars_per_page < min_threshold:
        return True, f"sparse_text_{chars_per_page:.1f}_cpp_below_{min_threshold}"

    return False, f"sufficient_text_{chars_per_page:.1f}_cpp"


def _original_filename(stored_name: str) -> str:
    """'documents/user_1/<uuid>__paper.pdf' -> 'paper.pdf' (see models.doc_upload_to)."""
    base = Path(stored_name).name
    prefix, sep, rest = base.partition("__")
    return rest if sep and len(prefix) == 36 else base


def _pdf_page_count(path: str) -> int:
    """Return page count of a local PDF file (best-effort; 0 if unreadable)."""
    try:
        with open(path, 'rb') as f:
            return len(pypdf.PdfReader(f).pages)
    except Exception:
        try:
            import pikepdf
            with pikepdf.open(path) as pdf:
                return len(pdf.pages)
        except Exception:
            return 0


def run_ocr_and_overwrite(
    document: Document,
    force: bool = False,
    page_count: Optional[int] = None,
    max_pages: Optional[int] = None,
) -> int:
    """
    Run OCRmyPDF v17 (without Ghostscript) on the document and replace its stored file
    with the searchable OCR'd PDF.

    Uses ``rasterizer="pypdfium"`` and ``output_type="pdf"`` so Ghostscript is never
    required, caps processing at ``settings.OCR_MAX_PAGES`` pages to guard worker CPU,
    tries ``redo_ocr`` first and falls back to ``force_ocr`` on failure, and reports
    local OCR page usage via ``llm.report_local_ocr_usage``.

    The new file is saved under a fresh key (doc_upload_to adds a new uuid) with the
    original filename, and the old object is deleted so it isn't orphaned in storage.

    Args:
        document: Document to process
        force: If True, use force_ocr (rasterize). If False, try redo_ocr first and fall back to force_ocr.
        page_count: Known page count from pypdf (inspected from the PDF if omitted or 0).
        max_pages: OCR at most this many pages (the owner's OCR quota left); OCR_MAX_PAGES caps it too.

    Returns:
        int: Number of pages OCR'd.
    """
    tmp_in_path: Optional[str] = None
    tmp_out_path: Optional[str] = None

    try:
        # Copy from storage (local or R2) to a temp file once. Open the file afresh: an
        # earlier `with document.file.open()` (text extraction) leaves the FieldFile closed.
        with tempfile.NamedTemporaryFile(suffix='.pdf', delete=False) as tmp_in:
            tmp_in_path = tmp_in.name
            with document.file.open('rb') as src:
                tmp_in.write(src.read())

        tmp_out_path = tmp_in_path.replace('.pdf', '_ocr.pdf')

        total_pages = page_count if (page_count is not None and page_count > 0) else _pdf_page_count(tmp_in_path)
        quota_capped = max_pages is not None and max_pages < settings.OCR_MAX_PAGES
        max_pages = max(1, min(settings.OCR_MAX_PAGES, max_pages)) if max_pages is not None else settings.OCR_MAX_PAGES
        ocr_pages_arg: Optional[str] = None
        if total_pages > max_pages:
            ocr_pages_arg = f"1-{max_pages}"
            logger.warning(
                "Document %s has %s pages, exceeding %s (%s); OCRing only pages %s",
                document.id, total_pages, "the owner's OCR quota" if quota_capped else "OCR_MAX_PAGES",
                max_pages, ocr_pages_arg,
            )

        base_kwargs: Dict[str, Any] = {
            "skip_text": False,
            "output_type": "pdf",
            "rasterizer": "pypdfium",
            "ocr_engine": settings.OCR_ENGINE,
            "rotate_pages": True,
            "optimize": 1,
            "jobs": settings.OCR_JOBS,
            "tesseract_timeout": 300,
            "progress_bar": False,
        }
        if ocr_pages_arg:
            base_kwargs["pages"] = ocr_pages_arg

        modes = ("force_ocr",) if force else ("redo_ocr", "force_ocr")
        completed_mode: Optional[str] = None

        for idx, mode in enumerate(modes):
            logger.info(
                "Document %s: Starting OCR processing (mode=%s, engine=%s, jobs=%s, pages=%s)",
                document.id, mode, settings.OCR_ENGINE, settings.OCR_JOBS, ocr_pages_arg or "all",
            )
            mode_kwargs = dict(base_kwargs)
            if mode == "force_ocr":
                # force_ocr mode: full rasterization via pypdfium2 with deskew
                mode_kwargs["force_ocr"] = True
                mode_kwargs["deskew"] = True
            else:
                # redo_ocr mode: preserve quality; redo_ocr is incompatible with deskew/clean
                mode_kwargs["redo_ocr"] = True

            try:
                ocrmypdf.ocr(tmp_in_path, tmp_out_path, **mode_kwargs)
                completed_mode = mode
                break
            except Exception as e:
                logger.error("Document %s: OCR failed (mode=%s): %s", document.id, mode, e)
                if os.path.exists(tmp_out_path):
                    os.remove(tmp_out_path)
                if idx + 1 < len(modes):
                    logger.info("Document %s: Retrying with %s", document.id, modes[idx + 1])
                    continue
                raise

        # Store the OCR'd PDF, then remove the original object
        old_name = document.file.name
        with open(tmp_out_path, 'rb') as f:
            document.file.save(_original_filename(old_name), File(f), save=False)
        # The OCR'd PDF has a different size, which the storage quotas count.
        document.size_bytes = document.file.size
        document.save(update_fields=['file', 'size_bytes'])
        if old_name and old_name != document.file.name:
            try:
                document.file.storage.delete(old_name)
            except Exception:
                logger.warning("Document %s: could not delete pre-OCR file %s", document.id, old_name, exc_info=True)

        if total_pages <= 0:
            total_pages = _pdf_page_count(tmp_out_path)
        pages_ocrd = min(total_pages, max_pages) if total_pages > 0 else 0
        llm.report_local_ocr_usage(
            pages=pages_ocrd,
            engine=settings.OCR_ENGINE,
            user=document.owner_id,
        )
        logger.info("Document %s: OCR completed (mode=%s, pages_ocrd=%s)", document.id, completed_mode, pages_ocrd)
        return pages_ocrd
    finally:
        # Cleanup temp files reliably on both success and failure
        if tmp_in_path and os.path.exists(tmp_in_path):
            os.remove(tmp_in_path)
        if tmp_out_path and os.path.exists(tmp_out_path):
            os.remove(tmp_out_path)


METADATA_SYSTEM_PROMPT = (
    "Extract the following metadata from this research paper/document:\n"
    "- title: The document title\n"
    "- author: Author full name(s), comma-separated in 'First Last' order if multiple. "
    "Strip any superscript affiliation letters, footnote numbers, or symbols that PDF text "
    "extraction merges onto the end of names (e.g., 'Jane Smitha,1, John Doea,*' before an "
    "'a Department of...' affiliation line -> 'Jane Smith, John Doe'). Omit affiliations, "
    "emails, ORCID IDs, and markers like *, †, ‡.\n"
    "- year: Publication year (integer)\n"
    "- doi: DOI identifier (if present)\n"
    "- journal: Journal or conference name (if present)\n"
    "- volume: Volume number (if present)\n"
    "- issue: Issue number (if present)\n"
    "- pages: Page range (e.g., '123-145' or '123' if present)\n"
    "- url: URL or web address (if present)\n"
    "- publisher: Publisher name (if present)\n\n"
    "Return ONLY a valid JSON object with these keys. If a field cannot be determined, omit it or use null."
)

SUMMARY_SYSTEM_PROMPT = """You are a research assistant. Summarize this academic paper and suggest starter questions a reader might ask about it.

Return ONLY a JSON object with this exact shape:
{
  "summary": "A clear, concise 1-2 paragraph summary focusing on the main findings, methodology, and conclusions.",
  "suggested_questions": [
    "First specific question about the paper's core contribution or mechanism?",
    "Second specific question about the methodology, experiments, or evidence?",
    "Third specific question about a key result, comparison, or limitation?"
  ]
}

Rules for suggested_questions:
- Write 3 or 4 concise, self-contained questions (under 90 characters each) grounded in this paper's actual content.
- Never ask what an author's name, institution, or journal means.
- Focus on concepts, methods, findings, comparisons, or limitations discussed in the paper.
- Return ONLY the JSON object, no markdown fences or extra text."""

# Parameters for the pipeline's chat calls, shared with the model eval (eval_models).
METADATA_PARAMS = {"temperature": 0.1, "max_tokens": 500}
SUMMARY_PARAMS = {"temperature": 0.3, "max_tokens": 750}
MAX_SUGGESTED_QUESTIONS = 4
MAX_SUGGESTED_QUESTION_CHARS = 140


def clean_suggested_questions(raw) -> list[str]:
    """Normalise an LLM's ``suggested_questions`` list (deduped, non-empty, bounded)."""
    if not isinstance(raw, list):
        return []
    seen: set[str] = set()
    cleaned: list[str] = []
    for item in raw:
        if not isinstance(item, str):
            continue
        q = " ".join(item.split()).strip()
        if len(q) < 6 or len(q) > MAX_SUGGESTED_QUESTION_CHARS:
            continue
        key = q.lower()
        if key in seen:
            continue
        seen.add(key)
        cleaned.append(q)
        if len(cleaned) >= MAX_SUGGESTED_QUESTIONS:
            break
    return cleaned


def parse_summary_reply(raw_text: str) -> tuple[str, list[str]]:
    """
    Parse the summary LLM reply into ``(summary, suggested_questions)``.

    Prefers the structured JSON object ``{"summary": ..., "suggested_questions": [...]}``,
    and falls back gracefully to plain-text prose if a model replies without JSON.
    """
    text = (raw_text or "").strip()
    if not text:
        return "", []
    try:
        parsed = llm.parse_json(text)
    except ValueError:
        return text, []
    if isinstance(parsed, dict):
        raw_summary = parsed.get("summary")
        if isinstance(raw_summary, str) and raw_summary.strip():
            return raw_summary.strip(), clean_suggested_questions(parsed.get("suggested_questions"))
    return text, []


def metadata_messages(text: str) -> list[dict]:
    """Messages for metadata extraction. The start of a paper holds the title, authors and abstract."""
    return [
        {"role": "system", "content": METADATA_SYSTEM_PROMPT},
        {"role": "user", "content": text[:settings.METADATA_CHARS_LIMIT]},
    ]


def summary_messages(text: str) -> list[dict]:
    """Messages for the document summary (input bounded by SUMMARY_CHARS_LIMIT, ~8k tokens)."""
    return [
        {"role": "system", "content": SUMMARY_SYSTEM_PROMPT},
        {"role": "user", "content": text[:settings.SUMMARY_CHARS_LIMIT]},
    ]


def extract_metadata_with_llm(text: str, user=None) -> Dict[str, Any]:
    """
    Extract title, author, publication year and citation metadata with the chat model.

    Asks for JSON mode and parses the reply tolerantly (``llm.chat_json``). Tries 3 times,
    then gives up with ``{}`` so processing goes on without metadata.
    """
    if not llm.is_configured():
        logger.warning("LLM_API_KEY not set, skipping metadata extraction")
        return {}

    for attempt in range(3):
        try:
            data, _ = llm.chat_json(
                metadata_messages(text), purpose="metadata", user=user, **METADATA_PARAMS
            )
            if not isinstance(data, dict):
                raise ValueError(f"metadata reply is a {type(data).__name__}, not an object")
            logger.info(f"Metadata extracted: {data}")
            return data
        except llm.AIUnavailable:
            raise  # AI is off or over budget: the pipeline skips its AI steps
        except Exception as e:
            logger.error(f"Metadata extraction attempt {attempt + 1} failed: {e}")
            if attempt == 2:  # Last attempt
                return {}
            import time
            time.sleep(2 ** attempt)  # Exponential backoff

    return {}


def generate_summary_and_questions_with_llm(text: str, user=None) -> tuple[str, list[str]]:
    """Generate a short summary and 3-4 starter AI questions in one chat call (3 attempts)."""
    if not llm.is_configured():
        logger.warning("LLM_API_KEY not set, skipping summarization")
        return "", []

    for attempt in range(3):
        try:
            response = llm.chat(
                summary_messages(text), purpose="summary", user=user, **SUMMARY_PARAMS
            )
            summary, questions = parse_summary_reply(response.text)
            logger.info(
                f"Summary generated: {len(summary)} characters, {len(questions)} suggested questions"
            )
            return summary, questions
        except llm.AIUnavailable:
            raise
        except Exception as e:
            logger.error(f"Summary generation attempt {attempt + 1} failed: {e}")
            if attempt == 2:  # Last attempt
                return "", []
            import time
            time.sleep(2 ** attempt)  # Exponential backoff

    return "", []


def generate_summary_with_llm(text: str, user=None) -> str:
    """Generate a short summary with the chat model (3 attempts, then ``""``)."""
    summary, _ = generate_summary_and_questions_with_llm(text, user=user)
    return summary


def generate_embeddings_for_document(document: Document, full_text: str, page_texts: list[str] = None) -> int:
    """
    Generate embeddings for a document by chunking its text and creating DocumentChunk objects.

    Args:
        document: The Document instance
        full_text: The full text content to chunk and embed
        page_texts: Optional list of per-page text for page tracking

    Returns:
        int: Number of chunks created

    Raises:
        Exception: If embedding generation fails
    """
    if not settings.ENABLE_EMBEDDINGS:
        logger.info(f"Document {document.id}: Embeddings disabled, skipping")
        return 0

    if not llm.is_configured("embed"):
        logger.warning(f"Document {document.id}: LLM_API_KEY not set, skipping embeddings")
        return 0

    if not full_text or not full_text.strip():
        logger.warning(f"Document {document.id}: No text available for embedding generation")
        return 0

    # Only the first MAX_PAGES_PER_DOC pages are embedded (cost cap); later pages stay readable.
    if page_texts and len(page_texts) > settings.MAX_PAGES_PER_DOC:
        page_texts = ai_pages(page_texts)
        full_text = "\n\n".join(page_texts)

    try:
        # Import here to avoid circular imports
        from .embedding_utils import chunk_text, chunk_text_with_pages, generate_embeddings_batch

        # Step 1: Chunk the text with page tracking if available
        logger.info(f"Document {document.id}: Chunking text for embeddings")

        if page_texts:
            # Use page-aware chunking
            chunks = chunk_text_with_pages(
                page_texts,
                chunk_size=settings.CHUNK_SIZE,
                overlap=settings.CHUNK_OVERLAP
            )
            has_page_info = True
        else:
            # Fallback to traditional chunking
            chunks_basic = chunk_text(
                full_text,
                chunk_size=settings.CHUNK_SIZE,
                overlap=settings.CHUNK_OVERLAP
            )
            # Convert to format with page_number=0
            chunks = [(text, tokens, 0) for text, tokens in chunks_basic]
            has_page_info = False

        if not chunks:
            logger.warning(f"Document {document.id}: No chunks generated")
            return 0

        logger.info(f"Document {document.id}: Generated {len(chunks)} chunks (page_aware={has_page_info})")

        # Step 2: Generate contextualized embeddings in batch (stored chunk.text stays clean prose)
        doc_title = (document.extracted_title or document.title or "").strip()
        embed_inputs = [_contextualize_chunk(doc_title, text) for text, _, _ in chunks]
        logger.info(f"Document {document.id}: Generating embeddings for {len(embed_inputs)} chunks")

        embeddings = generate_embeddings_batch(embed_inputs, user=document.owner_id)

        # Step 3 & 4: Atomically replace chunks and update document metadata
        logger.info(f"Document {document.id}: Replacing chunks and updating metadata")
        ref_flags = pdf_text.classify_reference_chunks(
            [(text, page_number) for text, _, page_number in chunks],
            total_pages=len(page_texts) if page_texts else (document.page_count or None),
        )
        chunk_objects = [
            DocumentChunk(
                document=document,
                chunk_index=idx,
                page_number=page_number,
                text=text,
                embedding=embedding,
                token_count=token_count,
                is_reference=is_ref,
            )
            for idx, ((text, token_count, page_number), embedding, is_ref) in enumerate(
                zip(chunks, embeddings, ref_flags)
            )
        ]
        with transaction.atomic():
            document.chunks.all().delete()
            DocumentChunk.objects.bulk_create(chunk_objects)
            document.has_embeddings = True
            document.embeddings_generated_at = timezone.now()
            document.chunk_count = len(chunk_objects)
            document.save(update_fields=['has_embeddings', 'embeddings_generated_at', 'chunk_count'])

        logger.info(
            f"Document {document.id}: Successfully created {len(chunk_objects)} chunks with embeddings"
        )
        return len(chunk_objects)

    except Exception as e:
        logger.error(f"Document {document.id}: Embedding generation failed: {e}")
        # Mark as no embeddings but don't fail the entire processing
        document.has_embeddings = False
        document.save(update_fields=['has_embeddings'])
        raise


# ============================================================================
# MAIN PROCESSING TASK
# ============================================================================

class ProcessingError(Exception):
    """A failure whose message is safe to show the owner and sharees (``processing_error``)."""


def ai_pages(page_texts: list[str]) -> list[str]:
    """The pages the AI steps read: the first ``MAX_PAGES_PER_DOC`` (later pages stay readable)."""
    return list(page_texts[:settings.MAX_PAGES_PER_DOC])


def apply_metadata(document: Document, metadata: Dict[str, Any]) -> None:
    """
    Store the LLM's metadata reply on the document (best-effort, truncated to the columns).

    Only fills bibliographic fields that are currently blank/None on ``document``, so
    authoritative metadata supplied at upload time (e.g. from the Chrome extension) is preserved.

    Each value is checked against its model field first and dropped if it doesn't pass:
    ``Document.save()`` runs ``full_clean()``, so one bad value (an invalid URL) would otherwise
    fail the whole document.
    """
    if not metadata:
        return
    values: Dict[str, Any] = {}

    title = metadata.get('title')
    if title:
        values['extracted_title'] = str(title)[:500]

    # Author could be a string or a list
    author = metadata.get('author')
    if author:
        if isinstance(author, list):
            values['author'] = ', '.join(str(a) for a in author)[:500]
        else:
            values['author'] = str(author)[:500]

    year = metadata.get('year')
    if year and isinstance(year, (int, str)):
        try:
            values['publication_year'] = int(year)
        except (ValueError, TypeError):
            pass

    # Citation fields
    for field, limit in (('doi', 100), ('journal', 300), ('volume', 50), ('issue', 50), ('pages', 50), ('publisher', 300)):
        value = metadata.get(field)
        if value:
            values[field] = str(value)[:limit]

    url = metadata.get('url')
    if url:
        url_str = str(url).strip()
        # Add https:// if URL doesn't have a scheme
        if url_str and not url_str.startswith(('http://', 'https://')):
            url_str = 'https://' + url_str
        if url_str.startswith(('http://', 'https://')):
            values['url'] = url_str[:2000]

    updated_fields: list[str] = []
    for name, value in values.items():
        existing = getattr(document, name)
        if existing is not None and (not isinstance(existing, str) or existing.strip()):
            continue
        try:
            setattr(document, name, Document._meta.get_field(name).clean(value, document))
            updated_fields.append(name)
        except ValidationError:
            logger.info(f"Document {document.id}: ignoring the metadata {name} {str(value)[:80]!r}: not valid")

    if updated_fields:
        document.save(update_fields=updated_fields)


def run_ai_steps(document: Document, text: str, page_texts: list[str]) -> None:
    """
    Metadata, summary, embeddings and technical terms, from the pages the AI may read.
    Raises ``llm.AIUnavailable`` if AI goes off (kill switch, daily budget) on the way.
    """
    # Metadata Extraction (60%)
    update_status(document, ProcessingStatus.EXTRACTING_METADATA, 60)
    apply_metadata(document, extract_metadata_with_llm(text, user=document.owner_id))

    # Summarization + starter AI questions (75%)
    update_status(document, ProcessingStatus.SUMMARIZING, 75)
    summary, suggested_questions = generate_summary_and_questions_with_llm(text, user=document.owner_id)
    summary_updates: list[str] = []
    if summary:
        document.summary = summary
        summary_updates.append('summary')
    if suggested_questions:
        document.suggested_questions = suggested_questions
        summary_updates.append('suggested_questions')
    if summary_updates:
        document.save(update_fields=summary_updates)

    # Embeddings (90%)
    update_status(document, ProcessingStatus.GENERATING_EMBEDDINGS, 90)
    try:
        chunk_count = generate_embeddings_for_document(document, text, page_texts)
        logger.info(f"Document {document.id}: Created {chunk_count} embedding chunks")
    except llm.AIUnavailable:
        raise
    except Exception as e:
        # Log but don't fail the entire task if embeddings fail
        logger.error(f"Document {document.id}: Embedding generation failed but continuing: {e}")

    # Technical terms for voice transcription and RAG prompts (falls back to a regex)
    try:
        from .services.voice_service import extract_terms_with_llm

        terms = extract_terms_with_llm(text, max_terms=75, user=document.owner_id)
        if terms:
            # Stored under "all" for ASR, plus "concepts" (excluding author/org names) when separated
            payload: Dict[str, Any] = {"all": list(terms)}
            concepts = getattr(terms, "concepts", None)
            if concepts is not None:
                payload["concepts"] = list(concepts)
            document.technical_terms = payload
            document.save(update_fields=['technical_terms'])
            logger.info(f"Document {document.id}: Extracted {len(terms)} technical terms with LLM")
    except Exception as e:
        # Don't fail processing if term extraction fails
        logger.warning(f"Document {document.id}: Technical term extraction failed: {e}")


@shared_task(bind=True, max_retries=3)
def process_document_task(self, document_id: int):
    """
    Main processing task for documents.

    Steps:
    1. Extract text + page count with pypdf (20% progress)
    2. Assess if OCR is needed based on text quality
    3. If needed, run OCRmyPDF (40% progress), within the owner's ``QUOTA_OCR_PAGES``
    4. Extract metadata with LLM (60% progress - shows "Extracting Metadata")
    5. Generate summary with LLM (75% progress - shows "Generating Summary")
    6. Generate embeddings (90% progress - shows "Generating Embeddings")
    7. Mark as completed (100% progress)

    Steps 4-6 (and the terms) read only the first ``MAX_PAGES_PER_DOC`` pages, and are skipped
    when AI is off or over today's budget (``ai_skipped``; the document is still completed, so
    it can be read and annotated, and ``retry_processing`` runs them later). What was left out
    is described in ``processing_note``.
    """
    try:
        document = Document.objects.select_related('owner').get(id=document_id)
        logger.info(f"Starting processing for document {document.id}: {document.title}")
        notes: list[str] = []
        document.processing_note = ""
        document.ai_skipped = False
        document.save(update_fields=['processing_note', 'ai_skipped'])

        # Step 1: Text Extraction + Page Count
        update_status(document, ProcessingStatus.EXTRACTING_TEXT, 20)
        extracted_text, page_count, page_texts = extract_text_with_page_count(document)

        # Save page count immediately
        document.page_count = page_count
        document.save(update_fields=['page_count'])

        # Step 2: Assess if OCR is needed
        needs_ocr, ocr_reason = should_run_ocr(extracted_text, page_count)
        logger.info(
            f"Document {document.id}: OCR assessment - "
            f"needs_ocr={needs_ocr}, reason={ocr_reason}"
        )

        ocr_quota_used_up = False
        if needs_ocr:
            if not settings.ENABLE_OCR:
                logger.warning(f"Document {document.id}: OCR disabled in settings")
            else:
                ocr_left = quotas.ocr_pages_left(document.owner)
                if ocr_left == 0:
                    ocr_quota_used_up = True
                    logger.warning(f"Document {document.id}: OCR skipped, owner's OCR page quota is used up")
                    notes.append(
                        f"OCR was skipped: your {settings.QUOTA_OCR_PAGES} pages of OCR for scanned PDFs are used up."
                    )
                else:
                    logger.info(f"Document {document.id}: Running OCR ({ocr_reason})")
                    update_status(document, ProcessingStatus.RUNNING_OCR, 40)
                    pages_ocrd = run_ocr_and_overwrite(
                        document, force=False, page_count=page_count, max_pages=ocr_left,
                    )  # Try redo_ocr first
                    extracted_text, page_count, page_texts = extract_text_with_page_count(document)
                    document.was_ocr_processed = True
                    document.page_count = page_count  # Update after OCR
                    document.save(update_fields=['was_ocr_processed', 'page_count'])
                    if ocr_left is not None and ocr_left < settings.OCR_MAX_PAGES and pages_ocrd < page_count:
                        notes.append(f"Only the first {pages_ocrd} pages were OCR'd (your OCR page quota).")

        # Save extracted text
        document.full_text = extracted_text
        document.save(update_fields=['full_text'])

        if not extracted_text.strip():
            if ocr_quota_used_up:
                raise ProcessingError(
                    "No text could be extracted: this looks like a scanned PDF, and your "
                    f"{settings.QUOTA_OCR_PAGES} pages of OCR are used up."
                )
            raise Exception("No text could be extracted from PDF")

        # The AI steps read the first MAX_PAGES_PER_DOC pages only (cost cap).
        ai_page_texts = ai_pages(page_texts)
        ai_text = "\n\n".join(ai_page_texts) if len(page_texts) > len(ai_page_texts) else extracted_text
        if len(page_texts) > len(ai_page_texts):
            logger.info(
                f"Document {document.id}: {page_count} pages, AI steps read the first {len(ai_page_texts)} (MAX_PAGES_PER_DOC)"
            )
            notes.append(
                f"Only the first {len(ai_page_texts)} of {page_count} pages were summarised and indexed for AI answers."
            )

        # Steps 3-5: the AI steps, unless AI is off or over today's budget.
        ai_reason = quotas.ai_unavailable_reason()
        if ai_reason is None:
            try:
                run_ai_steps(document, ai_text, ai_page_texts)
            except llm.AIUnavailable as e:
                ai_reason = e.reason
        if ai_reason is not None:
            logger.warning(f"Document {document.id}: AI steps skipped (AI unavailable: {ai_reason})")
            document.ai_skipped = True
            notes.append(
                "The summary and AI search were skipped because PaperPal's AI is paused. Retry processing later."
            )

        # Step 6: Mark as completed
        document.processing_note = " ".join(notes)[:500]
        document.save(update_fields=['processing_note', 'ai_skipped'])
        update_status(document, ProcessingStatus.COMPLETED, 100)
        document.processed_at = timezone.now()
        document.save(update_fields=['processed_at'])

        logger.info(f"Document {document.id}: Processing completed successfully")

    except Document.DoesNotExist:
        logger.error(f"Document {document_id} not found")
        raise

    except Exception as e:
        will_retry = isinstance(e, TRANSIENT_ERRORS) and self.request.retries < self.max_retries
        if will_retry:
            logger.warning(f"Document {document_id}: transient error, retrying in 60s: {e}")
        else:
            logger.exception(f"Document {document_id}: Processing failed: {e}")

        try:
            document = Document.objects.get(id=document_id)
            if will_retry:
                # Not FAILED yet: the UI only offers Retry for failed docs, so this also
                # stops a manual retry from starting a second pipeline alongside ours.
                document.processing_status = ProcessingStatus.PENDING
                document.save(update_fields=['processing_status'])
            else:
                document.processing_status = ProcessingStatus.FAILED
                # Shown to the owner and to anyone the document is shared with, so no raw
                # exception text here (only a ProcessingError's own message). The full
                # traceback is in the worker log.
                document.processing_error = str(e) if isinstance(e, ProcessingError) else "Processing failed."
                document.save(update_fields=['processing_status', 'processing_error'])
        except Exception:
            logger.exception(f"Document {document_id}: could not record the failure")

        if will_retry:
            raise self.retry(exc=e, countdown=60)
        raise


# ============================================================================
# PDF EXPORT TASK
# ============================================================================

@shared_task(bind=True, max_retries=2)
def export_pdf_with_annotations_task(self, document_id: int, user_id: int, options: Dict) -> Dict:
    """
    Export a PDF document with annotations and watermark.

    Args:
        document_id: ID of the document to export
        user_id: ID of the user requesting the export
        options: Export configuration dict

    Returns:
        Dict with download_url, expires_at, file_size, etc.
    """
    try:
        from django.contrib.auth import get_user_model
        from .services.pdf_export import export_pdf_with_annotations
        from django.core.files.storage import default_storage

        User = get_user_model()

        logger.info(f"Starting PDF export for document {document_id} by user {user_id}")

        # Get document and user
        document = Document.objects.get(id=document_id)
        user = User.objects.get(id=user_id)

        # The view checked access too; check again in case it changed since.
        from .permissions import effective_role_for_document
        if effective_role_for_document(user, document) is None:
            raise PermissionError("User does not have permission to export this document")

        annotations = Annotation.objects.filter(document=document)
        annotation_filters = options.get('annotation_filters') or {}
        annotations = annotations.filter(kind__in=annotation_filters.get('kinds') or [k for k, _ in AnnotationKind.choices])

        include_own = annotation_filters.get('include_own', True)
        include_others = annotation_filters.get('include_others', False)
        if include_own and not include_others:
            annotations = annotations.filter(user=user)
        elif include_others and not include_own:
            annotations = annotations.exclude(user=user)
        elif not include_own and not include_others:
            annotations = annotations.none()

        annotations_data = [
            {
                'id': a.id,
                'client_id': str(a.client_id),
                'kind': a.kind,
                'page_index': a.page_index,
                'rects': a.rects,
                'ink': a.ink,
                'text': a.text,
                'comment': a.comment,
                'color': a.color,
                'font_size': a.font_size,
                'created_at': a.created_at,
                'updated_at': a.updated_at,
                'user': {
                    'id': a.user.id,
                    'username': a.user.username,
                    'first_name': a.user.first_name or '',
                    'last_name': a.user.last_name or '',
                },
                'comments': [
                    {
                        'id': c.id,
                        'body': c.body,
                        'created_at': c.created_at,
                        'edited_at': c.edited_at,
                        'user': {
                            'id': c.user.id,
                            'username': c.user.username,
                            'first_name': c.user.first_name or '',
                            'last_name': c.user.last_name or '',
                        },
                    }
                    for c in a.comments.all()
                ],
            }
            for a in annotations.select_related('user').prefetch_related('comments__user').order_by('sort_key')
        ]

        # Add user and document to options for watermark templates (as dicts, not model instances)
        options['user'] = {
            'id': user.id,
            'username': user.username,
            'email': user.email,
            'first_name': user.first_name or '',
            'last_name': user.last_name or '',
        }
        options['document'] = {
            'id': document.id,
            'title': document.title,
        }

        # Download original PDF to temp file
        with tempfile.NamedTemporaryFile(suffix='.pdf', delete=False) as tmp_file, document.file.open('rb') as src:
            tmp_file.write(src.read())
            tmp_pdf_path = tmp_file.name

        try:
            # Export PDF with annotations
            logger.info(f"Document {document_id}: Exporting with {len(annotations_data)} annotations")
            output_buffer = export_pdf_with_annotations(
                tmp_pdf_path,
                annotations_data,
                options
            )

            # Generate unique filename
            timestamp = datetime.now().strftime('%Y%m%d_%H%M%S')
            base_name = os.path.splitext(document.title)[0]
            export_filename = f"{base_name}_annotated_{timestamp}.pdf"

            # Save to storage (temporary location with expiration)
            storage_path = f"exports/{user_id}/{export_filename}"

            # Save the exported PDF
            saved_path = default_storage.save(
                storage_path,
                ContentFile(output_buffer.getvalue())
            )

            # Generate signed URL with expiration (24 hours)
            download_url = default_storage.url(saved_path)

            # Get file size
            file_size = len(output_buffer.getvalue())

            logger.info(
                f"Document {document_id}: Export completed successfully. "
                f"File size: {file_size} bytes, Path: {saved_path}"
            )

            return {
                'success': True,
                'download_url': download_url,
                'file_path': saved_path,
                'file_size': file_size,
                'filename': export_filename,
                'expires_at': (datetime.now() + timedelta(hours=24)).isoformat(),
                'annotation_count': len(annotations_data),
            }

        finally:
            # Cleanup temp file
            if os.path.exists(tmp_pdf_path):
                os.remove(tmp_pdf_path)

    except Document.DoesNotExist:
        logger.error(f"Document {document_id} not found for export")
        return {
            'success': False,
            'error': 'Document not found'
        }

    except PermissionError:
        logger.warning("User %s may not export document %s", user_id, document_id)
        return {'success': False, 'error': 'Not permitted to export this document'}

    except Exception as e:
        logger.error(f"PDF export failed for document {document_id}: {e}", exc_info=True)

        # Retry the task if retries remaining
        if self.request.retries < self.max_retries:
            raise self.retry(exc=e, countdown=30)  # Retry after 30 seconds

        # The status endpoint returns this to the client, so keep it generic (details are logged above).
        return {
            'success': False,
            'error': 'Export failed'
        }


@shared_task
def cleanup_expired_exports():
    """
    Delete export files older than 1 hour.

    This is a safety net for orphaned exports. Most files should be deleted
    when users close the export modal, but this catches edge cases like:
    - Browser crashes
    - Page refreshes during export
    - Users leaving tabs open
    - Network errors preventing DELETE request
    """
    from django.core.files.storage import default_storage

    cutoff_time = timezone.now() - timedelta(hours=1)
    deleted_count = 0
    deleted_size = 0
    errors = []

    try:
        # List all user directories in exports/
        directories, _ = default_storage.listdir('exports')

        for user_dir in directories:
            user_exports_path = f'exports/{user_dir}'

            try:
                # List files in this user's export directory
                _, files = default_storage.listdir(user_exports_path)

                for filename in files:
                    file_path = f'{user_exports_path}/{filename}'

                    try:
                        # Get file modification time
                        modified_time = default_storage.get_modified_time(file_path)

                        if modified_time < cutoff_time:
                            # Get size before deleting for logging
                            try:
                                file_size = default_storage.size(file_path)
                                deleted_size += file_size
                            except Exception:
                                pass  # Size not critical for deletion

                            # Delete the file
                            default_storage.delete(file_path)
                            deleted_count += 1
                            logger.info(f"Cleanup: deleted orphaned export {file_path}")

                    except Exception as e:
                        error_msg = f"Failed to process {file_path}: {str(e)}"
                        logger.error(error_msg)
                        errors.append(error_msg)

            except Exception as e:
                error_msg = f"Failed to list files in {user_exports_path}: {str(e)}"
                logger.error(error_msg)
                errors.append(error_msg)

    except Exception as e:
        error_msg = f"Failed to list export directories: {str(e)}"
        logger.error(error_msg)
        errors.append(error_msg)

    # Log summary
    deleted_size_mb = deleted_size / (1024 * 1024)
    logger.info(
        f"Export cleanup complete: deleted {deleted_count} files "
        f"({deleted_size_mb:.2f} MB), {len(errors)} errors"
    )

    return {
        'deleted_count': deleted_count,
        'deleted_size_bytes': deleted_size,
        'deleted_size_mb': round(deleted_size_mb, 2),
        'errors': errors
    }


@shared_task
def reset_demo_account():
    """
    Nightly (beat, ``DEMO_RESET_HOUR_UTC``): throw away what demo visitors changed and put the
    demo library's sample annotations, notebook and AI conversation back. No AI calls.
    """
    from .demo.seed import reset_demo_content

    report = reset_demo_content()
    if report is None:
        logger.info("Demo reset: there is no demo user (run manage.py seed_demo)")
        return None
    for skipped in report.skipped:
        logger.warning(f"Demo reset: skipped {skipped}")
    logger.info(
        f"Demo reset: {report.documents} papers, {report.articles} articles, {report.annotations} annotations, "
        f"{report.conversations} conversations"
    )
    return {
        "documents": report.documents,
        "articles": report.articles,
        "annotations": report.annotations,
        "skipped": len(report.skipped),
    }


CONTEXT_TITLE_MAX_CHARS = 160


def _contextualize_chunk(title: str, text: str) -> str:
    """
    Prepend a compact document/article title to the text sent to the embedding model so
    cross-document retrieval knows which paper a chunk belongs to, while stored chunk.text
    remains clean, verbatim prose.
    """
    clean_title = " ".join((title or "").split())[:CONTEXT_TITLE_MAX_CHARS].strip()
    return f"{clean_title}\n\n{text}" if clean_title else text


def embed_web_clip(clip: WebClip) -> int:
    """
    Chunk and embed a web clip's text into WebClipChunks, replacing any it had.
    Returns the number of chunks. Raises the provider's error if embedding fails.
    """
    from .embedding_utils import chunk_text, generate_embeddings_batch

    content = (clip.extracted_text or "").strip()
    raw_chunks = chunk_text(content, chunk_size=settings.CHUNK_SIZE, overlap=settings.CHUNK_OVERLAP)
    chunks = [(text.strip(), tokens) for text, tokens in raw_chunks if text and text.strip()]
    embed_inputs = [_contextualize_chunk(clip.title, text) for text, _ in chunks]
    embeddings = generate_embeddings_batch(
        embed_inputs, purpose="web_clip_embeddings", user=clip.owner_id
    ) if chunks else []
    chunk_objects = [
        WebClipChunk(web_clip=clip, chunk_index=index, text=text, embedding=embedding, token_count=tokens)
        for index, ((text, tokens), embedding) in enumerate(zip(chunks, embeddings))
    ]
    with transaction.atomic():
        WebClipChunk.objects.filter(web_clip=clip).delete()
        WebClipChunk.objects.bulk_create(chunk_objects)
        clip.has_embeddings = bool(chunk_objects)
        clip.save(update_fields=['has_embeddings'])
    logger.info(f"Web clip {clip.id}: created {len(chunk_objects)} chunks")
    return len(chunk_objects)


@shared_task(bind=True, max_retries=3)
def process_web_clip_task(self, web_clip_id: int):
    """
    Summarise a web clip and embed its text into WebClipChunks.

    Queued by clip_from_web / chat_with_content after the clip is saved, so the
    request returns without waiting on the LLM. Safe to retry: a summary that
    already exists is kept and chunks are rebuilt from scratch.

    With AI off or over today's budget the clip is completed without a summary or
    chunks (``manage.py reembed`` embeds clips that have none).
    """
    try:
        clip = WebClip.objects.get(id=web_clip_id)
    except WebClip.DoesNotExist:
        logger.warning(f"Web clip {web_clip_id} no longer exists; skipping processing")
        return {'status': 'missing', 'web_clip_id': web_clip_id}

    content = (clip.extracted_text or "").strip()
    clip.processing_status = ProcessingStatus.SUMMARIZING
    clip.save(update_fields=['processing_status'])

    try:
        ai_reason = quotas.ai_unavailable_reason()
        if ai_reason is not None:
            raise llm.AIUnavailable(ai_reason, quotas.AI_MESSAGES[ai_reason])

        if content and llm.is_configured() and not clip.summary:
            response = llm.chat(
                purpose="web_clip_summary",
                user=clip.owner_id,
                messages=[
                    {"role": "system", "content": "Summarize the following article in 2-3 sentences."},
                    {"role": "user", "content": content[:5000]},
                ],
                max_tokens=200,
            )
            clip.summary = response.text
            clip.save(update_fields=['summary'])

        if content and settings.ENABLE_EMBEDDINGS:
            clip.processing_status = ProcessingStatus.GENERATING_EMBEDDINGS
            clip.save(update_fields=['processing_status'])
            embed_web_clip(clip)

        clip.processing_status = ProcessingStatus.COMPLETED
        clip.save(update_fields=['processing_status'])
        return {'status': 'completed', 'web_clip_id': web_clip_id}

    except llm.AIUnavailable as e:
        logger.warning(f"Web clip {web_clip_id}: AI steps skipped (AI unavailable: {e.reason})")
        clip.processing_status = ProcessingStatus.COMPLETED
        clip.save(update_fields=['processing_status'])
        return {'status': 'ai_skipped', 'web_clip_id': web_clip_id}

    except TRANSIENT_ERRORS as e:
        if self.request.retries < self.max_retries:
            logger.warning(f"Web clip {web_clip_id}: transient error, retrying: {e}")
            raise self.retry(exc=e, countdown=60)
        logger.exception(f"Web clip {web_clip_id}: processing failed after retries")
    except Exception:
        logger.exception(f"Web clip {web_clip_id}: processing failed")

    clip.processing_status = ProcessingStatus.FAILED
    clip.save(update_fields=['processing_status'])
    return {'status': 'failed', 'web_clip_id': web_clip_id}
