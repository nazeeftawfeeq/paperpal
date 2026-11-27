"""
The single entry point for AI provider calls (chat, embeddings, transcription).

Every call site goes through these wrappers instead of building its own client, so that:
- there is one cached client per API key (connection reuse, one place to configure it);
- every call reports what it used (provider, model, tokens, audio seconds) through the
  usage hooks below, which per-user quotas and the daily budget will build on
  (specs/ai-cost-limits.md);
- switching providers (specs/ai-providers.md) is a change to this file and settings only.

OCR still runs locally through ocrmypdf (tasks.run_ocr_and_overwrite), so there is no
ocr() wrapper yet. Add one here when OCR moves to an API.

Tests should mock these functions (e.g. ``mock.patch("library.services.llm.chat")``)
and never reach the network.
"""

from __future__ import annotations

import functools
import logging
from dataclasses import dataclass
from typing import Any, Callable, Iterator, Optional

from django.conf import settings
from openai import OpenAI

logger = logging.getLogger(__name__)

PROVIDER = "openai"


# ---------------------------------------------------------------------------
# Usage reporting
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class Usage:
    """What one provider call used. Passed to every registered usage hook."""

    kind: str  # "chat" | "embed" | "transcribe"
    purpose: str  # what the call was for, e.g. "summary", "terms", "rag", "query_embedding"
    provider: str
    model: str
    input_tokens: int = 0
    output_tokens: int = 0
    audio_seconds: float = 0.0
    items: int = 0  # number of texts embedded
    user_id: Optional[int] = None


UsageHook = Callable[[Usage], None]
_usage_hooks: list[UsageHook] = []


def register_usage_hook(hook: UsageHook) -> None:
    """Call ``hook(usage)`` after every successful provider call."""
    if hook not in _usage_hooks:
        _usage_hooks.append(hook)


def unregister_usage_hook(hook: UsageHook) -> None:
    if hook in _usage_hooks:
        _usage_hooks.remove(hook)


def _log_usage(usage: Usage) -> None:
    logger.info(
        "AI usage: kind=%s purpose=%s model=%s in=%s out=%s audio_s=%s items=%s user=%s",
        usage.kind, usage.purpose, usage.model, usage.input_tokens, usage.output_tokens,
        usage.audio_seconds, usage.items, usage.user_id,
    )


register_usage_hook(_log_usage)


def _report(usage: Usage) -> None:
    # A broken hook must never break the AI call that already succeeded (and was paid for).
    for hook in list(_usage_hooks):
        try:
            hook(usage)
        except Exception:
            logger.exception("Usage hook %r failed", hook)


def _user_id(user: Any) -> Optional[int]:
    if user is None:
        return None
    return getattr(user, "id", user)


# ---------------------------------------------------------------------------
# Client
# ---------------------------------------------------------------------------

def is_configured() -> bool:
    """True when an API key is set. Callers skip optional AI steps otherwise."""
    return bool(settings.OPENAI_API_KEY)


@functools.lru_cache(maxsize=4)
def _client_for(api_key: str) -> OpenAI:
    return OpenAI(api_key=api_key)


def get_client() -> OpenAI:
    """The shared client for the configured key (cached per key)."""
    return _client_for(settings.OPENAI_API_KEY)


# ---------------------------------------------------------------------------
# Wrappers
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class ChatResult:
    text: str
    model: str
    input_tokens: int
    output_tokens: int

    @property
    def total_tokens(self) -> int:
        return self.input_tokens + self.output_tokens


def chat(
    messages: list[dict],
    *,
    purpose: str,
    user: Any = None,
    model: Optional[str] = None,
    **params: Any,
) -> ChatResult:
    """
    Run a chat completion and return its text.

    ``params`` are passed through to the API (temperature, max_tokens, response_format, ...).
    Raises the provider's exception on failure; callers decide whether to retry or degrade.
    """
    model = model or settings.LLM_CHAT_MODEL
    response = get_client().chat.completions.create(model=model, messages=messages, **params)
    usage = getattr(response, "usage", None)
    result = ChatResult(
        text=response.choices[0].message.content or "",
        model=getattr(response, "model", None) or model,
        input_tokens=getattr(usage, "prompt_tokens", 0) or 0,
        output_tokens=getattr(usage, "completion_tokens", 0) or 0,
    )
    _report(Usage(
        kind="chat", purpose=purpose, provider=PROVIDER, model=result.model,
        input_tokens=result.input_tokens, output_tokens=result.output_tokens,
        user_id=_user_id(user),
    ))
    return result


class ChatStream:
    """
    Iterable of text deltas from a streaming chat completion.

    Iterate ``for delta in llm.chat_stream(...):`` to read text chunks as they arrive.
    Once iteration finishes normally, ``result`` holds the complete ``ChatResult`` and
    usage hooks have been called with the provider's final usage chunk. Use ``close()``
    (or a ``with`` block) so an early disconnect closes the underlying HTTP stream.
    """

    def __init__(
        self,
        raw_stream: Any,
        *,
        model: str,
        purpose: str,
        user: Any,
    ) -> None:
        self._raw_stream = raw_stream
        self._model = model
        self._purpose = purpose
        self._user = user
        self._closed = False
        self._consumed = False
        self.result: Optional[ChatResult] = None

    def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        closer = getattr(self._raw_stream, "close", None)
        if callable(closer):
            try:
                closer()
            except Exception:
                logger.debug("Ignoring error while closing LLM stream", exc_info=True)

    def __enter__(self) -> "ChatStream":
        return self

    def __exit__(self, *_exc: Any) -> None:
        self.close()

    def __iter__(self) -> Iterator[str]:
        if self._consumed:
            return
        self._consumed = True
        parts: list[str] = []
        resolved_model = self._model
        input_tokens = 0
        output_tokens = 0
        try:
            for chunk in self._raw_stream:
                chunk_model = getattr(chunk, "model", None)
                if chunk_model:
                    resolved_model = chunk_model
                usage = getattr(chunk, "usage", None)
                if usage is not None:
                    input_tokens = getattr(usage, "prompt_tokens", 0) or 0
                    output_tokens = getattr(usage, "completion_tokens", 0) or 0
                choices = getattr(chunk, "choices", None) or ()
                if choices:
                    delta = getattr(choices[0], "delta", None)
                    text = getattr(delta, "content", None)
                    if text:
                        parts.append(text)
                        yield text
            self.result = ChatResult(
                text="".join(parts),
                model=resolved_model,
                input_tokens=input_tokens,
                output_tokens=output_tokens,
            )
            _report(Usage(
                kind="chat",
                purpose=self._purpose,
                provider=PROVIDER,
                model=self.result.model,
                input_tokens=self.result.input_tokens,
                output_tokens=self.result.output_tokens,
                user_id=_user_id(self._user),
            ))
        finally:
            self.close()


def chat_stream(
    messages: list[dict],
    *,
    purpose: str,
    user: Any = None,
    model: Optional[str] = None,
    **params: Any,
) -> ChatStream:
    """
    Run a streaming chat completion (OpenAI/OpenRouter compatible).

    Requests the final usage chunk via ``stream_options={"include_usage": True}`` so every
    streaming call still reports token usage to registered hooks once it completes.
    """
    model = model or settings.LLM_CHAT_MODEL
    params = dict(params)
    params.pop("stream", None)
    stream_options = dict(params.pop("stream_options", None) or {})
    stream_options.setdefault("include_usage", True)
    raw = get_client().chat.completions.create(
        model=model,
        messages=messages,
        stream=True,
        stream_options=stream_options,
        **params,
    )
    return ChatStream(raw, model=model, purpose=purpose, user=user)


def embed(texts: list[str], *, purpose: str, user: Any = None) -> list[list[float]]:
    """Embed ``texts`` (non-empty strings) in one request. Returns vectors in input order."""
    if not texts:
        return []
    model = settings.EMBEDDING_MODEL
    response = get_client().embeddings.create(model=model, input=texts, encoding_format="float")
    vectors = [item.embedding for item in sorted(response.data, key=lambda item: item.index)]
    usage = getattr(response, "usage", None)
    _report(Usage(
        kind="embed", purpose=purpose, provider=PROVIDER, model=model,
        input_tokens=getattr(usage, "prompt_tokens", 0) or 0, items=len(texts),
        user_id=_user_id(user),
    ))
    return vectors


@dataclass(frozen=True)
class Transcript:
    text: str
    language: Optional[str]
    duration: Optional[float]


def transcribe(
    audio_file: Any,
    *,
    purpose: str = "voice_query",
    user: Any = None,
    prompt: Optional[str] = None,
    language: Optional[str] = None,
) -> Transcript:
    """Transcribe an audio file-like object."""
    model = settings.STT_MODEL
    kwargs: dict[str, Any] = {"model": model, "file": audio_file, "response_format": "verbose_json"}
    if prompt:
        kwargs["prompt"] = prompt
    if language:
        kwargs["language"] = language
    response = get_client().audio.transcriptions.create(**kwargs)
    result = Transcript(
        text=response.text,
        language=getattr(response, "language", None),
        duration=getattr(response, "duration", None),
    )
    _report(Usage(
        kind="transcribe", purpose=purpose, provider=PROVIDER, model=model,
        audio_seconds=float(result.duration or 0), user_id=_user_id(user),
    ))
    return result
