import os
import json
import tempfile
import logging
from pathlib import Path
from typing import Optional, Dict, Any

from celery import shared_task
from django.conf import settings
from django.utils import timezone
from tenacity import retry, stop_after_attempt, wait_exponential

import pypdf
import ocrmypdf
from openai import OpenAI

from .models import Document, ProcessingStatus

logger = logging.getLogger(__name__)


# ============================================================================
# HELPER FUNCTIONS
# ============================================================================

def update_status(document: Document, status: str, progress: int):
    """Update document processing status and progress."""
    document.processing_status = status
    document.processing_progress = progress
    document.save(update_fields=['processing_status', 'processing_progress'])
    logger.info(f"Document {document.id}: {status} ({progress}%)")


def extract_text_with_page_count(document: Document) -> tuple[str, int]:
    """
    Extract text from PDF using pypdf and return page count.

    Returns:
        tuple[str, int]: (extracted_text, page_count)
    """
    try:
        with document.file.open('rb') as f:
            reader = pypdf.PdfReader(f)
            page_count = len(reader.pages)
            text_parts = []

            for page in reader.pages:
                text = page.extract_text()
                if text:
                    text_parts.append(text)

            full_text = '\n\n'.join(text_parts)
            chars_per_page = len(full_text) / page_count if page_count > 0 else 0
            logger.info(
                f"Document {document.id}: Extracted {len(full_text)} characters "
                f"from {page_count} pages ({chars_per_page:.1f} chars/page)"
            )
            return full_text, page_count
    except Exception as e:
        logger.error(f"Document {document.id}: pypdf extraction failed: {e}")
        return "", 0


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


def run_ocr_and_overwrite(document: Document, force: bool = False):
    """
    Run OCRmyPDF on the document and overwrite the original file in R2.

    Args:
        document: Document to process
        force: If True, use force_ocr (rasterize). If False, use redo_ocr (preserve quality).
    """
    mode = "force_ocr" if force else "redo_ocr"
    logger.info(f"Document {document.id}: Starting OCR processing (mode={mode})")

    # Download from R2 to temp file
    with tempfile.NamedTemporaryFile(suffix='.pdf', delete=False) as tmp_in:
        document.file.seek(0)
        tmp_in.write(document.file.read())
        tmp_in_path = tmp_in.name

    # Create output path
    tmp_out_path = tmp_in_path.replace('.pdf', '_ocr.pdf')

    try:
        # Run OCRmyPDF with redo_ocr or force_ocr
        # Note: redo_ocr is incompatible with deskew/clean, so only use those with force_ocr
        if force:
            # force_ocr mode: full rasterization with all enhancements
            ocrmypdf.ocr(
                tmp_in_path,
                tmp_out_path,
                force_ocr=True,
                skip_text=False,
                deskew=True,            # Only with force_ocr
                rotate_pages=True,
                optimize=1,
                tesseract_timeout=300,
            )
        else:
            # redo_ocr mode: preserve quality, minimal processing
            ocrmypdf.ocr(
                tmp_in_path,
                tmp_out_path,
                redo_ocr=True,
                skip_text=False,
                rotate_pages=True,
                optimize=1,
                tesseract_timeout=300,
            )

        # Upload back to R2 (overwrite original)
        with open(tmp_out_path, 'rb') as f:
            document.file.save(document.file.name, f, save=True)

        logger.info(f"Document {document.id}: OCR completed (mode={mode})")

    except Exception as e:
        logger.error(f"Document {document.id}: OCR failed (mode={mode}): {e}")

        # If redo_ocr failed and we haven't tried force_ocr yet, retry with force
        if not force:
            logger.info(f"Document {document.id}: Retrying with force_ocr")
            # Clean up temp files first
            if os.path.exists(tmp_in_path):
                os.remove(tmp_in_path)
            if os.path.exists(tmp_out_path):
                os.remove(tmp_out_path)
            # Retry with force
            return run_ocr_and_overwrite(document, force=True)
        raise
    finally:
        # Cleanup temp files
        if os.path.exists(tmp_in_path):
            os.remove(tmp_in_path)
        if os.path.exists(tmp_out_path):
            os.remove(tmp_out_path)


def extract_metadata_with_llm(text: str) -> Dict[str, Any]:
    """Extract title, author, and publication year using GPT-4o-mini."""
    if not settings.OPENAI_API_KEY:
        logger.warning("OPENAI_API_KEY not set, skipping metadata extraction")
        return {}

    client = OpenAI(api_key=settings.OPENAI_API_KEY)

    # Use first 3000 characters (usually contains title/author/abstract)
    prompt_text = text[:3000]

    for attempt in range(3):
        try:
            response = client.chat.completions.create(
                model="gpt-4o-mini",
                messages=[
                    {
                        "role": "system",
                        "content": (
                            "Extract the following metadata from this research paper/document:\n"
                            "- title: The document title\n"
                            "- author: Author name(s)\n"
                            "- year: Publication year (integer)\n\n"
                            "Return ONLY valid JSON with these keys. If a field cannot be determined, omit it or use null."
                        )
                    },
                    {
                        "role": "user",
                        "content": prompt_text
                    }
                ],
                response_format={"type": "json_object"},
                temperature=0.1,
                max_tokens=300
            )

            result = json.loads(response.choices[0].message.content)
            logger.info(f"Metadata extracted: {result}")
            return result
        except Exception as e:
            logger.error(f"Metadata extraction attempt {attempt + 1} failed: {e}")
            if attempt == 2:  # Last attempt
                return {}
            import time
            time.sleep(2 ** attempt)  # Exponential backoff

    return {}


def generate_summary_with_llm(text: str) -> str:
    """Generate a short summary using GPT-4o-mini."""
    if not settings.OPENAI_API_KEY:
        logger.warning("OPENAI_API_KEY not set, skipping summarization")
        return ""

    client = OpenAI(api_key=settings.OPENAI_API_KEY)

    # Truncate to ~8000 tokens worth of text (GPT-4o-mini has 128k context but we keep it reasonable)
    max_chars = 30000
    truncated = text[:max_chars]

    for attempt in range(3):
        try:
            response = client.chat.completions.create(
                model="gpt-4o-mini",
                messages=[
                    {
                        "role": "system",
                        "content": (
                            "You are a research assistant. Summarize this document in 1-2 concise paragraphs. "
                            "Focus on the main findings, methodology, and conclusions. "
                            "Be clear and informative."
                        )
                    },
                    {
                        "role": "user",
                        "content": truncated
                    }
                ],
                temperature=0.3,
                max_tokens=300
            )

            summary = response.choices[0].message.content.strip()
            logger.info(f"Summary generated: {len(summary)} characters")
            return summary
        except Exception as e:
            logger.error(f"Summary generation attempt {attempt + 1} failed: {e}")
            if attempt == 2:  # Last attempt
                return ""
            import time
            time.sleep(2 ** attempt)  # Exponential backoff

    return ""


# ============================================================================
# MAIN PROCESSING TASK
# ============================================================================

@shared_task(bind=True, max_retries=3)
def process_document_task(self, document_id: int):
    """
    Main processing task for documents.

    Steps:
    1. Extract text + page count with pypdf (20% progress)
    2. Assess if OCR is needed based on text quality
    3. If needed, run OCRmyPDF (40% progress)
    4. Extract metadata with LLM (60% progress)
    5. Generate summary with LLM (80% progress)
    6. Mark as completed (100% progress)
    """
    try:
        document = Document.objects.get(id=document_id)
        logger.info(f"Starting processing for document {document.id}: {document.title}")

        # Step 1: Text Extraction + Page Count
        update_status(document, ProcessingStatus.EXTRACTING_TEXT, 20)
        extracted_text, page_count = extract_text_with_page_count(document)

        # Save page count immediately
        document.page_count = page_count
        document.save(update_fields=['page_count'])

        # Step 2: Assess if OCR is needed
        needs_ocr, ocr_reason = should_run_ocr(extracted_text, page_count)
        logger.info(
            f"Document {document.id}: OCR assessment - "
            f"needs_ocr={needs_ocr}, reason={ocr_reason}"
        )

        if needs_ocr:
            logger.info(f"Document {document.id}: Running OCR ({ocr_reason})")
            update_status(document, ProcessingStatus.RUNNING_OCR, 40)

            if settings.ENABLE_OCR:
                run_ocr_and_overwrite(document, force=False)  # Try redo_ocr first
                extracted_text, page_count = extract_text_with_page_count(document)
                document.was_ocr_processed = True
                document.page_count = page_count  # Update after OCR
                document.save(update_fields=['was_ocr_processed', 'page_count'])
            else:
                logger.warning(f"Document {document.id}: OCR disabled in settings")

        # Save extracted text
        document.full_text = extracted_text
        document.save(update_fields=['full_text'])

        if not extracted_text.strip():
            raise Exception("No text could be extracted from PDF")

        # Step 3: Metadata Extraction
        update_status(document, ProcessingStatus.SUMMARIZING, 60)
        metadata = extract_metadata_with_llm(extracted_text)

        if metadata:
            # Handle title
            title = metadata.get('title')
            if title:
                document.extracted_title = str(title)[:500]

            # Handle author (could be string or list)
            author = metadata.get('author')
            if author:
                if isinstance(author, list):
                    document.author = ', '.join(str(a) for a in author)[:500]
                else:
                    document.author = str(author)[:500]

            # Handle year
            year = metadata.get('year')
            if year and isinstance(year, (int, str)):
                try:
                    document.publication_year = int(year)
                except (ValueError, TypeError):
                    pass

            document.save(update_fields=['extracted_title', 'author', 'publication_year'])

        # Step 4: Summarization
        update_status(document, ProcessingStatus.SUMMARIZING, 80)
        summary = generate_summary_with_llm(extracted_text)

        if summary:
            document.summary = summary
            document.save(update_fields=['summary'])

        # Step 5: Mark as completed
        update_status(document, ProcessingStatus.COMPLETED, 100)
        document.processed_at = timezone.now()
        document.save(update_fields=['processed_at'])

        logger.info(f"Document {document.id}: Processing completed successfully")

    except Document.DoesNotExist:
        logger.error(f"Document {document_id} not found")
        raise

    except Exception as e:
        logger.error(f"Document {document_id}: Processing failed: {e}")

        try:
            document = Document.objects.get(id=document_id)
            document.processing_status = ProcessingStatus.FAILED
            document.processing_error = str(e)[:500]
            document.save(update_fields=['processing_status', 'processing_error'])
        except:
            pass

        # Retry the task if retries remaining
        if self.request.retries < self.max_retries:
            raise self.retry(exc=e, countdown=60)  # Retry after 60 seconds
        else:
            raise
