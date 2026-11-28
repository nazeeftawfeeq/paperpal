"""DRF authentication class for Chrome extension bearer tokens."""

from datetime import timedelta

from django.utils import timezone
from rest_framework import exceptions
from rest_framework.authentication import BaseAuthentication, get_authorization_header

from .demo import is_demo_user
from .models import ExtensionToken

LAST_USED_TOUCH_INTERVAL = timedelta(seconds=60)


class ExtensionTokenAuthentication(BaseAuthentication):
    """
    Authenticates requests carrying ``Authorization: Token <raw_token>``.

    Requests without a ``Token`` authorization header return ``None`` so DRF
    falls through to ``SessionAuthentication`` for browser cookie sessions.
    """

    keyword = "Token"

    def authenticate(self, request):
        auth = get_authorization_header(request).split()
        if not auth or auth[0].lower() != self.keyword.lower().encode("ascii"):
            return None

        if len(auth) != 2:
            raise exceptions.AuthenticationFailed("Invalid token header.")

        try:
            raw_token = auth[1].decode("utf-8")
        except UnicodeDecodeError as exc:
            raise exceptions.AuthenticationFailed("Invalid token header.") from exc

        token_hash = ExtensionToken.hash_token(raw_token)
        token = (
            ExtensionToken.objects.select_related("user")
            .filter(token_hash=token_hash, revoked=False)
            .first()
        )
        if token is None:
            raise exceptions.AuthenticationFailed("Invalid or revoked extension token.")

        if not token.user.is_active:
            raise exceptions.AuthenticationFailed("User account is inactive.")

        if is_demo_user(token.user):
            raise exceptions.AuthenticationFailed("Demo account cannot use extension tokens.")

        now = timezone.now()
        if token.last_used_at is None or (now - token.last_used_at) >= LAST_USED_TOUCH_INTERVAL:
            ExtensionToken.objects.filter(pk=token.pk).update(last_used_at=now)
            token.last_used_at = now

        return (token.user, token)

    def authenticate_header(self, request) -> str:
        return self.keyword
