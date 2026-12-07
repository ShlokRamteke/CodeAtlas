from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import Principal, get_current_principal
from app.core.db import get_db
from app.schemas.usage import UsageSummary
from app.tenancy.usage import get_usage_summary

router = APIRouter()


@router.get("/summary", response_model=UsageSummary)
async def usage_summary(
    principal: Principal = Depends(get_current_principal),
    db: AsyncSession = Depends(get_db),
) -> UsageSummary:
    """Current-month LLM usage, spend, and remaining tenant budget."""
    return await get_usage_summary(db, principal.tenant_id)
