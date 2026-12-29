from __future__ import annotations

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import update

from app.core.config import settings
from app.models.investigation import Investigation
from app.models.repository import Repository
from app.models.tenancy import Membership, Tenant, TenantKind, TenantRole, User

DEFAULT_TENANT_ID = uuid.UUID("00000000-0000-0000-0000-000000000001")
DEFAULT_USER_ID = uuid.UUID("00000000-0000-0000-0000-000000000002")
TENANT_B_ID = uuid.UUID("00000000-0000-0000-0000-000000000003")


async def _seed_repo_and_investigation(db_session, tenant_id=DEFAULT_TENANT_ID):
    repository = Repository(
        tenant_id=tenant_id,
        owner="security",
        name=f"repo-{uuid.uuid4().hex[:6]}",
        full_name=f"security/repo-{uuid.uuid4().hex[:8]}",
        default_branch="main",
    )
    db_session.add(repository)
    await db_session.commit()
    await db_session.refresh(repository)
    investigation = Investigation(repository_id=repository.id, query="Check authorization")
    db_session.add(investigation)
    await db_session.commit()
    await db_session.refresh(investigation)
    return repository, investigation


@pytest.mark.asyncio
async def test_unauthenticated_sensitive_endpoints_are_rejected(unauth_client: AsyncClient):
    routes = [
        ("GET", "/api/v1/repositories/"),
        ("GET", "/api/v1/usage/summary"),
        ("GET", "/api/v1/audit/recent"),
        ("GET", "/api/v1/github/installations"),
        ("POST", "/api/v1/investigations/preview-intent?query=test"),
    ]
    for method, path in routes:
        response = await unauth_client.request(method, path)
        assert response.status_code == 401, (method, path, response.text)


@pytest.mark.asyncio
async def test_viewer_cannot_mutate_or_read_admin_audit(client: AsyncClient, db_session):
    repository, investigation = await _seed_repo_and_investigation(db_session)
    await db_session.execute(
        update(Membership)
        .where(
            Membership.user_id == DEFAULT_USER_ID,
            Membership.tenant_id == DEFAULT_TENANT_ID,
        )
        .values(role=TenantRole.VIEWER)
    )
    await db_session.commit()

    requests = [
        (
            "POST",
            "/api/v1/repositories",
            {
                "owner": "viewer",
                "name": "denied",
                "full_name": "viewer/denied",
                "default_branch": "main",
            },
        ),
        (
            "POST",
            f"/api/v1/repositories/{repository.id}/ingest",
            {"files": {"a.py": "def a():\n    return 1\n"}},
        ),
        ("POST", f"/api/v1/repositories/{repository.id}/reindex", {}),
        (
            "POST",
            f"/api/v1/repositories/{repository.id}/engineering/ingest",
            {"files": {"README.md": "# Denied"}},
        ),
        (
            "POST",
            f"/api/v1/repositories/{repository.id}/commits/ingest",
            {"commits": []},
        ),
        (
            "POST",
            "/api/v1/investigations",
            {
                "repository_id": str(repository.id),
                "query": "Denied investigation",
                "type": "before_change",
            },
        ),
        ("POST", f"/api/v1/investigations/{investigation.id}/run", {}),
        ("POST", "/api/v1/repositories/connect-github", {"url_or_slug": "owner/name"}),
    ]
    for method, path, payload in requests:
        response = await client.request(method, path, json=payload)
        assert response.status_code == 403, (method, path, response.text)

    audit_res = await client.get("/api/v1/audit/recent")
    assert audit_res.status_code == 403
    # Read-only endpoints remain available to viewers.
    assert (await client.get("/api/v1/usage/summary")).status_code == 200
    assert (await client.get(f"/api/v1/repositories/{repository.id}")).status_code == 200


@pytest.mark.asyncio
async def test_cross_tenant_investigation_usage_and_repo_writes_return_404(
    client: AsyncClient, db_session
):
    other_tenant = Tenant(
        id=TENANT_B_ID,
        name="Other Workspace",
        slug="other-workspace",
        kind=TenantKind.PERSONAL,
    )
    other_user = User(id=uuid.uuid4(), github_user_id=3030, login="other-user")
    membership = Membership(
        id=uuid.uuid4(),
        tenant_id=TENANT_B_ID,
        user_id=other_user.id,
        role=TenantRole.OWNER,
    )
    db_session.add_all([other_tenant, other_user, membership])
    await db_session.commit()

    other_repo, other_inv = await _seed_repo_and_investigation(db_session, TENANT_B_ID)
    response = await client.get(f"/api/v1/investigations/{other_inv.id}/usage")
    assert response.status_code == 404
    ingest_response = await client.post(
        f"/api/v1/repositories/{other_repo.id}/ingest",
        json={"files": {"a.py": "def a():\n    return 1\n"}},
    )
    assert ingest_response.status_code == 404


@pytest.mark.asyncio
async def test_engineering_ingestion_redacts_secrets_before_storage(
    client: AsyncClient, db_session
):
    repository, _ = await _seed_repo_and_investigation(db_session)
    secret_value = "sk-abcdef1234567890abcdef1234567890"
    content = f"""# Security Notes

api_key = "{secret_value}"

Tokens MUST be encrypted before persistence.
"""
    ingest_res = await client.post(
        f"/api/v1/repositories/{repository.id}/engineering/ingest",
        json={"files": {"README.md": content}},
    )
    assert ingest_res.status_code == 201

    docs_res = await client.get(f"/api/v1/repositories/{repository.id}/engineering/docs")
    assert docs_res.status_code == 200
    docs = docs_res.json()
    assert docs
    detail_res = await client.get(
        f"/api/v1/repositories/{repository.id}/engineering/docs/{docs[0]['id']}"
    )
    assert detail_res.status_code == 200
    raw_content = detail_res.json()["raw_content"]
    assert secret_value not in raw_content
    assert "[REDACTED_SECRET]" in raw_content


@pytest.mark.asyncio
async def test_health_endpoints_do_not_expose_secrets(client: AsyncClient, monkeypatch):
    secret_values = {
        "SESSION_SECRET": "session-secret-value-123",
        "GITHUB_APP_CLIENT_SECRET": "github-client-secret-456",
        "GITHUB_APP_PRIVATE_KEY": "-----BEGIN PRIVATE KEY-----",
        "OPENROUTER_API_KEY": "sk-or-secret-789",
        "CLOUDFLARE_AUTH_TOKEN": "cf-secret-token-000",
    }
    for key, value in secret_values.items():
        monkeypatch.setattr(settings, key, value)

    for path in ("/health", "/api/v1/health"):
        response = await client.get(path)
        assert response.status_code == 200
        body = response.text
        for secret in secret_values.values():
            assert secret not in body


@pytest.mark.asyncio
async def test_security_headers_and_cors_restrictions(client: AsyncClient):
    response = await client.get("/api/v1/health")
    assert response.status_code == 200
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["x-frame-options"] == "DENY"
    assert response.headers["referrer-policy"] == "strict-origin-when-cross-origin"
    assert response.headers["permissions-policy"] == "geolocation=(), microphone=(), camera=()"
    assert response.headers["cache-control"] == "no-store"

    evil_origin = await client.get("/api/v1/health", headers={"Origin": "https://evil.example"})
    assert "access-control-allow-origin" not in evil_origin.headers

    allowed_origin = await client.get("/api/v1/health", headers={"Origin": "http://localhost:3000"})
    assert allowed_origin.headers["access-control-allow-origin"] == "http://localhost:3000"


def test_oauth_next_path_and_github_slug_reject_redirect_and_url_injection():
    from app.api.v1.endpoints.github_app import _safe_next
    from app.ingestion.github_fetcher import GitHubRepoFetcher

    assert _safe_next("/dashboard?tab=overview") == "/dashboard?tab=overview"
    assert _safe_next("//evil.example") == "/"
    assert _safe_next("/\\evil.example") == "/"
    assert _safe_next("/%5cevil.example") == "/"
    assert _safe_next("/\r\nSet-Cookie: x=1") == "/"
    assert _safe_next("https://evil.example") == "/"

    fetcher = GitHubRepoFetcher()
    assert fetcher.parse_repo_url("owner/repo") == ("owner", "repo")
    assert fetcher.parse_repo_url("https://github.com/owner/repo.git") == ("owner", "repo")
    for bad in (
        "owner/repo?next=evil",
        "owner/repo#frag",
        "owner\\repo",
        "https://gitlab.com/owner/repo",
        "https://evil.example@github.com/owner/repo",
        "owner/..",
        "owner/repo/extra",
    ):
        with pytest.raises(ValueError):
            fetcher.parse_repo_url(bad)
