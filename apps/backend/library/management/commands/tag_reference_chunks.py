"""
Backfill ``DocumentChunk.is_reference`` on existing documents with zero AI/embedding calls.

Uses the same deterministic heading + bibliography-density classifier as document ingestion
(``library.services.pdf_text.classify_reference_chunks``). Run after migration ``0034`` so
existing papers exclude bibliography pages from related-paper lookups, library search, and
non-citation Q&A without re-embedding.
"""

from django.core.management.base import BaseCommand

from library.models import Document, DocumentChunk
from library.services.pdf_text import classify_reference_chunks


class Command(BaseCommand):
    help = "Classify existing DocumentChunk rows as body vs. reference/bibliography (zero AI calls)."

    def add_arguments(self, parser):
        parser.add_argument("--dry-run", action="store_true", help="Report counts without writing to the database.")
        parser.add_argument("--document-id", type=int, help="Only process one document.")
        parser.add_argument("--user-id", type=int, help="Only process documents owned by this user.")

    def handle(self, *args, **options):
        dry_run = options["dry_run"]
        document_id = options.get("document_id")
        user_id = options.get("user_id")

        docs = Document.objects.filter(has_embeddings=True).only("id", "page_count").order_by("id")
        if document_id:
            docs = docs.filter(id=document_id)
        if user_id:
            docs = docs.filter(owner_id=user_id)

        total_docs = 0
        total_chunks = 0
        total_refs = 0
        total_changed = 0

        for doc in docs.iterator():
            chunks = list(
                DocumentChunk.objects.filter(document_id=doc.id)
                .only("id", "chunk_index", "page_number", "text", "is_reference")
                .order_by("chunk_index")
            )
            if not chunks:
                continue

            flags = classify_reference_chunks(
                [(c.text, c.page_number) for c in chunks],
                total_pages=doc.page_count or None,
            )
            to_update = []
            for chunk, is_ref in zip(chunks, flags):
                if chunk.is_reference != is_ref:
                    chunk.is_reference = is_ref
                    to_update.append(chunk)

            if to_update and not dry_run:
                DocumentChunk.objects.bulk_update(to_update, ["is_reference"], batch_size=500)

            total_docs += 1
            total_chunks += len(chunks)
            total_refs += sum(1 for f in flags if f)
            total_changed += len(to_update)

        prefix = "Dry run: " if dry_run else ""
        self.stdout.write(
            self.style.SUCCESS(
                f"{prefix}{total_docs} document(s), {total_chunks} chunk(s) scanned, "
                f"{total_refs} reference chunk(s) detected, {total_changed} updated."
            )
        )
