"""Lightweight unauthenticated health check endpoint (`GET /api/v1/health/`)."""

from __future__ import annotations

import logging

import redis
from django.conf import settings
from django.db import connection
from django.http import JsonResponse
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET

logger = logging.getLogger(__name__)


def _check_database() -> bool:
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
            cursor.fetchone()
        return True
    except Exception:
        logger.exception("Health check database probe failed")
        return False


def _check_redis() -> bool:
    redis_url = getattr(settings, "REDIS_URL", "")
    if not redis_url:
        logger.error("Health check Redis probe failed: REDIS_URL is not configured")
        return False

    client = None
    try:
        client = redis.Redis.from_url(
            redis_url,
            socket_connect_timeout=2,
            socket_timeout=2,
        )
        return bool(client.ping())
    except Exception:
        logger.exception("Health check Redis probe failed")
        return False
    finally:
        if client is not None:
            try:
                client.close()
            except Exception:
                pass


@require_GET
@never_cache
def health_check(_request):
    """Return 200 when Postgres and Redis are reachable, 503 otherwise."""
    db_ok = _check_database()
    redis_ok = _check_redis()
    all_ok = db_ok and redis_ok

    response = JsonResponse(
        {
            "status": "ok" if all_ok else "error",
            "checks": {
                "database": "ok" if db_ok else "error",
                "redis": "ok" if redis_ok else "error",
            },
        },
        status=200 if all_ok else 503,
    )
    response["Cache-Control"] = "no-store"
    return response
