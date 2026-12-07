from __future__ import annotations

import hashlib
import logging
from typing import Optional, Tuple

from redis.asyncio import Redis

from app.core.config import settings
from app.core.session import SESSION_COOKIE_NAME

logger = logging.getLogger(__name__)

_redis_client: Optional[Redis] = None


def get_redis_client() -> Redis:
    global _redis_client
    if _redis_client is None:
        _redis_client = Redis.from_url(
            settings.REDIS_URL,
            decode_responses=True,
            socket_connect_timeout=1.0,
            socket_timeout=1.0,
        )
    return _redis_client


def reset_redis_client() -> None:
    """Test hook: force a fresh client on the next check."""
    global _redis_client
    _redis_client = None


def rate_limit_key(request) -> str:
    token = request.cookies.get(SESSION_COOKIE_NAME)
    if token:
        digest = hashlib.sha256(token.encode("utf-8")).hexdigest()[:24]
        return f"session:{digest}"
    client = request.client.host if request.client else "unknown"
    return f"ip:{client}"


async def check_rate_limit(key: str) -> Tuple[bool, int, int, int]:
    """Return (allowed, remaining, retry_after_seconds, limit)."""
    limit = max(settings.RATE_LIMIT_REQUESTS_PER_MINUTE, 1)
    window = max(settings.RATE_LIMIT_WINDOW_SECONDS, 1)
    if not settings.RATE_LIMIT_ENABLED:
        return True, limit, 0, limit

    redis_key = f"ratelimit:{key}:{window}"
    try:
        client = get_redis_client()
        count = await client.incr(redis_key)
        if count == 1:
            await client.expire(redis_key, window)
        ttl = await client.ttl(redis_key)
        if ttl < 0:
            await client.expire(redis_key, window)
            ttl = window
        remaining = max(limit - int(count), 0)
        return int(count) <= limit, remaining, int(ttl) if count > limit else 0, limit
    except Exception as exc:  # noqa: BLE001 - fail open when Redis is unavailable
        logger.warning("Rate limiter unavailable; allowing request: %s", exc)
        return True, limit, 0, limit


def is_rate_limited_path(path: str) -> bool:
    if path in {"/health", "/api/v1/health", "/docs", "/redoc", "/openapi.json"}:
        return False
    if path.startswith("/api/v1/docs"):
        return False
    if path == "/api/v1/github/webhook":
        return False
    return path.startswith("/api/")
