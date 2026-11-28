import time

from django.conf import settings
from django.contrib import admin
from django.contrib.auth import get_user_model
from django.contrib.auth.admin import UserAdmin as BaseUserAdmin
from django.core.cache import cache
from django.http import HttpResponse
from django.utils import timezone

from .models import ExtensionToken
from .views import get_client_ip

User = get_user_model()


def throttled_admin_login(request, extra_context=None):
    """
    Wrap Django's admin login view with a per-IP rate limit on POST attempts
    (default 5/min/IP) to stop brute-force attacks against the superuser password.
    """
    if request.method == "POST":
        limit = max(1, int(getattr(settings, "ADMIN_LOGIN_RATE_LIMIT", 5)))
        window = max(1, int(getattr(settings, "ADMIN_LOGIN_RATE_WINDOW_SECONDS", 60)))
        ip = get_client_ip(request)
        key = f"admin-login-throttle:{ip}"
        now = time.monotonic()
        history = [ts for ts in (cache.get(key) or []) if now - ts < window]
        if len(history) >= limit:
            return HttpResponse(
                "Too many login attempts. Please wait a minute and try again.",
                status=429,
                content_type="text/plain",
            )
        history.append(now)
        cache.set(key, history, timeout=window)

    return admin.site.login(request, extra_context=extra_context)


@admin.register(ExtensionToken)
class ExtensionTokenAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "user",
        "token_prefix",
        "created_at",
        "last_used_at",
        "revoked",
        "revoked_at",
    )
    list_filter = ("revoked", "created_at")
    search_fields = ("user__username", "user__email", "token_prefix")
    readonly_fields = ("token_hash", "token_prefix", "created_at", "last_used_at", "revoked_at")
    actions = ("revoke_selected_tokens",)

    @admin.action(description="Revoke selected extension tokens")
    def revoke_selected_tokens(self, request, queryset):
        updated = queryset.filter(revoked=False).update(
            revoked=True,
            revoked_at=timezone.now(),
        )
        self.message_user(request, f"Revoked {updated} extension token(s).")


class ModerationUserAdmin(BaseUserAdmin):
    actions = ("ban_users_and_revoke_tokens",)

    @admin.action(description="Ban selected users (deactivate & revoke extension tokens)")
    def ban_users_and_revoke_tokens(self, request, queryset):
        targets = queryset.exclude(pk=request.user.pk)
        user_ids = list(targets.values_list("pk", flat=True))
        banned = targets.update(is_active=False)
        revoked = ExtensionToken.objects.filter(
            user_id__in=user_ids,
            revoked=False,
        ).update(revoked=True, revoked_at=timezone.now())
        self.message_user(
            request,
            f"Deactivated {banned} user(s) and revoked {revoked} extension token(s).",
        )


admin.site.unregister(User)
admin.site.register(User, ModerationUserAdmin)
