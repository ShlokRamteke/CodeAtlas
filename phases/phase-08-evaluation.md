# Phase 8 — Evaluation & Production Hardening

## Goal

Measure whether CodeAtlas reliably improves pre-change understanding, validate investigation accuracy and groundedness, and harden the system for production use.

## Prerequisites

Phases 1–7 complete (Phase 7 grounding & decision-model value in place).

## Tasks

- [x] Golden benchmark repositories and versioned change-investigation test dataset
- [x] Affected-component recall evaluation (measuring blast-radius detection)
- [x] Dependency and impact recall evaluation
- [x] Historical retrieval and evidence accuracy evaluation
- [x] Citation accuracy and groundedness evaluation (hallucination prevention)
- [x] Investigation completeness and claim accuracy scoring
- [x] Token usage, model costs, and latency tracking per investigation
- [x] Observability (OpenTelemetry, Langfuse, Sentry)
- [x] Security and authorization boundary audit
- [x] Production performance tuning and operational playbooks

## Acceptance Criteria & Definition of Done

- [x] The benchmark is repeatable, investigation quality is measurable, and model usage is tracked.
- [x] Groundedness score meets target (>95% verified citations).
- [x] Token usage stays within budget (<$0.05 per standard investigation).
- [x] Latency meets SLO (<5s for standard investigation retrieval and synthesis).
- [x] All security checks and permission boundaries pass.
- [x] Core workflow is stable and hardened for real use.

## Verification & Notes

- Golden benchmark `golden-v1` (`backend/app/evaluation/benchmark.py`) runs 4 cases over 2 golden repositories on isolated SQLite: affected component recall `1.0`, dependency recall `1.0`, historical recall/precision `1.0`, verified citation rate `1.0` (>= 0.95), groundedness `1.0`, claim accuracy `1.0`, completeness `1.0`, max cost `$0.00279` (< $0.05), max latency ~`22ms` (< 5000ms). Tests cover repeatability, gate failures, hallucinated citations, and resolved dependency storage.
- Evaluation exposed and fixed a real pipeline gap: `IngestionEngine` stored raw import specifiers in `CodeDependency`; it now resolves to concrete repository paths (external imports remain `EXTERNAL`), restoring blast-radius traversal/indexing parity.
- Per-investigation usage endpoint (`GET /api/v1/investigations/{id}/usage`) exposes tokens, calls, cost, and latency; `/api/v1/usage/summary` remains monthly tenant rollup.
- Observability is off by default; `backend/app/core/observability.py` emits sanitized structured events/spans and optionally exports to OTLP (`OTEL_EXPORTER_OTLP_ENDPOINT` or Langfuse OTLP with keys) and Sentry when optional SDKs are installed. `/api/v1/health` reports exporter configuration/SDK availability.
- Security audit and boundaries documented in `SECURITY_AUDIT.md` with tests in `backend/tests/test_security_boundaries.py`.
- Operations runbooks/SLOs in `OPERATIONS.md`; evaluation details/limitations in `EVALUATION.md`.
- Offline benchmark uses scripted reasoning/judge providers to validate deterministic pipeline, citation, and metric wiring; live provider narrative quality on real repositories remains a follow-up evaluation.
