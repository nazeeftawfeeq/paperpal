"""
Rebuild the embeddings of processed documents and web clips with the current EMBED_MODEL.

Needed after migration 0029 (which drops the old 1536-d OpenAI vectors) and after any change of
embedding model or size. Only the embeddings are redone: no OCR, summary, metadata or terms, so
it costs only the embedding tokens (qwen3-embedding-8b: about $0.01 per million).
"""

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from library.embedding_utils import chunk_text, chunk_text_with_pages
from library.models import Document, ProcessingStatus, WebClip
from library.services import llm
from library.tasks import ai_pages, embed_web_clip, extract_text_with_page_count, generate_embeddings_for_document


class Command(BaseCommand):
    help = "Re-embed processed documents and web clips that have no embeddings (or all of them with --all)."

    def add_arguments(self, parser):
        parser.add_argument("--dry-run", action="store_true", help="Count chunks and tokens without any AI call.")
        parser.add_argument("--all", action="store_true", help="Also redo items that already have embeddings.")
        parser.add_argument("--user-id", type=int, help="Only this user's documents and clips.")

    def handle(self, *args, **options):
        dry_run, redo_all, user_id = options["dry_run"], options["all"], options.get("user_id")
        if not settings.ENABLE_EMBEDDINGS:
            raise CommandError("ENABLE_EMBEDDINGS is off.")
        if not dry_run and not llm.is_configured("embed"):
            raise CommandError("LLM_API_KEY is not set, so nothing can be embedded.")

        documents = Document.objects.filter(processing_status=ProcessingStatus.COMPLETED).order_by("id")
        clips = WebClip.objects.exclude(extracted_text="").order_by("id")
        if not redo_all:
            documents = documents.filter(has_embeddings=False)
            clips = clips.filter(has_embeddings=False)
        if user_id:
            documents = documents.filter(owner_id=user_id)
            clips = clips.filter(owner_id=user_id)

        self.stdout.write(
            f"{'Dry run: ' if dry_run else ''}{documents.count()} document(s) and {clips.count()} web clip(s) "
            f"to embed with {settings.EMBED_MODEL} at {settings.EMBED_DIMENSIONS} dimensions."
        )
        totals = {"items": 0, "chunks": 0, "tokens": 0, "failed": 0}

        for document in documents.iterator():
            full_text, page_count, page_texts = extract_text_with_page_count(document)
            fresh_extract = bool(full_text.strip())
            if not fresh_extract:
                full_text, page_texts = document.full_text or "", None
            if not full_text.strip():
                self.stdout.write(f"  document {document.id}: no text, skipped")
                continue
            if dry_run:
                # Only the first MAX_PAGES_PER_DOC pages are embedded (generate_embeddings_for_document).
                chunks = (
                    chunk_text_with_pages(ai_pages(page_texts), settings.CHUNK_SIZE, settings.CHUNK_OVERLAP) if page_texts
                    else chunk_text(full_text, settings.CHUNK_SIZE, settings.CHUNK_OVERLAP)
                )
                self._count(totals, f"document {document.id}", len(chunks), sum(c[1] for c in chunks), dry_run=True)
                continue
            try:
                count = generate_embeddings_for_document(document, full_text, page_texts)
                if fresh_extract:
                    update_fields = []
                    if document.full_text != full_text:
                        document.full_text = full_text
                        update_fields.append("full_text")
                    if page_count and document.page_count != page_count:
                        document.page_count = page_count
                        update_fields.append("page_count")
                    if update_fields:
                        document.save(update_fields=update_fields)
            except Exception as exc:
                self._failed(totals, f"document {document.id}", exc)
                continue
            self._count(totals, f"document {document.id}", count)

        for clip in clips.iterator():
            if dry_run:
                chunks = chunk_text(clip.extracted_text, settings.CHUNK_SIZE, settings.CHUNK_OVERLAP)
                self._count(totals, f"web clip {clip.id}", len(chunks), sum(c[1] for c in chunks), dry_run=True)
                continue
            try:
                count = embed_web_clip(clip)
            except Exception as exc:
                self._failed(totals, f"web clip {clip.id}", exc)
                continue
            self._count(totals, f"web clip {clip.id}", count)

        summary = f"{totals['items']} item(s), {totals['chunks']} chunk(s)"
        if dry_run:
            summary += f", about {totals['tokens']:,} tokens (tiktoken estimate)"
        if totals["failed"]:
            summary += f", {totals['failed']} failed"
        self.stdout.write((self.style.WARNING if totals["failed"] else self.style.SUCCESS)(summary))

    def _count(self, totals, label, chunks, tokens=0, *, dry_run=False):
        totals["items"] += 1
        totals["chunks"] += chunks
        totals["tokens"] += tokens
        suffix = f" (~{tokens:,} tokens)" if dry_run else ""
        self.stdout.write(f"  {label}: {chunks} chunk(s){suffix}")

    def _failed(self, totals, label, exc):
        totals["failed"] += 1
        self.stderr.write(f"  {label}: failed ({type(exc).__name__}: {exc})")
