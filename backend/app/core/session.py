from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
from typing import Any, Dict, Optional

SESSION_COOKIE_NAME = "codeatlas_session"
DEFAULT_SESSION_TTL_SECONDS = 7 * 24 * 60 * 60
DEFAULT_STATE_TTL_SECONDS = 10 * 60


class SignedPayloadError(ValueError):
    """Raised when a signed cookie/state value is malformed, tampered, or expired."""


def _b64encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _b64decode(value: str) -> bytes:
    padding = "=" * (-len(value) % 4)
    return base64.urlsafe_b64decode(value + padding)


def sign_payload(
    payload: Dict[str, Any],
    secret: str,
    ttl_seconds: int = DEFAULT_STATE_TTL_SECONDS,
) -> str:
    """Sign a small JSON payload with HMAC-SHA256 and attach an expiry."""
    body = dict(payload)
    body["exp"] = int(time.time()) + ttl_seconds
    encoded = _b64encode(json.dumps(body, separators=(",", ":"), sort_keys=True).encode("utf-8"))
    signature = hmac.new(secret.encode("utf-8"), encoded.encode("ascii"), hashlib.sha256)
    return f"{encoded}.{signature.hexdigest()}"


def unsign_payload(
    token: Optional[str],
    secret: Optional[str],
) -> Dict[str, Any]:
    """Verify and decode a signed payload. Raises SignedPayloadError on any failure."""
    if not token or not secret:
        raise SignedPayloadError("Missing signed payload or signing secret.")
    try:
        encoded, signature = token.split(".", 1)
    except ValueError as exc:
        raise SignedPayloadError("Malformed signed payload.") from exc

    expected = hmac.new(secret.encode("utf-8"), encoded.encode("ascii"), hashlib.sha256)
    if not hmac.compare_digest(expected.hexdigest(), signature):
        raise SignedPayloadError("Invalid signature.")

    try:
        payload = json.loads(_b64decode(encoded).decode("utf-8"))
    except Exception as exc:  # noqa: BLE001 - normalize decode failures
        raise SignedPayloadError("Malformed signed payload.") from exc

    if not isinstance(payload, dict):
        raise SignedPayloadError("Signed payload must be an object.")
    if int(payload.get("exp", 0)) < int(time.time()):
        raise SignedPayloadError("Signed payload expired.")
    return payload
