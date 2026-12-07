"""add durable indexing jobs

Revision ID: 0011_indexing_jobs
Revises: 0010_tenancy
Create Date: 2026-12-07 09:00:00.000000
"""

from __future__ import annotations

from typing import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0011_indexing_jobs"
down_revision: str | None = "0010_tenancy"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "indexing_jobs",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("repository_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("tenant_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("installation_id", sa.BigInteger(), nullable=True),
        sa.Column("kind", sa.String(length=50), server_default="reindex", nullable=False),
        sa.Column("status", sa.String(length=20), server_default="queued", nullable=False),
        sa.Column("stage", sa.String(length=30), server_default="queued", nullable=False),
        sa.Column("progress", sa.Integer(), server_default="0", nullable=False),
        sa.Column("attempts", sa.Integer(), server_default="0", nullable=False),
        sa.Column("max_attempts", sa.Integer(), server_default="3", nullable=False),
        sa.Column("arq_job_id", sa.String(length=255), nullable=True),
        sa.Column("error", sa.Text(), nullable=True),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["repository_id"], ["repositories.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], ondelete="CASCADE"),
    )
    op.create_index(
        op.f("ix_indexing_jobs_repository_id"),
        "indexing_jobs",
        ["repository_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_indexing_jobs_tenant_id"),
        "indexing_jobs",
        ["tenant_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_indexing_jobs_arq_job_id"),
        "indexing_jobs",
        ["arq_job_id"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_indexing_jobs_arq_job_id"), table_name="indexing_jobs")
    op.drop_index(op.f("ix_indexing_jobs_tenant_id"), table_name="indexing_jobs")
    op.drop_index(op.f("ix_indexing_jobs_repository_id"), table_name="indexing_jobs")
    op.drop_table("indexing_jobs")
