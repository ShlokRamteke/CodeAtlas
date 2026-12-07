from __future__ import annotations

from typing import List, Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import Principal, require_admin_principal
from app.core.db import get_db
from app.models.audit import AuditLog
from app.schemas.audit import AuditLogRead

router = APIRouter()


@router.get("/recent", response_model=List[AuditLogRead])
async def recent_audit_logs(
    principal: Principal = Depends(require_admin_principal),
    db: AsyncSession = Depends(get_db),
    limit: int = Query(50, ge=1, le=200),
    action: Optional[str] = Query(None, max_length=100),
) -> List[AuditLog]:
    """Owner/admin view of recent tenant audit events."""
    stmt = (
        select(AuditLog)
        .where(AuditLog.tenant_id == principal.tenant_id)
        .order_by(AuditLog.created_at.desc())
        .limit(limit)
    )
    if action:
        stmt = stmt.where(AuditLog.action == action)
    result = await db.execute(stmt)
    return list(result.scalars().all())
