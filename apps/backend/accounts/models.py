import hashlib
import secrets

from django.conf import settings
from django.db import models
from django.utils import timezone

EXTENSION_TOKEN_PREFIX = "pp_ext_"


class ExtensionToken(models.Model):
    """
    Long-lived bearer token for the Chrome extension.

    Only the SHA-256 hash of the high-entropy random token is persisted; the
    raw token is returned once when minted via POST /api/v1/accounts/extension-token/.
    """

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="extension_tokens",
    )
    token_hash = models.CharField(max_length=64, unique=True, db_index=True)
    token_prefix = models.CharField(max_length=16, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)
    last_used_at = models.DateTimeField(null=True, blank=True)
    revoked = models.BooleanField(default=False)
    revoked_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["user", "revoked"]),
        ]

    def __str__(self) -> str:
        state = "revoked" if self.revoked else "active"
        return f"ExtensionToken({self.user_id}, {self.token_prefix}…, {state})"

    @staticmethod
    def hash_token(raw_token: str) -> str:
        return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()

    @classmethod
    def mint(cls, user) -> tuple["ExtensionToken", str]:
        raw_token = f"{EXTENSION_TOKEN_PREFIX}{secrets.token_urlsafe(32)}"
        instance = cls.objects.create(
            user=user,
            token_hash=cls.hash_token(raw_token),
            token_prefix=raw_token[:12],
        )
        return instance, raw_token

    def revoke(self) -> None:
        if not self.revoked:
            self.revoked = True
            self.revoked_at = timezone.now()
            self.save(update_fields=["revoked", "revoked_at"])
