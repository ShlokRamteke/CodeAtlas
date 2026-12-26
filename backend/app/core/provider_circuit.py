"""Shared provider circuit breakers for decision-model and LLM calls.

Tracks quota/auth/timeout/repeated failures per provider key, opens a bounded
cooldown window, permits one half-open probe after cooldown, and exposes
snapshots for health/metrics and degradation visibility.
"""

from __future__ import annotations

import logging
import threading
import time
from enum import Enum
from typing import Any, Callable, Dict, Optional

import httpx

from app.core.config import settings

logger = logging.getLogger(__name__)


class CircuitState(str, Enum):
    CLOSED = "closed"
    OPEN = "open"
    HALF_OPEN = "half_open"


class ProviderCircuitOpenError(RuntimeError):
    """Raised before any network call when the provider circuit is open."""

    def __init__(self, reason: str) -> None:
        self.reason = reason
        super().__init__(reason)


def _retry_after_seconds(response: Optional[httpx.Response]) -> Optional[float]:
    if response is None:
        return None
    raw = response.headers.get("retry-after")
    if not raw:
        return None
    try:
        value = float(raw)
    except ValueError:
        return None
    return max(0.0, value) if value > 0 else None


def classify_provider_failure(exc: BaseException) -> Dict[str, Any]:
    """Normalize provider errors into (kind, status_code, retry_after)."""
    status_code: Optional[int] = None
    retry_after: Optional[float] = None
    kind = "failure"

    if isinstance(exc, httpx.HTTPStatusError):
        response = exc.response
        status_code = response.status_code if response is not None else None
        retry_after = _retry_after_seconds(response)
        if status_code == 429:
            kind = "quota"
        elif status_code in (401, 403):
            kind = "auth"
        elif status_code in (408, 504):
            kind = "timeout"
        elif status_code is not None and status_code >= 500:
            kind = "server_error"
        else:
            kind = "http_error"
    elif isinstance(exc, httpx.TimeoutException):
        kind = "timeout"
    elif isinstance(exc, httpx.RequestError):
        kind = "network"
    elif isinstance(exc, ProviderCircuitOpenError):
        kind = "circuit_open"
    return {"kind": kind, "status_code": status_code, "retry_after": retry_after}


class ProviderCircuitBreaker:
    """Bounded provider cooldown state; one process-wide instance per provider key."""

    def __init__(
        self,
        name: str,
        *,
        failure_threshold: Optional[int] = None,
        cooldown_seconds: Optional[float] = None,
        quota_cooldown_seconds: Optional[float] = None,
        auth_cooldown_seconds: Optional[float] = None,
        clock: Optional[Callable[[], float]] = None,
    ) -> None:
        self.name = name
        self.failure_threshold = max(
            1,
            int(
                failure_threshold
                if failure_threshold is not None
                else settings.PROVIDER_CIRCUIT_FAILURE_THRESHOLD
            ),
        )
        self.cooldown_seconds = max(
            0.0,
            float(
                cooldown_seconds
                if cooldown_seconds is not None
                else settings.PROVIDER_CIRCUIT_COOLDOWN_SECONDS
            ),
        )
        self.quota_cooldown_seconds = max(
            0.0,
            float(
                quota_cooldown_seconds
                if quota_cooldown_seconds is not None
                else settings.PROVIDER_CIRCUIT_QUOTA_COOLDOWN_SECONDS
            ),
        )
        self.auth_cooldown_seconds = max(
            0.0,
            float(
                auth_cooldown_seconds
                if auth_cooldown_seconds is not None
                else settings.PROVIDER_CIRCUIT_AUTH_COOLDOWN_SECONDS
            ),
        )
        self._clock = clock or time.monotonic
        self._state = CircuitState.CLOSED
        self._failures = 0
        self._open_until = 0.0
        self._half_open_probe_in_flight = False
        self._last_failure_kind: Optional[str] = None
        self._last_status_code: Optional[int] = None
        self._last_error: Optional[str] = None
        self._last_failure_at: Optional[float] = None
        self._opened_at: Optional[float] = None
        self._last_cooldown_seconds = 0.0
        self._opened_count = 0
        self._rejected_requests = 0
        self._half_open_probes = 0
        self._successes = 0
        self._total_failures = 0

    @property
    def state(self) -> CircuitState:
        return self._state

    def denial_reason(self) -> Optional[str]:
        """Non-mutating-state peek used by clients before deciding to call ask()."""
        now = self._clock()
        if self._state == CircuitState.OPEN and now < self._open_until:
            self._rejected_requests += 1
            return f"circuit_open:{self._last_failure_kind or 'provider'}"
        if self._state == CircuitState.HALF_OPEN and self._half_open_probe_in_flight:
            self._rejected_requests += 1
            return "circuit_half_open"
        return None

    def acquire(self) -> Optional[str]:
        """Return denial reason when blocked, otherwise None to permit a call."""
        now = self._clock()
        if self._state == CircuitState.OPEN:
            if now < self._open_until:
                self._rejected_requests += 1
                return f"circuit_open:{self._last_failure_kind or 'provider'}"
            self._state = CircuitState.HALF_OPEN
            self._half_open_probe_in_flight = True
            self._half_open_probes += 1
            logger.info(
                "Provider circuit %s entering half-open probe after %.1fs cooldown",
                self.name,
                self._last_cooldown_seconds,
            )
            return None

        if self._state == CircuitState.HALF_OPEN:
            if self._half_open_probe_in_flight:
                self._rejected_requests += 1
                return "circuit_half_open"
            self._half_open_probe_in_flight = True
            self._half_open_probes += 1
            return None

        return None

    def record_success(self) -> None:
        self._successes += 1
        if self._state != CircuitState.CLOSED:
            logger.info(
                "Provider circuit %s recovered after %s failure",
                self.name,
                self._last_failure_kind or "unknown",
            )
        self._state = CircuitState.CLOSED
        self._failures = 0
        self._open_until = 0.0
        self._half_open_probe_in_flight = False

    def record_failure(
        self,
        *,
        kind: str = "failure",
        status_code: Optional[int] = None,
        retry_after: Optional[float] = None,
        error: Optional[str] = None,
    ) -> None:
        now = self._clock()
        self._failures += 1
        self._total_failures += 1
        self._last_failure_kind = kind
        self._last_status_code = status_code
        self._last_error = (error or kind)[:300]
        self._last_failure_at = now
        self._half_open_probe_in_flight = False

        immediate = status_code in (401, 403, 429) or kind in ("quota", "auth")
        if (
            self._state == CircuitState.HALF_OPEN
            or immediate
            or self._failures >= self.failure_threshold
        ):
            cooldown = self.cooldown_seconds
            if status_code == 429 or kind == "quota":
                cooldown = self.quota_cooldown_seconds
            elif status_code in (401, 403) or kind == "auth":
                cooldown = self.auth_cooldown_seconds
            if retry_after:
                cooldown = max(cooldown, min(float(retry_after), 3600.0))
            self._state = CircuitState.OPEN
            self._open_until = now + cooldown
            self._opened_at = now
            self._last_cooldown_seconds = cooldown
            self._opened_count += 1
            logger.warning(
                "Provider circuit %s OPEN (%s status=%s failures=%d/%d) for %.1fs",
                self.name,
                kind,
                status_code,
                self._failures,
                self.failure_threshold,
                cooldown,
            )
        else:
            logger.info(
                "Provider %s failure recorded (%s status=%s, %d/%d before cooldown)",
                self.name,
                kind,
                status_code,
                self._failures,
                self.failure_threshold,
            )

    def snapshot(self) -> Dict[str, Any]:
        now = self._clock()
        return {
            "name": self.name,
            "state": self._state.value,
            "failures": self._failures,
            "failure_threshold": self.failure_threshold,
            "opened_count": self._opened_count,
            "rejected_requests": self._rejected_requests,
            "half_open_probes": self._half_open_probes,
            "successes": self._successes,
            "total_failures": self._total_failures,
            "last_failure_kind": self._last_failure_kind,
            "last_status_code": self._last_status_code,
            "last_error": self._last_error,
            "last_cooldown_seconds": round(self._last_cooldown_seconds, 3),
            "cooldown_remaining_seconds": round(max(0.0, self._open_until - now), 2),
            "opened_at": self._opened_at,
            "open_until": self._open_until,
            "last_failure_at": self._last_failure_at,
        }


_CIRCUITS: Dict[str, ProviderCircuitBreaker] = {}
_CIRCUITS_LOCK = threading.Lock()


def get_provider_circuit(key: str) -> ProviderCircuitBreaker:
    with _CIRCUITS_LOCK:
        breaker = _CIRCUITS.get(key)
        if breaker is None:
            breaker = ProviderCircuitBreaker(key)
            _CIRCUITS[key] = breaker
        return breaker


def reset_provider_circuits() -> None:
    """Clear in-process circuit state (test hook / operational reset)."""
    with _CIRCUITS_LOCK:
        _CIRCUITS.clear()


def get_provider_circuit_snapshots() -> Dict[str, Dict[str, Any]]:
    with _CIRCUITS_LOCK:
        circuits = dict(_CIRCUITS)
    return {key: breaker.snapshot() for key, breaker in circuits.items()}
