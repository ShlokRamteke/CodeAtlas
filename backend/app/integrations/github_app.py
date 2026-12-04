from __future__ import annotations

import hashlib
import hmac
import logging
import time
from typing import Any, Dict, List, Optional

import httpx

from app.core.config import settings

logger = logging.getLogger(__name__)

GITHUB_API_BASE = "https://api.github.com"
GITHUB_OAUTH_TOKEN_URL = "https://github.com/login/oauth/access_token"
READ_ONLY_PERMISSION_VALUES = {"read", "none"}


class GitHubAppError(RuntimeError):
    """Raised when GitHub App configuration or API interaction fails."""


def is_read_only_permissions(permissions: Optional[Dict[str, Any]]) -> bool:
    """Return True only when every granted permission is read-only (or absent)."""
    if not permissions:
        return True
    return all(str(value).lower() in READ_ONLY_PERMISSION_VALUES for value in permissions.values())


def verify_webhook_signature(
    payload: bytes,
    signature: Optional[str],
    secret: Optional[str],
) -> bool:
    """Verify GitHub's X-Hub-Signature-256 header using HMAC-SHA256."""
    if not signature or not secret or not signature.startswith("sha256="):
        return False
    expected = hmac.new(secret.encode("utf-8"), payload, hashlib.sha256).hexdigest()
    provided = signature.split("=", 1)[1]
    return hmac.compare_digest(expected, provided)


class GitHubAppClient:
    """Minimal read-only GitHub App client: App JWT, installation tokens, OAuth."""

    def __init__(self) -> None:
        self.app_id = settings.GITHUB_APP_ID
        self.private_key = self._normalized_private_key(settings.GITHUB_APP_PRIVATE_KEY)
        self.client_id = settings.GITHUB_APP_CLIENT_ID
        self.client_secret = settings.GITHUB_APP_CLIENT_SECRET

    @staticmethod
    def _normalized_private_key(raw: Optional[str]) -> Optional[str]:
        if not raw:
            return None
        return raw.replace("\\n", "\n").strip()

    @property
    def configured(self) -> bool:
        return bool(self.app_id and self.private_key)

    @property
    def oauth_configured(self) -> bool:
        return bool(self.client_id and self.client_secret)

    def _require_app_config(self) -> None:
        if not self.configured:
            raise GitHubAppError("GitHub App credentials are not configured.")

    def generate_app_jwt(self) -> str:
        self._require_app_config()
        try:
            import jwt  # imported lazily so the API can boot without the optional dep
        except ImportError as exc:  # pragma: no cover - exercised only when dep missing
            raise GitHubAppError("PyJWT is required for GitHub App authentication.") from exc

        now = int(time.time())
        payload = {
            "iat": now - 60,
            "exp": now + 9 * 60,
            "iss": str(self.app_id),
        }
        try:
            return jwt.encode(payload, self.private_key, algorithm="RS256")
        except Exception as exc:  # noqa: BLE001 - normalize signing errors
            raise GitHubAppError("Unable to sign GitHub App JWT.") from exc

    async def _request_json(
        self,
        method: str,
        url: str,
        headers: Dict[str, str],
        json_body: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        async with httpx.AsyncClient(timeout=30.0, follow_redirects=True) as client:
            response = await client.request(method, url, headers=headers, json=json_body)
        if response.status_code >= 400:
            raise GitHubAppError(
                f"GitHub API {method} {url} failed with status {response.status_code}: "
                f"{response.text[:200]}"
            )
        try:
            data = response.json()
        except ValueError as exc:
            raise GitHubAppError("GitHub API returned a non-JSON response.") from exc
        if not isinstance(data, dict):
            raise GitHubAppError("GitHub API returned an unexpected payload.")
        return data

    def _app_headers(self) -> Dict[str, str]:
        token = self.generate_app_jwt()
        return {
            "Accept": "application/vnd.github+json",
            "Authorization": f"Bearer {token}",
            "User-Agent": "CodeAtlas",
            "X-GitHub-Api-Version": "2022-11-28",
        }

    async def get_installation(self, installation_id: int) -> Dict[str, Any]:
        return await self._request_json(
            "GET",
            f"{GITHUB_API_BASE}/app/installations/{installation_id}",
            self._app_headers(),
        )

    async def create_installation_token(self, installation_id: int) -> str:
        data = await self._request_json(
            "POST",
            f"{GITHUB_API_BASE}/app/installations/{installation_id}/access_tokens",
            self._app_headers(),
        )
        token = data.get("token")
        if not token:
            raise GitHubAppError("GitHub did not return an installation access token.")
        return str(token)

    async def list_installation_repositories(
        self,
        installation_id: int,
        max_pages: int = 10,
    ) -> List[Dict[str, Any]]:
        token = await self.create_installation_token(installation_id)
        headers = {
            "Accept": "application/vnd.github+json",
            "Authorization": f"Bearer {token}",
            "User-Agent": "CodeAtlas",
            "X-GitHub-Api-Version": "2022-11-28",
        }
        repositories: List[Dict[str, Any]] = []
        page = 1
        while page <= max_pages:
            data = await self._request_json(
                "GET",
                f"{GITHUB_API_BASE}/installation/repositories?per_page=100&page={page}",
                headers,
            )
            batch = data.get("repositories") or []
            if not isinstance(batch, list):
                break
            repositories.extend(item for item in batch if isinstance(item, dict))
            if len(batch) < 100:
                break
            page += 1
        return repositories

    async def exchange_code(self, code: str, redirect_uri: Optional[str] = None) -> str:
        if not self.oauth_configured:
            raise GitHubAppError("GitHub OAuth client credentials are not configured.")
        payload = {
            "client_id": self.client_id,
            "client_secret": self.client_secret,
            "code": code,
        }
        if redirect_uri:
            payload["redirect_uri"] = redirect_uri
        headers = {"Accept": "application/json", "User-Agent": "CodeAtlas"}
        async with httpx.AsyncClient(timeout=30.0, follow_redirects=True) as client:
            response = await client.post(GITHUB_OAUTH_TOKEN_URL, data=payload, headers=headers)
        if response.status_code >= 400:
            raise GitHubAppError(
                f"GitHub OAuth exchange failed with status {response.status_code}."
            )
        try:
            data = response.json()
        except ValueError as exc:
            raise GitHubAppError("GitHub OAuth returned a non-JSON response.") from exc
        if not isinstance(data, dict) or not data.get("access_token"):
            raise GitHubAppError("GitHub OAuth did not return an access token.")
        return str(data["access_token"])

    async def get_user(self, token: str) -> Dict[str, Any]:
        return await self._request_json(
            "GET",
            f"{GITHUB_API_BASE}/user",
            {
                "Accept": "application/vnd.github+json",
                "Authorization": f"Bearer {token}",
                "User-Agent": "CodeAtlas",
            },
        )

    async def list_user_installations(self, token: str) -> List[Dict[str, Any]]:
        headers = {
            "Accept": "application/vnd.github+json",
            "Authorization": f"Bearer {token}",
            "User-Agent": "CodeAtlas",
        }
        data = await self._request_json(
            "GET",
            f"{GITHUB_API_BASE}/user/installations?per_page=100",
            headers,
        )
        installations = data.get("installations") or []
        return [item for item in installations if isinstance(item, dict)]
