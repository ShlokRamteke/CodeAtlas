from __future__ import annotations

import json
import logging
from types import SimpleNamespace

import pytest
from httpx import AsyncClient

from app.core import observability
from app.core.config import settings
from app.core.observability import (
    capture_exception,
    emit_event,
    get_observability_status,
    reset_observability,
    trace_span,
)
from app.models.investigation import Investigation, InvestigationStatus
from app.models.repository import Repository


@pytest.fixture(autouse=True)
def _reset_observability():
    reset_observability()
    yield
    reset_observability()


def _records(caplog) -> list[dict]:
    payloads = []
    for record in caplog.records:
        if record.name != "codeatlas.observability":
            continue
        message = record.getMessage()
        if message.startswith("{"):
            payloads.append(json.loads(message))
    return payloads


def test_observability_is_disabled_and_redacted_by_default(caplog):
    caplog.set_level(logging.INFO, logger="codeatlas.observability")
    emit_event("investigation.usage", {"api_key": "sk-secret-value", "total_tokens": 10})
    with trace_span("investigation.run", {"prompt": "raw source"}) as attrs:
        attrs["latency_ms"] = 12
    capture_exception(RuntimeError("boom"), {"tenant_id": "t1"})

    assert _records(caplog) == []
    status = get_observability_status()
    assert status["enabled"] is False
    assert status["otel"]["configured"] is False
    assert status["sentry"]["configured"] is False


def test_enabled_observability_emits_sanitized_structured_events(caplog, monkeypatch):
    caplog.set_level(logging.INFO, logger="codeatlas.observability")
    monkeypatch.setattr(settings, "OBSERVABILITY_ENABLED", True)

    with trace_span(
        "investigation.run",
        {"investigation_id": "inv-1", "api_key": "sk-secret-value", "prompt": "raw source"},
    ) as attrs:
        attrs["latency_ms"] = 12
        attrs["total_tokens"] = 450

    capture_exception(RuntimeError("boom"), {"tenant_id": "t1", "secret_token": "tok"})

    records = _records(caplog)
    assert [r["event"] for r in records] == ["investigation.run", "exception"]
    span_payload = records[0]
    assert span_payload["status"] == "ok"
    assert span_payload["trace_id"]
    assert span_payload["latency_ms"] == 12
    assert span_payload["total_tokens"] == 450
    assert span_payload["api_key"] == "[REDACTED]"
    assert span_payload["prompt"] == "[REDACTED]"
    assert "sk-secret-value" not in json.dumps(records)
    assert records[1]["status"] == "error"
    assert records[1]["error_type"] == "RuntimeError"


def test_trace_span_records_otel_span_and_sentry_exception(caplog, monkeypatch):
    caplog.set_level(logging.INFO, logger="codeatlas.observability")
    monkeypatch.setattr(settings, "OBSERVABILITY_ENABLED", True)
    monkeypatch.setattr(settings, "OTEL_EXPORTER_OTLP_ENDPOINT", "http://collector:4318")
    monkeypatch.setattr(settings, "SENTRY_DSN", "https://key@sentry.example/1")

    class FakeSpan:
        def __init__(self):
            self.attributes = {}
            self.exceptions = []
            self.ended = False

        def set_attribute(self, key, value):
            self.attributes[key] = value

        def record_exception(self, exc):
            self.exceptions.append(exc)

        def end(self):
            self.ended = True

    class FakeTracer:
        def __init__(self):
            self.spans = []

        def start_span(self, name):
            span = FakeSpan()
            self.spans.append((name, span))
            return span

    class FakeSentry:
        def __init__(self):
            self.captured = []

        def capture_exception(self, exc):
            self.captured.append(exc)

    tracer = FakeTracer()
    sentry = FakeSentry()
    monkeypatch.setattr(observability, "_init_otel", lambda: tracer)
    monkeypatch.setattr(observability, "_init_sentry", lambda: sentry)

    with pytest.raises(ValueError, match="bad"):
        with trace_span("investigation.run", {"investigation_id": "inv-2"}):
            raise ValueError("bad")

    assert len(tracer.spans) == 1
    name, span = tracer.spans[0]
    assert name == "investigation.run"
    assert span.ended is True
    assert span.attributes["codeatlas.investigation_id"] == "inv-2"
    assert span.attributes["codeatlas.duration_ms"] >= 0
    assert len(span.exceptions) == 1
    assert len(sentry.captured) == 1
    assert any(r["event"] == "exception" for r in _records(caplog))


@pytest.mark.asyncio
async def test_investigation_run_emits_usage_telemetry(
    client: AsyncClient, db_session, monkeypatch, caplog
):
    caplog.set_level(logging.INFO, logger="codeatlas.observability")
    monkeypatch.setattr(settings, "OBSERVABILITY_ENABLED", True)

    repository = Repository(
        tenant_id=None,
        owner="octo",
        name="telemetry-demo",
        full_name="octo/telemetry-demo",
        default_branch="main",
    )
    db_session.add(repository)
    await db_session.commit()
    await db_session.refresh(repository)

    investigation = Investigation(repository_id=repository.id, query="Check telemetry")
    db_session.add(investigation)
    await db_session.commit()
    await db_session.refresh(investigation)

    async def fake_run(self, investigation_id, db, **kwargs):
        inv = await db.get(Investigation, investigation_id)
        inv.status = InvestigationStatus.COMPLETED
        inv.token_usage = {"prompt_tokens": 400, "completion_tokens": 100, "total_tokens": 500}
        await db.commit()
        return SimpleNamespace(
            token_usage=inv.token_usage,
            model_calls_count=2,
            latency_ms=37,
            gathered_signals={"claim_groundedness": {"mode": "semantic"}},
        )

    monkeypatch.setattr("app.api.v1.endpoints.investigations.InvestigationEngine.run", fake_run)

    response = await client.post(f"/api/v1/investigations/{investigation.id}/run")
    assert response.status_code == 200

    records = _records(caplog)
    by_event = {record["event"]: record for record in records}
    assert "investigation.run" in by_event
    assert by_event["investigation.run"]["status"] == "ok"
    assert "investigation.usage" in by_event
    usage = by_event["investigation.usage"]
    assert usage["investigation_id"] == str(investigation.id)
    assert usage["total_tokens"] == 500
    assert usage["cost_usd"] > 0
    assert usage["latency_ms"] == 37
    assert usage["groundedness_mode"] == "semantic"


@pytest.mark.asyncio
async def test_health_exposes_observability_status(client: AsyncClient):
    response = await client.get("/api/v1/health")
    assert response.status_code == 200
    observability_status = response.json()["observability"]
    assert observability_status["enabled"] is False
    assert observability_status["otel"]["configured"] is False
    assert observability_status["sentry"]["configured"] is False
    assert observability_status["langfuse"]["transport"] == "otel"
