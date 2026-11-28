"""Custom django-allauth adapters enforcing OAuth-only signup and verified emails."""

from django.conf import settings
from django.http import HttpResponseRedirect

from allauth.account.adapter import DefaultAccountAdapter
from allauth.account.utils import user_email, user_field, user_username
from allauth.core.exceptions import ImmediateHttpResponse
from allauth.socialaccount.adapter import DefaultSocialAccountAdapter


class AccountAdapter(DefaultAccountAdapter):
    """Disable direct (non-provider) signup; accounts are created via OAuth only."""

    def is_open_for_signup(self, request) -> bool:
        return False


class SocialAccountAdapter(DefaultSocialAccountAdapter):
    """
    OAuth-only signup rules:
    - Allow signup through configured OAuth providers (Google, GitHub).
    - Only trust email addresses verified by the provider.
    - Populate display names from the provider profile and auto-generate unique usernames.
    """

    def is_open_for_signup(self, request, sociallogin) -> bool:
        return True

    def populate_user(self, request, sociallogin, data):
        user = super().populate_user(request, sociallogin, data)
        # If the provider didn't supply a display name (e.g. GitHub user without a name),
        # use their provider handle as first_name for display.
        if not user_field(user, "first_name") and data.get("username"):
            user_field(user, "first_name", str(data["username"])[:150])
        # Always auto-generate a unique, non-blacklisted username in save_user() rather
        # than taking a raw provider handle that could collide with existing/reserved names.
        user_username(user, "")
        return user

    def pre_social_login(self, request, sociallogin) -> None:
        # Discard any unverified email addresses returned by the provider so we never
        # trust or persist an unverified email.
        verified_emails = [ea for ea in sociallogin.email_addresses if ea.verified]
        sociallogin.email_addresses = verified_emails

        if sociallogin.is_existing:
            return

        if not verified_emails:
            error_url = settings.HEADLESS_FRONTEND_URLS.get(
                "socialaccount_login_error",
                f"{settings.FRONTEND_URL}/login?error=unverified_email",
            )
            raise ImmediateHttpResponse(HttpResponseRedirect(error_url))

        primary = next((ea for ea in verified_emails if ea.primary), verified_emails[0])
        user_email(sociallogin.user, primary.email)
