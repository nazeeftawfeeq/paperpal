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


def extract_text_pypdf(document: Document) -> str:
    """Extract text from PDF using pypdf."""
    try:
        with document.file.open('rb') as f:
            reader = pypdf.PdfReader(f)
            text_parts = []

            for page in reader.pages:
                text = page.extract_text()
                if text:
                    text_parts.append(text)

            full_text = '\n\n'.join(text_parts)
            logger.info(f"Document {document.id}: Extracted {len(full_text)} characters")
            return full_text
    except Exception as e:
        logger.error(f"Document {document.id}: pypdf extraction failed: {e}")
        return ""


def run_ocr_and_overwrite(document: Document):
    """Run OCRmyPDF on the document and overwrite the original file in R2."""
    logger.info(f"Document {document.id}: Starting OCR processing")

    # Download from R2 to temp file
    with tempfile.NamedTemporaryFile(suffix='.pdf', delete=False) as tmp_in:
        document.file.seek(0)
        tmp_in.write(document.file.read())
        tmp_in_path = tmp_in.name

    # Create output path
    tmp_out_path = tmp_in_path.replace('.pdf', '_ocr.pdf')

    try:
        # Run OCRmyPDF
        ocrmypdf.ocr(
            tmp_in_path,
            tmp_out_path,
            force_ocr=True,   # Force OCR even on pages with vector content
            deskew=True,      # Fix skewed scans
            optimize=1,       # Compress output
        )

        # Upload back to R2 (overwrite original)
        with open(tmp_out_path, 'rb') as f:
            document.file.save(document.file.name, f, save=True)

        logger.info(f"Document {document.id}: OCR completed and file overwritten")

    except Exception as e:
        logger.error(f"Document {document.id}: OCR failed: {e}")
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
    1. Extract text with pypdf (20% progress)
    2. If empty, run OCRmyPDF (40% progress)
    3. Extract metadata with LLM (60% progress)
    4. Generate summary with LLM (80% progress)
    5. Mark as completed (100% progress)
    """
    try:
        document = Document.objects.get(id=document_id)
        logger.info(f"Starting processing for document {document.id}: {document.title}")

        # Step 1: Text Extraction
        update_status(document, ProcessingStatus.EXTRACTING_TEXT, 20)
        extracted_text = extract_text_pypdf(document)

        # Step 2: OCR if needed
        if not extracted_text.strip():
            logger.info(f"Document {document.id}: No text found, running OCR")
            update_status(document, ProcessingStatus.RUNNING_OCR, 40)

            if settings.ENABLE_OCR:
                run_ocr_and_overwrite(document)
                extracted_text = extract_text_pypdf(document)
                document.was_ocr_processed = True
                document.save(update_fields=['was_ocr_processed'])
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
