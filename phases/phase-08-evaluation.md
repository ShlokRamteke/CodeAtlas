# Phase 8 — Evaluation & Production Hardening

## Goal

Measure whether CodeAtlas reliably improves pre-change understanding, validate investigation accuracy and groundedness, and harden the system for production use.

## Prerequisites

Phases 1–7 complete (Phase 7 grounding & decision-model value in place).

## Tasks

### PH8-01 — Golden Benchmark Repositories & Versioned Dataset
- [x] Add `golden-v1` manifest and two fixture repositories (`ledger_api` Python, `portal_web` TypeScript) with seeded commits/PRs/issues and 4 labeled change-investigation cases.
- [x] Add repeatable offline runner/CLI (`python -m app.evaluation.benchmark [--json]`, `make eval`) on isolated SQLite.

### PH8-02 — Affected-Component Recall Evaluation
- [x] Score blast-radius affected-component recall against labeled expected components; gate `>= 0.95`.
- [x] Add repeatability/gate tests in `backend/tests/test_evaluation_benchmark.py`.

### PH8-03 — Dependency & Impact Recall Evaluation
- [x] Score upstream-caller and downstream-dependency recall; gate `>= 0.95`.
- [x] Fix `IngestionEngine` to persist resolved repository paths on `CodeDependency` (external imports remain `EXTERNAL`), fixing blast-radius traversal on indexed repositories.
- [x] Add resolved-dependency regression test.

### PH8-04 — Historical Retrieval & Evidence Accuracy Evaluation
- [x] Query `HistoricalRetriever` per case and score recall/precision against labeled commit/PR/issue source IDs; gate recall `>= 0.90`.

### PH8-05 — Citation Accuracy & Groundedness Evaluation
- [x] Validate persisted claim citations after evidence-ID remapping; score verified citation rate and supported-fact groundedness; gate both `>= 0.95`.
- [x] Penalize hallucinated citations/misclassification in tests (`test_claim_scoring_penalizes_hallucinated_citations_and_misclassification`).

### PH8-06 — Investigation Completeness & Claim Accuracy Scoring
- [x] Score target resolution, governing-invariant and recommended-check coverage, and expected claim classification/citation/support matches; gates `>= 0.90`.

### PH8-07 — Token Usage, Model Costs & Latency Tracking
- [x] Capture per-case prompt/completion/total tokens, model calls, cost, and latency in benchmark report; gates `<= $0.05` and `<= 5000ms`.
- [x] Add tenant-scoped `GET /api/v1/investigations/{id}/usage` from `UsageRecord` plus tests in `backend/tests/test_usage.py`.

### PH8-08 — Observability (OpenTelemetry, Langfuse, Sentry)
- [x] Add opt-in `backend/app/core/observability.py`: sanitized structured spans/events, OTLP HTTP export, Langfuse OTLP endpoint with keys, optional Sentry capture; off by default.
- [x] Wire investigation spans/usage events, expose `/api/v1/health.observability`, document config, and add `backend/tests/test_observability.py`.

### PH8-09 — Security & Authorization Boundary Audit
- [x] Audit auth/tenancy/roles/session/OAuth/webhook/rate-limit/cache/audit/secret boundaries; record findings/residual risks in `SECURITY_AUDIT.md`.
- [x] Add `backend/tests/test_security_boundaries.py` (401s, viewer denials, cross-tenant 404s, ingestion redaction, secret-free health).

### PH8-10 — Production Performance Tuning & Operational Playbooks
- [x] Document topology, SLOs, runbooks, and tuning notes in `OPERATIONS.md`; document benchmark metrics/limits in `EVALUATION.md`.
- [x] Add `make eval`; keep indexing enrichment off by default; verify benchmark SLOs and full backend suite.

## Acceptance Criteria & Definition of Done

- [x] The benchmark is repeatable, investigation quality is measurable, and model usage is tracked.
- [x] Groundedness score meets target (>95% verified citations).
- [ ] Token usage stays within budget (<$0.05 per standard investigation) — offline gate passes (`$0.00279`); live run using default tracker rates estimated `$0.134637` for a free model (actual provider charge `$0`) and produced 10.5k–13.7k tokens/case. Needs model-specific pricing plus token/prompt tuning.
- [ ] Latency meets SLO (<5s for standard investigation retrieval and synthesis) — offline gate passes (~`22ms`); live free-model run measured `95–157s`, failing SLO. Needs faster provider/model or prompt/token optimization.
- [x] All security checks and permission boundaries pass — automated boundaries, local adversarial checks, dependency scans and fixes pass; external deployed-environment pen test remains a separate follow-up.
- [x] Core workflow is stable and hardened for real use — 340+ tests, build/typecheck green, Next.js security update verified.

## Verification & Notes

- Golden benchmark `golden-v1` (`backend/app/evaluation/benchmark.py`) runs 4 cases over 2 golden repositories on isolated SQLite: affected component recall `1.0`, dependency recall `1.0`, historical recall/precision `1.0`, verified citation rate `1.0` (>= 0.95), groundedness `1.0`, claim accuracy `1.0`, completeness `1.0`, max cost `$0.00279` (< $0.05), max latency ~`22ms` (< 5000ms). Tests cover repeatability, gate failures, hallucinated citations, and resolved dependency storage.
- Evaluation exposed and fixed a real pipeline gap: `IngestionEngine` stored raw import specifiers in `CodeDependency`; it now resolves to concrete repository paths (external imports remain `EXTERNAL`), restoring blast-radius traversal/indexing parity.
- Per-investigation usage endpoint (`GET /api/v1/investigations/{id}/usage`) exposes tokens, calls, cost, and latency; `/api/v1/usage/summary` remains monthly tenant rollup.
- Observability is off by default; `backend/app/core/observability.py` emits sanitized structured events/spans and optionally exports to OTLP (`OTEL_EXPORTER_OTLP_ENDPOINT` or Langfuse OTLP with keys) and Sentry when optional SDKs are installed. `/api/v1/health` reports exporter configuration/SDK availability.
- Security audit and boundaries documented in `SECURITY_AUDIT.md` with tests in `backend/tests/test_security_boundaries.py`.
- Operations runbooks/SLOs in `OPERATIONS.md`; evaluation details/limitations in `EVALUATION.md`.
- Live-provider mode implemented (`--live`) and executed with OpenRouter `nvidia/nemotron-3.5-lightning:free` + Cloudflare `clef-flash`: quality/grounding/completeness all `1.0`, semantic grounding mode, verified citations `1.0`; cost/latency gates failed (see open acceptance items above). Details in `EVALUATION.md`.

## Follow-up Verification (2026-12-29)

- **Live-provider evaluation:** implemented `--live` in `backend/app/evaluation/benchmark.py` with live-specific claim integrity/grounding scoring and provider metadata; unit-tested with fake live providers; real run executed and results recorded in `EVALUATION.md`. Remaining: satisfy live cost/latency SLO with a faster/cheaper model or token reduction.
- **External observability export:** installed `backend[observability]`; added flush/shutdown APIs and real local HTTP collector integration tests in `backend/tests/test_observability_export.py` — OTLP `/v1/traces` export, Langfuse OTLP endpoint + Basic auth header, and Sentry envelope export all verified end-to-end; fixed Sentry SDK v3 option compatibility found by the test. Remaining: production vendor endpoint credentials not tested.
- **Local penetration & dependency hardening:** added `PEN_TEST.md`; fixed missing API security headers, hardened OAuth `next` and GitHub slug parsing; fixed `certifi` CVE (`pip-audit` 0); upgraded Next.js to `15.5.31` and frontend transitive deps/overrides (`bun audit` 0) with typecheck/tests/build green; `bandit` 0 medium/high. Remaining: external deployed-environment penetration test and CI audit scheduling.
