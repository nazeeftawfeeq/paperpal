"""
Per-user rate limits for the endpoints that spend money or disk (specs/ai-cost-limits.md, Layer 3).

Rates are ``REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"]`` (``THROTTLE_*`` env vars) and are counted in
Django's cache, which is Redis outside tests, so every web process shares them.
"""

from rest_framework.throttling import ScopedRateThrottle

from accounts.demo import is_demo_user


def _client_ip(request) -> str:
    from accounts.views import get_client_ip  # avoids an import cycle at startup

    return get_client_ip(request)


class UserScopedRateThrottle(ScopedRateThrottle):
    """
    ``ScopedRateThrottle`` keyed on the user. The demo account is one user shared by every visitor,
    so it is keyed on the user and the client's IP: one busy visitor can't use up everyone's rate
    (the demo's daily quotas are still one shared pool).
    """

    def get_cache_key(self, request, view):
        user = getattr(request, "user", None)
        if user is not None and user.is_authenticated:
            ident = str(user.pk)
            if is_demo_user(user):
                ident = f"{ident}:{_client_ip(request)}"
        else:
            ident = _client_ip(request)
        return self.cache_format % {"scope": self.scope, "ident": ident}


class ThrottledActionsMixin:
    """
    For viewsets: ``throttle_scopes = {"<action>": "<scope>"}`` rate-limits those actions with
    ``UserScopedRateThrottle``; every other action keeps the viewset's own throttles (none).
    """

    throttle_scopes: dict[str, str] = {}
    throttle_scope = None

    def get_throttles(self):
        scope = self.throttle_scopes.get(getattr(self, "action", None))
        if scope:
            self.throttle_scope = scope
            return [UserScopedRateThrottle()]
        return super().get_throttles()
