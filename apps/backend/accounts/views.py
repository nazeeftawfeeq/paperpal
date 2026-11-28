import logging

import requests
from django.conf import settings
from django.contrib.auth import get_user_model, login, logout
from django.middleware.csrf import get_token
from django.utils import timezone
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import ensure_csrf_cookie
from rest_framework import permissions, status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from .demo import get_or_create_demo_user, is_demo_user
from .models import ExtensionToken
from .serializers import (
    ExtensionTokenSerializer,
    ProfileUpdateSerializer,
    PublicUserSerializer,
    UserSerializer,
)

logger = logging.getLogger(__name__)
User = get_user_model()

TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"


def get_client_ip(request) -> str:
    """Extract client IP respecting trusted proxy configuration."""
    header = getattr(settings, "ALLAUTH_TRUSTED_CLIENT_IP_HEADER", None)
    if header:
        meta_key = f"HTTP_{header.upper().replace('-', '_')}"
        value = (request.META.get(meta_key) or "").strip()
        if value:
            return value

    proxy_count = getattr(settings, "ALLAUTH_TRUSTED_PROXY_COUNT", 0)
    if proxy_count > 0:
        xff = request.META.get("HTTP_X_FORWARDED_FOR", "")
        parts = [p.strip() for p in xff.split(",") if p.strip()]
        if parts:
            idx = max(0, len(parts) - proxy_count)
            return parts[idx]

    return (request.META.get("REMOTE_ADDR") or "").strip() or "unknown"


def _verify_turnstile(token: str, remote_ip: str) -> bool:
    """Verify a Cloudflare Turnstile response token."""
    try:
        resp = requests.post(
            TURNSTILE_VERIFY_URL,
            data={
                "secret": settings.TURNSTILE_SECRET_KEY,
                "response": token,
                "remoteip": remote_ip,
            },
            timeout=5,
        )
        resp.raise_for_status()
        return bool(resp.json().get("success"))
    except Exception:
        logger.warning("Turnstile verification request failed", exc_info=True)
        return False


class CsrfView(APIView):
    """
    GET /api/v1/accounts/csrf/

    Issues a CSRF cookie for SPA clients before their first unsafe POST
    (e.g. OAuth redirect form submit or logout).
    """

    permission_classes = [permissions.AllowAny]

    @method_decorator(ensure_csrf_cookie)
    def get(self, request):
        return Response({"csrfToken": get_token(request)})


class MeView(APIView):
    """
    GET /api/v1/accounts/me/ — return the signed-in user's profile.
    PATCH /api/v1/accounts/me/ — update display name (first_name / last_name); browser session only, disabled for demo.
    DELETE /api/v1/accounts/me/ — permanently delete the account and all owned data; browser session only, disabled for demo and staff.
    """

    permission_classes = [IsAuthenticated]

    def get(self, request):
        return Response(UserSerializer(request.user).data)

    def patch(self, request):
        if isinstance(request.auth, ExtensionToken):
            return Response(
                {"detail": "A browser session is required to update profile settings."},
                status=status.HTTP_403_FORBIDDEN,
            )
        if is_demo_user(request.user):
            return Response(
                {"detail": "The demo account profile cannot be edited."},
                status=status.HTTP_403_FORBIDDEN,
            )
        serializer = ProfileUpdateSerializer(
            instance=request.user,
            data=request.data,
            partial=True,
        )
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(UserSerializer(request.user).data, status=status.HTTP_200_OK)

    def delete(self, request):
        if isinstance(request.auth, ExtensionToken):
            return Response(
                {"detail": "A browser session is required to delete your account."},
                status=status.HTTP_403_FORBIDDEN,
            )
        if is_demo_user(request.user):
            return Response(
                {"detail": "The demo account cannot be deleted."},
                status=status.HTTP_403_FORBIDDEN,
            )
        if request.user.is_staff or request.user.is_superuser:
            return Response(
                {"detail": "Staff accounts must be managed in the admin panel."},
                status=status.HTTP_403_FORBIDDEN,
            )

        user = request.user
        # Delete the user and cascade owned data (Documents trigger post_delete storage cleanup;
        # ExtensionTokens cascade; UsageEvents set user=None so daily spend accounting stays intact).
        user.delete()
        logout(request)
        return Response(status=status.HTTP_204_NO_CONTENT)


class UsageView(APIView):
    """
    GET /api/v1/accounts/usage/

    Today's usage and limits for the caller (AI questions, voice, clips, documents, storage, OCR
    pages), whether AI and uploads are on site-wide, and the upload/question size limits. The
    viewer's AI tab shows "N of M questions left today" from it. See library/quotas.py.
    """

    permission_classes = [IsAuthenticated]

    def get(self, request):
        from library.quotas import usage_summary  # accounts is loaded before library

        return Response(usage_summary(request.user))


class LogoutView(APIView):
    """POST /api/v1/accounts/logout/"""

    permission_classes = [IsAuthenticated]

    def post(self, request):
        logout(request)
        return Response({"detail": "Logged out."}, status=status.HTTP_200_OK)


class IPScopedRateThrottle(ScopedRateThrottle):
    """Scoped throttle that always keys on client IP (even if the caller already has a session)."""

    def get_cache_key(self, request, view):
        return self.cache_format % {
            "scope": self.scope,
            "ident": get_client_ip(request),
        }


class DemoLoginView(APIView):
    """
    POST /api/v1/accounts/demo-login/

    Starts a browser session as the shared demo user. Throttled per IP and
    optionally guarded by Cloudflare Turnstile when TURNSTILE_SECRET_KEY is set.
    """

    permission_classes = [permissions.AllowAny]
    throttle_classes = [IPScopedRateThrottle]
    throttle_scope = "demo_login"

    def post(self, request):
        if not settings.DEMO_LOGIN_ENABLED:
            return Response(
                {"detail": "Demo login is currently disabled."},
                status=status.HTTP_403_FORBIDDEN,
            )

        if settings.TURNSTILE_SECRET_KEY:
            token = (request.data.get("turnstile_token") or "").strip()
            if not token:
                return Response(
                    {"detail": "Please complete the verification challenge."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if not _verify_turnstile(token, get_client_ip(request)):
                return Response(
                    {"detail": "Verification failed. Please try again."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        demo_user = get_or_create_demo_user()
        if not demo_user.is_active:
            return Response(
                {"detail": "Demo account is currently unavailable."},
                status=status.HTTP_403_FORBIDDEN,
            )

        login(request, demo_user, backend="django.contrib.auth.backends.ModelBackend")
        return Response(UserSerializer(demo_user).data, status=status.HTTP_200_OK)


class ExtensionTokenView(APIView):
    """
    Manage Chrome extension bearer tokens:
    - GET: list the caller's active tokens (metadata only).
    - POST: mint a new token (requires a browser session; disabled for demo; throttled).
    - DELETE: revoke the calling extension token, or all active tokens when called from a session.
    """

    permission_classes = [IsAuthenticated]
    throttle_scope = "extension_token"

    def get_throttles(self):
        if getattr(self.request, "method", None) == "POST":
            return [ScopedRateThrottle()]
        return []

    def get(self, request):
        tokens = ExtensionToken.objects.filter(user=request.user, revoked=False)
        return Response(ExtensionTokenSerializer(tokens, many=True).data)

    def post(self, request):
        if isinstance(request.auth, ExtensionToken):
            return Response(
                {"detail": "A browser session is required to create an extension token."},
                status=status.HTTP_403_FORBIDDEN,
            )
        if is_demo_user(request.user):
            return Response(
                {"detail": "The demo account cannot connect the browser extension."},
                status=status.HTTP_403_FORBIDDEN,
            )

        instance, raw_token = ExtensionToken.mint(request.user)
        return Response(
            {
                "id": instance.id,
                "token": raw_token,
                "token_prefix": instance.token_prefix,
                "created_at": instance.created_at,
            },
            status=status.HTTP_201_CREATED,
        )

    def delete(self, request):
        if isinstance(request.auth, ExtensionToken):
            request.auth.revoke()
            return Response({"revoked": 1}, status=status.HTTP_200_OK)

        now = timezone.now()
        revoked = ExtensionToken.objects.filter(
            user=request.user,
            revoked=False,
        ).update(revoked=True, revoked_at=now)
        return Response({"revoked": revoked}, status=status.HTTP_200_OK)


class ExtensionTokenDetailView(APIView):
    """DELETE /api/v1/accounts/extension-token/<id>/ — revoke a single owned token."""

    permission_classes = [IsAuthenticated]

    def delete(self, request, pk: int):
        token = ExtensionToken.objects.filter(
            pk=pk,
            user=request.user,
            revoked=False,
        ).first()
        if token is None:
            return Response({"detail": "Token not found."}, status=status.HTTP_404_NOT_FOUND)
        token.revoke()
        return Response(status=status.HTTP_204_NO_CONTENT)


class SearchUsersView(APIView):
    """
    GET /api/v1/accounts/users/search/?q=<email>

    Finds users to share with by their exact email address (case-insensitive).
    Partial matches are not supported, and emails are never returned, so the
    endpoint can't be used to list or discover other users' accounts.
    """

    permission_classes = [IsAuthenticated]

    def get(self, request):
        q = (request.query_params.get("q") or "").strip()
        if not q or "@" not in q:
            return Response([])

        qs = (
            User.objects.filter(email__iexact=q, is_active=True)
            .exclude(id=request.user.id)
            .exclude(username=settings.DEMO_USERNAME)
            .order_by("id")[:5]
        )
        return Response(PublicUserSerializer(qs, many=True).data)
