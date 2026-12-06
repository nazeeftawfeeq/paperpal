"""
Benchmark single-document retrieval quality on ``eval_set.json`` (24 answerable questions):
``python manage.py eval_retrieval [--dry-run] [--compare-bare] [--calibrate-demo]``.

Measures ``hit@1``, ``hit@3``, ``hit@5``, ``hit@6``, and ``MRR@10`` across dense contextual
embeddings, PostgreSQL English FTS, and hybrid RRF fusion using the app's real PDFium
extraction and 300-token sentence-aware chunker. Spends ~$0.001 on embeddings.
"""

from __future__ import annotations

import statistics
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from library.eval import retrieval, runner
from library.services import llm

DEFAULT_PAPERS_DIR = Path(settings.BASE_DIR) / "eval-results" / "papers"


class Command(BaseCommand):
    help = "Benchmark dense, FTS, and hybrid RRF retrieval on eval_set.json (costs ~$0.001)."

    def add_arguments(self, parser):
        parser.add_argument("--eval-set", default=str(runner.EVAL_SET_PATH), help="Eval set JSON file.")
        parser.add_argument(
            "--papers-dir", default=str(DEFAULT_PAPERS_DIR),
            help="Where the papers' PDFs are kept (default: %(default)s, gitignored).",
        )
        parser.add_argument("--no-download", action="store_true", help="Fail instead of fetching missing PDFs.")
        parser.add_argument("--compare-bare", action="store_true", help="Also embed without title prefix.")
        parser.add_argument("--dry-run", action="store_true", help="Show chunk/token plan without calling OpenRouter.")
        parser.add_argument("--verbose-misses", action="store_true", help="List questions not hit at rank 1.")

    def handle(self, *args, **options):
        if not options["dry_run"] and not llm.is_configured():
            raise CommandError("LLM_API_KEY is not set (see apps/backend/.env.example)")

        papers = runner.load_eval_set(Path(options["eval_set"]))
        prepared = []
        for paper in papers:
            try:
                pdf = runner.ensure_pdf(paper, Path(options["papers_dir"]), download=not options["no_download"])
            except Exception as exc:
                raise CommandError(f"Could not get {paper.key} ({paper.arxiv_id}): {exc}") from exc
            prep = runner.prepare_paper(paper, pdf)
            if not prep.chunks:
                raise CommandError(f"{pdf} has no extractable text")
            prepared.append(prep)
            answerable = sum(1 for q in paper.questions if q.answerable)
            self.stdout.write(
                f"{paper.key}: {len(prep.chunks)} chunks (CHUNK_SIZE={settings.CHUNK_SIZE}, "
                f"OVERLAP={settings.CHUNK_OVERLAP}), {answerable} answerable questions"
            )

        est_tokens = retrieval.estimate_embedding_tokens(prepared)
        self.stdout.write(
            f"Plan: embed {sum(len(p.chunks) for p in prepared)} chunks + "
            f"{sum(1 for p in prepared for q in p.paper.questions if q.answerable)} queries "
            f"(~{est_tokens:,} tokens, model={settings.EMBED_MODEL})"
        )
        if options["dry_run"]:
            return

        metrics, dists = retrieval.run_retrieval_eval(prepared, compare_bare=options["compare_bare"])

        self.stdout.write("")
        self.stdout.write(f"{'Mode':<20} {'hit@1':>6} {'hit@3':>6} {'hit@5':>6} {'hit@6':>6} {'MRR@10':>8}")
        self.stdout.write("-" * 58)
        for m in metrics:
            self.stdout.write(
                f"{m.mode:<20} {m.hit1:>3}/{m.total:<2} {m.hit3:>3}/{m.total:<2} "
                f"{m.hit5:>3}/{m.total:<2} {m.hit6:>3}/{m.total:<2} {m.mrr10:>8.3f}"
            )
            if options["verbose_misses"]:
                for d in m.details:
                    if d.first_hit_rank != 1:
                        self.stdout.write(
                            f"  [{m.mode}] {d.question_id}: rank={d.first_hit_rank} "
                            f"(top1_cos={d.top1_cosine:.3f}) — {d.question}"
                        )

        in_scores = sorted(dists["in_paper_top1"])
        off_scores = sorted(dists["off_paper_top1"])
        if in_scores and off_scores:
            self.stdout.write("")
            self.stdout.write(
                f"In-paper top-1 cosine:  min={in_scores[0]:.3f}  p25={in_scores[len(in_scores)//4]:.3f}  "
                f"median={statistics.median(in_scores):.3f}  max={in_scores[-1]:.3f}"
            )
            self.stdout.write(
                f"Off-paper top-1 cosine: min={off_scores[0]:.3f}  median={statistics.median(off_scores):.3f}  "
                f"p90={off_scores[int(len(off_scores)*0.9)]:.3f}  max={off_scores[-1]:.3f}"
            )
