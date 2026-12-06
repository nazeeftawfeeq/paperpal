"""
Custom Django test runner that prevents any test from reaching external AI
services or downloading ML weights over the network.

Tests that exercise AI endpoints or tasks must mock ``library.services.llm``
(for example via ``library.testing.MockLLMMixin`` or ``library.testing.mock_llm``).
"""

from unittest import mock

from django.test.runner import DiscoverRunner


def _block_ai_network(*_args, **_kwargs):
    raise RuntimeError(
        "Unmocked AI client call blocked during tests. "
        "Mock library.services.llm (e.g. via library.testing.MockLLMMixin or mock_llm())."
    )


def _block_unpaywall_network(*_args, **_kwargs):
    raise RuntimeError(
        "Unmocked Unpaywall lookup blocked during tests. "
        "Mock library.services.open_access._fetch_unpaywall."
    )


class _OfflineEncoding:
    """Deterministic local tokenizer so tiktoken never downloads BPE files in tests/CI."""

    def encode(self, text: str) -> list[int]:
        return list(range(len(text.split())))


_OFFLINE_ENCODING = _OfflineEncoding()


class PaperPalTestRunner(DiscoverRunner):
    """Fail fast if any test tries to open a real AI client (OpenRouter or Groq) or download BPE files."""

    def setup_test_environment(self, **kwargs):
        super().setup_test_environment(**kwargs)
        from library import embedding_utils
        from library.services import llm

        llm._client_for.cache_clear()
        embedding_utils._get_encoding.cache_clear()
        self._network_patchers = [
            mock.patch("library.services.llm._client_for", side_effect=_block_ai_network),
            mock.patch("openai.OpenAI", side_effect=_block_ai_network),
            mock.patch(
                "library.services.open_access._fetch_unpaywall",
                side_effect=_block_unpaywall_network,
            ),
            mock.patch("tiktoken.encoding_for_model", return_value=_OFFLINE_ENCODING),
            mock.patch("tiktoken.get_encoding", return_value=_OFFLINE_ENCODING),
        ]
        for patcher in self._network_patchers:
            patcher.start()

    def teardown_test_environment(self, **kwargs):
        for patcher in reversed(getattr(self, "_network_patchers", ())):
            patcher.stop()
        self._network_patchers = []
        super().teardown_test_environment(**kwargs)
