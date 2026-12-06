"""
The single entry point for AI provider calls (chat, embeddings, transcription).

Every call site goes through these wrappers instead of building its own client, so that:
- there is one cached client per API key and base URL (connection reuse, one place to configure it);
- every call is checked first by the call guards below (``quotas.ensure_ai_available``: the
  ``AI_ENABLED`` kill switch and the ``AI_DAILY_BUDGET_USD`` circuit breaker), which raise
  ``AIUnavailable`` instead of calling the provider;
- every call reports what it used (provider, model, tokens, audio seconds, cost) through the
  usage hooks below (``quotas.record_usage`` writes a ``UsageEvent`` row per call, which the
  per-user quotas and the daily budget count; specs/ai-cost-limits.md);
- switching providers (specs/ai-providers.md) is a change to this file and settings only.

Providers: chat and embeddings go to OpenRouter (``LLM_BASE_URL`` / ``LLM_API_KEY``). Chat sends
the routing options built in ``_chat_request`` on every request: a ``models`` fallback list, the
``LLM_PROVIDER_PREFERENCES`` provider routing and ``LLM_REASONING_EFFORT``. Embeddings
(``EMBED_MODEL``) ask for ``EMBED_DIMENSIONS`` and are cut down and L2-normalised to it if a host
returns more; search queries get the ``EMBED_QUERY_INSTRUCTION`` prefix, documents don't.
Transcription goes to Groq (``STT_BASE_URL`` / ``STT_API_KEY``, default ``whisper-large-v3-turbo``)
with ``temperature=0`` and ``response_format="verbose_json"`` so callers can filter silent segments.
OCR runs locally through OCRmyPDF v17 + ``pypdfium2`` without Ghostscript
(``tasks.run_ocr_and_overwrite``) and reports page counts through ``report_local_ocr_usage``
so per-user CPU quotas can track it alongside provider calls.

Tests should mock these functions (e.g. ``mock.patch("library.services.llm.chat")``) or the
client (``library.testing.FakeLLM``) and never reach the network.
"""

from __future__ import annotations

import functools
import json
import logging
import math
import re
from dataclasses import dataclass
from typing import Any, Callable, Iterator, Optional

import openai
from django.conf import settings
from openai import OpenAI

logger = logging.getLogger(__name__)

# Which provider serves each kind of call (reported in Usage.provider).
CHAT_PROVIDER = "openrouter"
EMBED_PROVIDER = "openrouter"
STT_PROVIDER = "groq"
LOCAL_PROVIDER = "local"  # local OCRmyPDF v17
# OpenRouter rejects a ``models`` fallback list longer than this.
MAX_FALLBACK_MODELS = 3


# ---------------------------------------------------------------------------
# Usage reporting
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class Usage:
    """What one provider call (or local OCR job) used. Passed to every registered usage hook."""

    kind: str  # "chat" | "embed" | "transcribe" | "ocr"
    purpose: str  # what the call was for, e.g. "summary", "terms", "rag", "query_embedding", "document_ocr"
    provider: str
    model: str
    input_tokens: int = 0
    output_tokens: int = 0
    audio_seconds: float = 0.0
    items: int = 0  # number of texts embedded
    pages: int = 0  # number of pages OCR'd
    user_id: Optional[int] = None
    cost_usd: Optional[float] = None  # what the provider charged, when it says (OpenRouter does)
    host: Optional[str] = None  # the upstream host that served an OpenRouter request
    # A stream that ended early (Stop generating, a dropped connection, an upstream error):
    # the provider sent no usage, so the tokens are estimated from the text.
    partial: bool = False


UsageHook = Callable[[Usage], None]
_usage_hooks: list[UsageHook] = []


def register_usage_hook(hook: UsageHook) -> None:
    """Call ``hook(usage)`` after every successful provider call."""
    if hook not in _usage_hooks:
        _usage_hooks.append(hook)


def unregister_usage_hook(hook: UsageHook) -> None:
    if hook in _usage_hooks:
        _usage_hooks.remove(hook)


# ---------------------------------------------------------------------------
# Call guards
# ---------------------------------------------------------------------------

class AIUnavailable(Exception):
    """
    AI is off site-wide: ``AI_ENABLED`` is off (``reason="disabled"``) or today's spend reached
    ``AI_DAILY_BUDGET_USD`` (``reason="budget"``). Raised by a call guard before any provider
    request; views answer HTTP 503 and processing skips the AI steps.
    """

    def __init__(self, reason: str, message: str) -> None:
        super().__init__(message)
        self.reason = reason
        self.message = message


# ``guard(kind, purpose, user_id)`` runs before every provider call and raises to stop it.
CallGuard = Callable[[str, str, Optional[int]], None]
_call_guards: list[CallGuard] = []


def register_call_guard(guard: CallGuard) -> None:
    """Run ``guard(kind, purpose, user_id)`` before every provider call (it raises to block it)."""
    if guard not in _call_guards:
        _call_guards.append(guard)


def unregister_call_guard(guard: CallGuard) -> None:
    if guard in _call_guards:
        _call_guards.remove(guard)


def _guard(kind: str, purpose: str, user: Any) -> None:
    # Unlike usage hooks, a failing guard stops the call: spending is refused, not allowed.
    for guard in list(_call_guards):
        guard(kind, purpose, _user_id(user))


def estimate_tokens(text: str) -> int:
    """A rough token count (4 characters a token) for usage the provider didn't report."""
    return max(0, -(-len(text or "") // 4))


def _messages_text(messages: list[dict]) -> str:
    parts = []
    for message in messages or ():
        content = message.get("content") if isinstance(message, dict) else None
        if isinstance(content, str):
            parts.append(content)
        elif isinstance(content, list):  # multi-part content
            parts.extend(str(p.get("text", "")) for p in content if isinstance(p, dict))
    return "\n".join(parts)


def _log_usage(usage: Usage) -> None:
    logger.info(
        "AI usage: kind=%s purpose=%s model=%s host=%s in=%s out=%s audio_s=%s items=%s pages=%s cost=%s user=%s%s",
        usage.kind, usage.purpose, usage.model, usage.host, usage.input_tokens, usage.output_tokens,
        usage.audio_seconds, usage.items, usage.pages, usage.cost_usd, usage.user_id,
        " (partial)" if usage.partial else "",
    )


register_usage_hook(_log_usage)


def _report(usage: Usage) -> None:
    # A broken hook must never break the AI call that already succeeded (and was paid for).
    for hook in list(_usage_hooks):
        try:
            hook(usage)
        except Exception:
            logger.exception("Usage hook %r failed", hook)


def report_local_ocr_usage(
    *,
    pages: int,
    engine: str,
    user: Any = None,
    purpose: str = "document_ocr",
) -> None:
    """Report a completed local OCR job to usage hooks (``provider='local'``, ``cost_usd=0.0``)."""
    _report(Usage(
        kind="ocr",
        purpose=purpose,
        provider=LOCAL_PROVIDER,
        model=engine,
        pages=max(0, int(pages)),
        user_id=_user_id(user),
        cost_usd=0.0,
    ))


def _user_id(user: Any) -> Optional[int]:
    if user is None:
        return None
    return getattr(user, "id", user)


def _number(value: Any) -> Optional[float]:
    """A numeric response field, or None (provider extras are optional and untyped)."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return float(value)


def _text(value: Any) -> Optional[str]:
    """A string response field, or None."""
    return value if isinstance(value, str) and value else None


# ---------------------------------------------------------------------------
# Client
# ---------------------------------------------------------------------------

def _credentials(kind: str) -> tuple[str, Optional[str]]:
    """``(api_key, base_url)`` for a kind of call: "chat", "embed" or "transcribe"."""
    if kind in ("chat", "embed"):
        return settings.LLM_API_KEY, (settings.LLM_BASE_URL or None)
    if kind == "transcribe":
        return settings.STT_API_KEY, (settings.STT_BASE_URL or None)
    raise ValueError(f"Unknown AI call kind: {kind!r}")


def is_configured(kind: str = "chat") -> bool:
    """True when the provider for ``kind`` has an API key. Callers skip optional AI steps otherwise."""
    return bool(_credentials(kind)[0])


@functools.lru_cache(maxsize=4)
def _client_for(api_key: str, base_url: Optional[str] = None) -> OpenAI:
    return OpenAI(api_key=api_key, base_url=base_url)


def get_client(kind: str = "chat") -> OpenAI:
    """The shared client for ``kind``'s provider (cached per key and base URL)."""
    api_key, base_url = _credentials(kind)
    return _client_for(api_key, base_url)


def _is_openrouter() -> bool:
    return "openrouter.ai" in (settings.LLM_BASE_URL or "")


def _chat_request(model: Optional[str], params: dict[str, Any]) -> tuple[str, dict[str, Any]]:
    """
    The model and API params for one chat completion, with OpenRouter's routing options.

    - ``models``: ``LLM_FALLBACK_MODELS``, tried in order if the main model fails. Only when the
      caller uses the default model; an explicit ``model`` (e.g. the eval) runs that model alone.
    - ``provider``: ``LLM_PROVIDER_PREFERENCES`` (default: cheapest host first, among hosts that
      don't store or train on prompts), plus
      ``require_parameters`` when the request asks for ``response_format``, so JSON mode only
      goes to hosts that honour it.
    - ``reasoning``: ``LLM_REASONING_EFFORT`` (default ``none``), so thinking models don't spend
      a short task's ``max_tokens`` on reasoning (``_create_completion`` retries models that can't
      turn it off). Reasoning text is never returned.

    A caller's own ``extra_body`` keys win. None of this is sent to a base URL other than OpenRouter.
    """
    params = dict(params)
    if model is None:
        model = settings.LLM_CHAT_MODEL
        fallbacks = [m for m in settings.LLM_FALLBACK_MODELS if m != model][:MAX_FALLBACK_MODELS]
    else:
        fallbacks = []
    if not _is_openrouter():
        return model, params

    extra_body = dict(params.pop("extra_body", None) or {})
    if fallbacks:
        extra_body.setdefault("models", fallbacks)
    provider = dict(settings.LLM_PROVIDER_PREFERENCES)
    if "response_format" in params:
        provider.setdefault("require_parameters", True)
    provider.update(extra_body.get("provider") or {})
    if provider:
        extra_body["provider"] = provider
    if settings.LLM_REASONING_EFFORT:
        extra_body.setdefault("reasoning", {"effort": settings.LLM_REASONING_EFFORT, "exclude": True})
    if extra_body:
        params["extra_body"] = extra_body
    return model, params


# Some models can't stop reasoning (OpenRouter answers 400 "Reasoning is mandatory for this
# endpoint and cannot be disabled"), and OpenRouter doesn't move on to a fallback model for it.
# Such a request is retried once at this effort, which those models accept with a few tokens.
MANDATORY_REASONING_EFFORT = "minimal"


def _retry_params_for(exc: Exception, params: dict[str, Any]) -> Optional[dict[str, Any]]:
    """Params to retry with when ``exc`` says reasoning can't be turned off, else None."""
    if not isinstance(exc, openai.BadRequestError) or "reasoning is mandatory" not in str(exc).lower():
        return None
    extra_body = dict(params.get("extra_body") or {})
    reasoning = dict(extra_body.get("reasoning") or {})
    if reasoning.get("effort") != "none":
        return None
    reasoning["effort"] = MANDATORY_REASONING_EFFORT
    extra_body["reasoning"] = reasoning
    return {**params, "extra_body": extra_body}


def _create_completion(model: str, messages: list[dict], params: dict[str, Any]) -> Any:
    client = get_client("chat")
    try:
        return client.chat.completions.create(model=model, messages=messages, **params)
    except openai.BadRequestError as exc:
        retry = _retry_params_for(exc, params)
        if retry is None:
            raise
        logger.info("Model %s can't turn reasoning off; retrying at effort=%s", model, MANDATORY_REASONING_EFFORT)
        return client.chat.completions.create(model=model, messages=messages, **retry)


# ---------------------------------------------------------------------------
# Chat
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class ChatResult:
    text: str
    model: str  # the model that answered (a fallback, if the main one failed)
    input_tokens: int
    output_tokens: int
    cost_usd: Optional[float] = None
    host: Optional[str] = None
    finish_reason: Optional[str] = None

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
    ``model`` defaults to ``LLM_CHAT_MODEL`` with ``LLM_FALLBACK_MODELS`` behind it.
    Raises ``AIUnavailable`` when a call guard refuses the call, or the provider's exception on
    failure; callers decide whether to retry or degrade.
    """
    _guard("chat", purpose, user)
    model, params = _chat_request(model, params)
    response = _create_completion(model, messages, params)
    usage = getattr(response, "usage", None)
    choice = response.choices[0]
    result = ChatResult(
        text=choice.message.content or "",
        model=_text(getattr(response, "model", None)) or model,
        input_tokens=getattr(usage, "prompt_tokens", 0) or 0,
        output_tokens=getattr(usage, "completion_tokens", 0) or 0,
        cost_usd=_number(getattr(usage, "cost", None)),
        host=_text(getattr(response, "provider", None)),
        finish_reason=_text(getattr(choice, "finish_reason", None)),
    )
    if not result.text.strip():
        logger.warning(
            "Empty chat reply: purpose=%s model=%s host=%s finish_reason=%s out_tokens=%s",
            purpose, result.model, result.host, result.finish_reason, result.output_tokens,
        )
    _report(Usage(
        kind="chat", purpose=purpose, provider=CHAT_PROVIDER, model=result.model,
        input_tokens=result.input_tokens, output_tokens=result.output_tokens,
        user_id=_user_id(user), cost_usd=result.cost_usd, host=result.host,
    ))
    return result


# Reasoning some models print inline before their answer, and Markdown code fences.
_THINK_BLOCK = re.compile(r"<think>.*?</think>", re.DOTALL | re.IGNORECASE)
_CODE_FENCE = re.compile(r"```(?:json)?\s*(.*?)```", re.DOTALL | re.IGNORECASE)


def parse_json(text: str) -> Any:
    """
    Parse a model's JSON reply, tolerating what models wrap around it: ``<think>`` blocks,
    Markdown code fences and a sentence before or after. Raises ``ValueError`` otherwise.
    """
    cleaned = _THINK_BLOCK.sub("", text or "").strip()
    fenced = _CODE_FENCE.search(cleaned)
    candidates = ([fenced.group(1).strip()] if fenced else []) + [cleaned]
    decoder = json.JSONDecoder()
    for candidate in candidates:
        try:
            return json.loads(candidate)
        except ValueError:
            pass
        # The first JSON object or array in the text, ignoring anything after it.
        for index, char in enumerate(candidate):
            if char in "{[":
                try:
                    return decoder.raw_decode(candidate, index)[0]
                except ValueError:
                    continue
    raise ValueError("reply contains no valid JSON")


class InvalidJSONReply(ValueError):
    """``chat_json`` got a reply that isn't JSON. ``result`` is the (already paid-for) reply."""

    def __init__(self, result: ChatResult) -> None:
        super().__init__(f"model {result.model} returned invalid JSON")
        self.result = result


def chat_json(
    messages: list[dict],
    *,
    purpose: str,
    user: Any = None,
    model: Optional[str] = None,
    **params: Any,
) -> tuple[Any, ChatResult]:
    """
    Run a chat completion whose reply must be JSON and return ``(parsed, result)``.

    Asks for JSON mode (``response_format`` ``json_object``, which needs a top-level object).
    If no host for the model supports it, OpenRouter answers 404 and the call is retried once
    without it, so the prompt itself must also ask for JSON. The reply is parsed with
    ``parse_json``; a reply that still isn't JSON is logged and raises ``InvalidJSONReply``.
    """
    params.setdefault("response_format", {"type": "json_object"})
    try:
        result = chat(messages, purpose=purpose, user=user, model=model, **params)
    except openai.NotFoundError:
        logger.warning("No host supports JSON mode for purpose=%s; retrying without it", purpose)
        params.pop("response_format", None)
        result = chat(messages, purpose=purpose, user=user, model=model, **params)
    try:
        return parse_json(result.text), result
    except ValueError:
        logger.warning(
            "Invalid JSON reply: purpose=%s model=%s host=%s chars=%s finish_reason=%s",
            purpose, result.model, result.host, len(result.text), result.finish_reason,
        )
        raise InvalidJSONReply(result) from None


class ChatStream:
    """
    Iterable of text deltas from a streaming chat completion.

    Iterate ``for delta in llm.chat_stream(...):`` to read text chunks as they arrive.
    Once iteration finishes normally, ``result`` holds the complete ``ChatResult`` and
    usage hooks have been called with the provider's final usage chunk. Use ``close()``
    (or a ``with`` block) so an early disconnect closes the underlying HTTP stream.

    A stream that ends early (closed before the end, or an upstream error) was still paid for
    and still counts against quotas, so it is reported as a ``partial`` usage with token counts
    estimated from the prompt and the text received so far.
    """

    def __init__(
        self,
        raw_stream: Any,
        *,
        model: str,
        purpose: str,
        user: Any,
        messages: Optional[list[dict]] = None,
    ) -> None:
        self._raw_stream = raw_stream
        self._model = model
        self._purpose = purpose
        self._user = user
        self._messages = messages or []
        self._closed = False
        self._consumed = False
        self._reported = False
        self._parts: list[str] = []
        self._resolved_model = model
        self._host: Optional[str] = None
        self.result: Optional[ChatResult] = None

    def _report_partial(self) -> None:
        if self._reported:
            return
        self._reported = True
        _report(Usage(
            kind="chat",
            purpose=self._purpose,
            provider=CHAT_PROVIDER,
            model=self._resolved_model,
            input_tokens=estimate_tokens(_messages_text(self._messages)),
            output_tokens=estimate_tokens("".join(self._parts)),
            user_id=_user_id(self._user),
            host=self._host,
            partial=True,
        ))

    def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        self._report_partial()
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
        parts = self._parts
        resolved_model = self._model
        input_tokens = 0
        output_tokens = 0
        cost_usd: Optional[float] = None
        host: Optional[str] = None
        finish_reason: Optional[str] = None
        try:
            for chunk in self._raw_stream:
                resolved_model = _text(getattr(chunk, "model", None)) or resolved_model
                host = _text(getattr(chunk, "provider", None)) or host
                self._resolved_model, self._host = resolved_model, host
                usage = getattr(chunk, "usage", None)
                if usage is not None:
                    input_tokens = getattr(usage, "prompt_tokens", 0) or 0
                    output_tokens = getattr(usage, "completion_tokens", 0) or 0
                    cost_usd = _number(getattr(usage, "cost", None))
                choices = getattr(chunk, "choices", None) or ()
                if choices:
                    finish_reason = _text(getattr(choices[0], "finish_reason", None)) or finish_reason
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
                cost_usd=cost_usd,
                host=host,
                finish_reason=finish_reason,
            )
            self._reported = True
            _report(Usage(
                kind="chat",
                purpose=self._purpose,
                provider=CHAT_PROVIDER,
                model=self.result.model,
                input_tokens=self.result.input_tokens,
                output_tokens=self.result.output_tokens,
                user_id=_user_id(self._user),
                cost_usd=self.result.cost_usd,
                host=self.result.host,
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
    Run a streaming chat completion (OpenAI/OpenRouter compatible), routed like ``chat()``.

    Requests the final usage chunk via ``stream_options={"include_usage": True}`` (OpenAI needs
    it; OpenRouter always sends usage) so every streaming call still reports token usage to
    registered hooks once it completes.
    """
    _guard("chat", purpose, user)
    params = dict(params)
    params.pop("stream", None)
    stream_options = dict(params.pop("stream_options", None) or {})
    stream_options.setdefault("include_usage", True)
    model, params = _chat_request(model, params)
    raw = _create_completion(model, messages, {**params, "stream": True, "stream_options": stream_options})
    return ChatStream(raw, model=model, purpose=purpose, user=user, messages=messages)


# ---------------------------------------------------------------------------
# Embeddings (OpenRouter)
# ---------------------------------------------------------------------------

# "document": text to be found (chunks); "query": what a reader searches with.
EMBED_INPUT_TYPES = ("document", "query")
# Qwen3-Embedding's query format, as its model card writes it: the task, then the query.
QUERY_TEMPLATE = "Instruct: {instruction}\nQuery:{query}"


class EmbeddingError(ValueError):
    """The provider's reply can't be stored: wrong number of vectors, or too few dimensions."""


def query_input(text: str) -> str:
    """``text`` as a search query is embedded: after ``EMBED_QUERY_INSTRUCTION``, when one is set."""
    instruction = settings.EMBED_QUERY_INSTRUCTION
    return QUERY_TEMPLATE.format(instruction=instruction, query=text) if instruction else text


def fit_dimensions(vector: list[float], dimensions: int) -> list[float]:
    """
    ``vector`` cut to its first ``dimensions`` values and L2-normalised.

    For a host that ignores the ``dimensions`` parameter. Qwen3-Embedding is trained with
    Matryoshka representation learning, so a prefix of its vector is itself a good embedding
    (a truncated 4096-d vector and the 1024-d one a host returns had cosine 0.998). A vector of
    the right size is normalised too, so every stored vector has unit length.
    Raises ``EmbeddingError`` for a shorter or all-zero vector.
    """
    if len(vector) < dimensions:
        raise EmbeddingError(f"embedding has {len(vector)} dimensions, expected at least {dimensions}")
    head = [float(x) for x in vector[:dimensions]]
    norm = math.sqrt(math.fsum(x * x for x in head))
    if not norm or not math.isfinite(norm):
        raise EmbeddingError("embedding has no usable values")
    return [x / norm for x in head]


def embed(
    texts: list[str],
    *,
    purpose: str,
    user: Any = None,
    input_type: str = "document",
) -> list[list[float]]:
    """
    Embed ``texts`` (non-empty strings) in one request. Returns ``EMBED_DIMENSIONS``-long unit
    vectors in input order.

    ``input_type="query"`` embeds search queries (each gets ``query_input``'s instruction);
    ``"document"`` embeds text to be found, as it is. Callers split large lists into batches
    (``embedding_utils.generate_embeddings_batch``). Raises the provider's exception, or
    ``EmbeddingError`` for a reply that can't be stored.
    """
    if input_type not in EMBED_INPUT_TYPES:
        raise ValueError(f"Unknown embedding input type: {input_type!r}")
    if not texts:
        return []
    _guard("embed", purpose, user)
    model = settings.EMBED_MODEL
    dimensions = settings.EMBED_DIMENSIONS
    inputs = [query_input(text) for text in texts] if input_type == "query" else list(texts)
    params: dict[str, Any] = {
        "model": model, "input": inputs, "encoding_format": "float", "dimensions": dimensions,
    }
    provider_prefs = (
        settings.EMBED_QUERY_PROVIDER_PREFERENCES
        if input_type == "query"
        else settings.LLM_PROVIDER_PREFERENCES
    )
    if _is_openrouter() and provider_prefs:
        params["extra_body"] = {"provider": dict(provider_prefs)}
    response = get_client("embed").embeddings.create(**params)
    usage = getattr(response, "usage", None)
    host = _text(getattr(response, "provider", None))
    # Reported before the reply is checked: a reply that can't be stored was still paid for.
    _report(Usage(
        kind="embed", purpose=purpose, provider=EMBED_PROVIDER, model=model,
        input_tokens=getattr(usage, "prompt_tokens", 0) or 0, items=len(inputs),
        user_id=_user_id(user), cost_usd=_number(getattr(usage, "cost", None)), host=host,
    ))

    items = sorted(response.data or [], key=lambda item: item.index)
    if len(items) != len(inputs):
        raise EmbeddingError(f"asked for {len(inputs)} embeddings, got {len(items)} (host={host})")
    sizes = {len(item.embedding) for item in items}
    if max(sizes) > dimensions:
        logger.info(
            "Embeddings from host=%s came back with %s dimensions; truncating to %s", host, sorted(sizes), dimensions,
        )
    return [fit_dimensions(item.embedding, dimensions) for item in items]


# ---------------------------------------------------------------------------
# Transcription (Groq Whisper)
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class TranscriptSegment:
    """One segment from Whisper's ``verbose_json`` reply (used to detect silent hallucinations)."""

    text: str
    no_speech_prob: Optional[float] = None
    avg_logprob: Optional[float] = None
    start: Optional[float] = None
    end: Optional[float] = None


@dataclass(frozen=True)
class Transcript:
    text: str
    language: Optional[str]
    duration: Optional[float]
    segments: tuple[TranscriptSegment, ...] = ()


def _extract_segments(response: Any) -> tuple[TranscriptSegment, ...]:
    raw_segments = getattr(response, "segments", None)
    if not isinstance(raw_segments, (list, tuple)):
        return ()
    extracted: list[TranscriptSegment] = []
    for seg in raw_segments:
        if isinstance(seg, dict):
            text = seg.get("text")
            no_speech = _number(seg.get("no_speech_prob"))
            avg_logprob = _number(seg.get("avg_logprob"))
            start = _number(seg.get("start"))
            end = _number(seg.get("end"))
        else:
            text = getattr(seg, "text", None)
            no_speech = _number(getattr(seg, "no_speech_prob", None))
            avg_logprob = _number(getattr(seg, "avg_logprob", None))
            start = _number(getattr(seg, "start", None))
            end = _number(getattr(seg, "end", None))
        extracted.append(TranscriptSegment(
            text=text if isinstance(text, str) else "",
            no_speech_prob=no_speech,
            avg_logprob=avg_logprob,
            start=start,
            end=end,
        ))
    return tuple(extracted)


def transcribe(
    audio_file: Any,
    *,
    purpose: str = "voice_query",
    user: Any = None,
    prompt: Optional[str] = None,
    language: Optional[str] = None,
) -> Transcript:
    """Transcribe an audio file-like object with Groq Whisper (``temperature=0``, ``verbose_json``)."""
    _guard("transcribe", purpose, user)
    model = settings.STT_MODEL
    kwargs: dict[str, Any] = {
        "model": model,
        "file": audio_file,
        "response_format": "verbose_json",
        "temperature": 0,
    }
    if prompt:
        kwargs["prompt"] = prompt
    if language:
        kwargs["language"] = language
    response = get_client("transcribe").audio.transcriptions.create(**kwargs)
    result = Transcript(
        text=getattr(response, "text", "") or "",
        language=_text(getattr(response, "language", None)),
        duration=_number(getattr(response, "duration", None)),
        segments=_extract_segments(response),
    )
    _report(Usage(
        kind="transcribe", purpose=purpose, provider=STT_PROVIDER, model=model,
        audio_seconds=float(result.duration or 0), user_id=_user_id(user),
    ))
    return result
