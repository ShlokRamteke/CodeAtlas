from __future__ import annotations

import uuid
from datetime import datetime
from typing import TYPE_CHECKING, Any, Dict, List, Optional

from sqlalchemy import JSON, BigInteger, Boolean, DateTime, ForeignKey, String, Uuid
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin, UUIDPrimaryKeyMixin

if TYPE_CHECKING:
    from app.models.repository import Repository


class GitHubInstallation(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "github_installations"

    tenant_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("tenants.id", ondelete="CASCADE"),
        index=True,
        nullable=True,
    )
    installation_id: Mapped[int] = mapped_column(
        BigInteger, unique=True, index=True, nullable=False
    )
    account_id: Mapped[Optional[int]] = mapped_column(BigInteger, nullable=True)
    account_login: Mapped[str] = mapped_column(String(255), nullable=False)
    account_type: Mapped[str] = mapped_column(String(50), default="User", nullable=False)
    target_type: Mapped[str] = mapped_column(String(50), default="User", nullable=False)
    repository_selection: Mapped[str] = mapped_column(
        String(50), default="selected", nullable=False
    )
    permissions: Mapped[Dict[str, Any]] = mapped_column(
        JSON().with_variant(JSONB, "postgresql"), default=dict, nullable=False
    )
    events: Mapped[List[str]] = mapped_column(
        JSON().with_variant(JSONB, "postgresql"), default=list, nullable=False
    )
    read_only: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    suspended: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    installed_by_login: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    deleted_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)

    repositories: Mapped[List["GitHubInstallationRepository"]] = relationship(
        "GitHubInstallationRepository",
        back_populates="installation",
        cascade="all, delete-orphan",
    )


class GitHubInstallationRepository(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "github_installation_repositories"

    installation_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("github_installations.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    repository_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("repositories.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    github_repository_id: Mapped[int] = mapped_column(BigInteger, index=True, nullable=False)
    full_name: Mapped[str] = mapped_column(String(510), unique=True, index=True, nullable=False)
    private: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    default_branch: Mapped[str] = mapped_column(String(255), default="main", nullable=False)
    sync_status: Mapped[str] = mapped_column(String(50), default="pending", nullable=False)
    last_synced_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    last_sync_error: Mapped[Optional[str]] = mapped_column(String(1000), nullable=True)

    installation: Mapped["GitHubInstallation"] = relationship(
        "GitHubInstallation", back_populates="repositories"
    )
    repository: Mapped[Optional["Repository"]] = relationship("Repository")


class GitHubWebhookDelivery(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "github_webhook_deliveries"

    delivery_id: Mapped[str] = mapped_column(String(255), unique=True, index=True, nullable=False)
    event: Mapped[str] = mapped_column(String(100), nullable=False)
    action: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    status: Mapped[str] = mapped_column(String(50), default="received", nullable=False)
