"""Helpers and DRF permission guards for the shared public demo account."""

from django.conf import settings
from django.contrib.auth import get_user_model
from rest_framework import permissions

User = get_user_model()


def is_demo_user(user) -> bool:
    """Return True if *user* is the non-staff public demo account."""
    return bool(
        user
        and getattr(user, "is_authenticated", False)
        and not getattr(user, "is_staff", False)
        and getattr(user, "username", "") == settings.DEMO_USERNAME
    )


def get_or_create_demo_user():
    """Return the demo user, creating it with an unusable password if absent."""
    user, created = User.objects.get_or_create(
        username=settings.DEMO_USERNAME,
        defaults={
            "email": f"{settings.DEMO_USERNAME}@paperpal.local",
            "first_name": "Demo",
            "last_name": "User",
            "is_active": True,
        },
    )
    if created:
        user.set_unusable_password()
        user.save(update_fields=["password"])
    return user


class DisallowDemoWrite(permissions.BasePermission):
    """Allow safe reads for everyone, but block unsafe writes from the demo account."""

    message = "This action is disabled for the demo account."

    def has_permission(self, request, view) -> bool:
        if request.method in permissions.SAFE_METHODS:
            return True
        return not is_demo_user(request.user)
