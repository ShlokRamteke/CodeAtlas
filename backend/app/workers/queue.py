from __future__ import annotations

import logging
import uuid
from typing import Optional

from arq import create_pool
from arq.connections import RedisSettings
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.indexing_job import IndexingJob, IndexingJobStage, IndexingJobStatus

logger = logging.getLogger(__name__)


async def enqueue_indexing_job(job_id: uuid.UUID) -> Optional[str]:
    """Push an indexing job onto the ARQ/Redis queue."""
    pool = await create_pool(RedisSettings.from_dsn(settings.REDIS_URL))
    try:
        job = await pool.enqueue_job("run_indexing_job", str(job_id), _job_id=str(job_id))
        return job.job_id if job is not None else None
    finally:
        closer = getattr(pool, "aclose", None) or getattr(pool, "close", None)
        if closer is not None:
            await closer()


async def create_indexing_job(
    db: AsyncSession,
    repository_id: uuid.UUID,
    tenant_id: Optional[uuid.UUID],
    kind: str = "reindex",
    installation_id: Optional[int] = None,
) -> IndexingJob:
    """Create a durable job record, then enqueue it."""
    job = IndexingJob(
        id=uuid.uuid4(),
        repository_id=repository_id,
        tenant_id=tenant_id,
        installation_id=installation_id,
        kind=kind,
        status=IndexingJobStatus.QUEUED,
        stage=IndexingJobStage.QUEUED,
        progress=0,
        attempts=0,
        max_attempts=settings.INDEXING_JOB_MAX_ATTEMPTS,
    )
    db.add(job)
    await db.commit()
    await db.refresh(job)

    try:
        arq_job_id = await enqueue_indexing_job(job.id)
    except Exception as exc:  # noqa: BLE001 - surface queue failures to the caller
        job.status = IndexingJobStatus.FAILED
        job.stage = IndexingJobStage.FAILED
        job.error = f"Unable to enqueue indexing job: {exc}"[:2000]
        await db.commit()
        raise

    if arq_job_id:
        job.arq_job_id = arq_job_id
        await db.commit()
        await db.refresh(job)
    return job
