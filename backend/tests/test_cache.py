from __future__ import annotations

import uuid
from types import SimpleNamespace

import pytest

from app.core import cache


class FakeRedis:
    def __init__(self) -> None:
        self.values: dict[str, str] = {}
        self.counts: dict[str, int] = {}

    async def get(self, key: str):
        return self.values.get(key)

    async def set(self, key: str, value: str, ex: int | None = None) -> None:
        self.values[key] = value

    async def incr(self, key: str) -> int:
        self.counts[key] = self.counts.get(key, 0) + 1
        self.values[key] = str(self.counts[key])
        return self.counts[key]

    async def expire(self, key: str, seconds: int) -> None:
        return None


@pytest.fixture
def fake_redis(monkeypatch):
    fake = FakeRedis()
    monkeypatch.setattr(cache, "_redis_client", fake)
    monkeypatch.setattr("app.core.cache.settings.CACHE_ENABLED", True)
    return fake


class DummyResponse:
    def __init__(self, payload):
        self.payload = payload

    def model_dump(self, mode="json"):
        return self.payload


def _request(repo_id, tenant_id, path="/api/v1/repositories/x/architecture"):
    return SimpleNamespace(
        state=SimpleNamespace(
            repository=SimpleNamespace(id=repo_id),
            principal=SimpleNamespace(tenant_id=tenant_id),
        ),
        url=SimpleNamespace(path=path, query=""),
    )


async def test_cached_response_hits_cache_and_invalidates(fake_redis):
    calls = {"count": 0}
    repo_id = uuid.uuid4()
    tenant_id = uuid.uuid4()

    @cache.cached_repository_response("architecture")
    async def handler(request):
        calls["count"] += 1
        return DummyResponse({"symbols": calls["count"]})

    request = _request(repo_id, tenant_id)
    first = await handler(request=request)
    second = await handler(request=request)
    assert first.payload == {"symbols": 1}
    assert second == {"symbols": 1}
    assert calls["count"] == 1

    await cache.invalidate_repository_cache(repo_id)
    third = await handler(request=request)
    assert third.payload == {"symbols": 2}
    assert calls["count"] == 2


async def test_cache_keys_are_tenant_scoped(fake_redis):
    calls = {"count": 0}
    repo_id = uuid.uuid4()

    @cache.cached_repository_response("architecture")
    async def handler(request):
        calls["count"] += 1
        return DummyResponse({"count": calls["count"]})

    tenant_a = uuid.uuid4()
    tenant_b = uuid.uuid4()
    await handler(request=_request(repo_id, tenant_a))
    await handler(request=_request(repo_id, tenant_b))
    assert calls["count"] == 2


async def test_cache_fails_open_without_redis(monkeypatch):
    class BrokenRedis:
        async def get(self, key):
            raise ConnectionError("down")

        async def set(self, key, value, ex=None):
            raise ConnectionError("down")

        async def incr(self, key):
            raise ConnectionError("down")

        async def expire(self, key, seconds):
            raise ConnectionError("down")

    monkeypatch.setattr(cache, "_redis_client", BrokenRedis())
    monkeypatch.setattr("app.core.cache.settings.CACHE_ENABLED", True)
    assert await cache.cache_get("missing") is None
    await cache.cache_set("key", {"a": 1})
    await cache.invalidate_repository_cache(uuid.uuid4())
