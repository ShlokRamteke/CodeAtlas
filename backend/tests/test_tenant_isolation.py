from __future__ import annotations

import uuid

import pytest_asyncio
from httpx import AsyncClient
from sqlalchemy import select, update

from app.models.github_app import GitHubInstallation, GitHubInstallationRepository
from app.models.investigation import Investigation
from app.models.repository import Repository
from app.models.tenancy import Membership, Tenant, TenantKind, TenantRole, User
from app.tenancy.service import provision_personal_workspace

DEFAULT_TENANT_ID = uuid.UUID("00000000-0000-0000-0000-000000000001")
DEFAULT_USER_ID = uuid.UUID("00000000-0000-0000-0000-000000000002")
TENANT_B_ID = uuid.UUID("00000000-0000-0000-0000-000000000003")
USER_B_ID = uuid.UUID("00000000-0000-0000-0000-000000000004")


@pytest_asyncio.fixture
async def tenant_b(db_session):
    tenant = Tenant(
        id=TENANT_B_ID,
        name="Tenant B",
        slug="tenant-b",
        kind=TenantKind.PERSONAL,
    )
    user = User(id=USER_B_ID, github_user_id=2002, login="tenant-b-user")
    membership = Membership(
        id=uuid.uuid4(),
        tenant_id=TENANT_B_ID,
        user_id=USER_B_ID,
        role=TenantRole.OWNER,
    )
    db_session.add_all([tenant, user, membership])
    await db_session.commit()
    return tenant


async def _create_repository(
    db_session,
    tenant_id: uuid.UUID,
    suffix: str,
) -> Repository:
    repository = Repository(
        tenant_id=tenant_id,
        owner=f"owner-{suffix}",
        name=f"repo-{suffix}",
        full_name=f"owner-{suffix}/repo-{suffix}",
        default_branch="main",
    )
    db_session.add(repository)
    await db_session.commit()
    await db_session.refresh(repository)
    return repository


async def test_list_repositories_is_scoped_to_the_caller_tenant(
    client: AsyncClient, db_session, tenant_b
):
    own_repo = await _create_repository(db_session, DEFAULT_TENANT_ID, "own")
    await _create_repository(db_session, TENANT_B_ID, "other")

    response = await client.get("/api/v1/repositories/")
    assert response.status_code == 200
    ids = {item["id"] for item in response.json()}
    assert str(own_repo.id) in ids
    assert all(item["full_name"] != "owner-other/repo-other" for item in response.json())


async def test_cross_tenant_repository_endpoints_return_404(
    client: AsyncClient, db_session, tenant_b
):
    other_repo = await _create_repository(db_session, TENANT_B_ID, "other")

    for path in (
        f"/api/v1/repositories/{other_repo.id}",
        f"/api/v1/repositories/{other_repo.id}/overview",
        f"/api/v1/repositories/{other_repo.id}/commits",
        f"/api/v1/repositories/{other_repo.id}/engineering/overview",
    ):
        response = await client.get(path)
        assert response.status_code == 404, (path, response.text)


async def test_cross_tenant_investigation_endpoints_return_404(
    client: AsyncClient, db_session, tenant_b
):
    other_repo = await _create_repository(db_session, TENANT_B_ID, "other")
    investigation = Investigation(
        repository_id=other_repo.id,
        query="Inspect the other tenant",
    )
    db_session.add(investigation)
    await db_session.commit()
    await db_session.refresh(investigation)

    for path in (
        f"/api/v1/investigations/{investigation.id}",
        f"/api/v1/investigations/{investigation.id}/projection",
    ):
        response = await client.get(path)
        assert response.status_code == 404, (path, response.text)


async def test_cross_tenant_installation_repositories_return_404(
    client: AsyncClient, db_session, tenant_b
) -> None:
    installation = GitHubInstallation(
        installation_id=98765,
        tenant_id=TENANT_B_ID,
        account_login="tenant-b-owner",
        account_type="User",
        permissions={},
        events=[],
    )
    db_session.add(installation)
    await db_session.commit()

    response = await client.get(
        "/api/v1/github/installations/98765/repositories"
    )
    assert response.status_code == 404


async def test_installation_repositories_are_listed_for_the_owner_tenant(
    client: AsyncClient, db_session
) -> None:
    repository = await _create_repository(db_session, DEFAULT_TENANT_ID, "mine")
    installation = GitHubInstallation(
        installation_id=12345,
        tenant_id=DEFAULT_TENANT_ID,
        account_login="tenant-a-owner",
        account_type="User",
        permissions={},
        events=[],
    )
    db_session.add(installation)
    await db_session.commit()
    db_session.add(
        GitHubInstallationRepository(
            installation_id=installation.id,
            repository_id=repository.id,
            github_repository_id=555,
            full_name=repository.full_name,
            private=False,
            default_branch="main",
            sync_status="synced",
        )
    )
    await db_session.commit()

    response = await client.get(
        "/api/v1/github/installations/12345/repositories"
    )
    assert response.status_code == 200
    payload = response.json()
    assert [item["full_name"] for item in payload] == [repository.full_name]
    assert payload[0]["repository_id"] == str(repository.id)
    assert payload[0]["sync_status"] == "synced"


async def test_create_investigation_rejects_cross_tenant_repository(
    client: AsyncClient, db_session, tenant_b
):
    other_repo = await _create_repository(db_session, TENANT_B_ID, "other")
    response = await client.post(
        "/api/v1/investigations",
        json={
            "repository_id": str(other_repo.id),
            "query": "Try to read another tenant",
            "type": "before_change",
        },
    )
    assert response.status_code == 404


async def test_created_repository_is_bound_to_caller_tenant(client: AsyncClient):
    response = await client.post(
        "/api/v1/repositories",
        json={
            "owner": "new-owner",
            "name": "new-repo",
            "full_name": "new-owner/new-repo",
            "default_branch": "main",
        },
    )
    assert response.status_code == 201
    repository = await client.get(f"/api/v1/repositories/{response.json()['id']}")
    assert repository.status_code == 200
    assert repository.json()["id"] == response.json()["id"]


async def test_viewer_role_cannot_mutate(client: AsyncClient, db_session):
    await db_session.execute(
        update(Membership)
        .where(
            Membership.user_id == DEFAULT_USER_ID,
            Membership.tenant_id == DEFAULT_TENANT_ID,
        )
        .values(role=TenantRole.VIEWER)
    )
    await db_session.commit()

    response = await client.post(
        "/api/v1/repositories",
        json={
            "owner": "viewer-owner",
            "name": "viewer-repo",
            "full_name": "viewer-owner/viewer-repo",
            "default_branch": "main",
        },
    )
    assert response.status_code == 403


async def test_unauthenticated_repository_access_is_rejected(unauth_client: AsyncClient):
    response = await unauth_client.get("/api/v1/repositories/")
    assert response.status_code == 401


async def test_denied_cross_tenant_request_does_not_create_rows(
    client: AsyncClient, db_session, tenant_b
):
    other_repo = await _create_repository(db_session, TENANT_B_ID, "other")
    response = await client.post(
        "/api/v1/investigations",
        json={
            "repository_id": str(other_repo.id),
            "query": "Should not persist",
            "type": "before_change",
        },
    )
    assert response.status_code == 404
    count = (
        (
            await db_session.execute(
                select(Investigation).where(Investigation.repository_id == other_repo.id)
            )
        )
        .scalars()
        .all()
    )
    assert count == []


async def test_login_reuse_does_not_hijack_an_existing_user(db_session):
    legacy = User(
        id=uuid.uuid4(),
        github_user_id=9009,
        login="recycled-login",
    )
    db_session.add(legacy)
    await db_session.commit()

    new_user, _tenant, _membership = await provision_personal_workspace(
        db_session,
        {"id": 9010, "login": "recycled-login", "avatar_url": None},
    )
    await db_session.commit()

    assert new_user.id != legacy.id
    refreshed_legacy = await db_session.get(User, legacy.id)
    assert refreshed_legacy is not None
    assert refreshed_legacy.github_user_id == 9009
