"""add tenants, users, organizations and memberships

Revision ID: 0010_tenancy
Revises: 0009_github_app
Create Date: 2026-12-04 15:00:00.000000
"""

from __future__ import annotations

from typing import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0010_tenancy"
down_revision: str | None = "0009_github_app"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "tenants",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column("slug", sa.String(length=255), nullable=False),
        sa.Column("kind", sa.String(length=20), server_default="personal", nullable=False),
        sa.Column("github_account_id", sa.BigInteger(), nullable=True),
    )
    op.create_index(op.f("ix_tenants_slug"), "tenants", ["slug"], unique=True)
    op.create_index(
        op.f("ix_tenants_github_account_id"),
        "tenants",
        ["github_account_id"],
        unique=True,
    )

    op.create_table(
        "users",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("github_user_id", sa.BigInteger(), nullable=True),
        sa.Column("login", sa.String(length=255), nullable=False),
        sa.Column("name", sa.String(length=255), nullable=True),
        sa.Column("email", sa.String(length=255), nullable=True),
        sa.Column("avatar_url", sa.String(length=510), nullable=True),
        sa.Column("html_url", sa.String(length=510), nullable=True),
    )
    op.create_index(op.f("ix_users_github_user_id"), "users", ["github_user_id"], unique=True)
    op.create_index(op.f("ix_users_login"), "users", ["login"], unique=False)

    op.create_table(
        "organizations",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("tenant_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("github_account_id", sa.BigInteger(), nullable=False),
        sa.Column("login", sa.String(length=255), nullable=False),
        sa.Column("name", sa.String(length=255), nullable=True),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], ondelete="CASCADE"),
    )
    op.create_index(
        op.f("ix_organizations_tenant_id"), "organizations", ["tenant_id"], unique=False
    )
    op.create_index(
        op.f("ix_organizations_github_account_id"),
        "organizations",
        ["github_account_id"],
        unique=True,
    )
    op.create_index(op.f("ix_organizations_login"), "organizations", ["login"], unique=True)

    op.create_table(
        "memberships",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("tenant_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("role", sa.String(length=20), server_default="member", nullable=False),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.UniqueConstraint("tenant_id", "user_id", name="uq_memberships_tenant_user"),
    )
    op.create_index(op.f("ix_memberships_tenant_id"), "memberships", ["tenant_id"], unique=False)
    op.create_index(op.f("ix_memberships_user_id"), "memberships", ["user_id"], unique=False)

    op.add_column("repositories", sa.Column("tenant_id", sa.Uuid(as_uuid=True), nullable=True))
    op.create_index(
        op.f("ix_repositories_tenant_id"), "repositories", ["tenant_id"], unique=False
    )
    op.create_foreign_key(
        "fk_repositories_tenant_id_tenants",
        "repositories",
        "tenants",
        ["tenant_id"],
        ["id"],
        ondelete="CASCADE",
    )

    op.add_column(
        "github_installations", sa.Column("tenant_id", sa.Uuid(as_uuid=True), nullable=True)
    )
    op.create_index(
        op.f("ix_github_installations_tenant_id"),
        "github_installations",
        ["tenant_id"],
        unique=False,
    )
    op.create_foreign_key(
        "fk_github_installations_tenant_id_tenants",
        "github_installations",
        "tenants",
        ["tenant_id"],
        ["id"],
        ondelete="CASCADE",
    )


def downgrade() -> None:
    op.drop_constraint(
        "fk_github_installations_tenant_id_tenants",
        "github_installations",
        type_="foreignkey",
    )
    op.drop_index(
        op.f("ix_github_installations_tenant_id"),
        table_name="github_installations",
    )
    op.drop_column("github_installations", "tenant_id")

    op.drop_constraint(
        "fk_repositories_tenant_id_tenants",
        "repositories",
        type_="foreignkey",
    )
    op.drop_index(op.f("ix_repositories_tenant_id"), table_name="repositories")
    op.drop_column("repositories", "tenant_id")

    op.drop_index(op.f("ix_memberships_user_id"), table_name="memberships")
    op.drop_index(op.f("ix_memberships_tenant_id"), table_name="memberships")
    op.drop_table("memberships")

    op.drop_index(op.f("ix_organizations_login"), table_name="organizations")
    op.drop_index(
        op.f("ix_organizations_github_account_id"), table_name="organizations"
    )
    op.drop_index(op.f("ix_organizations_tenant_id"), table_name="organizations")
    op.drop_table("organizations")

    op.drop_index(op.f("ix_users_login"), table_name="users")
    op.drop_index(op.f("ix_users_github_user_id"), table_name="users")
    op.drop_table("users")

    op.drop_index(op.f("ix_tenants_github_account_id"), table_name="tenants")
    op.drop_index(op.f("ix_tenants_slug"), table_name="tenants")
    op.drop_table("tenants")
