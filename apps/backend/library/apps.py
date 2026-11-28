from django.apps import AppConfig


class LibraryConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'library'

    def ready(self):
        from . import checks  # noqa: F401  (registers the system checks)
        from . import quotas
        from .services import llm

        # Every AI call is checked against the kill switch and daily budget first, and its
        # usage is written to UsageEvent afterwards (specs/ai-cost-limits.md).
        llm.register_call_guard(quotas.ai_call_guard)
        llm.register_usage_hook(quotas.record_usage)
