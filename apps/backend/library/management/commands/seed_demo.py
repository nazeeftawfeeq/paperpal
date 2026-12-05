"""
Seed the public demo account's library (library/demo/): nine open-access papers, processed, and
three saved web articles, embedded, with sample annotations, notebook pages, AI conversations,
three folders and reading positions.

    python manage.py seed_demo                  # download + process what's missing, then reset
    python manage.py seed_demo --reset-only     # only put the sample content back (no AI, no download)
    python manage.py seed_demo --reprocess      # run the pipeline again on every paper, re-embed the articles

Processing spends real AI money, but little (about $0.02 for all nine papers and the articles),
and counts towards today's AI_DAILY_BUDGET_USD. If AI is off or over budget the papers and
articles are still added, without summaries (papers) or AI search; run the command again later
to finish them.
"""
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from library import quotas
from library.demo.content import DEMO_ARTICLES, DEMO_PAPERS
from library.demo.seed import (
    DemoSeedError,
    demo_articles,
    demo_documents,
    demo_user,
    reset_demo_content,
    seed_demo_library,
)


class Command(BaseCommand):
    help = "Add the demo account's papers (downloaded and processed) and articles, and reset its sample content."

    def add_arguments(self, parser):
        parser.add_argument(
            "--papers-dir", default=None,
            help=f"Where the PDFs are cached (default: DEMO_PAPERS_DIR, {settings.DEMO_PAPERS_DIR}).",
        )
        parser.add_argument("--reset-only", action="store_true", help="Only reset the sample content.")
        parser.add_argument(
            "--reprocess", action="store_true", help="Process every paper and embed every article again (AI cost).",
        )

    def handle(self, *args, **options):
        if options["reset_only"]:
            report = reset_demo_content()
            if report is None:
                raise CommandError("There is no demo user yet: run seed_demo without --reset-only first.")
            self._report(report)
            return

        reason = quotas.ai_unavailable_reason()
        if reason:
            self.stdout.write(self.style.WARNING(
                f"AI is unavailable ({reason}): new papers are added without summaries or AI search. "
                "Run seed_demo again once it is back."
            ))
        try:
            report = seed_demo_library(
                Path(options["papers_dir"]) if options["papers_dir"] else None,
                reprocess=options["reprocess"],
                log=self.stdout.write,
            )
        except DemoSeedError as exc:
            raise CommandError(str(exc)) from exc

        documents = demo_documents(demo_user())
        for paper in DEMO_PAPERS:
            document = documents[paper.key]
            state = document.processing_status
            if document.ai_skipped:
                state += ", AI skipped"
            self.stdout.write(
                f"  {paper.title[:60]:<60}  {document.page_count:>3} pages  {document.chunk_count:>3} chunks  {state}"
            )
        articles = demo_articles(demo_user())
        for article in DEMO_ARTICLES:
            clip = articles[article.key]
            chunks = clip.chunks.count()
            self.stdout.write(
                f"  {article.title[:60]:<60}  {clip.reading_time_minutes:>3} min    {chunks:>3} chunks  "
                f"{'completed' if chunks else 'no AI search'}"
            )
        self._report(report)

    def _report(self, report):
        self.stdout.write(self.style.SUCCESS(
            f"Demo reset: {report.documents} papers, {report.articles} articles, {report.annotations} annotations, "
            f"{report.comments} replies, "
            f"{report.notes} notebook pages, {report.conversations} AI conversations, {report.folders} folders, "
            f"{report.reading_states} reading positions."
        ))
        for skipped in report.skipped:
            self.stdout.write(self.style.WARNING(f"  skipped {skipped}"))
