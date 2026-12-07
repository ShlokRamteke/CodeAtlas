from __future__ import annotations

from arq.connections import RedisSettings

from app.core.config import settings
from app.workers.indexing import run_indexing_job


class WorkerSettings:
    functions = [run_indexing_job]
    redis_settings = RedisSettings.from_dsn(settings.REDIS_URL)
    max_jobs = 2
    job_timeout = settings.INDEXING_JOB_TIMEOUT_SECONDS
    max_tries = 10
    keep_result = 3600
    health_check_interval = 30
