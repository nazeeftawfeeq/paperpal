"""
Shared test fixtures for mocking ``library.services.llm`` and building small
in-memory PDFs/vectors without touching the network.

Usage as a context manager::

    with mock_llm(chat_text="Summary text") as llm_mock:
        ...
        assert llm_mock.usages[0].purpose == "summary"

Usage as a ``TestCase`` mixin::

    class MyAITestCase(MockLLMMixin, TestCase):
        def test_something(self):
            self.llm.set_chat("hello")
            ...
"""

from __future__ import annotations

import io
from contextlib import contextmanager
from typing import Any, Callable, Iterable, Optional, Sequence
from unittest import mock

from library.models import EMBEDDING_DIMENSIONS
from library.services import llm

LLM_CLIENT_TARGET = "library.services.llm.get_client"
EMBEDDING_DIM = EMBEDDING_DIMENSIONS


def unit_vector(*head: float, dim: int = EMBEDDING_DIM) -> list[float]:
    """Return a ``dim``-dimensional float vector starting with ``head`` (rest zeros)."""
    if len(head) > dim:
        raise ValueError(f"head length {len(head)} exceeds dim {dim}")
    return [float(x) for x in head] + [0.0] * (dim - len(head))


def make_pdf_bytes(text: Optional[str] = None, *, pages: Optional[Sequence[str]] = None) -> bytes:
    """
    Build a tiny valid PDF in memory via reportlab.

    - ``make_pdf_bytes()``: 1 blank page (simulates a scanned PDF without text).
    - ``make_pdf_bytes("hello")``: 1 page containing ``"hello"``.
    - ``make_pdf_bytes(pages=["page 1", "page 2"])``: multi-page PDF.
    """
    from reportlab.pdfgen import canvas

    buf = io.BytesIO()
    c = canvas.Canvas(buf)
    page_list = list(pages) if pages is not None else [text or ""]
    for page_text in page_list:
        if page_text:
            y = 750
            for line in str(page_text).splitlines():
                c.drawString(72, y, line)
                y -= 16
        c.showPage()
    c.save()
    return buf.getvalue()


def make_stream_chunks(
    parts: Iterable[str],
    *,
    model: str = "gpt-4o-mini",
    prompt_tokens: int = 30,
    completion_tokens: int = 12,
    fail_after: Optional[int] = None,
    cost: Optional[float] = None,
    host: Optional[str] = None,
):
    """A stand-in for a streaming chat completion response (with a final usage-only chunk)."""

    class _Stream:
        def __init__(self):
            self.closed = False

        def close(self):
            self.closed = True

        def __iter__(self):
            for idx, text in enumerate(parts):
                if fail_after is not None and idx >= fail_after:
                    raise RuntimeError("upstream secret stack detail")
                chunk = mock.MagicMock()
                chunk.model = model
                chunk.provider = host
                chunk.usage = None
                chunk.choices = [mock.MagicMock(delta=mock.MagicMock(content=text))]
                yield chunk
            final = mock.MagicMock()
            final.model = model
            final.provider = host
            final.choices = []
            final.usage = mock.MagicMock(
                prompt_tokens=prompt_tokens,
                completion_tokens=completion_tokens,
                cost=cost,
            )
            yield final

    return _Stream()


def _make_completion(
    text: str,
    *,
    model: str = "gpt-4o-mini",
    prompt_tokens: int = 30,
    completion_tokens: int = 12,
    cost: Optional[float] = None,
    host: Optional[str] = None,
    finish_reason: str = "stop",
) -> mock.MagicMock:
    completion = mock.MagicMock()
    completion.model = model
    completion.provider = host  # OpenRouter names the upstream host that served the request
    completion.choices = [mock.MagicMock(message=mock.MagicMock(content=text), finish_reason=finish_reason)]
    completion.usage.prompt_tokens = prompt_tokens
    completion.usage.completion_tokens = completion_tokens
    completion.usage.cost = cost  # OpenRouter reports what it charged, in USD
    return completion


class FakeLLM:
    """
    Shared fixture wrapping a mocked OpenAI-compatible client behind ``library.services.llm.get_client``
    (the same mock answers every kind: chat, embed and transcribe).

    Because it patches ``get_client`` rather than bypassing ``llm.chat``/``embed``/``transcribe``,
    every wrapper's model resolution, response normalization, and ``Usage`` hook reporting
    still executes under test.
    """

    def __init__(
        self,
        *,
        chat_text: str = "fake answer",
        model: str = "gpt-4o-mini",
        prompt_tokens: int = 30,
        completion_tokens: int = 12,
        embedding: Optional[Sequence[float]] = None,
        transcript_text: str = "fake transcript",
        transcript_language: str = "en",
        transcript_duration: float = 1.5,
    ) -> None:
        self.client = mock.MagicMock(name="FakeOpenAIClient")
        self.usages: list[llm.Usage] = []
        self._patcher: Optional[Any] = None
        self._get_client_mock: Optional[mock.MagicMock] = None

        self.set_chat(
            chat_text,
            model=model,
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
        )
        self.set_embeddings(default_vector=list(embedding) if embedding is not None else unit_vector(1.0))
        self.set_transcript(
            text=transcript_text,
            language=transcript_language,
            duration=transcript_duration,
        )

    # -- Configuration helpers ------------------------------------------------

    def set_chat(
        self,
        text: str,
        *,
        model: str = "gpt-4o-mini",
        prompt_tokens: int = 30,
        completion_tokens: int = 12,
        cost: Optional[float] = None,
        host: Optional[str] = None,
    ) -> None:
        self.client.chat.completions.create.side_effect = None
        self.client.chat.completions.create.return_value = _make_completion(
            text,
            model=model,
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            cost=cost,
            host=host,
        )

    def set_chat_sequence(
        self,
        responses: Sequence[str | Exception],
        *,
        model: str = "gpt-4o-mini",
        prompt_tokens: int = 30,
        completion_tokens: int = 12,
    ) -> None:
        items = [
            item
            if isinstance(item, Exception)
            else _make_completion(
                item,
                model=model,
                prompt_tokens=prompt_tokens,
                completion_tokens=completion_tokens,
            )
            for item in responses
        ]
        self.client.chat.completions.create.side_effect = items

    def set_chat_responder(
        self,
        fn: Callable[[list[dict], dict[str, Any]], str],
        *,
        model: str = "gpt-4o-mini",
        prompt_tokens: int = 30,
        completion_tokens: int = 12,
        cost: Optional[float] = None,
        host: Optional[str] = None,
    ) -> None:
        """``fn(messages, kwargs)`` returns the reply text, or raises to fail the call."""
        def _side_effect(*_args, **kwargs):
            text = fn(kwargs.get("messages", []), kwargs)
            return _make_completion(
                text,
                model=kwargs.get("model") or model,
                prompt_tokens=prompt_tokens,
                completion_tokens=completion_tokens,
                cost=cost,
                host=host,
            )

        self.client.chat.completions.create.side_effect = _side_effect

    def set_stream(
        self,
        parts: Iterable[str],
        *,
        model: str = "gpt-4o-mini",
        prompt_tokens: int = 30,
        completion_tokens: int = 12,
        fail_after: Optional[int] = None,
        cost: Optional[float] = None,
        host: Optional[str] = None,
    ):
        stream = make_stream_chunks(
            parts,
            model=model,
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            fail_after=fail_after,
            cost=cost,
            host=host,
        )
        self.client.chat.completions.create.side_effect = None
        self.client.chat.completions.create.return_value = stream
        return stream

    def set_embeddings(
        self,
        vectors: Optional[Sequence[Sequence[float]]] = None,
        *,
        default_vector: Optional[Sequence[float]] = None,
        prompt_tokens: int = 10,
        cost: Optional[float] = None,
        host: Optional[str] = None,
    ) -> None:
        fallback = list(default_vector) if default_vector is not None else unit_vector(1.0)

        def _create_embeddings(*_args, **kwargs):
            inputs = kwargs.get("input", [])
            if isinstance(inputs, str):
                inputs = [inputs]
            response = mock.MagicMock()
            response.data = [
                mock.MagicMock(
                    index=idx,
                    embedding=list(vectors[idx]) if (vectors is not None and idx < len(vectors)) else list(fallback),
                )
                for idx in range(len(inputs))
            ]
            response.usage.prompt_tokens = prompt_tokens
            response.usage.cost = cost
            response.provider = host
            return response

        self.client.embeddings.create.side_effect = _create_embeddings

    def set_transcript(
        self,
        text: str = "fake transcript",
        *,
        language: Optional[str] = "en",
        duration: Optional[float] = 1.5,
        segments: Optional[Sequence[dict[str, Any]]] = None,
    ) -> None:
        self.client.audio.transcriptions.create.side_effect = None
        self.client.audio.transcriptions.create.return_value = mock.MagicMock(
            text=text,
            language=language,
            duration=duration,
            segments=list(segments) if segments is not None else [],
        )

    # -- Lifecycle ------------------------------------------------------------

    def start(self) -> "FakeLLM":
        llm.register_usage_hook(self.usages.append)
        self._patcher = mock.patch(LLM_CLIENT_TARGET, return_value=self.client)
        self._get_client_mock = self._patcher.start()
        return self

    def stop(self) -> None:
        if self._patcher is not None:
            self._patcher.stop()
            self._patcher = None
        llm.unregister_usage_hook(self.usages.append)

    # -- Inspection helpers ---------------------------------------------------

    @property
    def get_client_mock(self) -> mock.MagicMock:
        assert self._get_client_mock is not None, "FakeLLM has not been started"
        return self._get_client_mock

    @property
    def chat_calls(self):
        return self.client.chat.completions.create.call_args_list

    @property
    def embed_calls(self):
        return self.client.embeddings.create.call_args_list

    @property
    def transcribe_calls(self):
        return self.client.audio.transcriptions.create.call_args_list

    @property
    def last_chat_messages(self) -> list[dict]:
        return self.client.chat.completions.create.call_args.kwargs["messages"]

    def assert_not_called(self) -> None:
        self.client.chat.completions.create.assert_not_called()
        self.client.embeddings.create.assert_not_called()
        self.client.audio.transcriptions.create.assert_not_called()


@contextmanager
def mock_llm(**kwargs):
    """Context manager installing a ``FakeLLM`` on ``library.services.llm.get_client``."""
    fixture = FakeLLM(**kwargs).start()
    try:
        yield fixture
    finally:
        fixture.stop()


class MockLLMMixin:
    """
    ``TestCase`` mixin that mocks ``library.services.llm`` for every test method
    and exposes the active ``FakeLLM`` as ``self.llm``.
    """

    llm_defaults: dict[str, Any] = {}

    def setUp(self):
        super().setUp()
        self.llm = FakeLLM(**self.llm_defaults).start()
        self.addCleanup(self.llm.stop)
