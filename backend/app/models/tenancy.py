from __future__ import annotations

import enum
import uuid
from typing import TYPE_CHECKING, List, Optional

from sqlalchemy import BigInteger, Enum, Float, ForeignKey, Integer, String, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin, UUIDPrimaryKeyMixin

if TYPE_CHECKING:
    from app.models.repository import Repository


class TenantKind(str, enum.Enum):
    PERSONAL = "personal"
    ORGANIZATION = "organization"


class TenantRole(str, enum.Enum):
    OWNER = "owner"
    ADMIN = "admin"
    MEMBER = "member"
    VIEWER = "viewer"


class Tenant(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """The security and data-isolation boundary for all repository data."""

    __tablename__ = "tenants"

    name: Mapped[str] = mapped_column(String(255), nullable=False)
    slug: Mapped[str] = mapped_column(String(255), unique=True, index=True, nullable=False)
    kind: Mapped[TenantKind] = mapped_column(
        Enum(TenantKind, name="tenant_kind", native_enum=False),
        default=TenantKind.PERSONAL,
        nullable=False,
    )
    github_account_id: Mapped[Optional[int]] = mapped_column(
        BigInteger, unique=True, index=True, nullable=True
    )
    monthly_token_budget: Mapped[int] = mapped_column(Integer, default=1_000_000, nullable=False)
    monthly_cost_budget_usd: Mapped[float] = mapped_column(Float, default=10.0, nullable=False)

    memberships: Mapped[List["Membership"]] = relationship(
        "Membership", back_populates="tenant", cascade="all, delete-orphan"
    )
    organizations: Mapped[List["Organization"]] = relationship(
        "Organization", back_populates="tenant", cascade="all, delete-orphan"
    )
    repositories: Mapped[List["Repository"]] = relationship("Repository", back_populates="tenant")


class User(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """A human user authenticated through GitHub OAuth."""

    __tablename__ = "users"

    github_user_id: Mapped[Optional[int]] = mapped_column(
        BigInteger, unique=True, index=True, nullable=True
    )
    login: Mapped[str] = mapped_column(String(255), index=True, nullable=False)
    name: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    email: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    avatar_url: Mapped[Optional[str]] = mapped_column(String(510), nullable=True)
    html_url: Mapped[Optional[str]] = mapped_column(String(510), nullable=True)

    memberships: Mapped[List["Membership"]] = relationship(
        "Membership", back_populates="user", cascade="all, delete-orphan"
    )


class Organization(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """A GitHub organization linked to a tenant for future team collaboration."""

    __tablename__ = "organizations"

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("tenants.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    github_account_id: Mapped[int] = mapped_column(
        BigInteger, unique=True, index=True, nullable=False
    )
    login: Mapped[str] = mapped_column(String(255), unique=True, index=True, nullable=False)
    name: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)

    tenant: Mapped["Tenant"] = relationship("Tenant", back_populates="organizations")


class Membership(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """Links a user to a tenant with a role."""

    __tablename__ = "memberships"
    __table_args__ = (UniqueConstraint("tenant_id", "user_id", name="uq_memberships_tenant_user"),)

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("tenants.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    role: Mapped[TenantRole] = mapped_column(
        Enum(TenantRole, name="tenant_role", native_enum=False),
        default=TenantRole.MEMBER,
        nullable=False,
    )

    tenant: Mapped["Tenant"] = relationship("Tenant", back_populates="memberships")
    user: Mapped["User"] = relationship("User", back_populates="memberships")
