from __future__ import annotations

from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field


class GitHubUserSchema(BaseModel):
    id: int
    login: str
    avatar_url: Optional[str] = None
    html_url: Optional[str] = None


class GitHubInstallationSchema(BaseModel):
    installation_id: int
    account_login: str
    account_type: str = "User"
    repository_selection: str = "selected"
    read_only: bool = True
    suspended: bool = False
    repositories_count: int = 0


class GitHubSessionResponse(BaseModel):
    authenticated: bool
    user: Optional[GitHubUserSchema] = None
    installations: List[GitHubInstallationSchema] = Field(default_factory=list)
    app_configured: bool = False
    oauth_configured: bool = False


class GitHubManifestResponse(BaseModel):
    manifest: Dict[str, Any]


class GitHubWebhookResponse(BaseModel):
    status: str
    event: Optional[str] = None
    action: Optional[str] = None
