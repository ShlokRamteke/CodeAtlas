from __future__ import annotations

import pytest
from httpx import AsyncClient

from app.core import rate_limit
from app.core.config import settings


class FakeRedis:
    def __init__(self) -> None:
        self.counts: dict[str, int] = {}
        self.ttls: dict[str, int] = {}

    async def incr(self, key: str) -> int:
        self.counts[key] = self.counts.get(key, 0) + 1
        return self.counts[key]

    async def expire(self, key: str, seconds: int) -> None:
        self.ttls[key] = seconds

    async def ttl(self, key: str) -> int:
        return self.ttls.get(key, -2)


@pytest.fixture
def fake_redis(monkeypatch):
    fake = FakeRedis()
    monkeypatch.setattr(rate_limit, "_redis_client", fake)
    return fake


async def test_check_rate_limit_blocks_after_limit(fake_redis, monkeypatch):
    monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", True)
    monkeypatch.setattr(settings, "RATE_LIMIT_REQUESTS_PER_MINUTE", 2)
    monkeypatch.setattr(settings, "RATE_LIMIT_WINDOW_SECONDS", 60)

    assert (await rate_limit.check_rate_limit("session:abc"))[0] is True
    allowed, remaining, retry_after, limit = await rate_limit.check_rate_limit("session:abc")
    assert allowed is True
    assert remaining == 0
    assert limit == 2

    allowed, remaining, retry_after, _ = await rate_limit.check_rate_limit("session:abc")
    assert allowed is False
    assert remaining == 0
    assert retry_after >= 1


async def test_rate_limit_middleware_returns_429(client: AsyncClient, fake_redis, monkeypatch):
    monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", True)
    monkeypatch.setattr(settings, "RATE_LIMIT_REQUESTS_PER_MINUTE", 2)
    monkeypatch.setattr(settings, "RATE_LIMIT_WINDOW_SECONDS", 60)
    origin = {"Origin": "http://localhost:3000"}

    first = await client.get("/api/v1/repositories/", headers=origin)
    second = await client.get("/api/v1/repositories/", headers=origin)
    third = await client.get("/api/v1/repositories/", headers=origin)

    assert first.status_code == 200
    assert second.status_code == 200
    assert third.status_code == 429
    assert third.headers["retry-after"]
    assert third.headers["x-ratelimit-limit"] == "2"
    assert third.headers["x-ratelimit-remaining"] == "0"
    assert third.headers["access-control-allow-origin"] == "http://localhost:3000"


async def test_rate_limiter_fails_open_without_redis(client: AsyncClient, monkeypatch):
    class BrokenRedis:
        async def incr(self, key):
            raise ConnectionError("redis down")

    monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", True)
    monkeypatch.setattr(rate_limit, "_redis_client", BrokenRedis())

    response = await client.get("/api/v1/repositories/")
    assert response.status_code == 200
