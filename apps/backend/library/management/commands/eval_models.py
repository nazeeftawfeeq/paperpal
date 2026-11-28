"""
Compare chat models on the app's prompts: ``python manage.py eval_models``.

Runs the metadata, summary and terms prompts and the document Q&A prompt over a fixed set of
open-access papers (``library/eval/eval_set.json``) against each model, then writes
``results.json`` and ``report.md`` (scores plus the answers side by side, to judge faithfulness
by hand). Every call spends real money on ``LLM_API_KEY``: use ``--dry-run`` first to see the
plan and the input token estimate. See specs/ai-providers.md Phase A.
"""

from __future__ import annotations

import threading
from datetime import datetime
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from library.eval import runner
from library.services import llm

DEFAULT_OUT_ROOT = Path(settings.BASE_DIR) / "eval-results"


class Command(BaseCommand):
    help = "Compare chat models on the app's prompts over a fixed set of papers (costs real money)."

    def add_arguments(self, parser):
        parser.add_argument(
            "--models", default=",".join(runner.DEFAULT_MODELS),
            help="Comma-separated OpenRouter model ids (default: %(default)s).",
        )
        parser.add_argument("--eval-set", default=str(runner.EVAL_SET_PATH), help="Eval set JSON file.")
        parser.add_argument(
            "--papers-dir", default=str(DEFAULT_OUT_ROOT / "papers"),
            help="Where the papers' PDFs are kept (default: %(default)s, gitignored).",
        )
        parser.add_argument(
            "--out", default=None,
            help="Output directory (default: eval-results/<timestamp>, gitignored).",
        )
        parser.add_argument("--questions", type=int, default=None, help="Use only the first N questions per paper.")
        parser.add_argument("--workers", type=int, default=4, help="Parallel requests (default: %(default)s).")
        parser.add_argument("--no-download", action="store_true", help="Fail instead of fetching missing PDFs from arXiv.")
        parser.add_argument("--dry-run", action="store_true", help="Show the plan and a token estimate; call no model.")

    def handle(self, *args, **options):
        models = [m.strip() for m in options["models"].split(",") if m.strip()]
        if not models:
            raise CommandError("--models is empty")
        if not options["dry_run"] and not llm.is_configured():
            raise CommandError("LLM_API_KEY is not set (see apps/backend/.env.example)")

        papers = runner.load_eval_set(Path(options["eval_set"]), max_questions=options["questions"])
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
            self.stdout.write(f"{paper.key}: {len(prep.chunks)} chunks, {len(paper.questions)} questions")

        calls = sum(3 + len(p.paper.questions) for p in prepared)
        tokens = runner.estimate_input_tokens(prepared)
        self.stdout.write(
            f"Plan: {len(models)} models x {calls} calls = {len(models) * calls} calls, "
            f"~{tokens:,} input tokens per model ({', '.join(models)})"
        )
        if options["dry_run"]:
            return

        started_at = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        out_dir = Path(options["out"]) if options["out"] else DEFAULT_OUT_ROOT / datetime.now().strftime("%Y%m%d-%H%M%S")
        done = {"n": 0}
        total = len(models) * calls
        lock = threading.Lock()

        def progress(record: runner.Record) -> None:
            status = "ok" if record.ok else record.error
            with lock:
                done["n"] += 1
                self.stdout.write(
                    f"[{done['n']}/{total}] {record.model} {record.paper} {record.question_id or record.task}: "
                    f"{status} ({record.latency_s:.1f}s)"
                )

        records = runner.run(prepared, models, workers=options["workers"], progress=progress)
        scores = runner.write_results(out_dir, records, prepared, models, started_at=started_at)
        for model in models:
            s = scores[model]
            self.stdout.write(
                f"{model}: errors {s['errors']}, metadata JSON {s['metadata_json_valid']}/{s['papers']}, "
                f"terms JSON {s['terms_json_valid']}/{s['papers']}, cited {s['answers_cited']}/{s['answers']}, "
                f"p50 {s['latency_p50_s']}s, cost ${s['cost_usd']:.4f}"
            )
        self.stdout.write(self.style.SUCCESS(f"Report: {out_dir / 'report.md'}"))
