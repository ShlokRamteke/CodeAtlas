# CodeAtlas — Roadmap

## Product Goal

Build an AI-powered SaaS that investigates a **proposed software change** by
connecting current code, relationships, history, and engineering evidence.

The primary deliverable is a grounded **Pre-Change Investigation Brief**.

## End-to-End MVP

```text
GitHub
→ deterministic code/history/doc analysis
→ Project Knowledge
→ canonical ProjectContext + Project Graph (PostgreSQL)
→ scoped retrieval
→ bounded investigation engine
→ evidence verification
→ Pre-Change Investigation Brief
→ SaaS UI
→ grounding & evidence-selection hardening
→ evaluation & production hardening
→ MCP access
```

## Guiding Principles

1. Development is phase-based, not deadline-based.
2. Build vertical slices; do not start a dependent phase before prerequisites are satisfied.
3. Index deterministically where possible; use AI for synthesis and reasoning.
4. Keep the agent workflow bounded (typically 1–3 model calls per investigation).
5. Ground every non-trivial claim in verified evidence.
6. Support both human understanding and agent reasoning through scoped views of one canonical `ProjectContext`.
7. Treat the proposed change as the investigation task boundary; do not build generic codebase chat.
8. Do not build future-phase functionality early.

---

## Phase 1 — Foundation (Completed)

### Goal
Create the application skeleton, database baseline, contracts, and development workflow.

### Done when
- [x] frontend runs
- [x] backend runs
- [x] database migrations work
- [x] shared contracts exist
- [x] CI works

---

## Phase 2 — Repository Understanding (Completed)

### Goal
Build the deterministic **Current System Context**: a reliable structured representation of what the repository is and how its code is connected today.

### Core Work Completed
- [x] GitHub connection and repository ingestion
- [x] Tree-sitter AST parsing (TypeScript/JavaScript, Python)
- [x] Symbol extraction and source locations
- [x] File-level imports and exports
- [x] Call and reference relationships
- [x] Manifest-aware dependency resolution
- [x] Test and API mapping
- [x] Context Builder producing canonical `ProjectContext`
- [x] Storage in PostgreSQL relationship models

---

## Phase 3 — Historical + Engineering Context (Completed)

### Goal
Enrich the canonical `ProjectContext` with evidence explaining how the current system evolved and what engineering context surrounds it.

Core question:

> **How did this software/component get here?**

### Structured Tasks
- **PH3-01 — Git History Indexing** *(Completed)*: Commits, file histories, diff stats, author identities, introducing commit origin detection, and interactive evolution viewer.
- **PH3-02 — Commit → PR → Issue Linking** *(Completed)*: Deterministic regex reference extraction (`Fixes #123`, `Merge pull request #45`), bidirectional linking models, `HistoricalLinker` provenance traces (`Code -> Commit -> PR -> Issue`), and UI chips.
- **PH3-03 — Historical Retrieval** *(Completed)*: Deterministic multi-attribute historical search (commits, PRs, issues, symbol timeline) and ranked `HistoricalEvidenceRecord` synthesis without LLMs.
- **PH3-04 — Engineering Context** *(Completed)*: Deterministic documentation parsing (ADRs, RFC 2119 architectural invariants, design constraints).
- **PH3-05 — Enrich ProjectContext** *(Completed)*: Extend the single canonical `ProjectContext` with historical changes, PRs, issues, ADRs, and design constraints, attaching historical evidence directly to current entities.
- **PH3-06 — Historical Timeline / Developer View** *(Completed)*: Interactive component evolution timeline linking each event directly to verified evidence across commits, PRs, issues, and ADRs.

### Done when
Relevant code can be traced into its history and supporting engineering evidence with provenance, without requiring an LLM to establish basic historical facts.

---

## Phase 4 — Change Investigation Engine (Completed: PH4-01–PH4-10)

### Goal
Turn current-system, historical, and engineering context into the core **Pre-Change Investigation** workflow.

> **Open item:** the focused "Why Does This Exist?" and "Feature Archaeology"
> workflows are not implemented yet and are planned alongside the Phase 9 MCP
> tools, so Phase 4's Definition of Done is not fully met.

### Structured Tasks
- **PH4-01 — Bounded Investigation Engine & Planner** *(Completed)*: Change intent parsing, bounded investigation state machine (1–3 model calls), OpenRouter gateway, Anthropic-standard hierarchical XML prompting.
- **PH4-02 — Blast Radius & Co-Change Hidden Coupling** *(Completed)*: Static upstream/downstream call graph reachability, recency-decayed co-change mining, and unexplained hidden coupling detection.
- **PH4-03 — Quantitative Change Risk & Defect Pressure** *(Completed)*: Unified diff parsing, Kamei empirical metrics ($LA, LD, NF, ND, NS$), Shannon churn entropy $H(P)$, and 20,000-commit deep walk defect pressure mining ($\tau = 365\text{d}$).
- **PH4-04 — Guarding Test & Verification Gap Analyzer** *(Completed)*: Test call path reachability, reach-ranking test ordering, untested change alerts, and stale test detection.
- **PH4-05 — Intent Archaeology & Invariant Synthesis** *(Completed)*: ADR constraint linking, governing vs superseded status, and rationale extraction.
- **PH4-06 — Token Budgeting & Dual-Format Projection** *(Completed)*: Priority shedding (5 tiers), recoverable omission markers (`[ref#<id>]`), on-demand reference expansion, human Markdown, and dense agent JSON projections.
- **PH4-07 — Concurrent Branch Overlap & Merge Conflict Detector** *(Completed)*: In-flight branch inspection, open PR file overlap detection, and merge collision risk warnings.
- **PH4-08 — Independent Change Decomposition** *(Completed)*: Weakly-connected component subgraph evaluation, modular PR suggestions, foundational sequencing, and branch naming.
- **PH4-09 — Code Ownership & Reviewer Recommender** *(Completed)*: Historical blame concentration, exponential recency decay ($\tau = 180\text{d}$), bus factor quantification, knowledge loss risk warnings, and grounded reviewer recommendations.
- **PH4-10 — C4 Architecture & Dependency Export** *(Completed)*: Portable C4 container and component models, Mermaid diagram exports (Context, Container, Component, Dependency Flowchart), and ARCHITECTURE.md generation.



### Done when
A developer can provide a proposed change and receive a grounded, evidence-backed investigation brief covering scope, historical context, constraints, risks/signals, and important unknowns.

---

## Phase 5 — Semantic Indexing & Decision Models (Completed)

### Goal
Enrich the deterministic repository index with fast, typed, non-autoregressive "System One" decision models — **Cloudflare Workers AI Clef** by default, with drop-in local **Kev** serving via the shared `/v1/systemone` contract — without generative token costs.

### Structured Tasks
- **PH5-01 — System One Client & Protocol Adapter** *(Completed)*: `/v1/systemone` async client and Cloudflare Workers AI Clef adapter, choice/score/noul support, calibrated probability parser, deterministic fallback.
- **PH5-02 — Architectural Symbol Role Classification** *(Completed)*: Symbol role tagging (controller, service, repository, entity, middleware, utility) persisting to the `Symbol` model (`architectural_role` column).
- **PH5-03 — Semantic Constraint & Invariant Mining** *(Completed)*: Extracting natural-language architectural rules from docs into `DesignConstraint` records with domain tagging.
- **PH5-04 — Git History Defect Intent Categorizer** *(Completed)*: Tagging bug-fixing commits across git history to refine Kamei defect pressure calculations.
- **PH5-05 — C4 Container & Subsystem Boundary Classifier** *(Completed)*: Automatic classification of monorepo packages/services into C4 container roles.
- **PH5-06 — Hosted & Local Serving, Benchmark** *(Completed)*: Cloudflare Clef hosted default plus optional local Kev serving, batch chunking, and latency/quality regression benchmarks.

### Done when
Repositories can be indexed with rich architectural roles, semantic invariants, and container boundaries in low-latency passes (hosted Clef or local Kev) with deterministic fallback.

---

## Phase 6 — SaaS Experience & Core (Completed)

### Goal
Turn the change-investigation engine into a clear developer-facing web experience and secure multi-tenant SaaS product.

### Structured Tasks

#### Part A: SaaS Experience & Pre-Change Investigation UI
- **PH6-01 — Repository Overview & Health Indicators** *(Completed)*: Deterministic 6-dimension health scorecard (testing protection, bus factor / ownership concentration, defect pressure, architectural modularity, governance invariants, concurrent PR collision risk) and interactive executive dashboard.
- **PH6-02 — Architecture / Component Explorer** *(Completed)*: Interactive component directory, architectural role tags, test coverage badges, fan-in/fan-out coupling metrics, coupling topology matrix, and component detail inspection modal with 1-click change investigation prefill.
- **PH6-03 — Historical Timeline & Evolution View** *(Completed)*: Dual repository-wide and component-scoped evolution timeline, monthly activity cadence & velocity ribbon, commit intent and defect repair badges, net churn telemetry, touched files inspector, and 1-click pre-change investigation prefill.
- **PH6-04 — Change-Investigation Entry Flow** *(Completed)*: Interactive target selector with Phase 2 AST files/symbols, component scope, open PR prefill with collision warning, 1-click intent templates, and instant pre-flight impact preview.

- **PH6-05 — Pre-Change Investigation Brief Interactive UI** *(Completed)*: Executive decision tiles, progressive-disclosure blueprint with Kamei/entropy/decomposition drawers, ownership & reviewer cards, and accessible Visual/Markdown/JSON projection switcher with token budget presets.
- **PH6-06 — Evidence Navigation & Source Deep Links** *(Completed)*: Accessible evidence-snippet source inspector with line numbers, breadcrumbs, and `Esc` dismissal; validated GitHub blob/commit/PR/issue deep links with descriptive `aria-label`s; provenance trace pills; and target-aware one-click jumps from blast radius into Component Explorer, Architecture Topology, and Evolution Timeline.
- **PH6-07 — Unknowns, Risk & Confidence Presentation** *(Completed)*: Dismissible high-contrast unknowns/risk alert card (unindexed dependencies, ambiguous targets, missing coverage, PR collisions, high-risk roles, incomplete evidence) with remediation guidance; accessible dual-bar model confidence meter with groundedness rating; per-target architectural role badges; and per-claim missing-evidence warnings.

#### Part B: SaaS Core, Multi-Tenancy & Platform Security
- **PH6-08 — GitHub App Integration** *(Completed)*: Read-only GitHub App manifest and OAuth login with signed, expiring state and HttpOnly session cookie; installation flow with server-side session binding; verified, idempotent webhook handlers for `installation`, `installation_repositories`, `push`, and `pull_request`; automatic repository sync on install using existing ingestion/history services; read-only permission enforcement that blocks write-granted installations; and an on-page GitHub connection panel.
- **PH6-09 — Multi-Tenant Data Isolation & Authorization** *(Completed)*: `Tenant`, `User`, `Organization`, and `Membership` models with owner/admin/member/viewer roles; signed-session principal and tenant-scoped repository/investigation authorization; router-level path guards returning `404` for cross-tenant access; membership role enforcement for mutating operations; tenant-aware GitHub OAuth provisioning and App installation binding; legacy-data claiming for verified owners; and cross-tenant isolation tests.
- **PH6-10 — Asynchronous Indexing Workers** *(Completed)*: Redis-backed ARQ queue with a dedicated worker container, durable `indexing_jobs` records, staged progress (`queued`/`cloning`/`ast_parsing`/`history_indexing`/`complete`/`failed`), retry limits, reindex and GitHub App sync offloaded from API requests, and a tenant-scoped polling status endpoint consumed by the frontend.
- **PH6-11 — Rate Limiting, Token Tracking & Cost Controls** *(Completed)*: Redis fixed-window rate limiting with standard rate-limit headers and fail-open behavior; per-tenant monthly token/cost budgets; durable `usage_records` for investigation tokens, model calls, latency, and estimated cost; budget enforcement before investigation runs; tenant-scoped usage summary API; and an LLM usage dashboard with budget progress bars and per-model breakdown.
- **PH6-12 — Caching Layer & Security Audit Logging** *(Completed)*: Redis response caching for repository overviews, architecture, component details, timelines, and C4 exports with tenant/repository-version keys and write invalidation; append-only `audit_logs` with secret/source scrubbing for repository access, investigation runs, ingestion, OAuth provisioning, and installation events; owner/admin audit-log API; and compliance tests for redaction and tenant isolation.

### Done when
A developer can select a target, describe a proposed change, run an investigation, and inspect the resulting evidence-backed brief through a secure, multi-tenant web application.

---

## Phase 7 — Grounding & Decision-Model Value (Complete)

### Goal
Make the optional System One decision-model layer add visible value to the core
pre-change workflow — surfaced claim grounding, relevance-ranked evidence
triage, cleaner constraint signal, and reliable hybrid/free operation — without
replacing deterministic facts or the reasoning LLM's narrative.

### Structured Tasks
- **PH7-01 — Visible Claim Grounding & Hybrid Verification** *(Completed)*: Persist and surface per-claim semantic support plus honest `semantic | citation_only` verification state; add a bounded deterministic → local judge → OpenRouter/OpenAI-compatible fallback chain, usage accounting, and degradation reasons.
- **PH7-02 — Pre-Reasoning Evidence Triage** *(Completed)*: Replace fixed gather-order prompt slices (`evidence_catalog[:10]`, `code_evs[:6]`, `gathered_evidence[:6]`) with relevance-ranked/filtered evidence selection using typed decision checks or a local reranker, with deterministic ranking fallback; measure unsupported-claim rate, relevant-evidence recall, tokens, and latency.
- **PH7-03 — Constraint & Invariant Gate Hardening** *(Completed)*: Turn the semantic invariant check into a real filter over regex-extracted and mined constraints; drop template/comment/quoted-example noise, keep governing vs superseded status correct, and preserve deterministic RFC 2119 extraction as fallback.
- **PH7-04 — Decision-Model Reliability & Guardrails** *(Completed)*: Add a provider circuit breaker/cooldown for quota (429)/auth/timeout/repeated failures, persisted degradation metrics, and tests enforcing deterministic-layer precedence and LLM-only narrative synthesis.
- **PH7-05 — Opt-in Indexing Enrichment Evaluation** *(Completed)*: Benchmark commit intent/defect tagging, symbol roles, and C4 container roles against heuristics on fixture repos; enable per-classifier only on measured gain, evaluate role-weighted risk only if precision supports it, and document the free/self-hosted serving path.

### Guardrails
- Deterministic layers stay authoritative: no decision models for Tree-sitter AST, imports/call graphs, PR/issue link extraction, co-change counts, Kamei metrics, or Shannon entropy.
- The reasoning LLM alone turns verified evidence into the final narrative brief; decision models return typed `noul`/`choice`/`score` outputs only.
- No hard provider dependency: offline, low-confidence, or quota-exhausted calls fall back to deterministic heuristics; indexing enrichment stays off by default (`DECISION_MODEL_INDEXING_ENABLED=false`) with all per-classifier flags default `false` until they clear the PH7-05 benchmark gate.

### Done when
Semantic grounding is persisted, visible, and honest (`citation_only` when no judge ran); evidence triage measurably improves brief quality or cost; constraint noise is reduced by a real gate; and model failures degrade gracefully without slowing or failing indexing — or the layer is trimmed to only what earned its place.

---

## Phase 8 — Evaluation & Production Hardening (Complete)

### Goal
Measure whether the system reliably improves pre-change understanding and harden the system for real production use.

### Core Work Completed
- [x] **PH8-01** Golden benchmark repositories and versioned change-investigation dataset (`golden-v1`)
- [x] **PH8-02** Affected-component recall evaluation (blast-radius detection)
- [x] **PH8-03** Dependency and impact recall evaluation (+ resolved `CodeDependency` paths)
- [x] **PH8-04** Historical retrieval and evidence accuracy evaluation
- [x] **PH8-05** Citation accuracy and groundedness evaluation (hallucination prevention)
- [x] **PH8-06** Investigation completeness and claim accuracy scoring
- [x] **PH8-07** Token usage, model costs, and latency tracking per investigation (`/investigations/{id}/usage` + audit/telemetry)
- [x] **PH8-08** Opt-in observability (OpenTelemetry/Langfuse OTLP spans, Sentry errors, sanitized structured events)
- [x] **PH8-09** Security & authorization boundary audit (`SECURITY_AUDIT.md`)
- [x] **PH8-10** Production operations playbook (`OPERATIONS.md`) and dependency-resolution performance fix

### Done when
The benchmark is repeatable, investigation quality is measurable, model usage is tracked, security boundaries are tested, and the core workflow is stable.

### Follow-up Status
- Live `--live` provider evaluation implemented and run: quality/grounding/citations `1.0`, but free-model cost-estimate (`$0.134637`) and latency (`157s`) gates fail; tuning open.
- External observability export verified against local OTLP/Langfuse/Sentry HTTP collectors; production vendor credentials not tested.
- Local penetration/dependency hardening complete (`PEN_TEST.md`, `pip-audit` 0, `bun audit` 0, security headers/auth parsing fixes); external deployed-environment pen test remains open.

---

## Phase 9 — MCP Integration (Planned)

### Goal
Expose pre-change investigation capabilities to external AI coding assistants via Model Context Protocol (MCP). Sequenced after grounding/evaluation so MCP tools inherit verified, relevance-ranked evidence and stable contracts.

### Prerequisites
Phases 1–8 complete.

### Tools
- `investigate_change(target, proposed_change)`
- `get_change_context(target)`
- `get_dependencies(entity_id)`
- `trace_feature(feature_name)`
- `search_history(query)`
- `get_related_issues(symbol_or_path)`
- `why_does_this_exist(symbol_or_path)`

### Done when
External coding agents (Cursor, Claude Desktop, Windsurf) can invoke CodeAtlas to investigate a proposed change or understand code rationale.

---

## Phase Documents

- `phases/phase-01-foundation.md`
- `phases/phase-02-repository-understanding.md`
- `phases/phase-03-historical-context.md`
- `phases/phase-04-change-investigation.md`
- `phases/phase-05-semantic-indexing-decision-models.md`
- `phases/phase-06-saas.md`
- `phases/phase-07-grounding-decision-models.md`
- `phases/phase-08-evaluation.md`
- `phases/phase-09-mcp.md`

## Current Status

See [`STATUS.md`](STATUS.md).
