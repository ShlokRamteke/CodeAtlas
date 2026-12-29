from __future__ import annotations

import uuid
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from httpx import AsyncClient
from sqlalchemy import select

from app.models.investigation import Investigation, InvestigationStatus
from app.models.repository import Repository
from app.models.tenancy import Tenant
from app.models.usage import UsageRecord
from app.tenancy.usage import (
    assert_within_budget,
    estimate_cost_usd,
    get_usage_summary,
    record_investigation_usage,
)

DEFAULT_TENANT_ID = uuid.UUID("00000000-0000-0000-0000-000000000001")


async def _create_repository(db_session, name: str = "usage-demo") -> Repository:
    repository = Repository(
        tenant_id=DEFAULT_TENANT_ID,
        owner="octo",
        name=name,
        full_name=f"octo/{name}",
        default_branch="main",
    )
    db_session.add(repository)
    await db_session.commit()
    await db_session.refresh(repository)
    return repository


def test_estimate_cost_uses_configured_rates(monkeypatch):
    monkeypatch.setattr("app.tenancy.usage.settings.LLM_INPUT_COST_PER_MILLION", 3.0)
    monkeypatch.setattr("app.tenancy.usage.settings.LLM_OUTPUT_COST_PER_MILLION", 15.0)
    assert estimate_cost_usd(1_000_000, 0) == 3.0
    assert estimate_cost_usd(0, 1_000_000) == 15.0
    assert estimate_cost_usd(1_000, 1_000) == 0.018


async def test_usage_summary_aggregates_current_month(db_session):
    record = await record_investigation_usage(
        db_session,
        tenant_id=DEFAULT_TENANT_ID,
        investigation_id=None,
        token_usage={"prompt_tokens": 1000, "completion_tokens": 500, "total_tokens": 1500},
        model_calls=2,
        model="test-model",
        provider="openrouter",
    )
    assert record is not None
    summary = await get_usage_summary(db_session, DEFAULT_TENANT_ID)
    assert summary.total_tokens == 1500
    assert summary.prompt_tokens == 1000
    assert summary.completion_tokens == 500
    assert summary.model_calls == 2
    assert summary.investigation_count == 1
    assert summary.cost_usd > 0
    assert summary.by_model[0].model == "test-model"


async def test_usage_summary_endpoint_is_tenant_scoped(client: AsyncClient, db_session):
    await record_investigation_usage(
        db_session,
        tenant_id=DEFAULT_TENANT_ID,
        investigation_id=None,
        token_usage={"prompt_tokens": 200, "completion_tokens": 100, "total_tokens": 300},
        model_calls=1,
        model="visible-model",
    )
    response = await client.get("/api/v1/usage/summary")
    assert response.status_code == 200
    body = response.json()
    assert body["total_tokens"] == 300
    assert body["by_model"][0]["model"] == "visible-model"


async def test_budget_exhaustion_blocks_further_runs(db_session):
    tenant = await db_session.get(Tenant, DEFAULT_TENANT_ID)
    tenant.monthly_token_budget = 100
    await db_session.commit()
    await record_investigation_usage(
        db_session,
        tenant_id=DEFAULT_TENANT_ID,
        investigation_id=None,
        token_usage={"prompt_tokens": 90, "completion_tokens": 20, "total_tokens": 110},
        model_calls=1,
        model="budget-model",
    )

    with pytest.raises(HTTPException) as exc:
        await assert_within_budget(db_session, DEFAULT_TENANT_ID)
    assert exc.value.status_code == 429


async def test_run_endpoint_records_usage(client: AsyncClient, db_session, monkeypatch):
    repository = await _create_repository(db_session, "usage-run")
    investigation = Investigation(repository_id=repository.id, query="Check usage recording")
    db_session.add(investigation)
    await db_session.commit()
    await db_session.refresh(investigation)

    async def fake_run(self, investigation_id, db, **kwargs):
        inv = await db.get(Investigation, investigation_id)
        inv.status = InvestigationStatus.COMPLETED
        inv.token_usage = {
            "prompt_tokens": 400,
            "completion_tokens": 100,
            "total_tokens": 500,
        }
        await db.commit()
        return SimpleNamespace(
            token_usage=inv.token_usage,
            model_calls_count=2,
            latency_ms=42,
        )

    monkeypatch.setattr("app.api.v1.endpoints.investigations.InvestigationEngine.run", fake_run)

    response = await client.post(f"/api/v1/investigations/{investigation.id}/run")
    assert response.status_code == 200

    record = (
        await db_session.execute(
            select(UsageRecord).where(UsageRecord.investigation_id == investigation.id)
        )
    ).scalar_one()
    assert record.tenant_id == DEFAULT_TENANT_ID
    assert record.total_tokens == 500
    assert record.model_calls == 2
    assert record.cost_usd > 0
    assert record.latency_ms == 42

    usage_res = await client.get(f"/api/v1/investigations/{investigation.id}/usage")
    assert usage_res.status_code == 200
    usage = usage_res.json()
    assert usage["investigation_id"] == str(investigation.id)
    assert usage["total_tokens"] == 500
    assert usage["model_calls"] == 2
    assert usage["cost_usd"] == record.cost_usd
    assert usage["latency_ms"] == 42


async def test_investigation_usage_endpoint_returns_404_without_record(
    client: AsyncClient, db_session
):
    repository = await _create_repository(db_session, "usage-missing")
    investigation = Investigation(repository_id=repository.id, query="No usage yet")
    db_session.add(investigation)
    await db_session.commit()
    await db_session.refresh(investigation)

    response = await client.get(f"/api/v1/investigations/{investigation.id}/usage")
    assert response.status_code == 404


async def test_run_endpoint_blocks_over_budget(client: AsyncClient, db_session, monkeypatch):
    tenant = await db_session.get(Tenant, DEFAULT_TENANT_ID)
    tenant.monthly_cost_budget_usd = 0.0
    await db_session.commit()

    repository = await _create_repository(db_session, "over-budget")
    investigation = Investigation(repository_id=repository.id, query="Should not run")
    db_session.add(investigation)
    await db_session.commit()
    await db_session.refresh(investigation)

    async def fail_run(*args, **kwargs):
        raise AssertionError("Investigation engine must not run over budget")

    monkeypatch.setattr("app.api.v1.endpoints.investigations.InvestigationEngine.run", fail_run)

    response = await client.post(f"/api/v1/investigations/{investigation.id}/run")
    assert response.status_code == 429
