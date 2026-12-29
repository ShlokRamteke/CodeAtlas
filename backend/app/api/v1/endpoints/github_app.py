from __future__ import annotations

import hmac
import json
import logging
import secrets
from typing import Any, Dict, List, Optional
from urllib.parse import urlencode

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import RedirectResponse
from sqlalchemy import and_, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit
from app.core.auth import get_current_principal
from app.core.config import settings
from app.core.db import get_db
from app.core.session import (
    DEFAULT_SESSION_TTL_SECONDS,
    SESSION_COOKIE_NAME,
    SignedPayloadError,
    sign_payload,
    unsign_payload,
)
from app.integrations.github_app import (
    GitHubAppClient,
    GitHubAppError,
    verify_webhook_signature,
)
from app.integrations.sync import (
    delete_installation,
    remove_installation_repository,
    sync_installation_repositories,
    update_pull_request_from_webhook,
    upsert_installation,
    upsert_installation_repository,
)
from app.models.github_app import (
    GitHubInstallation,
    GitHubInstallationRepository,
    GitHubWebhookDelivery,
)
from app.models.repository import Repository
from app.schemas.github_app import (
    GitHubInstallationRepositorySchema,
    GitHubInstallationSchema,
    GitHubManifestResponse,
    GitHubSessionResponse,
    GitHubUserSchema,
    GitHubWebhookResponse,
)
from app.tenancy.service import provision_personal_workspace, upsert_organization
from app.workers.queue import create_indexing_job

logger = logging.getLogger(__name__)

router = APIRouter()

OAUTH_NONCE_COOKIE = "codeatlas_oauth_nonce"
OAUTH_COOKIE_PATH = "/api/v1/github/oauth"

READ_ONLY_APP_PERMISSIONS = {
    "contents": "read",
    "metadata": "read",
    "issues": "read",
    "pull_requests": "read",
}
APP_EVENTS = ["installation", "installation_repositories", "push", "pull_request"]


def _require_secret() -> str:
    if not settings.SESSION_SECRET:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="SESSION_SECRET is not configured.",
        )
    return settings.SESSION_SECRET


def _oauth_redirect_uri() -> str:
    if settings.GITHUB_OAUTH_REDIRECT_URL:
        return settings.GITHUB_OAUTH_REDIRECT_URL
    return f"{settings.BACKEND_PUBLIC_URL}/api/v1/github/oauth/callback"


def _safe_next(value: Optional[str]) -> str:
    if not value or not value.startswith("/") or value.startswith("//"):
        return "/"
    lowered = value.lower()
    if "\\" in value or "%5c" in lowered or any(ord(ch) < 0x20 or ord(ch) == 0x7F for ch in value):
        return "/"
    return value


def _current_session(request: Request) -> Optional[Dict[str, Any]]:
    token = request.cookies.get(SESSION_COOKIE_NAME)
    if not token or not settings.SESSION_SECRET:
        return None
    try:
        payload = unsign_payload(token, settings.SESSION_SECRET)
    except SignedPayloadError:
        return None
    if payload.get("kind") != "session" or not payload.get("login"):
        return None
    if not payload.get("user_id") or not payload.get("tenant_id"):
        return None
    return payload


def _require_session(request: Request) -> Dict[str, Any]:
    session = _current_session(request)
    if session is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="GitHub authentication required.",
        )
    return session


def _set_session_cookie(response: RedirectResponse, session: Dict[str, Any]) -> None:
    token = sign_payload(
        {"kind": "session", **session},
        _require_secret(),
        ttl_seconds=DEFAULT_SESSION_TTL_SECONDS,
    )
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        max_age=DEFAULT_SESSION_TTL_SECONDS,
        httponly=True,
        samesite="lax",
        secure=settings.ENVIRONMENT not in {"development", "test"},
        path="/",
    )


def _redirect_to_frontend(
    params: Dict[str, str], next_path: str = "/", status_code: int = 307
) -> RedirectResponse:
    query = urlencode(params)
    base = f"{settings.FRONTEND_URL.rstrip('/')}{next_path}"
    separator = "&" if "?" in base else "?"
    return RedirectResponse(f"{base}{separator}{query}" if query else base, status_code=status_code)


def _manifest() -> Dict[str, Any]:
    backend = settings.BACKEND_PUBLIC_URL.rstrip("/")
    return {
        "name": settings.GITHUB_APP_NAME,
        "url": settings.FRONTEND_URL,
        "hook_attributes": {
            "url": f"{backend}/api/v1/github/webhook",
            "active": True,
        },
        "redirect_url": _oauth_redirect_uri(),
        "setup_url": f"{backend}/api/v1/github/install/callback",
        "setup_on_update": True,
        "public": False,
        "request_oauth_on_install": True,
        "default_permissions": READ_ONLY_APP_PERMISSIONS,
        "default_events": APP_EVENTS,
    }


@router.get("/app/manifest", response_model=GitHubManifestResponse)
async def get_app_manifest() -> GitHubManifestResponse:
    """Return a read-only GitHub App manifest for one-click app creation."""
    return GitHubManifestResponse(manifest=_manifest())


@router.get("/session", response_model=GitHubSessionResponse)
async def get_github_session(
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> GitHubSessionResponse:
    session = _current_session(request)
    if session is None:
        return GitHubSessionResponse(
            authenticated=False,
            app_configured=GitHubAppClient().configured,
            oauth_configured=GitHubAppClient().oauth_configured,
        )

    try:
        principal = await get_current_principal(request, db)
    except HTTPException:
        return GitHubSessionResponse(
            authenticated=False,
            app_configured=GitHubAppClient().configured,
            oauth_configured=GitHubAppClient().oauth_configured,
        )

    result = await db.execute(
        select(GitHubInstallation)
        .where(
            GitHubInstallation.tenant_id == principal.tenant_id,
            GitHubInstallation.deleted_at.is_(None),
        )
        .order_by(GitHubInstallation.created_at.asc())
    )
    installations = result.scalars().all()
    counts: Dict[str, int] = {}
    if installations:
        count_result = await db.execute(
            select(
                GitHubInstallationRepository.installation_id,
                func.count(GitHubInstallationRepository.id),
            )
            .where(
                GitHubInstallationRepository.installation_id.in_(
                    [installation.id for installation in installations]
                )
            )
            .group_by(GitHubInstallationRepository.installation_id)
        )
        counts = {str(installation_id): count for installation_id, count in count_result.all()}

    return GitHubSessionResponse(
        authenticated=True,
        user=GitHubUserSchema(
            id=int(principal.github_user_id or 0),
            login=principal.login,
            avatar_url=principal.avatar_url,
            html_url=principal.html_url,
        ),
        installations=[
            GitHubInstallationSchema(
                installation_id=installation.installation_id,
                account_login=installation.account_login,
                account_type=installation.account_type,
                repository_selection=installation.repository_selection,
                read_only=installation.read_only,
                suspended=installation.suspended,
                repositories_count=counts.get(str(installation.id), 0),
            )
            for installation in installations
        ],
        app_configured=GitHubAppClient().configured,
        oauth_configured=GitHubAppClient().oauth_configured,
    )


@router.get("/oauth/start")
async def start_github_oauth(next: str = Query("/", alias="next")) -> RedirectResponse:
    client = GitHubAppClient()
    if not client.oauth_configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="GitHub OAuth client credentials are not configured.",
        )
    nonce = secrets.token_urlsafe(24)
    state = sign_payload(
        {"kind": "oauth", "next": _safe_next(next), "nonce": nonce},
        _require_secret(),
        ttl_seconds=600,
    )
    query = urlencode(
        {
            "client_id": settings.GITHUB_APP_CLIENT_ID,
            "redirect_uri": _oauth_redirect_uri(),
            "state": state,
            "allow_signup": "true",
        }
    )
    response = RedirectResponse(f"https://github.com/login/oauth/authorize?{query}")
    response.set_cookie(
        key=OAUTH_NONCE_COOKIE,
        value=nonce,
        max_age=600,
        httponly=True,
        samesite="lax",
        secure=settings.ENVIRONMENT not in {"development", "test"},
        path=OAUTH_COOKIE_PATH,
    )
    return response


@router.get("/oauth/callback")
async def github_oauth_callback(
    request: Request,
    code: Optional[str] = None,
    state: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
) -> RedirectResponse:
    if not code or not state:
        return _redirect_to_frontend({"github": "error", "reason": "missing_code"})
    try:
        payload = unsign_payload(state, _require_secret())
        if payload.get("kind") != "oauth":
            raise SignedPayloadError("Unexpected state kind.")
        nonce_cookie = request.cookies.get(OAUTH_NONCE_COOKIE)
        expected_nonce = str(payload.get("nonce") or "")
        if (
            not nonce_cookie
            or not expected_nonce
            or not hmac.compare_digest(expected_nonce, nonce_cookie)
        ):
            raise SignedPayloadError("State is not bound to this browser.")
    except SignedPayloadError:
        return _redirect_to_frontend({"github": "error", "reason": "invalid_state"})

    client = GitHubAppClient()
    try:
        token = await client.exchange_code(code, redirect_uri=_oauth_redirect_uri())
        user = await client.get_user(token)
    except GitHubAppError as exc:
        logger.warning("GitHub OAuth callback failed: %s", exc)
        return _redirect_to_frontend({"github": "error", "reason": "oauth_failed"})

    login = user.get("login")
    if not login:
        return _redirect_to_frontend({"github": "error", "reason": "missing_user"})

    try:
        account_user, tenant, _membership = await provision_personal_workspace(db, user)
        await db.commit()
        await record_audit(
            db,
            action="tenant.provisioned",
            resource_type="tenant",
            resource_id=str(tenant.id),
            tenant_id=tenant.id,
            user_id=account_user.id,
            metadata={"login": account_user.login},
        )
    except Exception as exc:  # noqa: BLE001 - surface provisioning failures as OAuth errors
        await db.rollback()
        logger.warning("Unable to provision GitHub workspace: %s", exc)
        return _redirect_to_frontend({"github": "error", "reason": "workspace_failed"})

    response = _redirect_to_frontend({"github": "connected"}, _safe_next(payload.get("next")))
    response.delete_cookie(OAUTH_NONCE_COOKIE, path=OAUTH_COOKIE_PATH)
    _set_session_cookie(
        response,
        {
            "login": account_user.login,
            "user_id": str(account_user.id),
            "tenant_id": str(tenant.id),
            "github_user_id": account_user.github_user_id,
            "avatar_url": account_user.avatar_url,
            "html_url": account_user.html_url,
        },
    )
    return response


@router.post("/logout")
async def github_logout() -> RedirectResponse:
    response = _redirect_to_frontend({"github": "signed_out"}, status_code=303)
    response.delete_cookie(SESSION_COOKIE_NAME, path="/")
    return response


@router.get("/install/start")
async def start_github_install(
    request: Request,
    next: str = Query("/", alias="next"),
    db: AsyncSession = Depends(get_db),
) -> RedirectResponse:
    principal = await get_current_principal(request, db)
    if not settings.GITHUB_APP_SLUG:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="GITHUB_APP_SLUG is not configured.",
        )
    state = sign_payload(
        {
            "kind": "install",
            "login": principal.login,
            "user_id": str(principal.user_id),
            "tenant_id": str(principal.tenant_id),
            "next": _safe_next(next),
        },
        _require_secret(),
        ttl_seconds=900,
    )
    query = urlencode({"state": state})
    return RedirectResponse(
        f"https://github.com/apps/{settings.GITHUB_APP_SLUG}/installations/new?{query}"
    )


@router.get("/install/callback")
async def github_install_callback(
    request: Request,
    installation_id: Optional[int] = None,
    setup_action: Optional[str] = None,
    state: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
) -> RedirectResponse:
    session = _require_session(request)
    try:
        payload = unsign_payload(state, _require_secret())
        if payload.get("kind") != "install":
            raise SignedPayloadError("Unexpected state kind.")
        if payload.get("login") != session["login"]:
            raise SignedPayloadError("State does not belong to this session.")
        if str(payload.get("user_id") or "") != str(session.get("user_id") or ""):
            raise SignedPayloadError("State does not belong to this user.")
    except SignedPayloadError:
        return _redirect_to_frontend({"github": "error", "reason": "invalid_state"})

    if installation_id is None:
        return _redirect_to_frontend({"github": "error", "reason": "missing_installation"})

    principal = await get_current_principal(request, db)
    tenant_id = principal.tenant_id
    existing_installation = (
        await db.execute(
            select(GitHubInstallation).where(GitHubInstallation.installation_id == installation_id)
        )
    ).scalar_one_or_none()
    if (
        existing_installation is not None
        and existing_installation.tenant_id is not None
        and existing_installation.tenant_id != tenant_id
    ):
        return _redirect_to_frontend(
            {"github": "error", "reason": "installation_owned_by_another_workspace"}
        )

    client = GitHubAppClient()
    try:
        installation_payload = await client.get_installation(installation_id)
    except GitHubAppError as exc:
        logger.warning("Unable to fetch GitHub installation: %s", exc)
        return _redirect_to_frontend({"github": "error", "reason": "installation_failed"})

    account = installation_payload.get("account") or {}
    if account.get("type") == "User" and (
        str(account.get("login") or "").lower() != principal.login.lower()
    ):
        return _redirect_to_frontend(
            {"github": "error", "reason": "installation_owned_by_another_workspace"}
        )

    try:
        installation = await upsert_installation(
            db,
            installation_payload,
            installed_by_login=principal.login,
            tenant_id=tenant_id,
        )
    except ValueError:
        await db.rollback()
        return _redirect_to_frontend(
            {"github": "error", "reason": "installation_owned_by_another_workspace"}
        )
    if installation.account_type == "Organization" and installation_payload.get("account"):
        try:
            await upsert_organization(db, tenant_id, installation_payload["account"])
        except ValueError:
            return _redirect_to_frontend(
                {"github": "error", "reason": "organization_owned_by_another_workspace"}
            )
    if not installation.read_only:
        await db.commit()
        return _redirect_to_frontend(
            {"github": "error", "reason": "write_permissions_not_supported"}
        )

    try:
        links = await sync_installation_repositories(db, installation, client=client)
    except GitHubAppError as exc:
        logger.warning("Unable to list installation repositories: %s", exc)
        links = []

    await db.commit()

    await record_audit(
        db,
        action="github.installation.connected",
        resource_type="github_installation",
        resource_id=str(installation.installation_id),
        tenant_id=tenant_id,
        user_id=principal.user_id,
        metadata={
            "account_login": installation.account_login,
            "repository_selection": installation.repository_selection,
            "read_only": installation.read_only,
        },
    )

    for link in links:
        if link.repository_id:
            await _queue_sync(db, installation, link)

    action = "installed" if setup_action != "update" else "updated"
    return _redirect_to_frontend({"github": action})


@router.get(
    "/installations/{installation_id}/repositories",
    response_model=List[GitHubInstallationRepositorySchema],
)
async def list_installation_repositories(
    installation_id: int,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> List[GitHubInstallationRepositorySchema]:
    """Repositories the tenant may choose to index for one installation."""
    principal = await get_current_principal(request, db)
    installation = (
        await db.execute(
            select(GitHubInstallation).where(
                GitHubInstallation.installation_id == installation_id,
                GitHubInstallation.tenant_id == principal.tenant_id,
                GitHubInstallation.deleted_at.is_(None),
            )
        )
    ).scalar_one_or_none()
    if installation is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Installation {installation_id} not found.",
        )

    rows = (
        await db.execute(
            select(GitHubInstallationRepository, Repository)
            .outerjoin(
                Repository,
                and_(
                    Repository.id == GitHubInstallationRepository.repository_id,
                    Repository.tenant_id == principal.tenant_id,
                ),
            )
            .where(GitHubInstallationRepository.installation_id == installation.id)
            .order_by(GitHubInstallationRepository.full_name.asc())
        )
    ).all()

    return [
        GitHubInstallationRepositorySchema(
            full_name=link.full_name,
            repository_id=repository.id if repository else None,
            status=(
                repository.status.value
                if repository is not None and hasattr(repository.status, "value")
                else (str(repository.status) if repository is not None else None)
            ),
            sync_status=link.sync_status,
            indexed_at=repository.indexed_at if repository else None,
            file_count=repository.file_count if repository else 0,
            symbol_count=repository.symbol_count if repository else 0,
        )
        for link, repository in rows
    ]


@router.get("/installations", response_model=List[GitHubInstallationSchema])
async def list_github_installations(
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> List[GitHubInstallationSchema]:
    principal = await get_current_principal(request, db)
    result = await db.execute(
        select(GitHubInstallation)
        .where(
            GitHubInstallation.tenant_id == principal.tenant_id,
            GitHubInstallation.deleted_at.is_(None),
        )
        .order_by(GitHubInstallation.created_at.asc())
    )
    return [
        GitHubInstallationSchema(
            installation_id=installation.installation_id,
            account_login=installation.account_login,
            account_type=installation.account_type,
            repository_selection=installation.repository_selection,
            read_only=installation.read_only,
            suspended=installation.suspended,
        )
        for installation in result.scalars().all()
    ]


async def _queue_sync(
    db: AsyncSession,
    installation: GitHubInstallation,
    link: GitHubInstallationRepository,
) -> None:
    if not installation.read_only or installation.tenant_id is None or not link.repository_id:
        return
    try:
        await create_indexing_job(
            db,
            repository_id=link.repository_id,
            tenant_id=installation.tenant_id,
            kind="sync",
            installation_id=installation.installation_id,
        )
    except Exception as exc:  # noqa: BLE001 - queue outage must not fail the webhook
        logger.warning(
            "Unable to queue sync for repository %s: %s",
            link.repository_id,
            exc,
        )


async def _handle_webhook_event(
    db: AsyncSession,
    event: str,
    payload: Dict[str, Any],
) -> None:
    if event == "installation":
        action = payload.get("action")
        installation_payload = payload.get("installation") or {}
        if not installation_payload:
            return
        if action == "deleted":
            await delete_installation(db, int(installation_payload["id"]))
            return

        installation = await upsert_installation(db, installation_payload)
        if action in {"created", "new_permissions_accepted"}:
            if installation.tenant_id is None:
                return
            repo_payloads = payload.get("repositories")
            if isinstance(repo_payloads, list):
                links = await sync_installation_repositories(
                    db, installation, repo_payloads=repo_payloads
                )
            else:
                client = GitHubAppClient()
                links = await sync_installation_repositories(db, installation, client=client)
            for link in links:
                await _queue_sync(db, installation, link)
        return

    if event == "installation_repositories":
        installation_payload = payload.get("installation") or {}
        if not installation_payload:
            return
        installation = await upsert_installation(db, installation_payload)
        for repo_payload in payload.get("repositories_added") or []:
            if installation.tenant_id is None:
                continue
            if not isinstance(repo_payload, dict):
                continue
            try:
                link = await upsert_installation_repository(db, installation, repo_payload)
            except ValueError as exc:
                logger.warning(
                    "Skipping repository %s for installation %s: %s",
                    repo_payload.get("full_name"),
                    installation.installation_id,
                    exc,
                )
                continue
            await _queue_sync(db, installation, link)
        for repo_payload in payload.get("repositories_removed") or []:
            if isinstance(repo_payload, dict) and repo_payload.get("full_name"):
                await remove_installation_repository(db, str(repo_payload["full_name"]))
        return

    if event in {"push", "pull_request"}:
        installation_payload = payload.get("installation") or {}
        repository_payload = payload.get("repository") or {}
        full_name = repository_payload.get("full_name")
        if not installation_payload or not full_name:
            return

        result = await db.execute(
            select(GitHubInstallationRepository, GitHubInstallation)
            .join(
                GitHubInstallation,
                GitHubInstallation.id == GitHubInstallationRepository.installation_id,
            )
            .where(
                GitHubInstallationRepository.full_name == str(full_name),
                GitHubInstallation.installation_id == int(installation_payload["id"]),
            )
        )
        row = result.one_or_none()
        if row is None:
            return
        link, installation = row
        if installation.tenant_id is None:
            return

        if event == "push":
            await _queue_sync(db, installation, link)
        elif link.repository_id:
            repository = await db.get(Repository, link.repository_id)
            if repository is not None and repository.tenant_id == installation.tenant_id:
                await update_pull_request_from_webhook(db, link.repository_id, payload)
        return


@router.post(
    "/webhook",
    response_model=GitHubWebhookResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def github_webhook(
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> GitHubWebhookResponse:
    if not settings.GITHUB_APP_WEBHOOK_SECRET:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="GITHUB_APP_WEBHOOK_SECRET is not configured.",
        )

    body = await request.body()
    signature = request.headers.get("x-hub-signature-256")
    if not verify_webhook_signature(body, signature, settings.GITHUB_APP_WEBHOOK_SECRET):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid GitHub webhook signature.",
        )

    event = request.headers.get("x-github-event") or "unknown"
    delivery_id = request.headers.get("x-github-delivery") or ""
    if not delivery_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Missing X-GitHub-Delivery header.",
        )

    try:
        payload = json.loads(body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid JSON payload.",
        ) from exc
    if not isinstance(payload, dict):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Webhook payload must be a JSON object.",
        )

    existing = await db.execute(
        select(GitHubWebhookDelivery).where(GitHubWebhookDelivery.delivery_id == delivery_id)
    )
    if existing.scalar_one_or_none() is not None:
        return GitHubWebhookResponse(status="duplicate", event=event, action=payload.get("action"))

    delivery = GitHubWebhookDelivery(
        delivery_id=delivery_id,
        event=event,
        action=payload.get("action"),
        status="processing",
    )
    db.add(delivery)
    await db.flush()

    try:
        await _handle_webhook_event(db, event, payload)
    except Exception as exc:  # noqa: BLE001 - persist failure and let GitHub retry
        logger.exception("GitHub webhook processing failed for %s", event)
        delivery.status = "failed"
        await db.commit()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Webhook processing failed: {exc}",
        ) from exc

    delivery.status = "processed"
    await db.commit()
    return GitHubWebhookResponse(status="accepted", event=event, action=payload.get("action"))
