from __future__ import annotations

import uuid
from typing import Any, Dict, Optional, Tuple

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.github_app import GitHubInstallation, GitHubInstallationRepository
from app.models.repository import Repository
from app.models.tenancy import (
    Membership,
    Organization,
    Tenant,
    TenantKind,
    TenantRole,
    User,
)


async def provision_personal_workspace(
    db: AsyncSession,
    github_user: Dict[str, Any],
) -> Tuple[User, Tenant, Membership]:
    """Create (or refresh) the user and their personal tenant on GitHub login."""
    github_user_id = github_user.get("id")
    login = str(github_user.get("login") or "").strip()
    if not login:
        raise ValueError("GitHub user payload is missing a login.")

    user: Optional[User] = None
    if github_user_id is not None:
        result = await db.execute(select(User).where(User.github_user_id == int(github_user_id)))
        user = result.scalar_one_or_none()
    if user is None and github_user_id is None:
        result = await db.execute(select(User).where(User.login == login))
        user = result.scalar_one_or_none()

    if user is None:
        user = User(
            id=uuid.uuid4(),
            github_user_id=int(github_user_id) if github_user_id is not None else None,
            login=login,
        )
        db.add(user)
    else:
        if github_user_id is not None:
            user.github_user_id = int(github_user_id)
        user.login = login

    user.name = github_user.get("name") or user.name
    user.email = github_user.get("email") or user.email
    user.avatar_url = github_user.get("avatar_url") or user.avatar_url
    user.html_url = github_user.get("html_url") or user.html_url

    result = await db.execute(
        select(Membership, Tenant)
        .join(Tenant, Tenant.id == Membership.tenant_id)
        .where(Membership.user_id == user.id)
        .order_by(Membership.created_at.asc())
        .limit(1)
    )
    row = result.one_or_none()
    if row is not None:
        membership, tenant = row
    else:
        tenant = Tenant(
            id=uuid.uuid4(),
            name=f"{login}'s workspace",
            slug=f"personal-{login.lower()}-{uuid.uuid4().hex[:8]}",
            kind=TenantKind.PERSONAL,
            github_account_id=int(github_user_id) if github_user_id is not None else None,
            monthly_token_budget=settings.LLM_MONTHLY_TOKEN_BUDGET,
            monthly_cost_budget_usd=settings.LLM_MONTHLY_COST_BUDGET_USD,
        )
        membership = Membership(
            id=uuid.uuid4(),
            tenant_id=tenant.id,
            user_id=user.id,
            role=TenantRole.OWNER,
        )
        db.add_all([tenant, membership])

    await db.flush()
    await _claim_legacy_rows(db, tenant, login)
    return user, tenant, membership


async def _claim_legacy_rows(db: AsyncSession, tenant: Tenant, login: str) -> None:
    """Attach pre-tenancy rows to the verified GitHub login that owns them.

    Rows created before PH6-09 have ``tenant_id = NULL`` and are invisible to every
    tenant. Claiming is limited to repositories whose GitHub owner is the verified
    login, or repositories linked to an installation originally installed by that
    login. Rows owned by other accounts remain unclaimed.
    """
    await db.execute(
        update(Repository)
        .where(
            Repository.tenant_id.is_(None),
            func.lower(Repository.owner) == login.lower(),
        )
        .values(tenant_id=tenant.id)
    )
    await db.execute(
        update(GitHubInstallation)
        .where(
            GitHubInstallation.tenant_id.is_(None),
            GitHubInstallation.installed_by_login == login,
        )
        .values(tenant_id=tenant.id)
    )
    installation_ids = select(GitHubInstallation.id).where(
        GitHubInstallation.tenant_id == tenant.id
    )
    repository_ids = select(GitHubInstallationRepository.repository_id).where(
        GitHubInstallationRepository.installation_id.in_(installation_ids),
        GitHubInstallationRepository.repository_id.is_not(None),
    )
    await db.execute(
        update(Repository)
        .where(
            Repository.tenant_id.is_(None),
            Repository.id.in_(repository_ids),
        )
        .values(tenant_id=tenant.id)
    )


async def upsert_organization(
    db: AsyncSession,
    tenant_id: uuid.UUID,
    account: Dict[str, Any],
) -> Organization:
    """Link a GitHub organization account to a tenant, rejecting cross-tenant reuse."""
    account_id = int(account["id"])
    login = str(account["login"])
    result = await db.execute(
        select(Organization).where(Organization.github_account_id == account_id)
    )
    organization = result.scalar_one_or_none()
    if organization is None:
        organization = Organization(
            id=uuid.uuid4(),
            tenant_id=tenant_id,
            github_account_id=account_id,
            login=login,
            name=account.get("name") or login,
        )
        db.add(organization)
    elif organization.tenant_id != tenant_id:
        raise ValueError("GitHub organization is already linked to another workspace.")
    else:
        organization.login = login
        organization.name = account.get("name") or organization.name
    await db.flush()
    return organization
