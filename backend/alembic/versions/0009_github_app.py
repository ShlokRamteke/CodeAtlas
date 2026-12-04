"""add GitHub App installations, repository links and webhook deliveries

Revision ID: 0009_github_app
Revises: 0008_commit_intent_defect_fix
Create Date: 2026-12-04 10:00:00.000000
"""

from __future__ import annotations

from typing import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0009_github_app"
down_revision: str | None = "0008_commit_intent_defect_fix"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "github_installations",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("installation_id", sa.BigInteger(), nullable=False),
        sa.Column("account_id", sa.BigInteger(), nullable=True),
        sa.Column("account_login", sa.String(length=255), nullable=False),
        sa.Column("account_type", sa.String(length=50), server_default="User", nullable=False),
        sa.Column("target_type", sa.String(length=50), server_default="User", nullable=False),
        sa.Column(
            "repository_selection", sa.String(length=50), server_default="selected", nullable=False
        ),
        sa.Column(
            "permissions",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
        sa.Column(
            "events",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
        sa.Column("read_only", sa.Boolean(), server_default=sa.true(), nullable=False),
        sa.Column("suspended", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("installed_by_login", sa.String(length=255), nullable=True),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index(
        op.f("ix_github_installations_installation_id"),
        "github_installations",
        ["installation_id"],
        unique=True,
    )

    op.create_table(
        "github_installation_repositories",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("installation_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("repository_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("github_repository_id", sa.BigInteger(), nullable=False),
        sa.Column("full_name", sa.String(length=510), nullable=False),
        sa.Column("private", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("default_branch", sa.String(length=255), server_default="main", nullable=False),
        sa.Column("sync_status", sa.String(length=50), server_default="pending", nullable=False),
        sa.Column("last_synced_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_sync_error", sa.String(length=1000), nullable=True),
        sa.ForeignKeyConstraint(["installation_id"], ["github_installations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["repository_id"], ["repositories.id"], ondelete="SET NULL"),
    )
    op.create_index(
        op.f("ix_github_installation_repositories_installation_id"),
        "github_installation_repositories",
        ["installation_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_github_installation_repositories_repository_id"),
        "github_installation_repositories",
        ["repository_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_github_installation_repositories_github_repository_id"),
        "github_installation_repositories",
        ["github_repository_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_github_installation_repositories_full_name"),
        "github_installation_repositories",
        ["full_name"],
        unique=True,
    )

    op.create_table(
        "github_webhook_deliveries",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("delivery_id", sa.String(length=255), nullable=False),
        sa.Column("event", sa.String(length=100), nullable=False),
        sa.Column("action", sa.String(length=100), nullable=True),
        sa.Column("status", sa.String(length=50), server_default="received", nullable=False),
    )
    op.create_index(
        op.f("ix_github_webhook_deliveries_delivery_id"),
        "github_webhook_deliveries",
        ["delivery_id"],
        unique=True,
    )


def downgrade() -> None:
    op.drop_index(
        op.f("ix_github_webhook_deliveries_delivery_id"),
        table_name="github_webhook_deliveries",
    )
    op.drop_table("github_webhook_deliveries")

    op.drop_index(
        op.f("ix_github_installation_repositories_full_name"),
        table_name="github_installation_repositories",
    )
    op.drop_index(
        op.f("ix_github_installation_repositories_github_repository_id"),
        table_name="github_installation_repositories",
    )
    op.drop_index(
        op.f("ix_github_installation_repositories_repository_id"),
        table_name="github_installation_repositories",
    )
    op.drop_index(
        op.f("ix_github_installation_repositories_installation_id"),
        table_name="github_installation_repositories",
    )
    op.drop_table("github_installation_repositories")

    op.drop_index(
        op.f("ix_github_installations_installation_id"),
        table_name="github_installations",
    )
    op.drop_table("github_installations")
