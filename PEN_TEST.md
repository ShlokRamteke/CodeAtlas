# Local Penetration & Hardening Check — Phase 8 Follow-up

Date: 2026-12-29

This is an authorized, local adversarial assessment of CodeAtlas's HTTP
boundary, auth/tenancy controls, OAuth/webhook entries, dependency surface,
and security headers. It is **not** a substitute for an external penetration
test of a deployed environment.

## Scope & Method

- Code-level boundary review of `backend/app/main.py`,
  `backend/app/core/{auth,session,rate_limit,audit,observability}.py`,
  `backend/app/api/v1/endpoints/`, and GitHub fetcher/linker boundaries.
- Automated adversarial tests via FastAPI ASGI test client (isolated DB):
  - unauthenticated access probes (`401`)
  - tampered session cookie (`401`)
  - viewer-role mutation and admin-audit probes (`403`)
  - cross-tenant repository / investigation / usage probes (`404`, no row writes)
  - OAuth `next` open-redirect/backslash/control-char probes
  - GitHub repo slug/URL injection probes
  - webhook missing/invalid signature (`401`/`503`), duplicate delivery idempotency
  - CORS disallowed origin check (no `Access-Control-Allow-Origin`)
  - secret redaction in engineering docs and audit metadata
  - rate-limit `429` and budget `429` paths
- Static/dependency scans:
  - `uvx bandit -q -r backend/app -f json`
  - `uvx pip-audit` against exported backend runtime requirements
  - `bun audit` for `frontend/` and `packages/contracts/`

## Findings & Fixes

1. **Missing API security headers** — backend responses lacked defensive headers.
   Added middleware in `backend/app/main.py`:
   `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
   `Referrer-Policy: strict-origin-when-cross-origin`,
   `Permissions-Policy: geolocation=(), microphone=(), camera=()`, and
   `Cache-Control: no-store` on `/api/`.
2. **OAuth redirect path hardening** — `_safe_next` now rejects raw/encoded
   backslashes and control characters in addition to protocol-relative URLs.
3. **GitHub slug parsing hardening** — `GitHubRepoFetcher.parse_repo_url`
   restricts accepted forms to `owner/repo`, `github.com/owner/repo`, or
   `https://github.com/owner/repo(.git)` and rejects query/fragment/userinfo/
   backslash/path-injection variants.
4. **Backend dependency CVE** — `certifi 2026.7.22` flagged by `pip-audit`
   (`PYSEC-2026-4320`, fix `>= 2026.10.18`). Updated `uv.lock` to
   `certifi 2026.11.20`; regenerated `uv.lock` also includes the declared
   `observability` extra. `pip-audit` now reports 0 vulnerabilities.
5. **Frontend dependency CVEs** — `bun audit` initially reported 33 Next.js
   advisories (including critical RCE/authorization issues in pinned `14.2.24`),
   `dompurify`, `es-toolkit`, `postcss`, `postcss-selector-parser`,
   `source-map-js`, and `katex` advisories.
   - Upgraded `next` `14.2.24 -> 15.5.31` (React 18 compatible)
   - Updated `mermaid 12.1.0 -> 12.4.1`, `autoprefixer`, `postcss`, `tailwind-merge`, `@types/react`
   - Added `overrides` for `es-toolkit ^1.54.0`, `postcss ^8.5.35`,
     `postcss-selector-parser ^6.1.6`, `source-map-js ^1.3.0`
   - `bun audit` now reports 0 vulnerabilities in `frontend/` and `packages/contracts/`
   - Verified: `bun run typecheck`, `bun run test` (24/24), `bun run build`

## Static Scan Summary

- `bandit`: 20 LOW findings (defensive `try/except/pass` blocks, test/assert
  style, and false-positive hardcoded-password hits on URLs/booleans);
  **0 MEDIUM, 0 HIGH**.
- `pip-audit`: **0 vulnerabilities** after `certifi` bump.
- `bun audit`: **0 vulnerabilities** after frontend upgrades/overrides.

## Residual Risks / Not Covered

- No external/network penetration test or third-party assessment was performed.
  Requires a deployed staging environment, explicit scope/authorization, and
  testing of TLS/ingress/CDN/GitHub/Cloudflare infrastructure.
- Next.js 15 upgrade was validated by typecheck, unit tests, and production
  build; live UI smoke was not re-run against a restarted frontend container.
- Rate limiting is app-level/Redis fail-open; put an edge/WAF limiter in front
  of production.
- Dependency upgrades should be monitored with scheduled `pip-audit`/`bun audit`
  in CI (not yet wired into the workflow).
