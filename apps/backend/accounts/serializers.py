from django.contrib.auth import get_user_model
from rest_framework import serializers

from .models import ExtensionToken

User = get_user_model()


class UserSerializer(serializers.ModelSerializer):
    class Meta:
        model = User
        fields = ["id", "username", "email", "first_name", "last_name", "date_joined"]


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
