"""
Per-user quotas, the site-wide AI circuit breaker and the upload guards (specs/ai-cost-limits.md).

Each layer alone keeps a runaway bill small:

- **Usage ledger.** ``record_usage`` is registered as an ``llm.py`` usage hook (``apps.py``) and
  writes one ``UsageEvent`` per provider call, local OCR job and new web clip, with its cost
  (what OpenRouter charged, or an estimate from tokens). Quotas count these rows, so deleting
  conversations or clips doesn't give anything back.
- **Per-user quotas.** ``check_quota(user, quota)`` raises ``QuotaExceeded`` (HTTP 429 with a
  friendly message, the limit and when it resets). Daily quotas reset at 00:00 UTC. Staff are
  exempt. The demo account is one user shared by every visitor, so its quotas are one shared pool
  (``QUOTA_DEMO_*``).
- **Circuit breaker.** ``ensure_ai_available()`` is registered as an ``llm.py`` call guard, so it
  runs before *every* AI call: with ``AI_ENABLED`` off, or once today's ``UsageEvent.cost_usd``
  reaches ``AI_DAILY_BUDGET_USD``, it raises ``llm.AIUnavailable`` (HTTP 503) until 00:00 UTC.
  Processing then skips its AI steps; reading, annotating and uploading keep working.
- **Uploads.** ``UploadBudget`` checks each PDF against ``MAX_UPLOAD_MB``, the user's document
  and storage quotas and the site-wide ``MAX_TOTAL_STORAGE_MB``; ``UPLOADS_ENABLED`` pauses
  uploads (HTTP 503).

``api_exception_handler`` (``REST_FRAMEWORK["EXCEPTION_HANDLER"]``) renders these errors as
``{"detail", "code", ...}`` so clients can show them, plus a friendlier message for throttling.
"""

from __future__ import annotations

import logging
import math
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone as dt_timezone
from decimal import Decimal
from typing import Any, Optional

from django.conf import settings
from django.core.cache import cache
from django.db import transaction
from django.db.models import Sum
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import APIException, Throttled
from rest_framework.views import exception_handler as drf_exception_handler

from accounts.demo import is_demo_user

from .models import Document, UsageEvent, UsageKind
from .services import llm

logger = logging.getLogger(__name__)

MB = 1024 * 1024

# Quotas (keys of usage_summary()["quotas"]).
AI_QUESTIONS = "ai_questions"
VOICE = "voice"
CLIPS = "clips"
DOCUMENTS = "documents"
STORAGE = "storage"
OCR_PAGES = "ocr_pages"
QUOTAS = (AI_QUESTIONS, VOICE, CLIPS, DOCUMENTS, STORAGE, OCR_PAGES)
DAILY_QUOTAS = frozenset({AI_QUESTIONS, VOICE, CLIPS})

# Chat purposes that answer a user's question (QUOTA_AI_QUESTIONS_PER_DAY).
QUESTION_PURPOSES = ("rag", "web_chat")

# Providers that cost nothing per call: Groq's free tier (no card) and local OCR.
FREE_PROVIDERS = frozenset({llm.STT_PROVIDER, llm.LOCAL_PROVIDER})

# Reasons AI or uploads are off.
REASON_DISABLED = "disabled"
REASON_BUDGET = "budget"
REASON_STORAGE_FULL = "storage_full"


# ---------------------------------------------------------------------------
# Days (UTC)
# ---------------------------------------------------------------------------

def day_start(now: Optional[datetime] = None) -> datetime:
    """00:00 UTC of ``now``'s day (today by default)."""
    now = (now or timezone.now()).astimezone(dt_timezone.utc)
    return now.replace(hour=0, minute=0, second=0, microsecond=0)


def next_reset(now: Optional[datetime] = None) -> datetime:
    """When daily quotas and the daily budget start again: the next 00:00 UTC."""
    return day_start(now) + timedelta(days=1)


def seconds_until_reset(now: Optional[datetime] = None) -> int:
    now = now or timezone.now()
    return max(1, math.ceil((next_reset(now) - now).total_seconds()))


def _iso(value: datetime) -> str:
    return value.astimezone(dt_timezone.utc).isoformat().replace("+00:00", "Z")


# ---------------------------------------------------------------------------
# Usage ledger (llm.py usage hook)
# ---------------------------------------------------------------------------

def _count(value: Any) -> int:
    """A non-negative whole number from a provider's (untyped) usage field, else 0."""
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        return 0
    return max(0, int(value))


def _seconds(value: Any) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        return 0.0
    return max(0.0, float(value))


def cost_for(usage: llm.Usage) -> tuple[Decimal, bool]:
    """``(cost_usd, estimated)`` for one call: what the provider charged, else an estimate."""
    reported = usage.cost_usd
    if (
        reported is not None and not usage.partial and isinstance(reported, (int, float))
        and math.isfinite(reported) and reported >= 0
    ):
        return Decimal(str(reported)), False
    if usage.provider in FREE_PROVIDERS:
        return Decimal("0"), False
    if usage.kind == "embed":
        estimate = _count(usage.input_tokens) * settings.AI_ESTIMATE_EMBED_USD_PER_MTOK / 1_000_000
    elif usage.kind == "chat":
        estimate = (
            _count(usage.input_tokens) * settings.AI_ESTIMATE_CHAT_INPUT_USD_PER_MTOK
            + _count(usage.output_tokens) * settings.AI_ESTIMATE_CHAT_OUTPUT_USD_PER_MTOK
        ) / 1_000_000
    else:
        return Decimal("0"), False
    return Decimal(str(round(estimate, 8))), True


def record_usage(usage: llm.Usage) -> None:
    """Write a ``UsageEvent`` for one provider call or OCR job (registered in ``apps.py``)."""
    cost, estimated = cost_for(usage)
    # Its own (sub)transaction, so a failed insert can't break a request's transaction.
    with transaction.atomic():
        UsageEvent.objects.create(
            user_id=usage.user_id,
            kind=usage.kind,
            purpose=(usage.purpose or "")[:64],
            provider=(usage.provider or "")[:32],
            model=(usage.model or "")[:128],
            host=(usage.host or "")[:64],
            input_tokens=_count(usage.input_tokens),
            output_tokens=_count(usage.output_tokens),
            items=_count(usage.items),
            pages=_count(usage.pages),
            audio_seconds=_seconds(usage.audio_seconds),
            cost_usd=cost,
            cost_estimated=estimated,
        )
    if cost > 0:
        try:
            cache.delete(_spent_today_cache_key())
        except Exception:
            logger.warning("Failed to invalidate spent_today cache", exc_info=True)


def record_clip(user) -> None:
    """Count a new web clip against ``QUOTA_CLIPS_PER_DAY`` (it queues a summary and embeddings)."""
    UsageEvent.objects.create(
        user=user, kind=UsageKind.CLIP, purpose="web_clip", provider=llm.LOCAL_PROVIDER,
    )


# ---------------------------------------------------------------------------
# Per-user quotas
# ---------------------------------------------------------------------------

def is_exempt(user) -> bool:
    """Staff (and superusers) have no per-user quotas."""
    return bool(getattr(user, "is_staff", False) or getattr(user, "is_superuser", False))


def limit_for(user, quota: str) -> Optional[int]:
    """The user's limit for ``quota`` (bytes for storage), or None when unlimited."""
    if is_exempt(user):
        return None
    demo = is_demo_user(user)
    if quota == AI_QUESTIONS:
        return settings.QUOTA_DEMO_AI_QUESTIONS_PER_DAY if demo else settings.QUOTA_AI_QUESTIONS_PER_DAY
    if quota == VOICE:
        return settings.QUOTA_DEMO_VOICE_PER_DAY if demo else settings.QUOTA_VOICE_PER_DAY
    if quota == CLIPS:
        return settings.QUOTA_CLIPS_PER_DAY
    if quota == DOCUMENTS:
        return settings.QUOTA_MAX_DOCUMENTS
    if quota == STORAGE:
        return int(settings.QUOTA_MAX_STORAGE_MB * MB)
    if quota == OCR_PAGES:
        return settings.QUOTA_OCR_PAGES
    raise ValueError(f"Unknown quota: {quota!r}")


def used_for(user, quota: str, now: Optional[datetime] = None) -> int:
    """How much of ``quota`` the user has used (today, for daily quotas)."""
    events = UsageEvent.objects.filter(user=user)
    today = events.filter(created_at__gte=day_start(now))
    if quota == AI_QUESTIONS:
        return today.filter(kind=UsageKind.CHAT, purpose__in=QUESTION_PURPOSES).count()
    if quota == VOICE:
        return today.filter(kind=UsageKind.TRANSCRIBE).count()
    if quota == CLIPS:
        return today.filter(kind=UsageKind.CLIP).count()
    if quota == DOCUMENTS:
        return Document.objects.filter(owner=user).count()
    if quota == STORAGE:
        return int(Document.objects.filter(owner=user).aggregate(total=Sum("size_bytes"))["total"] or 0)
    if quota == OCR_PAGES:
        return int(events.filter(kind=UsageKind.OCR).aggregate(total=Sum("pages"))["total"] or 0)
    raise ValueError(f"Unknown quota: {quota!r}")


@dataclass(frozen=True)
class QuotaStatus:
    quota: str
    used: int
    limit: Optional[int]  # None: unlimited
    shared: bool = False  # the demo account's pool, shared by every visitor

    @property
    def daily(self) -> bool:
        return self.quota in DAILY_QUOTAS

    @property
    def remaining(self) -> Optional[int]:
        return None if self.limit is None else max(0, self.limit - self.used)

    def as_dict(self) -> dict[str, Any]:
        return {
            "used": self.used,
            "limit": self.limit,
            "remaining": self.remaining,
            "period": "day" if self.daily else "total",
            **({"unit": "bytes"} if self.quota == STORAGE else {}),
        }


def quota_status(user, quota: str) -> QuotaStatus:
    limit = limit_for(user, quota)
    return QuotaStatus(quota=quota, used=used_for(user, quota), limit=limit, shared=is_demo_user(user))


def _mb(value: int) -> str:
    return f"{value / MB:g} MB" if value % MB == 0 else f"{value / MB:.1f} MB"


def _quota_message(status_: QuotaStatus) -> str:
    limit = status_.limit
    if status_.quota == AI_QUESTIONS:
        if status_.shared:
            return (
                f"The demo's {limit} shared AI questions for today are used up. They reset at 00:00 UTC, "
                "or sign in with Google or GitHub to get your own."
            )
        return f"You've used all {limit} of today's AI questions. They reset at 00:00 UTC."
    if status_.quota == VOICE:
        used_up = (
            f"The demo's {limit} shared voice questions for today are used up."
            if status_.shared else f"You've used all {limit} of today's voice questions."
        )
        return f"{used_up} You can still type your question; voice resets at 00:00 UTC."
    if status_.quota == CLIPS:
        return f"You've clipped {limit} new pages today, the daily limit. Clipping starts again at 00:00 UTC."
    if status_.quota == DOCUMENTS:
        return f"You've reached the limit of {limit} documents. Delete one to upload another."
    if status_.quota == STORAGE:
        return f"This upload would go past your {_mb(limit)} of storage. Delete a document to make room."
    if status_.quota == OCR_PAGES:
        return f"You've used your {limit} pages of OCR for scanned PDFs."
    return "You've reached a usage limit."


class QuotaExceeded(APIException):
    """HTTP 429: the user is out of one of their quotas (see ``api_exception_handler``)."""

    status_code = status.HTTP_429_TOO_MANY_REQUESTS
    default_code = "quota_exceeded"

    def __init__(self, quota_status_: QuotaStatus):
        self.status = quota_status_
        self.resets_at = next_reset() if quota_status_.daily else None
        # DRF's handler sends Retry-After when an exception has a `wait`.
        self.wait = seconds_until_reset() if quota_status_.daily else None
        super().__init__(detail=_quota_message(quota_status_), code=self.default_code)

    def payload(self) -> dict[str, Any]:
        return {
            "quota": self.status.quota,
            "used": self.status.used,
            "limit": self.status.limit,
            "shared": self.status.shared,
            "resets_at": _iso(self.resets_at) if self.resets_at else None,
        }


def check_quota(user, quota: str, amount: int = 1) -> QuotaStatus:
    """Raise ``QuotaExceeded`` unless the user can use ``amount`` more of ``quota``."""
    status_ = quota_status(user, quota)
    if status_.limit is not None and status_.used + amount > status_.limit:
        raise QuotaExceeded(status_)
    return status_


def ocr_pages_left(user) -> Optional[int]:
    """Pages the user may still have OCR'd (None: unlimited)."""
    return quota_status(user, OCR_PAGES).remaining


# ---------------------------------------------------------------------------
# Circuit breaker (llm.py call guard)
# ---------------------------------------------------------------------------

def _spent_today_cache_key(now: Optional[datetime] = None) -> str:
    return f"ai-spent-today:v1:{day_start(now).date().isoformat()}"


def spent_today(now: Optional[datetime] = None) -> Decimal:
    """What every AI call since 00:00 UTC cost, in USD (recorded and estimated)."""
    ttl = getattr(settings, "AI_SPEND_CACHE_TTL", 0)
    use_cache = now is None and ttl > 0
    cache_key = _spent_today_cache_key() if use_cache else None
    if use_cache and cache_key:
        try:
            cached = cache.get(cache_key)
        except Exception:
            logger.warning("Failed to read spent_today cache", exc_info=True)
            cached = None
        if cached is not None:
            try:
                return Decimal(str(cached))
            except Exception:
                pass
    total = UsageEvent.objects.filter(created_at__gte=day_start(now)).aggregate(total=Sum("cost_usd"))["total"]
    amount = total or Decimal("0")
    if use_cache and cache_key:
        try:
            cache.set(cache_key, str(amount), timeout=ttl)
        except Exception:
            logger.warning("Failed to write spent_today cache", exc_info=True)
    return amount


def budget_exceeded(now: Optional[datetime] = None) -> bool:
    budget = settings.AI_DAILY_BUDGET_USD
    if budget < 0:  # a negative budget turns the breaker off
        return False
    return spent_today(now) >= Decimal(str(budget))


def ai_unavailable_reason() -> Optional[str]:
    """Why AI is off site-wide right now ("disabled" or "budget"), or None when it's on."""
    if not settings.AI_ENABLED:
        return REASON_DISABLED
    if budget_exceeded():
        return REASON_BUDGET
    return None


AI_MESSAGES = {
    REASON_DISABLED: "AI features are switched off right now. Reading, annotating and uploading still work.",
    REASON_BUDGET: (
        "PaperPal's AI has reached today's spending limit and is paused until 00:00 UTC. "
        "Reading, annotating and uploading still work."
    ),
}


def _log_budget_tripped() -> None:
    """Warn once per day (per cache) when the budget turns AI off."""
    key = f"ai-budget-tripped:{day_start().date().isoformat()}"
    if cache.add(key, True, timeout=seconds_until_reset() + 60):
        logger.warning(
            "AI daily budget reached: $%s spent of AI_DAILY_BUDGET_USD=$%s; AI is off until 00:00 UTC",
            spent_today(), settings.AI_DAILY_BUDGET_USD,
        )


def ensure_ai_available() -> None:
    """Raise ``llm.AIUnavailable`` when AI is off (kill switch) or over today's budget."""
    reason = ai_unavailable_reason()
    if reason is None:
        return
    if reason == REASON_BUDGET:
        _log_budget_tripped()
    raise llm.AIUnavailable(reason, AI_MESSAGES[reason])


def ai_call_guard(kind: str, purpose: str, user_id: Optional[int]) -> None:
    """The ``llm.py`` call guard: every provider call checks the kill switch and the budget first."""
    ensure_ai_available()


class AIPaused(APIException):
    """HTTP 503 rendering of ``llm.AIUnavailable``."""

    status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    default_code = "ai_unavailable"

    def __init__(self, reason: str, message: str):
        self.reason = reason
        self.resets_at = next_reset() if reason == REASON_BUDGET else None
        self.wait = seconds_until_reset() if reason == REASON_BUDGET else None
        super().__init__(detail=message, code=self.default_code)

    def payload(self) -> dict[str, Any]:
        return {"reason": self.reason, "resets_at": _iso(self.resets_at) if self.resets_at else None}


# ---------------------------------------------------------------------------
# Uploads
# ---------------------------------------------------------------------------

UPLOAD_MESSAGES = {
    REASON_DISABLED: "Uploads are paused right now. Your library still works.",
    REASON_STORAGE_FULL: "PaperPal's storage is full, so uploads are paused. Your library still works.",
}


class UploadsUnavailable(APIException):
    """HTTP 503: uploads are off site-wide (``UPLOADS_ENABLED`` or ``MAX_TOTAL_STORAGE_MB``)."""

    status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    default_code = "uploads_unavailable"

    def __init__(self, reason: str):
        self.reason = reason
        super().__init__(detail=UPLOAD_MESSAGES[reason], code=self.default_code)

    def payload(self) -> dict[str, Any]:
        return {"reason": self.reason}


class FileTooLarge(APIException):
    """HTTP 400: one PDF is over ``MAX_UPLOAD_MB``."""

    status_code = status.HTTP_400_BAD_REQUEST
    default_code = "file_too_large"


class RequestTooLarge(APIException):
    """HTTP 413: the request body can't fit within the upload limits, so it isn't read at all."""

    status_code = status.HTTP_413_REQUEST_ENTITY_TOO_LARGE
    default_code = "request_too_large"


def max_upload_bytes() -> int:
    return int(settings.MAX_UPLOAD_MB * MB)


def site_storage_used() -> int:
    return int(Document.objects.aggregate(total=Sum("size_bytes"))["total"] or 0)


def site_storage_limit() -> int:
    return int(settings.MAX_TOTAL_STORAGE_MB * MB)


def max_bulk_bytes() -> int:
    """
    The most PDF bytes one ``bulk_upload`` request may carry: ``MAX_BULK_MB``, but never less than
    one PDF at ``MAX_UPLOAD_MB`` (the client sends a file bigger than the cap on its own). Keeps a
    folder batch under the proxy's request limit (Cloudflare's free plan refuses bodies over 100 MB).
    """
    return max(int(settings.MAX_BULK_MB * MB), max_upload_bytes())


def check_request_size(request, *, max_files: int) -> None:
    """
    Refuse (HTTP 413) a body bigger than ``max_files`` PDFs at ``MAX_UPLOAD_MB`` each (and, for
    more than one file, bigger than ``max_bulk_bytes()``) before Django reads it, so an oversized
    upload never fills the worker's disk. Call it before the first use of ``request.data`` /
    ``request.FILES``.
    """
    try:
        length = int(request.META.get("CONTENT_LENGTH") or 0)
    except (TypeError, ValueError):
        return
    overhead = MB  # multipart boundaries and the other form fields
    limit = max_files * max_upload_bytes()
    if max_files > 1:
        limit = min(limit, max_bulk_bytes())
    if length > limit + overhead:
        if max_files == 1:
            message = f"This file is too large. The limit is {settings.MAX_UPLOAD_MB:g} MB per PDF."
        else:
            message = (
                f"This upload is too large. Each PDF can be at most {settings.MAX_UPLOAD_MB:g} MB, "
                f"and one upload can hold at most {max_files} files and {max_bulk_bytes() / MB:g} MB."
            )
        raise RequestTooLarge(detail=message)


def uploads_unavailable_reason(incoming_bytes: int = 0) -> Optional[str]:
    if not settings.UPLOADS_ENABLED:
        return REASON_DISABLED
    if site_storage_used() + incoming_bytes > site_storage_limit():
        return REASON_STORAGE_FULL
    return None


def check_uploads_open() -> None:
    """Raise ``UploadsUnavailable`` when uploads are paused or site storage is already full."""
    reason = uploads_unavailable_reason()
    if reason is not None:
        if reason == REASON_STORAGE_FULL:
            logger.warning("Uploads refused: site storage is at MAX_TOTAL_STORAGE_MB=%s", settings.MAX_TOTAL_STORAGE_MB)
        raise UploadsUnavailable(reason)


class UploadBudget:
    """
    What one request may still upload: the user's document and storage quotas and the site's
    storage. ``admit(file)`` raises ``FileTooLarge``, ``QuotaExceeded`` or ``UploadsUnavailable``
    for a file that doesn't fit, and otherwise reserves its room for the rest of the request.
    """

    def __init__(self, user):
        self.user = user
        self.documents = quota_status(user, DOCUMENTS)
        self.storage = quota_status(user, STORAGE)
        self.site_left = site_storage_limit() - site_storage_used()
        self.added_documents = 0
        self.added_bytes = 0

    def admit(self, upload) -> None:
        size = int(getattr(upload, "size", 0) or 0)
        name = getattr(upload, "name", "") or "This file"
        if size > max_upload_bytes():
            raise FileTooLarge(
                detail=f"{name} is too large ({size / MB:.1f} MB). The limit is {settings.MAX_UPLOAD_MB:g} MB per PDF."
            )
        if self.documents.limit is not None and self.documents.used + self.added_documents + 1 > self.documents.limit:
            raise QuotaExceeded(self.documents)
        if self.storage.limit is not None and self.storage.used + self.added_bytes + size > self.storage.limit:
            raise QuotaExceeded(self.storage)
        if self.added_bytes + size > self.site_left:
            logger.warning("Upload refused: site storage would pass MAX_TOTAL_STORAGE_MB=%s", settings.MAX_TOTAL_STORAGE_MB)
            raise UploadsUnavailable(REASON_STORAGE_FULL)
        self.added_documents += 1
        self.added_bytes += size

    def release(self, upload) -> None:
        """Give back an admitted file's room (it couldn't be saved after all)."""
        self.added_documents = max(0, self.added_documents - 1)
        self.added_bytes = max(0, self.added_bytes - int(getattr(upload, "size", 0) or 0))


# ---------------------------------------------------------------------------
# GET /api/v1/accounts/usage/
# ---------------------------------------------------------------------------

def usage_summary(user) -> dict[str, Any]:
    """Today's usage and limits for the user, and whether AI and uploads are on."""
    ai_reason = ai_unavailable_reason()
    upload_reason = uploads_unavailable_reason()
    summary: dict[str, Any] = {
        "date": day_start().date().isoformat(),
        "resets_at": _iso(next_reset()),
        "exempt": is_exempt(user),
        "shared_pool": is_demo_user(user),
        "ai": {
            "enabled": ai_reason is None,
            "reason": ai_reason,
            "message": AI_MESSAGES.get(ai_reason) if ai_reason else None,
        },
        "uploads": {
            "enabled": upload_reason is None,
            "reason": upload_reason,
            "message": UPLOAD_MESSAGES.get(upload_reason) if upload_reason else None,
        },
        "quotas": {quota: quota_status(user, quota).as_dict() for quota in QUOTAS},
        "limits": {
            "max_upload_mb": settings.MAX_UPLOAD_MB,
            "max_bulk_files": settings.MAX_BULK_FILES,
            "max_bulk_mb": max_bulk_bytes() / MB,
            "max_pages_per_doc": settings.MAX_PAGES_PER_DOC,
            "max_query_chars": settings.MAX_QUERY_CHARS,
            "max_voice_seconds": settings.MAX_VOICE_SECONDS,
            "max_voice_mb": settings.MAX_VOICE_MB,
        },
    }
    if is_exempt(user):
        # Only staff see what the whole site spent.
        summary["budget"] = {
            "spent_usd": float(spent_today()),
            "limit_usd": settings.AI_DAILY_BUDGET_USD,
        }
    return summary


# ---------------------------------------------------------------------------
# DRF exception handler
# ---------------------------------------------------------------------------

def api_exception_handler(exc, context):
    """
    DRF's handler, plus: ``llm.AIUnavailable`` becomes HTTP 503; quota, AI-paused and upload
    errors carry ``code`` and their details next to ``detail``; throttling gets a plain message.
    """
    if isinstance(exc, llm.AIUnavailable):
        exc = AIPaused(exc.reason, exc.message)
    response = drf_exception_handler(exc, context)
    if response is None:
        return None
    if isinstance(exc, (QuotaExceeded, AIPaused, UploadsUnavailable)):
        response.data = {"detail": str(exc.detail), "code": exc.default_code, **exc.payload()}
    elif isinstance(exc, (FileTooLarge, RequestTooLarge)):
        response.data = {"detail": str(exc.detail), "code": exc.default_code}
    elif isinstance(exc, Throttled):
        wait = math.ceil(exc.wait) if exc.wait is not None else None
        if wait:
            when = "a minute" if 45 <= wait <= 75 else (f"{wait} seconds" if wait < 120 else f"{math.ceil(wait / 60)} minutes")
            message = f"You're going a bit fast. Please wait {when} and try again."
        else:
            message = "You're going a bit fast. Please wait a moment and try again."
        response.data = {"detail": message, "code": "throttled", "retry_after": wait}
    return response
