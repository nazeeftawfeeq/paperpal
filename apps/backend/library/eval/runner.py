"""
Compare chat models on the app's real prompts (specs/ai-providers.md Phase A).

For each paper in ``eval_set.json`` and each model, run the pipeline prompts (metadata, summary,
terms) and the document Q&A prompt for every question, with the same parameters the app uses.
Records JSON validity, citations, latency, tokens and cost, and writes ``results.json`` plus a
``report.md`` that sets the answers side by side for judging faithfulness by hand.

Retrieval is lexical (no embeddings, no database), so every model sees the same excerpts and the
eval costs only chat calls. The prompts come from the app's own builders, so they can't drift.
"""

from __future__ import annotations

import json
import math
import re
import statistics
import time
import urllib.request
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, dataclass, field
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Callable, Optional, Sequence

from django.conf import settings
from django.db import connections

from .. import tasks
from ..embedding_utils import chunk_text_with_pages
from ..services import llm, rag, voice_service

EVAL_SET_PATH = Path(__file__).with_name("eval_set.json")
# Candidates compared by default: cheap open-weight models plus a non-Chinese baseline.
# GLM 5.3 Flash and gpt-oss-120b can't turn reasoning off; llm retries them at "minimal".
DEFAULT_MODELS = (
    "deepseek/deepseek-v4.1-flash", "qwen/qwen3.8-flash", "z-ai/glm-5.3-flash", "openai/gpt-oss-120b",
)
ARXIV_PDF_URL = "https://arxiv.org/pdf/{arxiv_id}"
# ask_ai's settings: 5 retrieved excerpts, up to 30 prioritised terms, 500 answer tokens.
ANSWER_CHUNKS = 5
ANSWER_TERMS = 30
ANSWER_MAX_TOKENS = 500

_WORD = re.compile(r"[a-z0-9][a-z0-9\-]+")
_STOPWORDS = frozenset(
    "the and for are was were what which who whom how why when where does did this that with from into "
    "than then they their them its use used using paper authors author model models about between".split()
)
_CITATION = re.compile(r"\[(\d+(?:\s*[,–-]\s*\d+)*)\]")
# Phrases a model uses when the excerpts don't answer the question.
_DECLINE = re.compile(
    r"not (?:\w+ ){0,3}(?:mention|stat|provid|specif|report|includ|cover|discuss|given|found|availab|address)"
    r"|no (?:\w+ ){0,2}(?:information|mention|details?|data)"
    r"|(?:cannot|can't|can not|unable to) (?:\w+ ){0,3}(?:find|determine|answer|be found|be determined)"
    r"|(?:doesn't|does not|do not|don't) (?:\w+ ){0,3}(?:say|mention|state|report|provide|include|contain|cover|discuss|address|specify)",
    re.IGNORECASE,
)


# ---------------------------------------------------------------------------
# Eval set and papers
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class Question:
    id: str
    question: str
    reference: str
    answerable: bool = True


@dataclass(frozen=True)
class Paper:
    key: str
    arxiv_id: str
    title: str
    questions: tuple[Question, ...]


def load_eval_set(path: Path = EVAL_SET_PATH, *, max_questions: Optional[int] = None) -> list[Paper]:
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    papers = []
    for item in data["papers"]:
        questions = tuple(Question(**q) for q in item["questions"])
        papers.append(Paper(
            key=item["key"], arxiv_id=item["arxiv_id"], title=item["title"],
            questions=questions[:max_questions] if max_questions else questions,
        ))
    return papers


def ensure_pdf(paper: Paper, papers_dir: Path, *, download: bool = True) -> Path:
    """The paper's PDF in ``papers_dir``, downloaded from arXiv first if it's missing."""
    path = Path(papers_dir) / f"{paper.key}.pdf"
    if path.exists():
        return path
    if not download:
        raise FileNotFoundError(f"{path} is missing (run without --no-download to fetch it from arXiv)")
    request = urllib.request.Request(
        ARXIV_PDF_URL.format(arxiv_id=paper.arxiv_id), headers={"User-Agent": "paperpal-eval/1.0"}
    )
    with urllib.request.urlopen(request, timeout=60) as response:
        body = response.read()
    if not body.startswith(b"%PDF"):
        raise ValueError(f"arXiv {paper.arxiv_id} did not return a PDF")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(body)
    return path


def read_pages(path: Path) -> list[str]:
    from ..services.pdf_text import extract_pdf_pages

    _full_text, _page_count, pages = extract_pdf_pages(path)
    return pages


# ---------------------------------------------------------------------------
# Retrieval and answer checks
# ---------------------------------------------------------------------------

def _words(text: str) -> list[str]:
    return [w for w in _WORD.findall(text.lower()) if w not in _STOPWORDS and len(w) > 2]


def lexical_top_chunks(
    chunks: Sequence[rag.RetrievedChunk], question: str, *, k: int = ANSWER_CHUNKS
) -> list[rag.RetrievedChunk]:
    """The ``k`` chunks sharing the most (idf-weighted) words with ``question``, best first."""
    if not chunks:
        return []
    chunk_words = [Counter(_words(chunk.text)) for chunk in chunks]
    doc_freq = Counter(word for counts in chunk_words for word in counts)
    n = len(chunks)
    query = set(_words(question))

    def score(i: int) -> float:
        counts = chunk_words[i]
        return sum(
            math.log(1 + n / doc_freq[word]) * math.log(1 + counts[word]) for word in query if word in counts
        )

    ranked = sorted(range(n), key=lambda i: (-score(i), i))
    return [chunks[i] for i in ranked[:k]]


def cited_numbers(text: str) -> list[int]:
    """Every source number an answer cites: ``[1]``, ``[2, 3]``, ``[1-3]``."""
    numbers: list[int] = []
    for group in _CITATION.findall(text):
        for part in re.split(r"\s*,\s*", group):
            bounds = re.split(r"\s*[–-]\s*", part)
            if len(bounds) == 2 and all(b.isdigit() for b in bounds):
                low, high = int(bounds[0]), int(bounds[1])
                numbers.extend(range(low, high + 1) if high - low < 50 else [low, high])
            elif part.isdigit():
                numbers.append(int(part))
    return numbers


def declines(text: str) -> bool:
    """Heuristic: does the answer say the excerpts don't answer the question?"""
    return bool(_DECLINE.search(text or ""))


def _normalise_title(title: Any) -> str:
    return " ".join(_WORD.findall(str(title or "").lower()))


# ---------------------------------------------------------------------------
# Running
# ---------------------------------------------------------------------------

@dataclass
class Record:
    """One model call in the eval."""

    model: str
    paper: str
    task: str  # "metadata" | "summary" | "terms" | "answer"
    question_id: Optional[str] = None
    ok: bool = False
    error: Optional[str] = None
    text: str = ""
    latency_s: float = 0.0
    input_tokens: int = 0
    output_tokens: int = 0
    cost_usd: Optional[float] = None
    host: Optional[str] = None
    served_by: Optional[str] = None
    finish_reason: Optional[str] = None
    checks: dict[str, Any] = field(default_factory=dict)


@dataclass
class PreparedPaper:
    paper: Paper
    full_text: str
    chunks: list[rag.RetrievedChunk]
    regex_terms: list[str]
    excerpts: dict[str, list[rag.RetrievedChunk]]  # question id -> the excerpts every model sees


def prepare_paper(paper: Paper, pdf_path: Path) -> PreparedPaper:
    pages = read_pages(pdf_path)
    full_text = "\n\n".join(pages)
    chunks = [
        rag.RetrievedChunk(
            document_id=0, document_title=paper.title, document_extracted_title=paper.title,
            page_number=page_index + 1, text=text, similarity=0.0,
        )
        for text, _tokens, page_index in chunk_text_with_pages(pages, settings.CHUNK_SIZE, settings.CHUNK_OVERLAP)
        if text.strip()
    ]
    return PreparedPaper(
        paper=paper,
        full_text=full_text,
        chunks=chunks,
        regex_terms=voice_service.extract_terms_regex(full_text)[:60],
        excerpts={q.id: lexical_top_chunks(chunks, q.question) for q in paper.questions},
    )


def answer_messages(prepared: PreparedPaper, question: Question) -> list[dict]:
    """ask_ai's prompt for ``question``, with the eval's excerpts and the paper's regex terms."""
    document = SimpleNamespace(title=prepared.paper.title, author="", publication_year=None)
    terms = rag.prioritize_terms(prepared.regex_terms, question.question, limit=ANSWER_TERMS)
    return rag.build_document_messages(document, prepared.excerpts[question.id], question.question, terms=terms)


def _call(record: Record, fn: Callable[[], tuple[Any, llm.ChatResult]]) -> Record:
    started = time.perf_counter()
    try:
        parsed, result = fn()
        record.ok = True
    except llm.InvalidJSONReply as exc:
        parsed, result = None, exc.result
        record.error = "invalid JSON"
    except Exception as exc:  # noqa: BLE001 - every failure is a data point
        record.latency_s = time.perf_counter() - started
        record.error = f"{type(exc).__name__}: {exc}"[:500]
        return record
    record.latency_s = time.perf_counter() - started
    record.text = result.text
    record.input_tokens, record.output_tokens = result.input_tokens, result.output_tokens
    record.cost_usd, record.host, record.served_by = result.cost_usd, result.host, result.model
    record.finish_reason = result.finish_reason
    _check(record, parsed)
    return record


def _check(record: Record, parsed: Any) -> None:
    checks = record.checks
    if record.task == "metadata":
        checks["json_valid"] = isinstance(parsed, dict)
        if isinstance(parsed, dict):
            checks["title"] = parsed.get("title")
    elif record.task == "terms":
        try:
            terms = voice_service.clean_terms(parsed, max_terms=75)
            checks.update(json_valid=True, term_count=len(terms), terms=terms[:20])
        except ValueError:
            checks["json_valid"] = False
    elif record.task == "summary":
        summary_text, questions = tasks.parse_summary_reply(record.text)
        checks["empty"] = not summary_text
        checks["question_count"] = len(questions)
    elif record.task == "answer":
        numbers = cited_numbers(record.text)
        checks.update(
            empty=not record.text.strip(),
            cited=bool(numbers),
            invalid_citations=sorted({n for n in numbers if not 1 <= n <= ANSWER_CHUNKS}),
            declined=declines(record.text),
        )


def plan_jobs(prepared: Sequence[PreparedPaper], models: Sequence[str]) -> list[tuple[Record, Callable]]:
    """Every (record, call) pair the eval makes: per model and paper, 3 pipeline calls + 1 per question."""
    jobs: list[tuple[Record, Callable]] = []
    for model in models:
        for prep in prepared:
            key, text = prep.paper.key, prep.full_text
            jobs.append((Record(model, key, "metadata"), lambda m=model, t=text: llm.chat_json(
                tasks.metadata_messages(t), purpose="eval_metadata", model=m, **tasks.METADATA_PARAMS)))
            jobs.append((Record(model, key, "summary"), lambda m=model, t=text: (None, llm.chat(
                tasks.summary_messages(t), purpose="eval_summary", model=m, **tasks.SUMMARY_PARAMS))))
            jobs.append((Record(model, key, "terms"), lambda m=model, t=text: llm.chat_json(
                voice_service.terms_messages(t), purpose="eval_terms", model=m, **voice_service.TERMS_PARAMS)))
            for question in prep.paper.questions:
                messages = answer_messages(prep, question)
                jobs.append((Record(model, key, "answer", question.id), lambda m=model, msgs=messages: (None, rag.answer(
                    msgs, purpose="eval_answer", user=None, max_tokens=ANSWER_MAX_TOKENS, model=m))))
    return jobs


def estimate_input_tokens(prepared: Sequence[PreparedPaper]) -> int:
    """Rough input tokens per model (4 characters per token)."""
    chars = 0
    for prep in prepared:
        for messages in (
            tasks.metadata_messages(prep.full_text),
            tasks.summary_messages(prep.full_text),
            voice_service.terms_messages(prep.full_text),
            *(answer_messages(prep, q) for q in prep.paper.questions),
        ):
            chars += sum(len(m["content"]) for m in messages)
    return chars // 4


def run(
    prepared: Sequence[PreparedPaper],
    models: Sequence[str],
    *,
    workers: int = 4,
    progress: Optional[Callable[[Record], None]] = None,
) -> list[Record]:
    jobs = plan_jobs(prepared, models)

    def work(job: tuple[Record, Callable]) -> Record:
        try:
            record = _call(*job)
        finally:
            # Each model call checks the AI budget and writes a UsageEvent (library/quotas.py),
            # which opens a DB connection in this worker thread; close it so none are left open.
            connections.close_all()
        if progress:
            progress(record)
        return record

    with ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
        return list(pool.map(work, jobs))


# ---------------------------------------------------------------------------
# Report
# ---------------------------------------------------------------------------

def _percentile(values: Sequence[float], pct: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, max(0, math.ceil(pct / 100 * len(ordered)) - 1))]


def summarise(records: Sequence[Record], prepared: Sequence[PreparedPaper], models: Sequence[str]) -> dict[str, dict]:
    """Per-model scores. Faithfulness itself is judged by hand from the report."""
    answerable = {q.id: q.answerable for prep in prepared for q in prep.paper.questions}
    titles = {prep.paper.key: _normalise_title(prep.paper.title) for prep in prepared}
    out: dict[str, dict] = {}
    for model in models:
        rows = [r for r in records if r.model == model]
        by_task = {task: [r for r in rows if r.task == task] for task in ("metadata", "summary", "terms", "answer")}
        answers = by_task["answer"]
        answered = [r for r in answers if r.ok]
        costs = [r.cost_usd for r in rows if r.cost_usd is not None]
        pipeline_costs = [r.cost_usd for r in rows if r.task != "answer" and r.cost_usd is not None]
        answer_costs = [r.cost_usd for r in answered if r.cost_usd is not None]
        out[model] = {
            "calls": len(rows),
            "errors": sum(1 for r in rows if r.error and r.error != "invalid JSON"),
            "metadata_json_valid": sum(1 for r in by_task["metadata"] if r.checks.get("json_valid")),
            "metadata_title_correct": sum(
                1 for r in by_task["metadata"]
                if r.checks.get("title") and _normalise_title(r.checks["title"]) == titles[r.paper]
            ),
            "terms_json_valid": sum(1 for r in by_task["terms"] if r.checks.get("json_valid")),
            "summaries_non_empty": sum(1 for r in by_task["summary"] if r.ok and not r.checks.get("empty")),
            "truncated": sum(1 for r in rows if r.finish_reason == "length"),
            "papers": len(prepared),
            "answers": len(answers),
            "answers_empty": sum(1 for r in answered if r.checks.get("empty")),
            "answers_cited": sum(1 for r in answered if r.checks.get("cited")),
            "answers_invalid_citations": sum(1 for r in answered if r.checks.get("invalid_citations")),
            "unanswerable": sum(1 for r in answers if not answerable.get(r.question_id, True)),
            "declined_unanswerable": sum(
                1 for r in answered if not answerable.get(r.question_id, True) and r.checks.get("declined")
            ),
            "answerable": sum(1 for r in answers if answerable.get(r.question_id, True)),
            "declined_answerable": sum(
                1 for r in answered if answerable.get(r.question_id, True) and r.checks.get("declined")
            ),
            "latency_p50_s": round(statistics.median([r.latency_s for r in rows if r.ok] or [0]), 2),
            "latency_p90_s": round(_percentile([r.latency_s for r in rows if r.ok], 90), 2),
            "answer_latency_p50_s": round(statistics.median([r.latency_s for r in answered] or [0]), 2),
            "input_tokens": sum(r.input_tokens for r in rows),
            "output_tokens": sum(r.output_tokens for r in rows),
            "cost_usd": round(sum(costs), 6),
            "calls_without_cost": sum(1 for r in rows if r.ok and r.cost_usd is None),
            "cost_per_document_usd": round(sum(pipeline_costs) / len(prepared), 6) if prepared else 0.0,
            "cost_per_1000_answers_usd": round(1000 * sum(answer_costs) / len(answer_costs), 4) if answer_costs else None,
            "hosts": dict(Counter(r.host for r in rows if r.host)),
            "served_by_other_model": sum(1 for r in rows if r.served_by and r.served_by != model),
        }
    return out


def _cell(text: str) -> str:
    return (text or "").strip().replace("|", "\\|").replace("\r", "").replace("\n", "<br>")


def render_report(
    records: Sequence[Record], prepared: Sequence[PreparedPaper], models: Sequence[str], scores: dict[str, dict],
    *, started_at: str,
) -> str:
    lines = [
        "# Chat model eval",
        "",
        f"Run {started_at}. Models: {', '.join(f'`{m}`' for m in models)}. "
        f"Provider routing: `{json.dumps(settings.LLM_PROVIDER_PREFERENCES)}`, "
        f"reasoning effort: `{settings.LLM_REASONING_EFFORT or 'model default'}`.",
        "",
        "Retrieval is lexical and identical for every model. \"Declined\" is a phrase heuristic: "
        "check it, and judge faithfulness, against the reference answers below.",
        "",
        "## Scores",
        "",
        "| | " + " | ".join(f"`{m}`" for m in models) + " |",
        "|---|" + "---|" * len(models),
    ]
    rows = [
        ("Errors (calls)", lambda s: f"{s['errors']} / {s['calls']}"),
        ("Metadata valid JSON", lambda s: f"{s['metadata_json_valid']} / {s['papers']}"),
        ("Metadata title correct", lambda s: f"{s['metadata_title_correct']} / {s['papers']}"),
        ("Terms valid JSON", lambda s: f"{s['terms_json_valid']} / {s['papers']}"),
        ("Summaries non-empty", lambda s: f"{s['summaries_non_empty']} / {s['papers']}"),
        ("Replies cut off at max_tokens", lambda s: f"{s['truncated']} / {s['calls']}"),
        ("Answers with citations", lambda s: f"{s['answers_cited']} / {s['answers']}"),
        ("Answers citing a missing source", lambda s: str(s["answers_invalid_citations"])),
        ("Empty answers", lambda s: str(s["answers_empty"])),
        ("Declined unanswerable (good)", lambda s: f"{s['declined_unanswerable']} / {s['unanswerable']}"),
        ("Declined answerable (bad)", lambda s: f"{s['declined_answerable']} / {s['answerable']}"),
        ("Latency p50 / p90 (s)", lambda s: f"{s['latency_p50_s']} / {s['latency_p90_s']}"),
        ("Answer latency p50 (s)", lambda s: str(s["answer_latency_p50_s"])),
        ("Tokens in / out", lambda s: f"{s['input_tokens']:,} / {s['output_tokens']:,}"),
        ("Cost of this run (USD)", lambda s: f"{s['cost_usd']:.4f}" + (
            f" ({s['calls_without_cost']} calls unpriced)" if s["calls_without_cost"] else "")),
        ("Cost per processed document (USD)", lambda s: f"{s['cost_per_document_usd']:.5f}"),
        ("Cost per 1,000 answers (USD)", lambda s: "n/a" if s["cost_per_1000_answers_usd"] is None
            else f"{s['cost_per_1000_answers_usd']:.3f}"),
        ("Hosts", lambda s: ", ".join(f"{h} ({n})" for h, n in sorted(s["hosts"].items())) or "n/a"),
    ]
    for label, fmt in rows:
        lines.append(f"| {label} | " + " | ".join(fmt(scores[m]) for m in models) + " |")

    by_key = {(r.model, r.paper, r.task, r.question_id): r for r in records}

    def shown(record: Optional[Record]) -> str:
        if record is None:
            return "(not run)"
        if record.error and not record.text:
            return f"**Error:** {record.error}"
        prefix = f"**{record.error}** " if record.error else ""
        return prefix + (record.text.strip() or "(empty)")

    for prep in prepared:
        paper = prep.paper
        lines += ["", f"## {paper.title} (arXiv {paper.arxiv_id})", "", "### Metadata and terms", "",
                  "| | Metadata | Terms (first 20) |", "|---|---|---|"]
        for model in models:
            meta = by_key.get((model, paper.key, "metadata", None))
            terms = by_key.get((model, paper.key, "terms", None))
            terms_text = ", ".join(terms.checks.get("terms", [])) if terms and terms.checks.get("json_valid") else shown(terms)
            lines.append(f"| `{model}` | {_cell(shown(meta))} | {_cell(terms_text)} |")
        lines += ["", "### Summaries", ""]
        for model in models:
            lines += [f"**`{model}`**", "", shown(by_key.get((model, paper.key, "summary", None))), ""]
        for question in paper.questions:
            pages = ", ".join(str(c.page_number) for c in prep.excerpts[question.id])
            lines += [
                f"### {question.id}. {question.question}",
                "",
                f"*{'Answerable' if question.answerable else 'Not in the paper'}. Reference:* {question.reference}  ",
                f"*Excerpts from pages:* {pages or 'none'}",
                "",
            ]
            for model in models:
                record = by_key.get((model, paper.key, "answer", question.id))
                flags = []
                if record and record.ok:
                    if record.checks.get("declined"):
                        flags.append("declined")
                    if record.checks.get("invalid_citations"):
                        flags.append(f"cites missing {record.checks['invalid_citations']}")
                    if not record.checks.get("cited"):
                        flags.append("no citations")
                    if record.finish_reason == "length":
                        flags.append("cut off")
                    flags.append(f"{record.latency_s:.1f}s")
                lines += [f"**`{model}`** ({', '.join(flags)})" if flags else f"**`{model}`**", "", shown(record), ""]
    return "\n".join(lines).rstrip() + "\n"


def write_results(
    out_dir: Path, records: Sequence[Record], prepared: Sequence[PreparedPaper], models: Sequence[str],
    *, started_at: str,
) -> dict[str, dict]:
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    scores = summarise(records, prepared, models)
    payload = {
        "started_at": started_at,
        "models": list(models),
        "provider_preferences": settings.LLM_PROVIDER_PREFERENCES,
        "reasoning_effort": settings.LLM_REASONING_EFFORT,
        "scores": scores,
        "records": [asdict(r) for r in records],
    }
    (out_dir / "results.json").write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    (out_dir / "report.md").write_text(
        render_report(records, prepared, models, scores, started_at=started_at), encoding="utf-8"
    )
    return scores
