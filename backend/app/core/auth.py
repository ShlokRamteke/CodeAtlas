from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import Optional

from fastapi import Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit
from app.core.config import settings
from app.core.db import get_db
from app.core.session import SESSION_COOKIE_NAME, SignedPayloadError, unsign_payload
from app.models.investigation import Investigation
from app.models.repository import Repository
from app.models.tenancy import Membership, Tenant, TenantRole, User

WRITE_ROLES = {TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MEMBER}


@dataclass(frozen=True)
class Principal:
    user_id: uuid.UUID
    tenant_id: uuid.UUID
    login: str
    role: TenantRole
    github_user_id: Optional[int] = None
    tenant_name: str = ""
    tenant_slug: str = ""
    avatar_url: Optional[str] = None
    html_url: Optional[str] = None


def _session_payload(request: Request) -> Optional[dict]:
    token = request.cookies.get(SESSION_COOKIE_NAME)
    if not token or not settings.SESSION_SECRET:
        return None
    try:
        payload = unsign_payload(token, settings.SESSION_SECRET)
    except SignedPayloadError:
        return None
    if payload.get("kind") != "session":
        return None
    if not payload.get("login") or not payload.get("user_id") or not payload.get("tenant_id"):
        return None
    return payload


def _uuid(value: object) -> Optional[uuid.UUID]:
    try:
        return uuid.UUID(str(value))
    except (TypeError, ValueError):
        return None


async def get_current_principal(
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> Principal:
    payload = _session_payload(request)
    if payload is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
        )

    user_id = _uuid(payload.get("user_id"))
    tenant_id = _uuid(payload.get("tenant_id"))
    if user_id is None or tenant_id is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid session.",
        )

    result = await db.execute(
        select(User, Membership, Tenant)
        .join(Membership, Membership.user_id == User.id)
        .join(Tenant, Tenant.id == Membership.tenant_id)
        .where(
            User.id == user_id,
            Membership.tenant_id == tenant_id,
        )
    )
    row = result.one_or_none()
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session is no longer valid.",
        )

    user, membership, tenant = row
    role = (
        membership.role if isinstance(membership.role, TenantRole) else TenantRole(membership.role)
    )
    return Principal(
        user_id=user.id,
        tenant_id=tenant.id,
        login=user.login,
        role=role,
        github_user_id=user.github_user_id,
        tenant_name=tenant.name,
        tenant_slug=tenant.slug,
        avatar_url=user.avatar_url,
        html_url=user.html_url,
    )


async def require_write_principal(
    principal: Principal = Depends(get_current_principal),
) -> Principal:
    if principal.role not in WRITE_ROLES:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This action requires member-level access.",
        )
    return principal


async def require_admin_principal(
    principal: Principal = Depends(get_current_principal),
) -> Principal:
    if principal.role not in {TenantRole.OWNER, TenantRole.ADMIN}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This action requires admin-level access.",
        )
    return principal


def ensure_write_access(principal: Principal) -> None:
    if principal.role not in WRITE_ROLES:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This action requires member-level access.",
        )


async def get_authorized_repository(
    db: AsyncSession,
    repository_id: uuid.UUID,
    principal: Principal,
) -> Repository:
    """Load a repository only when it belongs to the caller's tenant."""
    repository = await db.get(Repository, repository_id)
    if repository is None or repository.tenant_id != principal.tenant_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Repository {repository_id} not found.",
        )
    return repository


async def authorize_tenant_path(
    request: Request,
    principal: Principal = Depends(get_current_principal),
    db: AsyncSession = Depends(get_db),
) -> None:
    """Router-level guard for every route that carries a repository or investigation id.

    Authorization happens before endpoint logic so no handler can accidentally read
    another tenant's repository by calling ``db.get(Repository, ...)`` directly.
    """
    request.state.principal = principal
    repository_value = request.path_params.get("repository_id")
    if repository_value:
        repository_id = _uuid(repository_value)
        repository = await db.get(Repository, repository_id) if repository_id else None
        if repository is None or repository.tenant_id != principal.tenant_id:
            await record_audit(
                db,
                action="repository.access",
                resource_type="repository",
                resource_id=str(repository_value),
                tenant_id=principal.tenant_id,
                user_id=principal.user_id,
                status="denied",
                metadata={"method": request.method, "path": request.url.path},
                request=request,
            )
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Repository {repository_value} not found.",
            )
        request.state.repository = repository
        await record_audit(
            db,
            action="repository.access",
            resource_type="repository",
            resource_id=str(repository.id),
            tenant_id=principal.tenant_id,
            user_id=principal.user_id,
            metadata={"method": request.method, "path": request.url.path},
            request=request,
        )

    investigation_value = request.path_params.get("investigation_id")
    if investigation_value:
        investigation_id = _uuid(investigation_value)
        investigation = None
        if investigation_id is not None:
            result = await db.execute(
                select(Investigation)
                .join(Repository, Repository.id == Investigation.repository_id)
                .where(
                    Investigation.id == investigation_id,
                    Repository.tenant_id == principal.tenant_id,
                )
            )
            investigation = result.scalar_one_or_none()
        if investigation is None:
            await record_audit(
                db,
                action="investigation.access",
                resource_type="investigation",
                resource_id=str(investigation_value),
                tenant_id=principal.tenant_id,
                user_id=principal.user_id,
                status="denied",
                metadata={"method": request.method, "path": request.url.path},
                request=request,
            )
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Investigation {investigation_value} not found.",
            )
        request.state.investigation = investigation
        await record_audit(
            db,
            action="investigation.access",
            resource_type="investigation",
            resource_id=str(investigation.id),
            tenant_id=principal.tenant_id,
            user_id=principal.user_id,
            metadata={"method": request.method, "path": request.url.path},
            request=request,
        )
