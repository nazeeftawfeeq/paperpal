import re

from django.contrib.auth import get_user_model
from rest_framework import serializers

from .models import ExtensionToken

User = get_user_model()

_CONTROL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f]")


def user_display_name(user) -> str:
    """Human-readable display name for a user: 'First Last', falling back to username."""
    if user is None:
        return ""
    first = (getattr(user, "first_name", "") or "").strip()
    last = (getattr(user, "last_name", "") or "").strip()
    full = " ".join(part for part in (first, last) if part)
    return full or (getattr(user, "username", "") or "")


class UserSerializer(serializers.ModelSerializer):
    providers = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = [
            "id",
            "username",
            "email",
            "first_name",
            "last_name",
            "date_joined",
            "is_staff",
            "providers",
        ]
        read_only_fields = fields

    def get_providers(self, obj) -> list[str]:
        return sorted(
            set(obj.socialaccount_set.values_list("provider", flat=True))
        )


class ProfileUpdateSerializer(serializers.Serializer):
    """Editable profile fields for PATCH /api/v1/accounts/me/ (display name only)."""

    first_name = serializers.CharField(
        max_length=150, required=False, allow_blank=True, trim_whitespace=True
    )
    last_name = serializers.CharField(
        max_length=150, required=False, allow_blank=True, trim_whitespace=True
    )

    def _validate_name_part(self, value: str, label: str) -> str:
        if _CONTROL_CHARS_RE.search(value):
            raise serializers.ValidationError(f"{label} cannot contain control characters.")
        return value.strip()

    def validate_first_name(self, value: str) -> str:
        return self._validate_name_part(value, "First name")

    def validate_last_name(self, value: str) -> str:
        return self._validate_name_part(value, "Last name")

    def validate(self, attrs):
        first = (
            attrs["first_name"]
            if "first_name" in attrs
            else (self.instance.first_name or "").strip()
        )
        last = (
            attrs["last_name"]
            if "last_name" in attrs
            else (self.instance.last_name or "").strip()
        )
        if not first and not last:
            raise serializers.ValidationError(
                {"first_name": "Please enter at least a first or last name."}
            )
        return attrs

    def update(self, instance, validated_data):
        changed: list[str] = []
        for field in ("first_name", "last_name"):
            if field in validated_data and getattr(instance, field) != validated_data[field]:
                setattr(instance, field, validated_data[field])
                changed.append(field)
        if changed:
            instance.save(update_fields=changed)
        return instance


class PublicUserSerializer(serializers.ModelSerializer):
    """What other users may see about someone. Never include the email."""

    class Meta:
        model = User
        fields = ["id", "username", "first_name", "last_name"]


class ExtensionTokenSerializer(serializers.ModelSerializer):
    """Metadata for an active extension token. Never includes the hash or raw secret."""

    class Meta:
        model = ExtensionToken
        fields = ["id", "token_prefix", "created_at", "last_used_at"]
        read_only_fields = fields
