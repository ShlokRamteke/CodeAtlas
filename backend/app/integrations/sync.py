from __future__ import annotations

import logging
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Sequence

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import async_session_maker
from app.history.git_indexer import GitHistoryIndexer
from app.history.historical_linker import HistoricalLinker
from app.ingestion.engine import IngestionEngine
from app.ingestion.github_fetcher import GitHubRepoFetcher
from app.integrations.github_app import GitHubAppClient, is_read_only_permissions
from app.models.commit import Commit
from app.models.github_app import GitHubInstallation, GitHubInstallationRepository
from app.models.pull_request import PullRequest, PullRequestState
from app.models.repository import Repository, RepositoryStatus

logger = logging.getLogger(__name__)


def _parse_github_datetime(value: Optional[str]) -> Optional[datetime]:
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


async def upsert_installation(
    db: AsyncSession,
    payload: Dict[str, Any],
    installed_by_login: Optional[str] = None,
    tenant_id: Optional[uuid.UUID] = None,
) -> GitHubInstallation:
    """Create or update a GitHub App installation from a webhook/API payload."""
    installation_id = int(payload["id"])
    account = payload.get("account") or {}
    permissions = payload.get("permissions") or {}
    events = payload.get("events") or []

    result = await db.execute(
        select(GitHubInstallation).where(GitHubInstallation.installation_id == installation_id)
    )
    installation = result.scalar_one_or_none()
    if installation is None:
        installation = GitHubInstallation(installation_id=installation_id)
        db.add(installation)

    if tenant_id is not None:
        if installation.tenant_id is None:
            installation.tenant_id = tenant_id
        elif installation.tenant_id != tenant_id:
            raise ValueError("GitHub installation belongs to another workspace.")

    installation.account_id = account.get("id")
    installation.account_login = account.get("login") or "unknown"
    installation.account_type = account.get("type") or "User"
    installation.target_type = payload.get("target_type") or installation.account_type
    installation.repository_selection = payload.get("repository_selection") or "selected"
    installation.permissions = permissions if isinstance(permissions, dict) else {}
    installation.events = [str(event) for event in events] if isinstance(events, list) else []
    installation.read_only = is_read_only_permissions(installation.permissions)
    installation.suspended = bool(payload.get("suspended", False))
    installation.deleted_at = None
    if installed_by_login:
        installation.installed_by_login = installed_by_login

    await db.flush()
    return installation


async def upsert_installation_repository(
    db: AsyncSession,
    installation: GitHubInstallation,
    repo_payload: Dict[str, Any],
) -> GitHubInstallationRepository:
    """Link a GitHub repository to an installation, creating the local Repository row."""
    if installation.tenant_id is None:
        raise ValueError("GitHub installation is not linked to a workspace.")

    full_name = repo_payload.get("full_name")
    if not full_name:
        owner = (repo_payload.get("owner") or {}).get("login")
        name = repo_payload.get("name")
        full_name = f"{owner}/{name}" if owner and name else None
    if not full_name:
        raise ValueError("GitHub repository payload is missing a full_name.")

    owner, _, name = full_name.partition("/")
    default_branch = repo_payload.get("default_branch") or "main"

    result = await db.execute(select(Repository).where(Repository.full_name == full_name))
    repository = result.scalar_one_or_none()
    if repository is None:
        repository = Repository(
            owner=owner,
            name=name,
            full_name=full_name,
            default_branch=default_branch,
            tenant_id=installation.tenant_id,
        )
        db.add(repository)
        await db.flush()
    elif repository.tenant_id is None:
        repository.tenant_id = installation.tenant_id
    elif repository.tenant_id != installation.tenant_id:
        raise ValueError("GitHub repository belongs to another workspace.")

    result = await db.execute(
        select(GitHubInstallationRepository).where(
            GitHubInstallationRepository.full_name == full_name
        )
    )
    link = result.scalar_one_or_none()
    if link is None:
        link = GitHubInstallationRepository(
            full_name=full_name,
            github_repository_id=int(repo_payload.get("id") or 0),
        )
        db.add(link)

    link.installation_id = installation.id
    link.repository_id = repository.id
    link.github_repository_id = int(repo_payload.get("id") or link.github_repository_id or 0)
    link.private = bool(repo_payload.get("private", False))
    link.default_branch = default_branch
    if link.sync_status == "pending" and repository.status == RepositoryStatus.READY:
        link.sync_status = "synced"

    await db.flush()
    return link


async def sync_installation_repositories(
    db: AsyncSession,
    installation: GitHubInstallation,
    client: Optional[GitHubAppClient] = None,
    repo_payloads: Optional[Sequence[Dict[str, Any]]] = None,
) -> List[GitHubInstallationRepository]:
    """Discover and persist the repositories selected for an installation."""
    if installation.tenant_id is None:
        return []
    if repo_payloads is None:
        client = client or GitHubAppClient()
        repo_payloads = await client.list_installation_repositories(installation.installation_id)

    links: List[GitHubInstallationRepository] = []
    for repo_payload in repo_payloads:
        if not isinstance(repo_payload, dict):
            continue
        try:
            links.append(await upsert_installation_repository(db, installation, repo_payload))
        except ValueError as exc:
            logger.warning(
                "Skipping repository %s for installation %s: %s",
                repo_payload.get("full_name"),
                installation.installation_id,
                exc,
            )
    await db.flush()
    return links


async def remove_installation_repository(db: AsyncSession, full_name: str) -> None:
    result = await db.execute(
        select(GitHubInstallationRepository).where(
            GitHubInstallationRepository.full_name == full_name
        )
    )
    link = result.scalar_one_or_none()
    if link is not None:
        await db.delete(link)
        await db.flush()


async def delete_installation(db: AsyncSession, installation_id: int) -> None:
    result = await db.execute(
        select(GitHubInstallation).where(GitHubInstallation.installation_id == installation_id)
    )
    installation = result.scalar_one_or_none()
    if installation is not None:
        await db.execute(
            delete(GitHubInstallationRepository).where(
                GitHubInstallationRepository.installation_id == installation.id
            )
        )
        await db.delete(installation)
        await db.flush()


async def sync_repository_task(repository_id: uuid.UUID, installation_id: int) -> None:
    """Background sync for one installed repository using a read-only installation token."""
    async with async_session_maker() as db:
        result = await db.execute(
            select(Repository, GitHubInstallationRepository, GitHubInstallation)
            .join(
                GitHubInstallationRepository,
                GitHubInstallationRepository.repository_id == Repository.id,
            )
            .join(
                GitHubInstallation,
                GitHubInstallation.id == GitHubInstallationRepository.installation_id,
            )
            .where(Repository.id == repository_id)
        )
        row = result.one_or_none()
        if row is None:
            return
        repository, link, installation = row

        if not installation.read_only:
            link.sync_status = "blocked_read_only"
            link.last_sync_error = "Installation granted write permissions; sync refused."
            await db.commit()
            return

        if installation.tenant_id is None or repository.tenant_id != installation.tenant_id:
            link.sync_status = "blocked_tenant"
            link.last_sync_error = "Repository is not linked to this installation's workspace."
            await db.commit()
            return

        link.sync_status = "syncing"
        link.last_sync_error = None
        await db.commit()

        client = GitHubAppClient()
        fetcher = GitHubRepoFetcher()
        repository_full_name = repository.full_name
        try:
            token = await client.create_installation_token(installation_id)
            files, default_branch = await fetcher.fetch_public_repo_files(
                owner=repository.owner,
                repo=repository.name,
                github_token=token,
                allow_private=True,
            )
            if not files:
                raise ValueError("No supported source files found in repository.")

            repository.default_branch = default_branch
            await IngestionEngine(db).ingest_files(repository.id, files)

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
                logger.warning("History enrichment failed for %s: %s", repository_full_name, exc)

            repository.status = RepositoryStatus.READY
            repository.indexed_at = datetime.now(timezone.utc)
            link.sync_status = "synced"
            link.last_synced_at = datetime.now(timezone.utc)
            link.last_sync_error = None
            await db.commit()
        except Exception as exc:  # noqa: BLE001 - record and surface sync failure
            await db.rollback()
            logger.warning("Repository sync failed for %s: %s", repository_full_name, exc)
            async with async_session_maker() as error_db:
                result = await error_db.execute(
                    select(Repository, GitHubInstallationRepository)
                    .join(
                        GitHubInstallationRepository,
                        GitHubInstallationRepository.repository_id == Repository.id,
                    )
                    .where(Repository.id == repository_id)
                )
                error_row = result.one_or_none()
                if error_row is not None:
                    error_repo, error_link = error_row
                    error_repo.status = RepositoryStatus.FAILED
                    error_link.sync_status = "failed"
                    error_link.last_sync_error = str(exc)[:1000]
                    await error_db.commit()


async def update_pull_request_from_webhook(
    db: AsyncSession,
    repository_id: uuid.UUID,
    payload: Dict[str, Any],
) -> Optional[PullRequest]:
    """Apply a pull_request webhook payload to an already indexed PR, if present."""
    pr_payload = payload.get("pull_request") or {}
    number = pr_payload.get("number")
    if not isinstance(number, int):
        return None

    result = await db.execute(
        select(PullRequest).where(
            PullRequest.repository_id == repository_id,
            PullRequest.number == number,
        )
    )
    pull_request = result.scalar_one_or_none()
    if pull_request is None:
        return None

    merged_at = _parse_github_datetime(pr_payload.get("merged_at"))
    if pr_payload.get("merged") or merged_at:
        pull_request.state = PullRequestState.MERGED
    else:
        state = str(pr_payload.get("state") or "open").lower()
        pull_request.state = PullRequestState.CLOSED if state == "closed" else PullRequestState.OPEN

    pull_request.title = str(pr_payload.get("title") or pull_request.title)[:510]
    pull_request.body = pr_payload.get("body") or pull_request.body
    pull_request.author = str((pr_payload.get("user") or {}).get("login") or pull_request.author)[
        :255
    ]
    pull_request.merged_at = merged_at
    pull_request.closed_at = _parse_github_datetime(pr_payload.get("closed_at"))
    pull_request.html_url = pr_payload.get("html_url") or pull_request.html_url
    pull_request.head_branch = (pr_payload.get("head") or {}).get("ref") or pull_request.head_branch
    pull_request.base_branch = (pr_payload.get("base") or {}).get("ref") or pull_request.base_branch
    labels = pr_payload.get("labels") or []
    if isinstance(labels, list):
        pull_request.labels = [
            str(label.get("name")) for label in labels if isinstance(label, dict)
        ]

    await db.flush()
    return pull_request
