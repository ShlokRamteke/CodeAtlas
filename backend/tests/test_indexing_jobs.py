from __future__ import annotations

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.models.repository import Repository, RepositoryStatus
from app.models.tenancy import Tenant, TenantKind
from app.tenancy.service import provision_personal_workspace
from app.workers.indexing import run_indexing_job
from app.workers.queue import create_indexing_job

DEFAULT_TENANT_ID = uuid.UUID("00000000-0000-0000-0000-000000000001")
TENANT_B_ID = uuid.UUID("00000000-0000-0000-0000-000000000003")


@pytest.fixture(autouse=True)
def fake_enqueue(monkeypatch):
    async def _enqueue(job_id):
        return f"arq-{job_id}"

    monkeypatch.setattr("app.workers.queue.enqueue_indexing_job", _enqueue)


async def _create_repository(db_session, name: str = "demo", tenant_id=DEFAULT_TENANT_ID):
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


async def test_reindex_queues_durable_job_and_exposes_status(client: AsyncClient, db_session):
    repository = await _create_repository(db_session, "reindex-demo")

    first = await client.post(f"/api/v1/repositories/{repository.id}/reindex")
    assert first.status_code == 202
    job = first.json()
    assert job["status"] == "queued"
    assert job["stage"] == "queued"
    assert job["repository_id"] == str(repository.id)

    status = await client.get(f"/api/v1/repositories/{repository.id}/indexing-status")
    assert status.status_code == 200
    assert status.json()["id"] == job["id"]

    second = await client.post(f"/api/v1/repositories/{repository.id}/reindex")
    assert second.status_code == 202
    assert second.json()["id"] == job["id"]


async def test_reindex_returns_503_when_queue_is_unavailable(
    client: AsyncClient, db_session, monkeypatch
):
    repository = await _create_repository(db_session, "queue-down")

    async def _fail(job_id):
        raise ConnectionError("redis unavailable")

    monkeypatch.setattr("app.workers.queue.enqueue_indexing_job", _fail)
    response = await client.post(f"/api/v1/repositories/{repository.id}/reindex")
    assert response.status_code == 503

    from app.models.indexing_job import IndexingJob

    job = (
        await db_session.execute(
            select(IndexingJob).where(IndexingJob.repository_id == repository.id)
        )
    ).scalar_one()
    assert job.status.value == "failed"
    assert "redis unavailable" in (job.error or "")


async def test_worker_indexes_repository_and_records_progress(
    db_session, monkeypatch, worker_session_factory
):
    repository = await _create_repository(db_session, "worker-demo")
    job = await create_indexing_job(db_session, repository.id, DEFAULT_TENANT_ID)

    async def _fetch_files(self, owner, repo, github_token=None, **kwargs):
        return {"main.py": "def hello():\n    return 1\n"}, "main"

    async def _fetch_bundle(self, owner, repo, github_token=None, **kwargs):
        return None

    monkeypatch.setattr(
        "app.workers.indexing.GitHubRepoFetcher.fetch_public_repo_files", _fetch_files
    )
    monkeypatch.setattr(
        "app.workers.indexing.GitHubRepoFetcher.fetch_repo_bundle_graphql", _fetch_bundle
    )

    await run_indexing_job({}, str(job.id))

    refreshed_job = await db_session.get(type(job), job.id)
    await db_session.refresh(refreshed_job)
    assert refreshed_job.status.value == "complete"
    assert refreshed_job.stage.value == "complete"
    assert refreshed_job.progress == 100
    assert refreshed_job.attempts == 1

    refreshed_repo = await db_session.get(Repository, repository.id)
    await db_session.refresh(refreshed_repo)
    assert refreshed_repo.status == RepositoryStatus.READY
    assert refreshed_repo.indexed_at is not None


async def test_worker_retries_then_marks_job_failed(
    db_session, monkeypatch, worker_session_factory
):
    repository = await _create_repository(db_session, "worker-fail")
    job = await create_indexing_job(db_session, repository.id, DEFAULT_TENANT_ID)

    async def _no_files(self, owner, repo, github_token=None, **kwargs):
        return {}, "main"

    monkeypatch.setattr("app.workers.indexing.GitHubRepoFetcher.fetch_public_repo_files", _no_files)

    for _attempt in range(2):
        with pytest.raises(ValueError):
            await run_indexing_job({}, str(job.id))
        await db_session.refresh(job)

    await run_indexing_job({}, str(job.id))
    await db_session.refresh(job)

    assert job.status.value == "failed"
    assert job.stage.value == "failed"
    assert job.attempts == 3
    assert "No supported source files" in (job.error or "")

    refreshed_repo = await db_session.get(Repository, repository.id)
    await db_session.refresh(refreshed_repo)
    assert refreshed_repo.status == RepositoryStatus.FAILED


async def test_indexing_status_is_tenant_scoped(client: AsyncClient, db_session):
    other_tenant = Tenant(
        id=TENANT_B_ID,
        name="Other",
        slug="other",
        kind=TenantKind.PERSONAL,
    )
    db_session.add(other_tenant)
    await db_session.commit()
    other_repo = await _create_repository(db_session, "other-tenant", TENANT_B_ID)

    response = await client.get(f"/api/v1/repositories/{other_repo.id}/indexing-status")
    assert response.status_code == 404


async def test_provisioning_is_idempotent_for_existing_user(db_session):
    user, tenant, _membership = await provision_personal_workspace(
        db_session, {"id": 7001, "login": "worker-user"}
    )
    await db_session.commit()
    user_again, tenant_again, _membership_again = await provision_personal_workspace(
        db_session, {"id": 7001, "login": "worker-user"}
    )
    assert user.id == user_again.id
    assert tenant.id == tenant_again.id
