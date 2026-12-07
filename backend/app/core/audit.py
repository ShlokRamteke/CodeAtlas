from __future__ import annotations

import logging
import re
import uuid
from typing import Any, Dict, Optional

from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.audit import AuditLog

logger = logging.getLogger(__name__)

SENSITIVE_KEYS = {
    "token",
    "access_token",
    "refresh_token",
    "api_token",
    "api_key",
    "apikey",
    "authorization",
    "cookie",
    "password",
    "passwd",
    "private_key",
    "prompt",
    "content",
    "snippet",
    "source_code",
}
SENSITIVE_KEY_PARTS = (
    "secret",
    "password",
    "passwd",
    "authorization",
    "cookie",
    "private_key",
    "client_secret",
)


def _is_sensitive_key(key: str) -> bool:
    lower = key.lower()
    if lower in SENSITIVE_KEYS:
        return True
    if lower.endswith(("_token", "_secret", "_password")):
        return True
    return any(part in lower for part in SENSITIVE_KEY_PARTS)


SENSITIVE_VALUE_PATTERNS = (
    re.compile(r"(?i)(api[_-]?key|secret|token|password|authorization)\s*[:=]\s*\S+"),
    re.compile(r"sk-[A-Za-z0-9_-]{12,}"),
    re.compile(r"gh[pousr]_[A-Za-z0-9]{20,}"),
)


def _clean_string(value: str) -> str:
    cleaned = value
    for pattern in SENSITIVE_VALUE_PATTERNS:
        cleaned = pattern.sub("[REDACTED]", cleaned)
    return cleaned[:500]


def sanitize_metadata(value: Any, depth: int = 0) -> Any:
    """Recursively strip secrets and raw source from audit metadata."""
    if depth > 5:
        return "[truncated]"
    if isinstance(value, dict):
        cleaned: Dict[str, Any] = {}
        for key, item in value.items():
            key_text = str(key)
            if _is_sensitive_key(key_text):
                cleaned[key_text] = "[REDACTED]"
            else:
                cleaned[key_text] = sanitize_metadata(item, depth + 1)
        return cleaned
    if isinstance(value, (list, tuple)):
        return [sanitize_metadata(item, depth + 1) for item in value[:50]]
    if isinstance(value, str):
        return _clean_string(value)
    if isinstance(value, (int, float, bool)) or value is None:
        return value
    return _clean_string(str(value))


async def record_audit(
    db: AsyncSession,
    action: str,
    resource_type: str,
    resource_id: Optional[str] = None,
    tenant_id: Optional[uuid.UUID] = None,
    user_id: Optional[uuid.UUID] = None,
    status: str = "success",
    metadata: Optional[Dict[str, Any]] = None,
    request: Optional[Request] = None,
    commit: bool = True,
) -> Optional[AuditLog]:
    """Append one audit record. Failures must never break the request."""
    if not settings.AUDIT_LOG_ENABLED:
        return None

    log = AuditLog(
        id=uuid.uuid4(),
        tenant_id=tenant_id,
        user_id=user_id,
        action=action[:100],
        resource_type=resource_type[:50],
        resource_id=str(resource_id)[:255] if resource_id is not None else None,
        status=status[:20],
        ip_address=request.client.host if request and request.client else None,
        user_agent=(request.headers.get("user-agent") or "")[:510] if request else None,
        extra_metadata=sanitize_metadata(metadata or {}),
    )
    db.add(log)
    if commit:
        try:
            await db.commit()
        except Exception as exc:  # noqa: BLE001 - audit must not break requests
            await db.rollback()
            logger.warning("Unable to write audit log: %s", exc)
            return None
    return log
