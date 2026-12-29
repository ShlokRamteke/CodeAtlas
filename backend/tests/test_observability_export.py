from __future__ import annotations

import base64
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from app.core.config import settings
from app.core.observability import (
    capture_exception,
    flush_observability,
    reset_observability,
    trace_span,
)


class _CaptureHandler(BaseHTTPRequestHandler):
    def do_POST(self):  # noqa: N802 - stdlib handler API
        length = int(self.headers.get("content-length") or 0)
        body = self.rfile.read(length)
        self.server.requests.append(  # type: ignore[attr-defined]
            {
                "path": self.path,
                "headers": {k.lower(): v for k, v in self.headers.items()},
                "body": body,
            }
        )
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(b"{}")

    def log_message(self, format, *args):  # noqa: A002
        return


@pytest.fixture
def capture_server():
    server = ThreadingHTTPServer(("127.0.0.1", 0), _CaptureHandler)
    server.requests = []  # type: ignore[attr-defined]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield server
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)


def _clear_export_settings(monkeypatch):
    monkeypatch.setattr(settings, "OBSERVABILITY_ENABLED", True)
    monkeypatch.setattr(settings, "OTEL_EXPORTER_OTLP_ENDPOINT", None)
    monkeypatch.setattr(settings, "SENTRY_DSN", None)
    monkeypatch.setattr(settings, "LANGFUSE_PUBLIC_KEY", None)
    monkeypatch.setattr(settings, "LANGFUSE_SECRET_KEY", None)


def test_otel_exports_span_to_http_collector(capture_server, monkeypatch):
    pytest.importorskip("opentelemetry.sdk")
    pytest.importorskip("opentelemetry.exporter.otlp.proto.http.trace_exporter")
    _clear_export_settings(monkeypatch)
    port = capture_server.server_address[1]
    monkeypatch.setattr(settings, "OTEL_EXPORTER_OTLP_ENDPOINT", f"http://127.0.0.1:{port}")
    reset_observability()
    try:
        with trace_span("export.integration", {"investigation_id": "inv-export"}):
            pass
        flush_observability(5000)
    finally:
        reset_observability()

    requests = [r for r in capture_server.requests if r["path"] == "/v1/traces"]
    assert requests, capture_server.requests
    assert requests[0]["body"]


def test_langfuse_configuration_exports_via_otlp_endpoint(capture_server, monkeypatch):
    pytest.importorskip("opentelemetry.sdk")
    pytest.importorskip("opentelemetry.exporter.otlp.proto.http.trace_exporter")
    _clear_export_settings(monkeypatch)
    port = capture_server.server_address[1]
    monkeypatch.setattr(settings, "LANGFUSE_PUBLIC_KEY", "pk-test")
    monkeypatch.setattr(settings, "LANGFUSE_SECRET_KEY", "sk-test")
    monkeypatch.setattr(settings, "LANGFUSE_HOST", f"http://127.0.0.1:{port}")
    reset_observability()
    try:
        with trace_span("export.langfuse", {"investigation_id": "inv-langfuse"}):
            pass
        flush_observability(5000)
    finally:
        reset_observability()

    requests = [r for r in capture_server.requests if r["path"] == "/api/public/otel/v1/traces"]
    assert requests, capture_server.requests
    auth = requests[0]["headers"].get("authorization", "")
    assert auth.startswith("Basic ")
    decoded = base64.b64decode(auth.split(" ", 1)[1]).decode()
    assert decoded == "pk-test:sk-test"


def test_sentry_exports_exception_to_http_dsn(capture_server, monkeypatch):
    pytest.importorskip("sentry_sdk")
    _clear_export_settings(monkeypatch)
    port = capture_server.server_address[1]
    monkeypatch.setattr(settings, "SENTRY_DSN", f"http://public@127.0.0.1:{port}/1")
    reset_observability()
    try:
        capture_exception(RuntimeError("sentry export smoke"), {"tenant_id": "t-test"})
        flush_observability(5000)
    finally:
        reset_observability()

    requests = [r for r in capture_server.requests if "/envelope" in r["path"]]
    assert requests, capture_server.requests
    assert requests[0]["body"]
