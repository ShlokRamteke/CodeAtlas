from __future__ import annotations

import enum
import uuid
from datetime import datetime
from typing import TYPE_CHECKING, Optional

from sqlalchemy import BigInteger, DateTime, Enum, ForeignKey, Integer, String, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin, UUIDPrimaryKeyMixin

if TYPE_CHECKING:
    from app.models.repository import Repository


class IndexingJobStatus(str, enum.Enum):
    QUEUED = "queued"
    RUNNING = "running"
    COMPLETE = "complete"
    FAILED = "failed"


class IndexingJobStage(str, enum.Enum):
    QUEUED = "queued"
    CLONING = "cloning"
    AST_PARSING = "ast_parsing"
    HISTORY_INDEXING = "history_indexing"
    COMPLETE = "complete"
    FAILED = "failed"


class IndexingJob(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "indexing_jobs"

    repository_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("repositories.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    tenant_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("tenants.id", ondelete="CASCADE"),
        index=True,
        nullable=True,
    )
    installation_id: Mapped[Optional[int]] = mapped_column(BigInteger, nullable=True)
    kind: Mapped[str] = mapped_column(String(50), default="reindex", nullable=False)
    status: Mapped[IndexingJobStatus] = mapped_column(
        Enum(IndexingJobStatus, name="indexing_job_status", native_enum=False),
        default=IndexingJobStatus.QUEUED,
        nullable=False,
    )
    stage: Mapped[IndexingJobStage] = mapped_column(
        Enum(IndexingJobStage, name="indexing_job_stage", native_enum=False),
        default=IndexingJobStage.QUEUED,
        nullable=False,
    )
    progress: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    max_attempts: Mapped[int] = mapped_column(Integer, default=3, nullable=False)
    arq_job_id: Mapped[Optional[str]] = mapped_column(String(255), nullable=True, index=True)
    error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    started_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)

    repository: Mapped["Repository"] = relationship("Repository")
