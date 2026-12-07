from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any, Dict, Optional

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.tenancy import Tenant
from app.models.usage import UsageRecord
from app.schemas.usage import ModelUsage, UsageSummary


def current_month_bounds(now: Optional[datetime] = None) -> tuple[datetime, datetime]:
    current = now or datetime.now(timezone.utc)
    start = datetime(current.year, current.month, 1, tzinfo=timezone.utc)
    if current.month == 12:
        end = datetime(current.year + 1, 1, 1, tzinfo=timezone.utc)
    else:
        end = datetime(current.year, current.month + 1, 1, tzinfo=timezone.utc)
    return start, end


def estimate_cost_usd(prompt_tokens: int, completion_tokens: int) -> float:
    input_cost = (prompt_tokens / 1_000_000) * settings.LLM_INPUT_COST_PER_MILLION
    output_cost = (completion_tokens / 1_000_000) * settings.LLM_OUTPUT_COST_PER_MILLION
    return round(input_cost + output_cost, 6)


async def record_investigation_usage(
    db: AsyncSession,
    tenant_id: uuid.UUID,
    investigation_id: Optional[uuid.UUID],
    token_usage: Dict[str, Any],
    model_calls: int,
    model: str,
    provider: str = "openrouter",
    latency_ms: Optional[int] = None,
) -> Optional[UsageRecord]:
    prompt_tokens = int(token_usage.get("prompt_tokens") or 0)
    completion_tokens = int(token_usage.get("completion_tokens") or 0)
    total_tokens = int(token_usage.get("total_tokens") or (prompt_tokens + completion_tokens))
    if total_tokens == 0 and model_calls == 0:
        return None

    record = UsageRecord(
        id=uuid.uuid4(),
        tenant_id=tenant_id,
        investigation_id=investigation_id,
        provider=provider,
        model=model or "unknown",
        prompt_tokens=prompt_tokens,
        completion_tokens=completion_tokens,
        total_tokens=total_tokens,
        model_calls=model_calls,
        cost_usd=estimate_cost_usd(prompt_tokens, completion_tokens),
        latency_ms=latency_ms,
    )
    db.add(record)
    await db.commit()
    await db.refresh(record)
    return record


async def get_usage_summary(
    db: AsyncSession,
    tenant_id: uuid.UUID,
    now: Optional[datetime] = None,
) -> UsageSummary:
    tenant = await db.get(Tenant, tenant_id)
    if tenant is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workspace not found.",
        )

    period_start, period_end = current_month_bounds(now)
    records = (
        (
            await db.execute(
                select(UsageRecord)
                .where(
                    UsageRecord.tenant_id == tenant_id,
                    UsageRecord.created_at >= period_start,
                    UsageRecord.created_at < period_end,
                )
                .order_by(UsageRecord.created_at.desc())
            )
        )
        .scalars()
        .all()
    )

    prompt_tokens = sum(record.prompt_tokens for record in records)
    completion_tokens = sum(record.completion_tokens for record in records)
    total_tokens = sum(record.total_tokens for record in records)
    model_calls = sum(record.model_calls for record in records)
    cost_usd = round(sum(record.cost_usd for record in records), 6)

    by_model: Dict[tuple[str, str], Dict[str, Any]] = {}
    for record in records:
        key = (record.provider, record.model)
        bucket = by_model.setdefault(
            key,
            {
                "provider": record.provider,
                "model": record.model,
                "total_tokens": 0,
                "model_calls": 0,
                "cost_usd": 0.0,
            },
        )
        bucket["total_tokens"] += record.total_tokens
        bucket["model_calls"] += record.model_calls
        bucket["cost_usd"] = round(bucket["cost_usd"] + record.cost_usd, 6)

    model_usage = [
        ModelUsage(**bucket)
        for bucket in sorted(by_model.values(), key=lambda item: item["cost_usd"], reverse=True)
    ]

    token_budget = max(tenant.monthly_token_budget, 1)
    cost_budget = max(tenant.monthly_cost_budget_usd, 0.000001)
    return UsageSummary(
        tenant_id=tenant.id,
        period_start=period_start,
        period_end=period_end,
        prompt_tokens=prompt_tokens,
        completion_tokens=completion_tokens,
        total_tokens=total_tokens,
        model_calls=model_calls,
        cost_usd=cost_usd,
        investigation_count=len(records),
        monthly_token_budget=tenant.monthly_token_budget,
        monthly_cost_budget_usd=tenant.monthly_cost_budget_usd,
        token_budget_used_percent=round(min(100.0, total_tokens / token_budget * 100), 2),
        cost_budget_used_percent=round(min(100.0, cost_usd / cost_budget * 100), 2),
        by_model=model_usage,
    )


async def assert_within_budget(db: AsyncSession, tenant_id: uuid.UUID) -> UsageSummary:
    summary = await get_usage_summary(db, tenant_id)
    if summary.total_tokens >= summary.monthly_token_budget:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Monthly LLM token budget exhausted for this workspace.",
        )
    if summary.cost_usd >= summary.monthly_cost_budget_usd:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Monthly LLM cost budget exhausted for this workspace.",
        )
    return summary
