# Production Operations Playbook

## Topology

`compose.yaml` / `podman-compose.yml` run:

- `postgres` (PostgreSQL 16 + pgvector, persistent volume)
- `redis` (ARQ queue, rate limits, response cache)
- `backend` (FastAPI, migrations on startup)
- `worker` (ARQ indexing jobs: clone → parse → history → complete)
- `frontend` (Next.js)
- `adminer` (local DB UI)

Health checks:

```bash
curl -s http://localhost:8000/api/v1/health | jq .
# includes status, database, provider_circuits, observability
curl -s http://localhost:3000
```

Key configuration groups live in `.env` (see `.env.example`):

- Database/Redis/session secrets (`DATABASE_URL`, `REDIS_URL`, `SESSION_SECRET`)
- GitHub App read-only OAuth/webhooks
- LLM provider keys, monthly token/cost budgets, per-million rates
- System One (`DECISION_MODEL_*`) with indexing flags off by default
- Rate limiting/cache/audit (`RATE_LIMIT_*`, `CACHE_*`, `AUDIT_LOG_ENABLED`)
- Observability (`OBSERVABILITY_ENABLED` and optional exporter settings)

Restart backend + worker after changing environment values. Migrations run at
backend startup; use `alembic upgrade head` in `backend/`.

## Service Level Objectives

- Standard investigation retrieval + reasoning + synthesis: **< 5 s**
- Standard investigation model cost: **<$0.05** at configured token rates
- Citation accuracy/groundedness: **> 95% verified citations**
- Benchmark gates are enforced by `python -m app.evaluation.benchmark` (from
  `backend/`, requires dev dependencies) or `make eval` from the repo root.

If a provider is slow/unavailable, circuit breakers open and deterministic
fallbacks keep investigations working; check `/api/v1/health` →
`provider_circuits` before blaming the reasoning layer.

## Runbooks

### Indexing job stuck or failed

1. Check `GET /api/v1/repositories/{id}/indexing-status` (stage, attempts,
   error).
2. Inspect worker logs: `podman compose logs --tail=200 worker`.
3. Confirm Redis reachable; queue outage returns `503` from `POST /reindex`.
4. Re-run `POST /api/v1/repositories/{id}/reindex`; active jobs dedupe.
5. If retries are exhausted, fix cause then reindex; `alembic current` confirms
   migrations are at head.

### Provider outage / quota exhaustion

1. `GET /api/v1/health` → `provider_circuits` shows state, last failure,
   cooldown remaining.
2. Quota (429) and auth (401/403) open circuits immediately; wait for cooldown
   or fix credentials, then the half-open probe restores calls after one
   success.
3. Investigations continue with deterministic evidence/risk and citation-only
   or heuristic fallbacks; no manual data repair needed.
4. For repeated quota failures, lower traffic or raise tenant budget
   (`LLM_*_BUDGET_*` / tenant monthly budget) and verify `/api/v1/usage/summary`.

### Budget exhausted (`429` on investigation run)

- Tenant monthly token or cost budget reached. Check
  `GET /api/v1/usage/summary` and owner/admin `GET /api/v1/audit/recent`.
- Raise budgets in tenant settings / env only after confirming usage.

### Redis down

- Rate limiter, response cache, and indexing queue degrade per design:
  limiter/cache fail open, reindex returns `503`.
- Restore Redis; cache invalidates naturally; workers reconnect.

### Database / migration failure

1. `podman compose ps` and backend logs.
2. Validate `DATABASE_URL`; run `alembic current` / `alembic upgrade head`.
3. For schema rollback, downgrade only with a tested backup:
   `pg_dump` before migrating in production; restore via `psql` if needed.
4. Never edit production schema manually outside Alembic.

### Secret rotation

Rotate `SESSION_SECRET`, GitHub App key/secret, provider keys, and Cloudflare
tokens through the deployment secret store; restart backend/worker; invalidating
`SESSION_SECRET` logs users out by design. Webhook secret rotation requires
updating GitHub App settings and `.env` together.

### Observability exporters

1. Install optional SDKs: `pip install -e ".[observability]"` in backend.
2. Set `OBSERVABILITY_ENABLED=true` plus either:
   - `OTEL_EXPORTER_OTLP_ENDPOINT=http://collector:4318` (OTLP HTTP traces), or
   - `LANGFUSE_PUBLIC_KEY` + `LANGFUSE_SECRET_KEY` (+ `LANGFUSE_HOST`) to send
     spans to Langfuse's OTLP endpoint, or
   - `SENTRY_DSN` for exception capture (`SENTRY_TRACES_SAMPLE_RATE` optional).
3. Verify `GET /api/v1/health` → `observability` shows configured targets and
   SDK availability. Events/spans are JSON logs on logger
   `codeatlas.observability` and never include raw prompts/source/secrets.
4. Flush on shutdown/tests via `flush_observability()` /
   `shutdown_observability()`; `reset_observability()` shuts down exporters.
5. Export smoke tests with real SDKs against local HTTP collectors live in
   `backend/tests/test_observability_export.py` (OTLP `/v1/traces`, Langfuse
   `/api/public/otel/v1/traces` with Basic auth, Sentry envelope). They skip
   when the optional extra is not installed:
   `pytest -q tests/test_observability_export.py`.
6. Disable by setting `OBSERVABILITY_ENABLED=false` (default).

### Evaluation regression

Run `make eval` after pipeline, dependency resolution, prompt, or grounding
changes. If a gate fails, inspect the case failures (`--json`) before shipping;
do not weaken thresholds without updating the dataset version and ADR.

For live provider validation run
`python -m app.evaluation.benchmark --live --json` from `backend/` with provider
credentials/budget set (or source the root `.env`). Current live run quality
passes but free-model latency/cost-estimate gates fail; treat those failures as
real SLO data and tune provider/model/token budget.

## Performance tuning notes

- Deterministic gather (AST, imports, blast radius, risk, tests, ownership,
  decomposition) runs before the LLM and is cached at the repository response
  layer where applicable.
- Dependency import paths are resolved to concrete repository paths at
  ingestion so blast-radius traversal does not rely on raw module specifiers.
- Keep `DECISION_MODEL_INDEXING_ENABLED=false` unless a classifier clears the
  PH7-05 benchmark gate; indexing remains 0ms/heuristic by default.
- Guard the SLO by tracking `GET /api/v1/investigations/{id}/usage` and
  `/api/v1/usage/summary`; profile slow runs from structured `investigation.run`
  / `investigation.usage` events before changing algorithms.
