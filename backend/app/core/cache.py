from __future__ import annotations

import functools
import hashlib
import json
import logging
import uuid
from typing import Any, Awaitable, Callable, Optional

from redis.asyncio import Redis

from app.core.config import settings

logger = logging.getLogger(__name__)

_redis_client: Optional[Redis] = None
VERSION_TTL_SECONDS = 7 * 24 * 60 * 60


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
    global _redis_client
    _redis_client = None


async def cache_get(key: str) -> Optional[Any]:
    if not settings.CACHE_ENABLED:
        return None
    try:
        raw = await get_redis_client().get(key)
    except Exception as exc:  # noqa: BLE001 - cache must fail open
        logger.warning("Cache read failed: %s", exc)
        return None
    if not raw:
        return None
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return None


async def cache_set(key: str, value: Any, ttl: Optional[int] = None) -> None:
    if not settings.CACHE_ENABLED:
        return
    try:
        await get_redis_client().set(
            key,
            json.dumps(value, default=str),
            ex=ttl or settings.CACHE_TTL_SECONDS,
        )
    except Exception as exc:  # noqa: BLE001 - cache must fail open
        logger.warning("Cache write failed: %s", exc)


async def get_repository_cache_version(repository_id: uuid.UUID) -> int:
    try:
        raw = await get_redis_client().get(f"cachever:repo:{repository_id}")
        return int(raw or 0)
    except Exception:
        return 0


async def invalidate_repository_cache(repository_id: uuid.UUID) -> None:
    try:
        key = f"cachever:repo:{repository_id}"
        await get_redis_client().incr(key)
        await get_redis_client().expire(key, VERSION_TTL_SECONDS)
    except Exception as exc:  # noqa: BLE001 - invalidation must fail open
        logger.warning("Cache invalidation failed: %s", exc)


def repository_cache_key(
    tenant_id: uuid.UUID,
    repository_id: uuid.UUID,
    version: int,
    name: str,
    query: str = "",
) -> str:
    query_hash = hashlib.sha256(query.encode("utf-8")).hexdigest()[:16]
    return f"cache:repo:{tenant_id}:{repository_id}:{version}:{name}:{query_hash}"


def cached_repository_response(
    name: str,
    ttl: Optional[int] = None,
) -> Callable[[Callable[..., Awaitable[Any]]], Callable[..., Awaitable[Any]]]:
    """Cache a JSON repository endpoint for the current tenant/repository version.

    The endpoint must accept a ``request: Request`` keyword argument. The router-level
    tenant guard stores the authorized repository and principal on ``request.state``.
    """

    def decorator(func: Callable[..., Awaitable[Any]]):
        @functools.wraps(func)
        async def wrapper(*args, **kwargs):
            request = kwargs.get("request")
            repository = getattr(request.state, "repository", None) if request else None
            principal = getattr(request.state, "principal", None) if request else None
            if not settings.CACHE_ENABLED or repository is None or principal is None:
                return await func(*args, **kwargs)

            version = await get_repository_cache_version(repository.id)
            key = repository_cache_key(
                tenant_id=principal.tenant_id,
                repository_id=repository.id,
                version=version,
                name=name,
                query=f"{request.url.path}?{request.url.query}",
            )
            cached = await cache_get(key)
            if cached is not None:
                return cached

            result = await func(*args, **kwargs)
            payload = result.model_dump(mode="json") if hasattr(result, "model_dump") else result
            await cache_set(key, payload, ttl)
            return result

        return wrapper

    return decorator
