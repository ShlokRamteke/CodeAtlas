from __future__ import annotations

import hashlib
import hmac
import json
import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.api.v1.endpoints import github_app as github_app_endpoint
from app.core.config import settings
from app.core.session import SignedPayloadError, sign_payload, unsign_payload
from app.integrations.github_app import is_read_only_permissions, verify_webhook_signature
from app.integrations.sync import upsert_installation
from app.models.github_app import (
    GitHubInstallation,
    GitHubInstallationRepository,
    GitHubWebhookDelivery,
)
from app.models.pull_request import PullRequest, PullRequestState
from app.models.repository import Repository

WEBHOOK_SECRET = "test-webhook-secret"
SESSION_SECRET = "test-session-secret"


def _sign(body: bytes) -> str:
    return "sha256=" + hmac.new(WEBHOOK_SECRET.encode(), body, hashlib.sha256).hexdigest()


def _installation_payload(
    installation_id: int = 123,
    permissions: dict | None = None,
    repositories: list | None = None,
    action: str = "created",
) -> dict:
    return {
        "action": action,
        "installation": {
            "id": installation_id,
            "account": {"id": 1, "login": "octo-org", "type": "Organization"},
            "target_type": "Organization",
            "repository_selection": "selected",
            "permissions": permissions or {"contents": "read", "metadata": "read"},
            "events": ["push", "pull_request"],
            "suspended": False,
        },
        "repositories": repositories
        if repositories is not None
        else [
            {
                "id": 456,
                "full_name": "octo-org/demo",
                "private": False,
                "default_branch": "main",
            }
        ],
    }


async def _post_webhook(
    client: AsyncClient, event: str, payload: dict, delivery: str = "delivery-1"
):
    body = json.dumps(payload).encode()
    return await client.post(
        "/api/v1/github/webhook",
        content=body,
        headers={
            "X-GitHub-Event": event,
            "X-GitHub-Delivery": delivery,
            "X-Hub-Signature-256": _sign(body),
            "Content-Type": "application/json",
        },
    )


@pytest.fixture(autouse=True)
def github_settings(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(settings, "GITHUB_APP_WEBHOOK_SECRET", WEBHOOK_SECRET)
    monkeypatch.setattr(settings, "SESSION_SECRET", SESSION_SECRET)
    monkeypatch.setattr(settings, "GITHUB_APP_ID", "12345")
    monkeypatch.setattr(settings, "GITHUB_APP_PRIVATE_KEY", "private-key")
    monkeypatch.setattr(settings, "GITHUB_APP_CLIENT_ID", "client-id")
    monkeypatch.setattr(settings, "GITHUB_APP_CLIENT_SECRET", "client-secret")
    monkeypatch.setattr(settings, "BACKEND_PUBLIC_URL", "http://localhost:8000")
    monkeypatch.setattr(settings, "FRONTEND_URL", "http://localhost:3000")


@pytest.fixture(autouse=True)
def no_background_sync(monkeypatch: pytest.MonkeyPatch):
    async def _noop(*args, **kwargs):
        return None

    monkeypatch.setattr(github_app_endpoint, "sync_repository_task", _noop)


def test_verify_webhook_signature_accepts_valid_and_rejects_invalid():
    body = b'{"hello":"world"}'
    assert verify_webhook_signature(body, _sign(body), WEBHOOK_SECRET)
    assert not verify_webhook_signature(body, "sha256=deadbeef", WEBHOOK_SECRET)
    assert not verify_webhook_signature(body, None, WEBHOOK_SECRET)
    assert not verify_webhook_signature(body, _sign(body), None)


def test_is_read_only_permissions():
    assert is_read_only_permissions({"contents": "read", "metadata": "read"})
    assert is_read_only_permissions({"contents": "read", "issues": "none"})
    assert is_read_only_permissions(None)
    assert not is_read_only_permissions({"contents": "write"})
    assert not is_read_only_permissions({"contents": "read", "issues": "write"})


def test_session_payload_roundtrip_and_tamper_detection():
    token = sign_payload({"kind": "session", "login": "octocat"}, SESSION_SECRET)
    payload = unsign_payload(token, SESSION_SECRET)
    assert payload["login"] == "octocat"
    assert payload["kind"] == "session"

    with pytest.raises(SignedPayloadError):
        unsign_payload(token + "tampered", SESSION_SECRET)
    with pytest.raises(SignedPayloadError):
        unsign_payload(token, "different-secret")


def test_session_payload_rejects_expired_token():
    token = sign_payload({"kind": "session", "login": "octocat"}, SESSION_SECRET, ttl_seconds=-1)
    with pytest.raises(SignedPayloadError):
        unsign_payload(token, SESSION_SECRET)


async def test_webhook_requires_configured_secret(client: AsyncClient, monkeypatch):
    monkeypatch.setattr(settings, "GITHUB_APP_WEBHOOK_SECRET", None)
    body = b"{}"
    response = await client.post(
        "/api/v1/github/webhook",
        content=body,
        headers={"X-GitHub-Event": "ping", "X-GitHub-Delivery": "d-1"},
    )
    assert response.status_code == 503


async def test_webhook_rejects_invalid_signature(client: AsyncClient):
    response = await client.post(
        "/api/v1/github/webhook",
        content=b"{}",
        headers={
            "X-GitHub-Event": "ping",
            "X-GitHub-Delivery": "d-2",
            "X-Hub-Signature-256": "sha256=bad",
        },
    )
    assert response.status_code == 401


async def test_webhook_rejects_missing_delivery_id(client: AsyncClient):
    body = b"{}"
    response = await client.post(
        "/api/v1/github/webhook",
        content=body,
        headers={"X-GitHub-Event": "ping", "X-Hub-Signature-256": _sign(body)},
    )
    assert response.status_code == 400


async def test_installation_created_webhook_persists_read_only_installation(
    client: AsyncClient, db_session
):
    payload = _installation_payload()
    response = await _post_webhook(client, "installation", payload, delivery="created-1")
    assert response.status_code == 202
    assert response.json()["status"] == "accepted"

    installation = (
        await db_session.execute(
            select(GitHubInstallation).where(GitHubInstallation.installation_id == 123)
        )
    ).scalar_one()
    assert installation.account_login == "octo-org"
    assert installation.read_only is True
    assert installation.permissions == {"contents": "read", "metadata": "read"}

    link = (
        await db_session.execute(
            select(GitHubInstallationRepository).where(
                GitHubInstallationRepository.full_name == "octo-org/demo"
            )
        )
    ).scalar_one()
    assert link.installation_id == installation.id
    assert link.private is False
    assert link.sync_status == "pending"

    delivery = (
        await db_session.execute(
            select(GitHubWebhookDelivery).where(GitHubWebhookDelivery.delivery_id == "created-1")
        )
    ).scalar_one()
    assert delivery.status == "processed"


async def test_webhook_delivery_is_idempotent(client: AsyncClient, db_session):
    payload = _installation_payload()
    first = await _post_webhook(client, "installation", payload, delivery="same-delivery")
    second = await _post_webhook(client, "installation", payload, delivery="same-delivery")
    assert first.status_code == 202
    assert second.status_code == 202
    assert second.json()["status"] == "duplicate"
    count = (
        (
            await db_session.execute(
                select(GitHubWebhookDelivery).where(
                    GitHubWebhookDelivery.delivery_id == "same-delivery"
                )
            )
        )
        .scalars()
        .all()
    )
    assert len(count) == 1


async def test_installation_deleted_webhook_removes_links(client: AsyncClient, db_session):
    await _post_webhook(client, "installation", _installation_payload(), delivery="create-2")
    await _post_webhook(
        client,
        "installation",
        _installation_payload(action="deleted"),
        delivery="delete-2",
    )
    installations = (await db_session.execute(select(GitHubInstallation))).scalars().all()
    links = (await db_session.execute(select(GitHubInstallationRepository))).scalars().all()
    assert installations == []
    assert links == []


async def test_write_permissions_are_flagged_not_accepted(client: AsyncClient, db_session):
    payload = _installation_payload(permissions={"contents": "write", "metadata": "read"})
    await _post_webhook(client, "installation", payload, delivery="write-1")
    installation = (
        await db_session.execute(
            select(GitHubInstallation).where(GitHubInstallation.installation_id == 123)
        )
    ).scalar_one()
    assert installation.read_only is False


async def test_pull_request_webhook_updates_indexed_pr(client: AsyncClient, db_session):
    repository = Repository(
        id=uuid.uuid4(),
        owner="octo-org",
        name="demo",
        full_name="octo-org/demo",
        default_branch="main",
    )
    installation = await upsert_installation(db_session, _installation_payload()["installation"])
    link = GitHubInstallationRepository(
        installation_id=installation.id,
        repository_id=repository.id,
        github_repository_id=456,
        full_name="octo-org/demo",
    )
    pull_request = PullRequest(
        repository_id=repository.id,
        number=7,
        title="Old title",
        body="Old body",
        author="octocat",
    )
    db_session.add_all([repository, link, pull_request])
    await db_session.commit()

    response = await _post_webhook(
        client,
        "pull_request",
        {
            "action": "closed",
            "installation": {"id": 123},
            "repository": {"full_name": "octo-org/demo"},
            "pull_request": {
                "number": 7,
                "title": "Merged title",
                "body": "New body",
                "state": "closed",
                "merged": True,
                "merged_at": "2026-01-01T00:00:00Z",
                "closed_at": "2026-01-01T00:00:00Z",
                "user": {"login": "octocat"},
                "labels": [{"name": "bug"}],
            },
        },
        delivery="pr-1",
    )
    assert response.status_code == 202

    updated = (
        await db_session.execute(select(PullRequest).where(PullRequest.id == pull_request.id))
    ).scalar_one()
    assert updated.state == PullRequestState.MERGED
    assert updated.title == "Merged title"
    assert updated.labels == ["bug"]


async def test_manifest_is_read_only(client: AsyncClient):
    response = await client.get("/api/v1/github/app/manifest")
    assert response.status_code == 200
    manifest = response.json()["manifest"]
    assert manifest["default_permissions"]
    assert all(value == "read" for value in manifest["default_permissions"].values())
    assert manifest["hook_attributes"]["url"].endswith("/api/v1/github/webhook")
    assert manifest["redirect_url"].endswith("/api/v1/github/oauth/callback")
    assert "installation" in manifest["default_events"]
    assert "pull_request" in manifest["default_events"]


async def test_oauth_start_requires_client_credentials(client: AsyncClient, monkeypatch):
    monkeypatch.setattr(settings, "GITHUB_APP_CLIENT_ID", None)
    response = await client.get("/api/v1/github/oauth/start")
    assert response.status_code == 503


async def test_install_start_requires_session(unauth_client: AsyncClient, monkeypatch):
    monkeypatch.setattr(settings, "GITHUB_APP_SLUG", "codeatlas")
    response = await unauth_client.get("/api/v1/github/install/start", follow_redirects=False)
    assert response.status_code == 401


async def test_session_endpoint_reports_unconfigured_status(unauth_client: AsyncClient):
    response = await unauth_client.get("/api/v1/github/session")
    assert response.status_code == 200
    data = response.json()
    assert data["authenticated"] is False
    assert data["app_configured"] is True
    assert data["oauth_configured"] is True
