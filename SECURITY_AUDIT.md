# Phase 8 Security & Authorization Boundary Audit

Date: 2026-12-29

## Scope

Reviewed the FastAPI boundary (`backend/app/main.py`, `backend/app/api/v1/`),
authentication/session handling (`backend/app/core/auth.py`,
`backend/app/core/session.py`), tenancy and repository/investigation
authorization, GitHub App OAuth/webhook handling, rate limiting, audit logging,
secret redaction at ingestion/audit boundaries, and cache/usage isolation.

Automated checks live in:

- `backend/tests/test_security_boundaries.py`
- `backend/tests/test_tenant_isolation.py`
- `backend/tests/test_audit.py`
- `backend/tests/test_github_app.py`
- `backend/tests/test_rate_limit.py`
- `backend/tests/test_cache.py`

## Findings

| Area | Result | Evidence |
|---|---|---|
| Unauthenticated access | Pass | Sensitive repository, usage, audit, investigation preview, and GitHub installation routes return `401` without a valid signed session. Public `/health`, `/api/v1/health`, GitHub oauth/session helpers, and signature-verified webhook remain intentionally reachable. |
| Tenant isolation | Pass | Router-level `authorize_tenant_path` checks repository/investigation path IDs before handlers; cross-tenant reads/writes return `404` (no existence leak) and denied access is audit-logged. List queries filter by `tenant_id`. New per-investigation usage endpoint inherits the same guard. |
| Role enforcement | Pass | Viewers are read-only on repository creation, ingest, reindex, engineering docs ingest, history ingest, investigation create/run, and GitHub connect; `/audit/recent` requires owner/admin. Viewer usage summary remains readable. |
| Signed sessions & OAuth state | Pass | Session cookies/state use HMAC-SHA256 signed payloads with expiry; tampered/expired payloads are rejected. OAuth callback state is nonce-bound to an HttpOnly cookie; install state is bound to session login/user/tenant. |
| GitHub App permissions | Pass | Manifest and installation handling require read-only permissions; write-permission installations are flagged and refused sync. Webhook requires configured secret and valid `X-Hub-Signature-256`; deliveries are deduplicated. |
| Secret handling | Pass | Ingestion/docs redact secret patterns before persistence; audit metadata recursively scrubs secret/prompt/snippet keys and value patterns; public health endpoints do not expose configured secrets. |
| Cache & usage isolation | Pass | Redis cache keys include tenant and repository cache version; usage queries filter by tenant; budgets are enforced server-side. |
| Rate limiting | Pass | Fixed-window limit keyed by hashed session/IP returns `429` + `Retry-After`; fail-open on Redis outage is deliberate (availability over hard dependency). |
| Observability privacy | Pass | Opt-in structured spans/events sanitize attributes via `sanitize_metadata`; external exporters are disabled by default and Sentry PII is disabled. |
| Webhook / auth logs | Pass | Webhook payloads are not logged raw; failure handling persists delivery status. |

## Residual risks and operational notes

- Rate limiting, response cache, and provider circuit state fail open (or are
  process-local) so a Redis/provider outage degrades protection/visibility
  rather than availability. Put rate limiting at the edge for internet-facing
  production deployments.
- `SESSION_SECRET` and GitHub App credentials are environment-managed; rotate
  them via deployment secrets, not source control. Cookies set `Secure` outside
  `development`/`test`.
- Legacy rows with `tenant_id = NULL` are invisible to all tenants; claim only
  through the verified GitHub install/OAuth path.
- Audit logs intentionally exclude raw prompts/source; if support needs
  source-level debugging, collect it separately with explicit consent and
  retention limits.
- The golden evaluation fixture is offline; this audit covers repository
  boundaries and unit/integration tests, not a penetration test of the
  deployed network or GitHub/Cloudflare infrastructure.

## Follow-up Local Penetration & Dependency Hardening (2026-12-29)

See `PEN_TEST.md` for the full assessment. Summary:

- Added API security headers (`X-Content-Type-Options`, `X-Frame-Options`,
  `Referrer-Policy`, `Permissions-Policy`, `Cache-Control: no-store` on API).
- Hardened OAuth `next` path handling and GitHub slug parsing, with regression
  tests.
- `pip-audit`: fixed `certifi` (`PYSEC-2026-4320`) via `uv.lock` bump; 0 known
  Python runtime vulnerabilities remaining.
- `bun audit`: upgraded Next.js `14.2.24 -> 15.5.31` (React 18 compatible),
  updated Mermaid/dev dependencies, added overrides; 0 known frontend/contracts
  vulnerabilities; typecheck/tests/build pass.
- `bandit`: 0 medium/high findings (20 low false-positive/style findings).
- Residual: external/deployed penetration test and CI dependency-audit wiring
  remain pending; see `PEN_TEST.md`.
