"""
Retrieval quality benchmark over ``eval_set.json``'s 24 answerable questions
(specs/chunking-and-search.md Phase 3).

Compares dense-only, Postgres English FTS lexical-only, and hybrid RRF retrieval on the
app's real PDFium extraction + sentence-aware 300-token chunking + contextualized embeddings
(``"{title}\\n\\n{chunk}"``), measuring ``hit@1``, ``hit@3``, ``hit@5``, ``hit@6``, and ``MRR@10``.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from typing import Callable, Optional, Sequence

from django.conf import settings
from django.db import connection

from .. import embedding_utils
from ..services import rag
from . import runner

# Reference-answer chunk matchers for the 24 answerable questions in eval_set.json.
# Each entry is a tuple of regex groups; a chunk matches when every regex in at least one
# group matches (case-insensitive). Designed to match the actual prose/tables in the papers.
ANSWER_PATTERNS: dict[str, tuple[tuple[str, ...], ...]] = {
    # Attention Is All You Need (1706.03762)
    "t1": ((r"\b28\.4\b",),),
    "t2": ((r"\bN\s*=\s*6\b", r"\b512\b"), (r"\bsix\b.*layer", r"\b512\b"), (r"6\s+identical\s+layers", r"\b512\b")),
    "t3": ((r"small\s+gradients?", r"softmax"), (r"large\s+in\s+magnitude", r"softmax")),
    "t4": ((r"\bh\s*=\s*8\b", r"\b64\b"), (r"\b8\b.*attention\s+heads?", r"\b64\b")),
    "t5": ((r"sine\s+and\s+cosine", r"nearly\s+identical"), (r"sinusoid", r"learned\s+positional")),
    "t6": ((r"P100", r"3\.5\s*days?"), (r"P100", r"300,?000")),
    "t7": ((r"dropout", r"label\s+smoothing"),),
    "t8": ((r"\bAdam\b", r"4,?000"), (r"\bAdam\b", r"warmup")),
    # BERT (1810.04805)
    "b1": ((r"masked\s+language\s+model|MLM", r"next\s+sentence\s+prediction|NSP"),),
    "b2": ((r"15%", r"80%"),),
    "b3": ((r"110M", r"340M"), (r"L\s*=\s*12", r"L\s*=\s*24")),
    "b4": ((r"BooksCorpus", r"Wikipedia"),),
    "b5": ((r"\b80\.5\b",),),
    "b6": ((r"No\s+NSP",), (r"next\s+sentence\s+prediction", r"QNLI|MNLI|SQuAD")),
    "b7": ((r"\b93\.2\b",), (r"\b83\.1\b",)),
    "b8": ((r"TPU", r"4\s+days?"), (r"64\s+TPU",)),
    # ResNet (1512.03385)
    "r1": ((r"degradation", r"saturat|overfitting|higher\s+training\s+error"),),
    "r2": ((r"F\s*\(\s*x\s*\)", r"H\s*\(\s*x\s*\)|shortcut|identity"),),
    "r3": ((r"3\.57%",),),
    "r4": ((r"\b152\b", r"VGG|11\.3"),),
    "r5": ((r"bottleneck", r"1\s*[x×]\s*1"), (r"1\s*[x×]\s*1", r"3\s*[x×]\s*3", r"dimension")),
    "r6": ((r"zero[- ]padding", r"projection"), (r"\(A\)", r"\(B\)", r"\(C\)")),
    "r7": ((r"\b1202\b", r"7\.93|overfitting|0\.1%"),),
    "r8": ((r"\b256\b", r"0\.0001|10[\-−]4|weight\s+decay"), (r"mini[- ]batch.*256", r"0\.1")),
}


def chunk_answers_question(chunk_text: str, question_id: str) -> bool:
    """True when ``chunk_text`` contains the key fact(s) for ``question_id``."""
    groups = ANSWER_PATTERNS.get(question_id)
    if not groups:
        return False
    flat = " ".join((chunk_text or "").split())
    for patterns in groups:
        if all(re.search(pat, flat, flags=re.IGNORECASE) for pat in patterns):
            return True
    return False


def dot(a: Sequence[float], b: Sequence[float]) -> float:
    return sum(x * y for x, y in zip(a, b))


def _postgres_fts_ranks(chunk_texts: Sequence[str], query: str) -> list[int]:
    """
    Rank ``chunk_texts`` indices (0-based) using the exact same PostgreSQL ``english``
    ``tsvector`` + ``rag._lexical_search_query`` + ``ts_rank`` logic as ``rag.hybrid_retrieve_chunks``.
    Read-only: writes nothing to the database.
    """
    sq = rag._lexical_search_query(query, "")
    if sq is None or not chunk_texts:
        return []

    # Compile SearchQuery into SQL via a trivial compiler against DocumentChunk
    from django.db.models.sql.query import Query
    from ..models import DocumentChunk

    compiler = Query(DocumentChunk).get_compiler(using="default")
    sq_sql, sq_params = compiler.compile(sq)

    sql = (
        "WITH rows AS ("
        "  SELECT idx - 1 AS chunk_idx, to_tsvector('english'::regconfig, txt) AS sv "
        "  FROM unnest(%s::text[]) WITH ORDINALITY AS t(txt, idx)"
        ") "
        f"SELECT chunk_idx, ts_rank(sv, {sq_sql}) AS r "
        f"FROM rows WHERE sv @@ {sq_sql} "
        "ORDER BY r DESC, chunk_idx ASC"
    )
    params = [list(chunk_texts), *sq_params, *sq_params]
    with connection.cursor() as cursor:
        cursor.execute(sql, params)
        return [row[0] for row in cursor.fetchall()]


def rrf_fuse(
    dense_order: Sequence[int],
    lex_order: Sequence[int],
    *,
    k: int = rag.RRF_K,
    lex_weight: float = 1.0,
) -> list[int]:
    dense_rank = {idx: r for r, idx in enumerate(dense_order, start=1)}
    lex_rank = {idx: r for r, idx in enumerate(lex_order, start=1)}
    all_ids = list(dict.fromkeys([*dense_order, *lex_order]))

    def key(idx: int) -> tuple[float, int, int]:
        score = 0.0
        if idx in dense_rank:
            score += 1.0 / (k + dense_rank[idx])
        if idx in lex_rank:
            score += lex_weight / (k + lex_rank[idx])
        return (score, -dense_rank.get(idx, 10**6), -lex_rank.get(idx, 10**6))

    all_ids.sort(key=key, reverse=True)
    return all_ids


@dataclass(frozen=True)
class QuestionResult:
    paper_key: str
    question_id: str
    question: str
    first_hit_rank: Optional[int]  # 1-based rank of first matching chunk in top 10, or None
    top1_cosine: float


@dataclass(frozen=True)
class ModeMetrics:
    mode: str
    total: int
    hit1: int
    hit3: int
    hit5: int
    hit6: int
    mrr10: float
    details: tuple[QuestionResult, ...]


def evaluate_mode(
    mode: str,
    prepared: Sequence[runner.PreparedPaper],
    ranker: Callable[[runner.PreparedPaper, runner.Question], tuple[list[int], list[float]]],
) -> ModeMetrics:
    results: list[QuestionResult] = []
    for prep in prepared:
        for q in prep.paper.questions:
            if not q.answerable:
                continue
            ranked_indices, cosines = ranker(prep, q)
            first_hit: Optional[int] = None
            for pos, idx in enumerate(ranked_indices[:10], start=1):
                if chunk_answers_question(prep.chunks[idx].text, q.id):
                    first_hit = pos
                    break
            top1_cos = cosines[ranked_indices[0]] if ranked_indices and cosines else 0.0
            results.append(
                QuestionResult(
                    paper_key=prep.paper.key,
                    question_id=q.id,
                    question=q.question,
                    first_hit_rank=first_hit,
                    top1_cosine=top1_cos,
                )
            )
    total = len(results)
    hit1 = sum(1 for r in results if r.first_hit_rank is not None and r.first_hit_rank <= 1)
    hit3 = sum(1 for r in results if r.first_hit_rank is not None and r.first_hit_rank <= 3)
    hit5 = sum(1 for r in results if r.first_hit_rank is not None and r.first_hit_rank <= 5)
    hit6 = sum(1 for r in results if r.first_hit_rank is not None and r.first_hit_rank <= 6)
    mrr10 = sum((1.0 / r.first_hit_rank) for r in results if r.first_hit_rank is not None) / total if total else 0.0
    return ModeMetrics(
        mode=mode,
        total=total,
        hit1=hit1,
        hit3=hit3,
        hit5=hit5,
        hit6=hit6,
        mrr10=round(mrr10, 4),
        details=tuple(results),
    )


def run_retrieval_eval(
    prepared: Sequence[runner.PreparedPaper],
    *,
    compare_bare: bool = False,
) -> tuple[list[ModeMetrics], dict[str, list[float]]]:
    """
    Embed chunks (contextualized, and optionally bare) + answerable questions, then evaluate:
    - ``dense_contextual`` (Phase 2 contextual embeddings, dense cosine)
    - ``fts_english`` (PostgreSQL English tsvector + SearchRank)
    - ``hybrid_rrf`` (dense contextual + Postgres FTS fused with RRF k=60, matching ask_ai)
    - ``dense_bare`` (optional, without title prefix)
    """
    paper_ctx_vecs: dict[str, list[list[float]]] = {}
    paper_bare_vecs: dict[str, list[list[float]]] = {}
    q_vecs: dict[str, list[float]] = {}

    for prep in prepared:
        title = (prep.paper.title or "").strip()[:160]
        raw_texts = [c.text for c in prep.chunks]
        ctx_texts = [f"{title}\n\n{t}" if title else t for t in raw_texts]
        paper_ctx_vecs[prep.paper.key] = embedding_utils.generate_embeddings_batch(
            ctx_texts, purpose="eval_retrieval_doc"
        )
        if compare_bare:
            paper_bare_vecs[prep.paper.key] = embedding_utils.generate_embeddings_batch(
                raw_texts, purpose="eval_retrieval_doc_bare"
            )
        for q in prep.paper.questions:
            if q.answerable:
                q_vecs[q.id] = embedding_utils.generate_embedding(q.question, input_type="query")

    # Precompute dense + FTS rankings per question
    dense_ctx_cache: dict[str, tuple[list[int], list[float]]] = {}
    fts_cache: dict[str, list[int]] = {}

    for prep in prepared:
        vecs = paper_ctx_vecs[prep.paper.key]
        chunk_texts = [c.text for c in prep.chunks]
        for q in prep.paper.questions:
            if not q.answerable:
                continue
            qv = q_vecs[q.id]
            cosines = [dot(qv, cv) for cv in vecs]
            dense_order = sorted(range(len(vecs)), key=lambda i: (-cosines[i], i))
            dense_ctx_cache[q.id] = (dense_order, cosines)
            fts_cache[q.id] = _postgres_fts_ranks(chunk_texts, q.question)

    metrics: list[ModeMetrics] = []
    if compare_bare:
        def bare_ranker(prep: runner.PreparedPaper, q: runner.Question):
            vecs = paper_bare_vecs[prep.paper.key]
            qv = q_vecs[q.id]
            cosines = [dot(qv, cv) for cv in vecs]
            return sorted(range(len(vecs)), key=lambda i: (-cosines[i], i)), cosines

        metrics.append(evaluate_mode("dense_bare", prepared, bare_ranker))

    metrics.append(
        evaluate_mode("dense_contextual", prepared, lambda prep, q: dense_ctx_cache[q.id])
    )
    metrics.append(
        evaluate_mode(
            "fts_english",
            prepared,
            lambda prep, q: (fts_cache[q.id], dense_ctx_cache[q.id][1]),
        )
    )
    metrics.append(
        evaluate_mode(
            "hybrid_rrf",
            prepared,
            lambda prep, q: (
                rrf_fuse(dense_ctx_cache[q.id][0][:18], fts_cache[q.id][:18], lex_weight=rag.RRF_LEX_WEIGHT),
                dense_ctx_cache[q.id][1],
            ),
        )
    )

    # Also return cross-paper cosine distribution summary for calibration insights
    in_paper_top1: list[float] = []
    off_paper_top1: list[float] = []
    for prep in prepared:
        for q in prep.paper.questions:
            if not q.answerable:
                continue
            qv = q_vecs[q.id]
            for other in prepared:
                top_cos = max(dot(qv, cv) for cv in paper_ctx_vecs[other.paper.key])
                if other.paper.key == prep.paper.key:
                    in_paper_top1.append(top_cos)
                else:
                    off_paper_top1.append(top_cos)

    return metrics, {"in_paper_top1": in_paper_top1, "off_paper_top1": off_paper_top1}


def estimate_embedding_tokens(prepared: Sequence[runner.PreparedPaper]) -> int:
    total = 0
    for prep in prepared:
        for c in prep.chunks:
            total += max(1, len(c.text) // 4)
        for q in prep.paper.questions:
            if q.answerable:
                total += max(1, len(q.question) // 4)
    return total
