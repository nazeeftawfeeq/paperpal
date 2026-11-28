"""
System checks for the library app, run by ``runserver``, ``migrate``, ``test`` and ``check``
(and by the Celery worker on start, see ``config/celery.py``).
"""

from __future__ import annotations

import os

from django.conf import settings
from django.core import checks


def embedding_dimension_errors() -> list[checks.CheckMessage]:
    """
    ``library.E001`` when ``EMBED_DIMENSIONS`` doesn't match the size of the stored vectors.

    The database columns are fixed by a migration (``models.EMBEDDING_DIMENSIONS``), so a
    different size in ``.env`` would make every chunk insert and every search fail.
    """
    from .models import DocumentChunk, WebClipChunk

    errors: list[checks.CheckMessage] = []
    for model in (DocumentChunk, WebClipChunk):
        field_dimensions = model._meta.get_field("embedding").dimensions
        if settings.EMBED_DIMENSIONS != field_dimensions:
            errors.append(checks.Error(
                f"EMBED_DIMENSIONS is {settings.EMBED_DIMENSIONS}, but {model.__name__}.embedding "
                f"stores {field_dimensions}-dimensional vectors.",
                hint=(
                    f"Set EMBED_DIMENSIONS={field_dimensions} in .env, or change "
                    "library.models.EMBEDDING_DIMENSIONS and add a migration (see 0029)."
                ),
                obj=model,
                id="library.E001",
            ))
    return errors


@checks.register(checks.Tags.models)
def check_embedding_dimensions(app_configs=None, **kwargs):
    return embedding_dimension_errors()


@checks.register()
def check_removed_embedding_settings(app_configs=None, **kwargs):
    """``library.W001`` / ``W002``: removed provider env vars still set in the environment."""
    warnings: list[checks.CheckMessage] = []
    if os.environ.get("EMBEDDING_MODEL"):
        warnings.append(checks.Warning(
            "EMBEDDING_MODEL is no longer read; embeddings use EMBED_MODEL "
            f"(now {settings.EMBED_MODEL!r}) on OpenRouter.",
            hint="Remove EMBEDDING_MODEL from apps/backend/.env.",
            id="library.W001",
        ))
    if os.environ.get("OPENAI_API_KEY"):
        warnings.append(checks.Warning(
            "OPENAI_API_KEY is no longer read; chat/embeddings use LLM_API_KEY on OpenRouter "
            "and voice uses STT_API_KEY on Groq.",
            hint="Revoke the OpenAI key and remove OPENAI_API_KEY from apps/backend/.env.",
            id="library.W002",
        ))
    return warnings
