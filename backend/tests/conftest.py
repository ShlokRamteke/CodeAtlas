from __future__ import annotations

import asyncio
import uuid
from collections.abc import AsyncGenerator

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.db import get_db
from app.core.session import SESSION_COOKIE_NAME, sign_payload
from app.main import app
from app.models.base import Base
from app.models.github_app import GitHubInstallation
from app.models.repository import Repository
from app.models.tenancy import Membership, Tenant, TenantKind, TenantRole, User

TEST_DATABASE_URL = "sqlite+aiosqlite:///:memory:"
TEST_SESSION_SECRET = "test-session-secret"
DEFAULT_TENANT_ID = uuid.UUID("00000000-0000-0000-0000-000000000001")
DEFAULT_USER_ID = uuid.UUID("00000000-0000-0000-0000-000000000002")

test_engine = create_async_engine(
    TEST_DATABASE_URL,
    echo=False,
    future=True,
)

TestSessionLocal = async_sessionmaker(
    test_engine,
    class_=AsyncSession,
    expire_on_commit=False,
)


@event.listens_for(Session, "before_flush")
def _assign_default_test_tenant(session, flush_context, instances) -> None:
    """Keep legacy test fixtures usable after tenant isolation was introduced."""
    for obj in session.new:
        if isinstance(obj, (Repository, GitHubInstallation)) and obj.tenant_id is None:
            obj.tenant_id = DEFAULT_TENANT_ID


@pytest.fixture(scope="session")
def event_loop():
    loop = asyncio.new_event_loop()
    yield loop
    loop.close()


async def _seed_default_principal() -> None:
    settings.SESSION_SECRET = TEST_SESSION_SECRET
    settings.RATE_LIMIT_ENABLED = False
    settings.CACHE_ENABLED = False
    async with TestSessionLocal() as session:
        session.add_all(
            [
                Tenant(
                    id=DEFAULT_TENANT_ID,
                    name="Test Workspace",
                    slug="test-workspace",
                    kind=TenantKind.PERSONAL,
                ),
                User(
                    id=DEFAULT_USER_ID,
                    github_user_id=1001,
                    login="test-user",
                    html_url="https://github.com/test-user",
                ),
                Membership(
                    id=uuid.uuid4(),
                    tenant_id=DEFAULT_TENANT_ID,
                    user_id=DEFAULT_USER_ID,
                    role=TenantRole.OWNER,
                ),
            ]
        )
        await session.commit()


@pytest_asyncio.fixture(autouse=True)
async def setup_db():
    async with test_engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    await _seed_default_principal()
    yield
    async with test_engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)


@pytest_asyncio.fixture
async def db_session() -> AsyncGenerator[AsyncSession, None]:
    async with TestSessionLocal() as session:
        yield session


def _session_cookie() -> str:
    return sign_payload(
        {
            "kind": "session",
            "user_id": str(DEFAULT_USER_ID),
            "tenant_id": str(DEFAULT_TENANT_ID),
            "login": "test-user",
            "github_user_id": 1001,
        },
        TEST_SESSION_SECRET,
        ttl_seconds=3600,
    )


@pytest_asyncio.fixture
async def client(db_session: AsyncSession) -> AsyncGenerator[AsyncClient, None]:
    async def override_get_db():
        yield db_session

    app.dependency_overrides[get_db] = override_get_db

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        ac.cookies.set(SESSION_COOKIE_NAME, _session_cookie())
        yield ac

    app.dependency_overrides.clear()


@pytest.fixture
def worker_session_factory(monkeypatch):
    from app.workers import indexing

    monkeypatch.setattr(indexing, "async_session_maker", TestSessionLocal)
    return TestSessionLocal


@pytest_asyncio.fixture
async def unauth_client(db_session: AsyncSession) -> AsyncGenerator[AsyncClient, None]:
    async def override_get_db():
        yield db_session

    app.dependency_overrides[get_db] = override_get_db

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        yield ac

    app.dependency_overrides.clear()
