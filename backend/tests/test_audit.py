from __future__ import annotations

import uuid

from httpx import AsyncClient
from sqlalchemy import select

from app.core.audit import record_audit, sanitize_metadata
from app.models.audit import AuditLog
from app.models.repository import Repository

DEFAULT_TENANT_ID = uuid.UUID("00000000-0000-0000-0000-000000000001")
DEFAULT_USER_ID = uuid.UUID("00000000-0000-0000-0000-000000000002")
TENANT_B_ID = uuid.UUID("00000000-0000-0000-0000-000000000003")


async def _create_repository(db_session, name="audit-demo", tenant_id=DEFAULT_TENANT_ID):
    repository = Repository(
        tenant_id=tenant_id,
        owner="octo",
        name=name,
        full_name=f"octo/{name}",
        default_branch="main",
    )
    db_session.add(repository)
    await db_session.commit()
    await db_session.refresh(repository)
    return repository


def test_sanitize_metadata_removes_secrets_and_source():
    cleaned = sanitize_metadata(
        {
            "api_key": "sk-1234567890abcdef",
            "prompt": "raw prompt text",
            "nested": {
                "authorization": "Bearer abc",
                "note": "token=ghp_abcdefghijklmnopqrstuvwxyz",
            },
            "safe": {"count": 2, "path": "src/main.py"},
        }
    )
    assert cleaned["api_key"] == "[REDACTED]"
    assert cleaned["prompt"] == "[REDACTED]"
    assert cleaned["nested"]["authorization"] == "[REDACTED]"
    assert "ghp_" not in str(cleaned)
    assert cleaned["safe"] == {"count": 2, "path": "src/main.py"}


async def test_audit_record_persists_scrubbed_metadata(db_session):
    await record_audit(
        db_session,
        action="investigation.run",
        resource_type="investigation",
        resource_id=str(uuid.uuid4()),
        tenant_id=DEFAULT_TENANT_ID,
        user_id=DEFAULT_USER_ID,
        metadata={"total_tokens": 120, "prompt": "raw prompt", "api_key": "sk-secret"},
    )
    log = (await db_session.execute(select(AuditLog))).scalars().one()
    assert log.extra_metadata["total_tokens"] == 120
    assert log.extra_metadata["prompt"] == "[REDACTED]"
    assert log.extra_metadata["api_key"] == "[REDACTED]"


async def test_repository_access_is_audited(client: AsyncClient, db_session):
    repository = await _create_repository(db_session, "audit-access")
    response = await client.get(f"/api/v1/repositories/{repository.id}")
    assert response.status_code == 200

    log = (
        (
            await db_session.execute(
                select(AuditLog)
                .where(
                    AuditLog.tenant_id == DEFAULT_TENANT_ID,
                    AuditLog.action == "repository.access",
                )
                .order_by(AuditLog.created_at.desc())
            )
        )
        .scalars()
        .first()
    )
    assert log is not None
    assert log.resource_id == str(repository.id)
    assert log.status == "success"


async def test_denied_cross_tenant_access_is_audited(client: AsyncClient, db_session):
    other = await _create_repository(db_session, "audit-other", TENANT_B_ID)
    response = await client.get(f"/api/v1/repositories/{other.id}")
    assert response.status_code == 404

    log = (
        (
            await db_session.execute(
                select(AuditLog)
                .where(
                    AuditLog.tenant_id == DEFAULT_TENANT_ID,
                    AuditLog.action == "repository.access",
                    AuditLog.status == "denied",
                )
                .order_by(AuditLog.created_at.desc())
            )
        )
        .scalars()
        .first()
    )
    assert log is not None
    assert log.resource_id == str(other.id)


async def test_recent_audit_logs_are_tenant_scoped(client: AsyncClient, db_session):
    await record_audit(
        db_session,
        action="test.event",
        resource_type="test",
        resource_id="1",
        tenant_id=DEFAULT_TENANT_ID,
        user_id=DEFAULT_USER_ID,
        metadata={"safe": True},
    )
    await record_audit(
        db_session,
        action="test.event",
        resource_type="test",
        resource_id="2",
        tenant_id=TENANT_B_ID,
        metadata={"safe": True},
    )

    response = await client.get("/api/v1/audit/recent")
    assert response.status_code == 200
    entries = response.json()
    assert all(entry["tenant_id"] == str(DEFAULT_TENANT_ID) for entry in entries)
    assert any(entry["action"] == "test.event" for entry in entries)
    assert all(entry.get("resource_id") != "2" for entry in entries)
