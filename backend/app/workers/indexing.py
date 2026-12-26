from __future__ import annotations

import logging
import os
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.cache import invalidate_repository_cache
from app.core.db import async_session_maker
from app.history.git_indexer import GitHistoryIndexer
from app.history.historical_linker import HistoricalLinker
from app.ingestion.engine import IngestionEngine
from app.ingestion.github_fetcher import GitHubRepoFetcher
from app.integrations.github_app import GitHubAppClient
from app.models.commit import Commit
from app.models.github_app import GitHubInstallation
from app.models.indexing_job import IndexingJob, IndexingJobStage, IndexingJobStatus
from app.models.repository import Repository, RepositoryStatus

logger = logging.getLogger(__name__)


def _now() -> datetime:
    return datetime.now(timezone.utc)


async def _mark_progress(
    db: AsyncSession,
    job: IndexingJob,
    stage: IndexingJobStage,
    progress: int,
) -> None:
    job.stage = stage
    job.progress = progress
    await db.commit()


async def _load_installation_token(
    db: AsyncSession,
    job: IndexingJob,
    repository: Repository,
) -> Optional[str]:
    if job.installation_id is None:
        return os.getenv("GITHUB_TOKEN")

    installation = (
        await db.execute(
            select(GitHubInstallation).where(
                GitHubInstallation.installation_id == job.installation_id
            )
        )
    ).scalar_one_or_none()
    if installation is None:
        raise ValueError("GitHub installation no longer exists.")
    if not installation.read_only:
        raise ValueError("Installation granted write permissions; sync refused.")
    if installation.tenant_id is None:
        raise ValueError("GitHub installation is not linked to a workspace.")
    if repository.tenant_id != installation.tenant_id:
        raise ValueError("Repository does not belong to the installation's workspace.")
    return await GitHubAppClient().create_installation_token(installation.installation_id)


async def _index_repository(
    db: AsyncSession,
    job: IndexingJob,
    repository: Repository,
    token: Optional[str],
) -> None:
    fetcher = GitHubRepoFetcher()

    job.status = IndexingJobStatus.RUNNING
    job.stage = IndexingJobStage.CLONING
    job.progress = 10
    job.started_at = job.started_at or _now()
    job.error = None
    repository.status = RepositoryStatus.INDEXING
    await db.commit()

    files, default_branch = await fetcher.fetch_public_repo_files(
        owner=repository.owner,
        repo=repository.name,
        github_token=token,
        allow_private=token is not None,
    )
    if not files:
        raise ValueError("No supported source files found in repository.")

    await _mark_progress(db, job, IndexingJobStage.AST_PARSING, 35)
    repository.default_branch = default_branch
    await IngestionEngine(db).ingest_files(repository.id, files)

    await _mark_progress(db, job, IndexingJobStage.HISTORY_INDEXING, 70)
    try:
        linker = HistoricalLinker()
        indexer = GitHistoryIndexer()
        existing_commit_hashes = set(
            (
                await db.execute(
                    select(Commit.commit_hash).where(
                        Commit.repository_id == repository.id,
                        Commit.files_changed_count > 0,
                    )
                )
            )
            .scalars()
            .all()
        )
        bundle = await fetcher.fetch_repo_bundle_graphql(
            owner=repository.owner,
            repo=repository.name,
            github_token=token,
            known_commit_hashes=existing_commit_hashes,
        )
        if bundle:
            commits, prs, issues = bundle
            if prs:
                await linker.index_pull_requests(repository.id, prs, db)
            if issues:
                await linker.index_issues(repository.id, issues, db)
            if commits:
                await indexer.index_commits(repository.id, commits, db)
    except Exception as exc:  # noqa: BLE001 - history enrichment is best-effort
        logger.warning("History enrichment failed for %s: %s", repository.full_name, exc)

    repository.status = RepositoryStatus.READY
    repository.indexed_at = _now()
    job.status = IndexingJobStatus.COMPLETE
    job.stage = IndexingJobStage.COMPLETE
    job.progress = 100
    job.error = None
    job.completed_at = _now()
    await db.commit()
    await invalidate_repository_cache(repository.id)


async def _record_failure(job_id: uuid.UUID, error: str) -> bool:
    """Persist failure state. Returns True when another retry should be attempted."""
    async with async_session_maker() as db:
        job = await db.get(IndexingJob, job_id)
        if job is None:
            return False
        retry = job.attempts < job.max_attempts
        job.error = error[:2000]
        if retry:
            job.status = IndexingJobStatus.QUEUED
            job.stage = IndexingJobStage.QUEUED
            job.progress = 0
        else:
            job.status = IndexingJobStatus.FAILED
            job.stage = IndexingJobStage.FAILED
            job.completed_at = _now()
        if job.repository_id is not None:
            repository = await db.get(Repository, job.repository_id)
            if repository is not None:
                repository.status = RepositoryStatus.FAILED
        await db.commit()
        return retry


async def run_indexing_job(ctx: Dict[str, Any], job_id: str) -> None:
    """ARQ entrypoint: execute one durable indexing job."""
    try:
        parsed_job_id = uuid.UUID(str(job_id))
    except ValueError:
        logger.warning("Ignoring invalid indexing job id: %s", job_id)
        return

    async with async_session_maker() as db:
        job = await db.get(IndexingJob, parsed_job_id)
        if job is None:
            logger.warning("Indexing job %s no longer exists", job_id)
            return
        if job.status == IndexingJobStatus.COMPLETE:
            return

        repository = await db.get(Repository, job.repository_id)
        if repository is None:
            await _record_failure(parsed_job_id, "Repository no longer exists.")
            return

        job.attempts += 1
        await db.commit()

        try:
            token = await _load_installation_token(db, job, repository)
            await _index_repository(db, job, repository, token)
        except Exception as exc:  # noqa: BLE001 - persist and let ARQ retry
            await db.rollback()
            logger.warning("Indexing job %s failed: %s", job_id, exc)
            if await _record_failure(parsed_job_id, str(exc)):
                raise
