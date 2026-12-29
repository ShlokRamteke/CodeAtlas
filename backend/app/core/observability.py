"""Opt-in production observability for CodeAtlas (Phase 8).

External exporters stay disabled by default. When ``OBSERVABILITY_ENABLED`` is
true, spans and sanitized JSON events are emitted through structured logging,
OpenTelemetry (OTLP HTTP, or Langfuse's OTLP ingestion endpoint when Langfuse
keys are set), and Sentry error capture when its SDK is installed.

All metadata passes through ``sanitize_metadata`` so prompts, source snippets,
cookies, and API keys are never exported.
"""

from __future__ import annotations

import base64
import importlib.util
import json
import logging
import threading
import time
import uuid
from contextlib import contextmanager
from typing import Any, Dict, Iterator, Optional

from app.core.audit import sanitize_metadata
from app.core.config import settings

logger = logging.getLogger("codeatlas.observability")

_initialized = False
_otel_tracer: Any = None
_otel_provider: Any = None
_sentry_sdk: Any = None
_init_lock = threading.Lock()


def _sdk_available(module_name: str) -> bool:
    try:
        return importlib.util.find_spec(module_name) is not None
    except (ImportError, ValueError):
        return False


def _langfuse_configured() -> bool:
    return bool(settings.LANGFUSE_PUBLIC_KEY and settings.LANGFUSE_SECRET_KEY)


def _otel_configured() -> bool:
    return bool(
        settings.OBSERVABILITY_ENABLED
        and (settings.OTEL_EXPORTER_OTLP_ENDPOINT or _langfuse_configured())
    )


def _sentry_configured() -> bool:
    return bool(settings.OBSERVABILITY_ENABLED and settings.SENTRY_DSN)


def _init_otel() -> Any:
    try:
        from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
        from opentelemetry.sdk.resources import Resource
        from opentelemetry.sdk.trace import TracerProvider
        from opentelemetry.sdk.trace.export import BatchSpanProcessor

        endpoint = settings.OTEL_EXPORTER_OTLP_ENDPOINT
        headers: Optional[Dict[str, str]] = None
        if not endpoint and _langfuse_configured():
            endpoint = f"{settings.LANGFUSE_HOST.rstrip('/')}/api/public/otel"
            token = base64.b64encode(
                f"{settings.LANGFUSE_PUBLIC_KEY}:{settings.LANGFUSE_SECRET_KEY}".encode()
            ).decode()
            headers = {"Authorization": f"Basic {token}"}
        assert endpoint
        trace_endpoint = (
            endpoint
            if endpoint.rstrip("/").endswith("/v1/traces")
            else f"{endpoint.rstrip('/')}/v1/traces"
        )
        exporter = OTLPSpanExporter(endpoint=trace_endpoint, headers=headers)
        provider = TracerProvider(
            resource=Resource.create({"service.name": settings.OTEL_SERVICE_NAME})
        )
        provider.add_span_processor(BatchSpanProcessor(exporter))
        global _otel_provider
        _otel_provider = provider
        return provider.get_tracer(settings.OTEL_SERVICE_NAME)
    except Exception as exc:  # noqa: BLE001 - observability must never break requests
        logger.warning("OpenTelemetry exporter unavailable: %s", exc)
        return None


def _init_sentry() -> Any:
    try:
        import sentry_sdk

        init_kwargs: Dict[str, Any] = {
            "dsn": settings.SENTRY_DSN,
            "environment": settings.ENVIRONMENT,
            "traces_sample_rate": settings.SENTRY_TRACES_SAMPLE_RATE,
        }
        try:
            from sentry_sdk.consts import DEFAULT_OPTIONS

            supports_pii_flag = "send_default_pii" in DEFAULT_OPTIONS
        except Exception:  # noqa: BLE001
            supports_pii_flag = True
        if supports_pii_flag:
            init_kwargs["send_default_pii"] = False
        else:
            init_kwargs["data_collection"] = {
                "gen_ai": {"inputs": False, "outputs": False},
            }
        sentry_sdk.init(**init_kwargs)
        return sentry_sdk
    except Exception as exc:  # noqa: BLE001
        logger.warning("Sentry SDK unavailable: %s", exc)
        return None


def _ensure_initialized() -> None:
    global _initialized, _otel_tracer, _otel_provider, _sentry_sdk
    if not settings.OBSERVABILITY_ENABLED or _initialized:
        return
    with _init_lock:
        if _initialized:
            return
        if _otel_configured():
            _otel_provider = None
            _otel_tracer = _init_otel()
        if _sentry_configured():
            _sentry_sdk = _init_sentry()
        _initialized = True


def flush_observability(timeout_millis: int = 5000) -> None:
    """Flush pending spans/events to external exporters (best effort)."""
    if _otel_provider is not None:
        try:
            _otel_provider.force_flush(timeout_millis)
        except Exception:  # noqa: BLE001
            pass
    if _sentry_sdk is not None:
        try:
            _sentry_sdk.flush(timeout=timeout_millis / 1000.0)
        except Exception:  # noqa: BLE001
            pass


def shutdown_observability() -> None:
    """Flush and stop exporter background threads (shutdown/tests)."""
    global _otel_provider
    flush_observability()
    if _otel_provider is not None:
        try:
            _otel_provider.shutdown()
        except Exception:  # noqa: BLE001
            pass
        _otel_provider = None


def reset_observability() -> None:
    """Reset cached exporters (tests and configuration reloads)."""
    global _initialized, _otel_tracer, _sentry_sdk
    shutdown_observability()
    _initialized = False
    _otel_tracer = None
    _sentry_sdk = None


def get_observability_status() -> Dict[str, Any]:
    """Report configured exporters and optional SDK availability without side effects."""
    return {
        "enabled": bool(settings.OBSERVABILITY_ENABLED),
        "otel": {
            "configured": _otel_configured(),
            "sdk_available": _sdk_available("opentelemetry.sdk"),
        },
        "sentry": {
            "configured": _sentry_configured(),
            "sdk_available": _sdk_available("sentry_sdk"),
        },
        "langfuse": {
            "configured": bool(settings.OBSERVABILITY_ENABLED and _langfuse_configured()),
            "transport": "otel",
        },
    }


def _otel_value(value: Any) -> Any:
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    return json.dumps(value, sort_keys=True, default=str)[:1000]


def emit_event(
    name: str,
    attributes: Optional[Dict[str, Any]] = None,
    *,
    duration_ms: Optional[float] = None,
    trace_id: Optional[str] = None,
    status: str = "ok",
) -> None:
    """Emit one sanitized structured observability event."""
    if not settings.OBSERVABILITY_ENABLED:
        return
    clean_attrs = sanitize_metadata(attributes or {})
    payload: Dict[str, Any] = {
        "event": name,
        "status": status,
        "trace_id": trace_id or uuid.uuid4().hex,
        "timestamp": time.time(),
    }
    if duration_ms is not None:
        payload["duration_ms"] = round(duration_ms, 2)
    payload.update(clean_attrs)
    try:
        logger.info(json.dumps(payload, sort_keys=True, default=str))
    except Exception:  # noqa: BLE001
        return


def capture_exception(exc: BaseException, context: Optional[Dict[str, Any]] = None) -> None:
    """Record an exception in structured logs and optional Sentry."""
    if not settings.OBSERVABILITY_ENABLED:
        return
    _ensure_initialized()
    attributes = {"error_type": type(exc).__name__, "error": str(exc)[:500]}
    attributes.update(context or {})
    emit_event("exception", attributes, status="error")
    if _sentry_sdk is not None:
        try:
            _sentry_sdk.capture_exception(exc)
        except Exception:  # noqa: BLE001
            pass


@contextmanager
def trace_span(name: str, attributes: Optional[Dict[str, Any]] = None) -> Iterator[Dict[str, Any]]:
    """Trace a unit of work and emit one sanitized span event.

    Yields the mutable attribute dict so callers can enrich the span before exit.
    Disabled observability is a zero-cost pass-through.
    """
    attrs: Dict[str, Any] = dict(attributes or {})
    if not settings.OBSERVABILITY_ENABLED:
        yield attrs
        return

    _ensure_initialized()
    trace_id = uuid.uuid4().hex
    started = time.perf_counter()
    span: Any = None
    if _otel_tracer is not None:
        try:
            span = _otel_tracer.start_span(name)
            span.set_attribute("codeatlas.trace_id", trace_id)
        except Exception:  # noqa: BLE001
            span = None

    def _finish_span(error: Optional[BaseException]) -> None:
        if span is None:
            return
        try:
            clean_attrs = sanitize_metadata(attrs)
            for key, value in clean_attrs.items():
                span.set_attribute(f"codeatlas.{key}", _otel_value(value))
            if error is not None:
                span.record_exception(error)
            duration_ms = (time.perf_counter() - started) * 1000.0
            span.set_attribute("codeatlas.duration_ms", duration_ms)
        except Exception:  # noqa: BLE001
            pass
        finally:
            try:
                span.end()
            except Exception:  # noqa: BLE001
                pass

    try:
        yield attrs
    except Exception as exc:
        duration_ms = (time.perf_counter() - started) * 1000.0
        _finish_span(exc)
        emit_event(
            name,
            {**attrs, "error_type": type(exc).__name__},
            duration_ms=duration_ms,
            trace_id=trace_id,
            status="error",
        )
        capture_exception(exc, {"span": name, "trace_id": trace_id})
        raise
    else:
        duration_ms = (time.perf_counter() - started) * 1000.0
        _finish_span(None)
        emit_event(name, attrs, duration_ms=duration_ms, trace_id=trace_id)
