# Development Status

## Current Phase

Phase 8 &mdash; Evaluation & Production Hardening (Complete)

## Current Task

Phase 8 Complete &mdash; Golden evaluation benchmark, telemetry/observability, security audit, operations playbook

## Status

COMPLETE &mdash; Phase 8 Complete / Ready for Phase 9 (MCP Integration)




## Product Focus

CodeAtlas is centered on **Pre-Change Investigation**. The product
uses current code, relationships, history, and engineering evidence to help a
developer understand a proposed change before implementation.

## Completed

> Test counts recorded in individual entries below are point-in-time snapshots
> from the session that logged them. The current full backend suite is 347 tests.

- **Phase 8 follow-ups (2026-12-29)**:
  - Live-provider evaluation: added `benchmark --live` mode (configured LLM/System One, live-specific integrity/grounding scoring + provider metadata) with unit tests. Real run (OpenRouter `nvidia/nemotron-3.5-lightning:free` + Cloudflare `clef-flash`) passed all quality/citation/grounding/completeness gates at `1.0` (semantic mode) but failed cost-estimate (`$0.134637` at default $3/$15 rates; free model actual charge `$0`) and latency (`157,215ms` vs 5s SLO) gates; recorded in `EVALUATION.md` and left acceptance items open for model/token tuning.
  - External observability export: added `flush_observability`/`shutdown_observability`; installed `backend[observability]` and added real local HTTP collector tests in `backend/tests/test_observability_export.py` verifying OTLP `/v1/traces`, Langfuse OTLP endpoint + Basic auth, and Sentry envelope export. Fixed Sentry SDK v3 `send_default_pii` compatibility bug found by the live test. Production vendor endpoint credentials remain untested.
  - Local penetration & dependency hardening: added `PEN_TEST.md`; fixed missing API security headers (nosniff/frame/referrer/permissions/no-store), hardened OAuth `next` and GitHub slug parsing, fixed `certifi` CVE via `uv.lock` (`pip-audit` 0), upgraded Next.js `15.5.31` + Mermaid/dev deps/overrides (`bun audit` 0; typecheck, 24 tests, build green), bandit 0 medium/high. External deployed-environment pen test remains open.
  - Verification: full backend suite **347 passed in 16.62s**; ruff clean; `pip-audit` 0; `bun audit` 0; frontend typecheck/tests/build clean.

- **Phase 8 — Evaluation & Production Hardening (2026-12-29)**:
  - Added versioned golden evaluation dataset `backend/app/evaluation/golden_v1/` (two fixture repositories: `ledger_api` Python and `portal_web` TypeScript, seeded commits/PRs/issues, four labeled change-investigation cases) and runner `backend/app/evaluation/benchmark.py` (`python -m app.evaluation.benchmark [--json]` / `make eval`). Isolated SQLite run exercises Tree-sitter ingestion, engineering-doc invariants, history seeding, `InvestigationEngine.run` with scripted offline reasoning/System One, historical retrieval, claim citation remapping/grounding, and gates.
  - Measured `golden-v1`: affected component recall `1.0`, dependency recall `1.0`, historical recall/precision `1.0`, verified citation rate `1.0`, groundedness `1.0`, claim accuracy `1.0`, completeness `1.0`, max cost `$0.00279`, max latency ~`22ms` (gates passed). Added `backend/tests/test_evaluation_benchmark.py` (4 tests): gate pass/repeatability, failure thresholds, hallucinated-citation penalties, and resolved dependency storage.
  - Fixed ingestion root cause exposed by the benchmark: `IngestionEngine` now resolves Python/TypeScript import specifiers to concrete repository paths for `CodeDependency` (unresolved/third-party imports marked `EXTERNAL`) instead of storing raw module specifiers, restoring blast-radius/dependency recall on indexed repositories.
  - Added per-investigation telemetry endpoint `GET /api/v1/investigations/{id}/usage` (`InvestigationUsageRead`: provider/model, tokens, model calls, cost, latency, timestamp) using `UsageRecord`; router tenant guard applies. Extended `test_usage.py` (2 new/updated tests).
  - Added opt-in observability (`backend/app/core/observability.py`): sanitized structured events/spans, optional OTel OTLP HTTP export, Langfuse via OTLP endpoint, optional Sentry exception capture; `OBSERVABILITY_ENABLED=false` default; `app/core/config.py`, `.env.example`, compose files, `backend[observability]` extra, and `/api/v1/health.observability` status. Added `backend/tests/test_observability.py` (6 tests) covering default-off, redaction, OTel/Sentry hooks, investigation run/usage events, health status.
  - Security & authorization boundary audit: `SECURITY_AUDIT.md` + `backend/tests/test_security_boundaries.py` (5 tests) verifying unauthenticated 401s, viewer mutation/admin denials, cross-tenant usage/repo 404s, secret redaction in ingested docs, and secret-free health endpoints.
  - Production ops: `OPERATIONS.md` runbooks/SLOs/tuning, `EVALUATION.md` dataset/metrics/limitations; `Makefile eval` target; `ARCHITECTURE.md` §15/§19 and `DECISIONS.md` ADR-030 updated.
  - Verification: full backend suite **340 passed in 13.10s**, ruff clean. Offline benchmark caveat: live provider narrative quality on real repositories remains a follow-up evaluation.

- **Roadmap update — Grounding & Decision-Model Value (2026-12-25)**:
  - Added **Phase 7 — Grounding & Decision-Model Value** with PH7-01–PH7-05: visible claim grounding + hybrid verification fallback, pre-reasoning evidence triage, constraint/invariant gate hardening, decision-model reliability/guardrails (circuit breaker, degradation), and opt-in indexing enrichment evaluation.
  - Added `phases/phase-07-grounding-decision-models.md`; renumbered MCP Integration from Phase 7 to **Phase 9**, sequenced after Evaluation & Production Hardening (Phase 8), and updated cross-references in `ROADMAP.md`, `STATUS.md`, `ARCHITECTURE.md`, and Phase 4/8/9 docs.
  - Guardrails recorded: deterministic layers stay authoritative, the reasoning LLM owns the narrative brief, no hard provider dependency, and indexing enrichment remains off by default until measured.

- **Phase 7 — Task PH7-01 (Visible Claim Grounding & Hybrid Verification)**:
  - Added `backend/app/investigation/grounding.py`: layered deterministic citation validation → fast System One judge (Kev local or Clef hosted) → one bounded OpenAI-compatible/OpenRouter judge fallback with escaped, capped claim/citation snippets and strict JSON output.
  - Persisted `support_status` (`supported | unsupported | not_checked`) and `support_reason` on claims plus a `claim-grounding-report` evidence record (provider/model, counts, flagged claim IDs, judge attempts, latency, token usage, degradation reason); `_reconstruct_brief_data()` recovers the report and semantic unknown for projections. Unsupported `FACT` claims still downgrade to `INFERENCE` with lowered confidence.
  - Reports now distinguish `semantic` from `citation_only` mode honestly; frontend shows per-claim Supported / Not supported / Not checked badges, mode status, and computes groundedness from semantic support plus citation coverage while labelling citation-only checks `CITATION ONLY`.
  - Judge token usage feeds investigation usage totals and `investigation.run` audit metadata; human Markdown and dense agent JSON projections expose verification mode and per-claim support.
  - Display transparency follow-up: badge tiers renamed `PARTIAL` / `LOW COVERAGE · supported/total`; the confidence card shows compact citation/support counts, a one-line decision-model summary, and a collapsed **Model details** disclosure with per-judge stage/model/accepted/latency/degradation (tokens in tooltip); raw reason codes are humanized and shown with the affected claim; LLM fallback low-confidence/missing outcomes are appended to claim `support_reason` and `judges[].degraded_reason`.
  - Impeccable polish pass on Model Confidence: chart-annotation labels, thin 1px-ruled scale tracks, a 3-cell ledger strip (Cited / Supported / Unverified) with tabular figures, human model label + mono value, and a styled disclosure summary; verified live in the in-app browser (dark, 1000px), desktop detector clean.
  - Fact-scoped semantic scoring: only cited `FACT` claims are sent to the fast/fallback judges; `INFERENCE`/`UNKNOWN` claims show `Not scored` and no longer lower groundedness or trigger the fallback; the `Supported` denominator is fact claims only (e.g., 4/4 facts supported with 5/7 cited = PARTIAL, not LOW COVERAGE).
  - Brief section switching fix: each brief panel now carries an explicit `data-brief-section` mapping, `Governing Invariants & Intent Archaeology` has its own `Invariants & overlaps` contents entry instead of leaking into every tab, and mobile gets a horizontal `Contents` strip so Ownership/Claims/Invariants are reachable when the sidebar rail is hidden.
  - Responsive verification at 900px and 1100px: all six brief sections render with no horizontal overflow; Signals/Model Confidence stacks below `xl` so the 1100px 3-column ledger no longer clips, mobile `Contents` scroll offset clears the sticky masthead, and reviewer cards collapse to one column when the 1100px brief is narrow.
  - Tests: 9 new tests in `backend/tests/test_claim_grounding.py`; updated `frontend/tests/investigationRisk.test.ts` (21 frontend tests pass); targeted backend tests pass; full backend suite passed in CI (PR #53 for prior commit); ruff clean; frontend typecheck, tests, and `next build` clean.
  - Docs: `phases/phase-07-grounding-decision-models.md` PH7-01 checked off; `ARCHITECTURE.md` section 21 and `DECISIONS.md` ADR-025 updated.

- **Phase 7 — Task PH7-02 (Pre-Reasoning Evidence Triage)**:
  - Added `backend/app/investigation/evidence_triage.py`: deterministic lexical/structural relevance scoring from intent tokens, target-file/source matches, target-symbol mentions, target-linked metadata, known change-signal priors, and confidence; sorted, ID-preserving evidence selection with a default cap of 10.
  - Added optional one-batch System One `noul` relevance filtering for up to 24 deterministic candidates. Strong deterministic matches remain protected, offline/low-confidence/missing verdicts fall back to deterministic ranking, and triage never fails an investigation. System One tokens flow into investigation usage totals.
  - `InvestigationEngine.reason()` now triages before prompt construction, builds relevance-ranked context, and passes only selected evidence to the reasoning LLM; removed `evidence_catalog[:10]`, `code_evs[:6]`, and `gathered_evidence[:6]` slices. `build_reasoner_prompt()` renders all preselected ranked documents with original IDs intact for citations/grounding.
  - Persisted `evidence-triage-report` evidence, `signals.evidence_triage` reconstruction, and `investigation.run` audit metadata (method, candidate/selected counts, selected/baseline IDs, latency, tokens, degradation reason, post-verification unsupported-claim rate); `verify()` records `unsupported_claim_rate` from the grounding report.
  - Metrics fixture: fixed-slice baseline relevant-evidence recall `0.0` → triage `1.0`; reasoning prompt payload `2728` → `1618` chars (approx `682` → `404` tokens); `grounding_unsupported_claim_rate` verified for unsupported `1.0` vs supported `0.0`; latency/tokens recorded per triage report. Tests: `backend/tests/test_evidence_triage.py` (6 tests) + preselected prompt rendering test; full backend suite **303 passed in 11.33s**; ruff clean.
  - Docs: phase 7 PH7-02 checked off; `ARCHITECTURE.md`, `DECISIONS.md` ADR-026, `ROADMAP.md`.

- **Indexing fix — symbol name length overflow (PH7-01 verification blocker)**:
  - TypeScript/JS destructuring bindings were emitted as multiline symbol names (e.g., 271-char object pattern in `TerrainCanvas.tsx`), overflowing `symbols.name VARCHAR(255)` and failing reindex jobs with `value too long for type character varying(255)`.
  - Parser now skips object/array destructuring patterns for lexical declarations, caps any extracted symbol name at 255 characters, and ingestion clamps defensively; regression test added to `backend/tests/test_parser.py`.

- **History indexing fix — full commit window for ownership**:
  - `GitHubRepoFetcher` now paginates GraphQL commit history and raises the default window from 30 to 100 commits (`GRAPHQL_COMMIT_HISTORY_QUERY` with cursor) while still hydrating changed file paths via REST commit details.
  - REST detail hydration uses bounded concurrency (8) and skips commits already stored with file changes; connect, worker reindex, and GitHub App sync pass existing commit hashes. Unauthenticated REST fallback stays capped at 30 commits to avoid rate-limit exhaustion; PR/issue-only bundle calls no longer hydrate commit files.
  - Added fetcher tests for pagination, known-commit hydration skip, and guarded existing GraphQL test. Reindexed `developer-portfolio`: **58 commits** indexed (was 30), `api/help.ts` now has 2 commit-file rows, and ownership analyzer returns `Shlok Prashant Ramteke` / `SHR` (bus factor 2). Saved investigations keep their cached ownership snapshot until re-run.

- **Phase 7 — Task PH7-03 (Constraint & Invariant Gate Hardening)**:
  - `EngineeringContextParser` now skips fenced code, multi-line HTML comments, blockquotes, whole-line quoted examples, table/heading rows, and template placeholders before regex/candidate extraction; strips bold markers and annotates regex constraints with `source` (`rfc2119 | explicit_invariant`) + `confidence`.
  - `SemanticInvariantMiner.gate_constraints()` runs a batched `noul` gate over regex-extracted constraints, keeps strong deterministic RFC fallback when offline/low-confidence, annotates gate model/fallback provenance + gate confidence, and uses the stricter obligation heuristic for mined candidates. `mine_document()` filters template/comment noise before mining; broad topical words like `encryption`/`validation` no longer count as obligations.
  - `InvariantSynthesizer` re-applies raw-line suppression and noise checks to legacy DB/inline doc constraints, preserving governing vs superseded status resolution and surfacing `source` + `confidence` on `SynthesizedInvariant`.
  - Source/confidence surfaced through `DesignConstraintRead`, `ContextDesignConstraintSchema`, `ProjectContext` constraints/evidence/Markdown, distilled brief JSON/Markdown, shared contracts, frontend API mapping, and the invariant card UI.
  - Benchmark fixture: constraint precision `0.40 → 1.00` at recall `1.0`; labeled noise (`Showcases`, `Precision over hype`, `Web3Forms`, `TIP`) dropped; `ProjectContext` fixture markdown shrinks. Local `developer-portfolio` legacy rows now synthesize from 9 invariants down to 1 governing Zero-Eyebrow Rule at investigation time.
  - Tests: `backend/tests/test_invariant_gate.py` (6 gate/status/benchmark tests); full backend suite **309 passed in 12.53s**; backend ruff clean, contracts build, frontend typecheck/build, 24 frontend tests pass.
  - Docs: phase 7 PH7-03 checked off; `ARCHITECTURE.md`, `DECISIONS.md` ADR-027, `ROADMAP.md`.

- **Phase 7 — Task PH7-04 (Decision-Model Reliability & Guardrails)**:
  - Added `backend/app/core/provider_circuit.py`: shared per-provider circuit breakers with quota/auth immediate trips, timeout/5xx/repeated-failure threshold trips, bounded cooldowns (60s/300s/300s + capped Retry-After), single half-open probe, open/recovery logs, counters, and snapshots.
  - Wrapped `SystemOneClient` network asks and `OpenRouterLLMProvider._post_chat_completion` in breakers; open circuits return deterministic `decide_*`/`evaluate_batch` fallbacks with `circuit_open:*` reasons and no network calls. Container classification short-circuits on unavailable/circuit state. Timeouts clamped: System One ≤30s, LLM ≤120s.
  - `/api/v1/health` now returns `provider_circuits` snapshots; settings/compose expose `PROVIDER_CIRCUIT_FAILURE_THRESHOLD`, `PROVIDER_CIRCUIT_COOLDOWN_SECONDS`, `PROVIDER_CIRCUIT_QUOTA_COOLDOWN_SECONDS`, `PROVIDER_CIRCUIT_AUTH_COOLDOWN_SECONDS`.
  - Added `backend/tests/test_provider_reliability.py` (8 tests): breaker quota/auth/timeout/half-open, System One circuit stops requests + fallback, OpenRouter 429 circuit stop, deterministic gather/history no-model calls, final synthesis no LLM/decision calls, provider failure never fails ingestion/investigation, breaker stops ingestion retry storm after 1 call, health exposes degradation.
  - Full backend suite **317 passed in 12.36s**; ruff clean; contracts build + frontend typecheck clean.
  - Docs: phase 7 PH7-04 checked off; `ARCHITECTURE.md`, `DECISIONS.md` ADR-028, `ROADMAP.md`, `compose.yaml`.

- **Phase 7 — Task PH7-05 (Opt-in Indexing Enrichment Evaluation)**:
  - Added per-classifier indexing opt-in flags (`DECISION_MODEL_INDEXING_SYMBOL_ROLES_ENABLED`, `DECISION_MODEL_INDEXING_COMMIT_INTENT_ENABLED`, `DECISION_MODEL_INDEXING_CONTAINER_ROLES_ENABLED`) scoped in `SystemOneClient.for_indexing(classifier)`; master and per-classifier flags all default `false` until a classifier clears the gate, and disabled classifiers run deterministic heuristics with zero provider calls. Updated `.env.example`, `compose.yaml`, and `podman-compose.yml`.
  - Added `backend/app/semantic/enrichment_benchmark.py`: labeled fixture repositories for commit intent/defect tagging, symbol architectural roles, and C4 container roles; computes accuracy/precision/recall/F1, batch latency, accepted vs fallback counts, fallback reasons, and quota/failure behavior. CLI: `python -m app.semantic.enrichment_benchmark [--model]`.
  - Enablement gates: classifier recommended only when primary macro-F1 beats heuristics by ≥`0.05` with no subtask F1 regression; role-weighted blast-radius/risk requires symbol-role precision ≥`0.90`.
  - Offline heuristic fixture baseline: commit intent macro-F1 `0.5822` (defect recall `0.3333`), symbol roles F1 `0.7048` (precision `0.7944`), container roles F1 `0.6297`; latencies <`0.2ms`. One-off hosted `clef-flash` fixture run: commit intent `0.7267` (+`0.1445`, defect F1 `0.8`), symbol roles `0.8159` (+`0.1111`, precision `0.8611`), container roles `0.6945` (+`0.0648`); latencies `556ms` / `4029ms` (13 per-file batches) / `362ms`; confidence-gated fallbacks preserved heuristics. Local **Kev 0.8B** check: cloned/served `jaredpalmer/kev-0.8b` (MLX/MPS, `bfloat16`); `/v1/models` healthy and our `SystemOneClient` health/choice/noul calls work; fixture benchmark accepted only `1/14` commits, `1/17` symbols, `0/12` containers at the `0.85` confidence gate → gains `0.0` / `+0.0377` / `0.0`, no classifier clears the gate, so all flags stay `false`. Symbol precision `0.8611` (Clef) / `0.8195` (Kev) `< 0.90` so role-weighted risk stays disabled; no role-weighted risk code added.
  - Wired `/api/v1/repositories/{id}/architecture/c4` and `/architecture/export` to `C4ArchitectureExporter.export_from_project_context_async` so the enabled container classifier actually feeds C4 container roles/diagrams/exports (with heuristic fallback when disabled/gated). Added API regression test proving model roles replace heuristic types in both endpoints.
  - Added `backend/tests/test_enrichment_benchmark.py` (7 tests) plus C4 API wiring test: offline baseline/recommendations, ideal model gain and per-classifier gating with low-value container off, threshold/no-regression edge cases, role-precision gate, quota/network failure fallback without call storm (1 call, circuit open, metrics equal heuristics), per-classifier flag/client gating, and C4 async container roles. Local targeted suite passed; full backend suite **325 passed in 12.64s**; ruff clean.
  - Docs: phase 7 PH7-05 and acceptance criteria checked off; `ARCHITECTURE.md` PH7-05 subsection, `DECISIONS.md` ADR-029 (Kev 0.8B serving path + fallback policy), `ROADMAP.md` Phase 7 complete, `STATUS.md`.

- **Phase 1 — Foundation**: Complete foundation (Postgres, Alembic, FastAPI, Contracts, Next.js).
- **Phase 2 — Repository Understanding**: Complete current-system layer (Tree-sitter AST, relationships, Context Builder, canonical `ProjectContext`).
- **Clean-Room Reference Architecture & Licensing Assessment**:
  - Analyzed external reference architecture in an isolated, untracked local quarantine (`_references/` in `.gitignore`).
  - Formulated **ADR-016 (Clean-Room Intellectual Property Boundary & Licensing Policy)**: Enforced strict clean-room isolation against AGPL-3.0 contamination, guaranteeing CodeAtlas remains 100% MIT permissive with zero code, schema, prompt, or test copying.
  - Formulated **ADR-017 (Quantitative Change Risk, Historical Co-Change, and Guarding Test Reachability)**: Adopted published peer-reviewed algorithms (Kamei et al. Just-in-Time defect prediction with Shannon churn entropy, historical co-change hidden coupling detection, reach-ranked guarding test signals, and token-budgeted output distillation).
  - Implemented and verified clean-room algorithms in `app.history.change_risk`, `app.history.co_change`, and `app.history.guarding_tests`.
  - 100% automated test pass rate across 52 unit/integration tests (11 new tests added covering Kamei metrics, Shannon entropy, defect pressure decay, co-change partner mining, hidden coupling warnings, reach ranking, untested changes, and stale test detection).
  - Updated live documentation across `ARCHITECTURE.md`, `DECISIONS.md`, `README.md`, and `phases/phase-04-change-investigation.md`.
- **Phase 3 — Task PH3-01 (Git History Indexing)**:
  - Database model `CommitFileChange` (`ChangeType`: added, modified, deleted, renamed) and `0003_add_commit_file_changes` migration.
  - `GitHistoryIndexer` service calculating file history and identifying the **introducing commit** (origin commit) for any file or component.
  - `GitHubRepoFetcher.fetch_public_repo_commits()` extracting real commit history and file diffs.
  - REST endpoints: `GET /api/v1/repositories/{id}/commits`, `GET /api/v1/repositories/{id}/files/{path}/history`, `GET /api/v1/repositories/{id}/components/{path}/history`, and `POST /commits/ingest`.
  - Frontend interactive **Git History** tab and **File Evolution Inspector** in Next.js UI.
  - 100% automated test pass rate (19/19 pytest tests).
- **Phase 3 — Task PH3-02 (Commit &rarr; PR &rarr; Issue Linking)**:
  - Deterministic regex parser `ReferenceExtractor` extracting PR merge/squash/mention patterns and Issue closing/reference patterns (`Fixes #123`, `Merge pull request #45`, `PR #45`, `GH-101`, `resolves #99`).
  - Database models `CommitPullRequestLink`, `CommitIssueLink`, `PullRequestIssueLink`, enhanced `PullRequest` and `Issue` schemas with labels and closed timestamps, and `0004_add_pr_issue_links` migration.
  - `HistoricalLinker` service indexing PRs and Issues, linking commits upon ingestion, resolving unlinked references, and generating end-to-end `Code -> Commit -> PR -> Issue` provenance traces.
  - `GitHubRepoFetcher` enhanced to fetch PR and Issue metadata from the GitHub REST API.
  - REST endpoints: `GET /api/v1/repositories/{id}/pull-requests`, `GET /api/v1/repositories/{id}/issues`, `GET /api/v1/repositories/{id}/trace/{file_path:path}`, and ingestion endpoints.
  - Frontend interactive **Historical Traceability & Artifact Linking** sub-views in Next.js UI with live cross-referenced chips on commits, PRs, and issues.
  - 100% automated test pass rate (31/31 pytest tests, clean frontend build & contracts typecheck).
- **Phase 3 — Task PH3-03 (Historical Retrieval)**:
  - `HistoricalRetriever` service enabling multi-dimensional searching across commits (message, author, touched path, date ranges), PRs (keyword, state, author, label), and issues (keyword, state, author, label).
  - Symbol history extraction identifying the introducing commit, file path, line span, and chronological evolutionary milestones for any code symbol.
  - Multi-artifact deterministic evidence synthesis ranking `HistoricalEvidenceRecord` items with query relevance score, recency, confidence metrics, and citation links without LLM calls.
  - REST endpoints: `GET /api/v1/repositories/{id}/history/search`, `POST /api/v1/repositories/{id}/history/retrieve`, and `GET /api/v1/repositories/{id}/symbols/{name}/history`.
  - Frontend interactive **Deterministic Search & Evidence** explorer in Next.js UI with live keyword querying, multi-attribute filter chips, symbol evolution timeline inspector, and ranked evidence cards.
  - 100% automated test pass rate (32/32 pytest tests, clean frontend build & contracts typecheck).
- **Phase 3 — Task PH3-04 (Engineering Context)**:
  - `EngineeringContextParser` parsing Markdown headings, sections, ADR statuses/deciders, and extracting RFC 2119 design constraints and architectural invariants into Security, Architecture, Performance, Testing, and Data Integrity domains without LLM calls.
  - Database models `EngineeringDocument` and `DesignConstraint` with Alembic migration `0005_add_engineering_context`.
  - `EngineeringContextIndexer` service ingesting repository documentation, indexing ADRs, querying design constraints, and performing deterministic context searches.
  - REST endpoints: `GET /api/v1/repositories/{id}/engineering/overview`, `GET /docs`, `GET /docs/{doc_id}`, `GET /adrs`, `GET /constraints`, `GET /search`, and `POST /ingest`.
  - Frontend interactive **Engineering Context** tab & `EngineeringContextViewer` component in Next.js UI with ADR cards, design constraints matrix, document catalog, and real-time context search.
- **Phase 3 — Task PH3-05 (Enrich ProjectContext)**:
  - Extended the single canonical `ProjectContext` model with historical changes, PRs, issues, ADR documents, and RFC 2119 design constraints without creating competing context models.
  - Attached historical origin and evolution metadata directly to code entities (`introducing_commit`, `change_count`, `active_authors`, `related_adrs`).
  - Integrated multi-source evidence records (`git_commit`, `pull_request`, `architecture_decision`, `design_constraint`) with composite provenance strings (`tree_sitter_ast+git_history+github_provenance+engineering_docs`).
  - Dual token-budgeted projections: comprehensive human markdown briefing and compact, high-signal LLM prompt briefing under strict token limits.
  - Enriched `GET /api/v1/repositories/{id}/context` and `GET /api/v1/repositories/{id}/context-brief` endpoints to query and hydrate historical commits, PRs, issues, ADRs, and architectural constraints.
  - Aligned `@codeatlas/contracts` and frontend API client types with the enriched canonical model.
  - 100% automated test pass rate across 54 pytest tests (including new unit and integration tests for enriched `ProjectContext`), clean contracts compilation, and clean Next.js frontend production build.
- **Phase 3 — Task PH3-06 (Historical Timeline / Developer View)**:
  - Implemented component evolution milestone classifier in `GitHistoryIndexer.get_component_timeline`: categorizes component changes into `introduction`, `feature_addition`, `refactor`, `bug_fix`, `architectural_decision`, and `maintenance`.
  - Connected engineering context: automatically discovers and weaves relevant ADRs (`EngineeringDocument`) into the component timeline alongside Git commits.
  - Traceability linkage: populated linked PRs (`pull_request_links`), linked Issues (`issue_links`), and verified citation strings for every milestone event.
  - REST endpoint: `GET /api/v1/repositories/{repository_id}/components/{component_path:path}/timeline` returning structured `ComponentTimelineResponse`.
  - Contracts & API Client: defined `ComponentMilestoneEvent` and `ComponentTimelineResponse` in `@codeatlas/contracts` and implemented `fetchComponentTimeline` in `frontend/src/lib/api.ts`.
  - Frontend interactive UI: created `HistoricalTimelineViewer` component with component selector, milestone category filter chips, search filtering, diff badges, expandable descriptions, and direct evidence chips.
  - Architecture Explorer integration: added "Evolution Timeline" subtab in Git History explorer and added "Evolution Timeline" 1-click shortcut buttons on every component card in the Architecture Explorer.
- **Phase 4 — Task PH4-01 (Bounded Investigation Engine & Planner)**:
  - `IntentNormalizer`: deterministic normalization of raw user queries, diffs, and target files/symbols with action verb categorization and ambiguity detection.
  - `InvestigationState` and `InvestigationEngine`: state graph with hard budget enforcement (`model_calls_count <= 3`), deterministic gathering (AST, Git history, Kamei change risk, Shannon churn entropy, guarding tests) before reasoning.
  - `LLMProvider` abstraction with `OpenRouterLLMProvider` (ADR-018), `MockLLMProvider` for offline deterministic testing, and `OpenAILLMProvider`.
  - Anthropic-standard hierarchical XML document prompting (`<documents><document index="N" id="..."><source>...</source><document_content>...</document_content></document></documents>`) with Pydantic output validation.
  - REST endpoints: `POST /api/v1/investigations/preview-intent` and `POST /api/v1/investigations/{id}/run`.
  - Next.js interactive UI: "Change Investigation" tab in Architecture Explorer with live OpenRouter triggers, preset scenarios, and classified claim badges.
  - 100% automated test pass rate across 64 pytest tests, clean frontend build, and clean contracts typecheck.
- **Phase 4 — Task PH4-02 (Blast Radius & Co-Change Hidden Coupling)**:
  - `BlastRadiusAnalyzer`: computes static upstream callers, downstream dependencies, cycle protection, depth level tracking, and affected component boundary aggregation.
  - `mine_co_change_partners`: enhanced with exponential recency decay ($\tau = 180\text{d}$) and timestamp-weighted co-occurrence frequency mining over commit diffs.
  - `detect_hidden_coupling`: flags omitted partner files and differentiates corroborated static dependencies from hidden coupling alerts.
  - Integrated directly into deterministic `InvestigationEngine.gather` and brief recommendation synthesis.
  - 100% automated test pass rate across 67 pytest tests, clean frontend build, and clean contracts typecheck.
- **Phase 4 — Task PH4-03 (Quantitative Change Risk & Defect Pressure)**:
  - Unified diff parsing (`parse_unified_diff`): extracts lines added, lines deleted, and touched file paths from standard Git patches.
  - Kamei empirical change risk metrics ($LA, LD, NF, ND, NS$) combined with Shannon churn entropy $H(P)$ to measure change dispersion vs focus.
  - Deep commit walk defect pressure mining (`mine_defect_pressure_from_db`): scans up to 20,000 repository commits with half-life exponential recency decay ($\tau = 365\text{d}$), detecting prior regressions touching target files.
  - Integrated into `InvestigationEngine.gather()` with synthesized `ev-risk` evidence records and signal payloads.
  - Next.js UI interactive card with Kamei metric pills ($LA, LD, NF, ND, NS, H(P)$, defect pressure), risk level badges, and driver alert chips.
  - 100% automated test pass rate across 70 pytest tests, clean frontend build, and clean contracts typecheck.
- **Phase 4 — Task PH4-04 (Guarding Test & Verification Gap Analyzer)**:
  - `guarding_tests`: comprehensive test file detection (`is_test_file`), naming convention matching (`match_test_by_naming`), and static call path / dependency coverage graph mapping (`build_test_coverage_mapping`).
  - Reach-ranked test ordering (`rank_tests_by_reach`): prioritizes test suites exercising the highest number of changed target files so developers and coding agents run the highest-impact tests first.
  - Verification gap detection (`detect_verification_gaps`): detects Untested Changes (modified source files lacking test coverage) and Stale Test Candidates (modified code whose covering tests were untouched in the proposed change).
  - Integrated into `InvestigationEngine.gather()`: extracts test dependencies, emits structured `ev-tests` evidence items and `signals["guarding_tests"]` payload, and populates prioritized test recommendations in brief synthesis.
  - Next.js UI interactive card with reach-ranked test execution priority list, untested change warning banners, and stale test candidate alerts.
  - 100% automated test pass rate across 73 pytest tests, clean frontend build, and clean contracts typecheck.
- **Phase 4 — Task PH4-05 (Intent Archaeology & Invariant Synthesis)**:
  - `InvariantSynthesizer` in `app.investigation.invariants`: links ADRs, RFC 2119 design invariants, PR rationale, and origin commits into structured `SynthesizedInvariant` records.
  - Governing status resolution: automatically distinguishes governing decisions (`governing`) from superseded/deprecated records (`superseded`) via document status, explicit supersede text, and cross-ADR forward/reverse references.
  - Intent archaeology & origin tracing: correlates target files with introducing commits (`CommitFileChange`) and merged PRs (`CommitPullRequestLink` -> `PullRequest`) to explain *why* constraints were established.
  - Integrated into `InvestigationEngine.gather()` (`signals["invariants"]` and `ev-inv-*` evidence items), `reason()` (governing invariants fed to LLM reasoning prompt), and `synthesize()` (populates `brief.constraints` and generates invariant compliance checks and superseded warnings).
  - Next.js UI interactive card in `PreChangeInvestigationViewer` with Governing vs Superseded badges, RFC 2119 severity tags, origin commit/PR chips, and rationale explanation cards.
  - 100% automated test pass rate across 80 pytest tests, clean contracts compilation, and clean Next.js frontend production build.
- **Phase 4 — Task PH4-06 (Token Budgeting & Dual-Format Projection)**:
  - `TokenBudgetDistiller` in `app.investigation.distillation`: implemented deterministic 5-tier priority shedding and calibrated token estimation heuristic (~3.8-4.0 chars/token).
  - Recoverable omission markers: shed items are mapped to recoverable reference tokens (`[ref#<id>]`) and indexed in `OmissionRegistry`, allowing coding agents (Claude Code, Cursor, Copilot) to inspect or expand specific subgraphs on demand without context overflow.
  - Dual-format projections: implemented `to_human_markdown(token_budget)` (rich GFM with tables, badges, and omission tags) and `to_agent_json(token_budget)` (dense, ultra-compact JSON with `_omitted` tokens and explicit telemetry) across both canonical `ProjectContext` and `PreChangeBrief`.
  - REST endpoints: added `GET /api/v1/investigations/{id}/projection` (supporting `format=json|markdown` and `token_budget` ceilings) and `GET /api/v1/investigations/{id}/references/{ref_id}` (resolves and expands any shed detail on demand).
  - Contracts & Frontend UI: added `OmissionMarker`, `InvestigationProjectionResponse`, and `ReferenceDetailResponse` to `@codeatlas/contracts`. Enhanced `PreChangeInvestigationViewer` with a 3-way view switcher ("Visual Analysis", "Human Markdown", "Dense Agent JSON"), budget presets ("Uncapped", "4k", "2k", "1k", "500"), live token telemetry, copy-to-clipboard actions, and interactive omission inspection modals.
  - 100% automated test pass rate across 89 pytest tests, clean contracts compilation, and clean Next.js frontend production build.
- **Bugfix — GitHub API 301 Redirect Handling (`fix/github-fetcher-follow-redirects`)**:
  - Enabled `follow_redirects=True` across all 8 `httpx.AsyncClient` instances in `GitHubRepoFetcher` (metadata, git tree, raw blobs, commits, PRs, issues).
  - Added canonical repository coordinates resolution (`actual_owner`, `actual_repo`) for tree and raw file fetches when repos are renamed/moved.
  - Added unit test suite in `test_github_fetcher.py` covering redirect traversal and configuration.
- **Phase 4 — Task PH4-07 (Concurrent Branch Overlap & Merge Conflict Detector)**:
  - `ConcurrentOverlapDetector` in `app.investigation.concurrent_overlap`: analyzes unmerged pull requests, extracting touched files from direct PR records and linked commit file changes.
  - Multi-tier conflict classification: differentiates direct target collisions (`CRITICAL`/`HIGH`) from dependency blast-radius collisions (`MEDIUM`), generating actionable coordination recommendations.
  - Database schema & Alembic migration `0006_pr_branches_files`: added `head_branch`, `base_branch`, and `touched_files` JSONB to `pull_requests`.
  - Investigation pipeline integration: seamlessly incorporated into `InvestigationEngine.gather()` (`signals["concurrent_overlaps"]` and `ev-overlap-*`), `reason()` (open PR overlap context injected into LLM prompt), and `synthesize()` (conflict resolution checks added to `brief.recommended_checks`).
  - Distillation & Projections: rendered dedicated `### ⚠️ Concurrent In-Flight Changes` warning blocks in Human Markdown and dense JSON `concurrent_overlaps` telemetry.
  - REST endpoints: added `GET /api/v1/investigations/{id}/concurrent-overlap` and `GET /api/v1/repositories/{id}/concurrent-overlap`.
  - Contracts & Frontend UI: added `ConcurrentPROverlap` and `ConcurrentOverlapReport` to `@codeatlas/contracts`. Enhanced `PreChangeInvestigationViewer` with live interactive collision alert banners, PR chips, branch names, authors, and affected file tags.
  - 100% automated test pass rate across 96 pytest tests, clean contracts compilation, and clean Next.js frontend production build.

- **Phase 4 — Concrete Code Change Specifications & Implementation Blueprint**:
  - `Symbol` and `SourceFile` Tree-sitter AST queries in `InvestigationEngine.gather()`: extracts real function, method, and class definitions, signatures, and line spans into grounded `ev-code-*` evidence items.
  - Concrete Code Change schemas: introduced `ProposedCodeChangeOutput` and `ProposedCodeChangeSchema` with `file_path`, `symbol_name`, `action` (`modify`/`add`/`delete`/`refactor`), `description`, `signature_or_snippet`, and `affected_callers`.
  - Prompts & Reasoner LLM output: updated `REASONER_SYSTEM_PROMPT` and `build_reasoner_prompt()` to instruct models to synthesize structured code modifications alongside invariant and evidence claims.
  - Distillation & Projections: rendered `### 💻 Implementation Blueprint & Code Changes` with action tags, symbols, descriptions, code snippets, and callers in Human Markdown and dense agent JSON `code_changes` blocks.
  - Contracts & Frontend UI: added `ProposedCodeChange` to `@codeatlas/contracts`. Implemented interactive **Implementation Blueprint & Code Changes** card in `PreChangeInvestigationViewer` Next.js UI.
- **Phase 4 — Task PH4-08 (Independent Change Decomposition)**:
  - `ChangeDecomposer` in `app.investigation.decomposition`: evaluates weakly-connected components (WCC) across the induced dependency subgraph of proposed target files.
  - Modularity scoring & cluster synthesis: quantifies decoupling ratio, computes dominant component namespaces, identifies external shared dependencies, and assigns foundational ordering (models/schemas before services before UI/endpoints).
  - PR recommendations & Git branch generation: produces structured modular pull request plans with suggested PR titles (`feat(subsystem): modular update`), branch names, touched files, and independence rationale.
  - Pipeline integration: integrated into `InvestigationEngine.gather()` (`signals["decomposition"]` and `ev-decomp-*` evidence items), `reason()` (decomposition context fed to LLM prompt), and `synthesize()` (actionable modular PR split checks).
  - Distillation & Projections: rendered dedicated `### 🔀 Independent Change Decomposition & Modular PR Recommendations` blocks in Human Markdown and dense JSON `decomposition` telemetry.
  - REST endpoints: added `GET /api/v1/investigations/{id}/decomposition` returning `ChangeDecompositionReportSchema`.
  - Contracts & Frontend UI: added `ChangeCluster` and `ChangeDecompositionReport` to `@codeatlas/contracts`. Enhanced `PreChangeInvestigationViewer` with live interactive **Independent Change Decomposition & Modular PRs** card featuring modularity badges, execution order tags, branch chips, titles, and file tags.
  - 100% automated test pass rate across 109 pytest tests, ruff format/lint clean, and Next.js frontend production build clean.
- **Phase 4 — Task PH4-09 (Code Ownership & Reviewer Recommender)**:
  - `CodeOwnershipAnalyzer` in `app.investigation.ownership`: calculates authorship concentration over target and blast-radius files using historical `Commit` and `CommitFileChange` blame.
  - Exponential recency decay ($\tau = 180\text{d}$): balances historical contribution against recent maintenance activity, preventing inactive authors from eclipsing active contributors.
  - Bus factor quantification: calculates per-file and overall Bus Factor metrics (minimum contributors required to reach 75% decayed churn); classifies ownership levels into `HIGH` ($\ge 70\%$), `MEDIUM` ($40-70\%$), and `DIFFUSED` ($< 40\%$).
  - Reviewer recommendation engine: scores candidate reviewers across target file expertise ($0.60$), blast radius caller ownership ($0.30$), and recent activity ($0.10$); assigns domain roles (`PRIMARY_OWNER`, `COMPONENT_EXPERT`, `BLAST_RADIUS_GUARDIAN`) with grounded evidence rationales.
  - Knowledge loss risk warnings: alerts on inactive primary authors ($> 180\text{d}$) and single-point-of-failure bus factor alerts.
  - Investigation pipeline integration: integrated into `InvestigationEngine.gather()` (`signals["ownership"]` and `ev-ownership` evidence items), `reason()` (ownership context injected into LLM prompt), and `synthesize()` (actionable reviewer check items).
  - Distillation & Projections: rendered dedicated `### 👥 Code Ownership & Recommended Reviewers` blocks with reviewer rankings, bus factor badges, file ownership tables, and alert banners in Human Markdown and dense JSON `ownership` telemetry.
  - REST endpoints: added `GET /api/v1/investigations/{id}/ownership` returning `CodeOwnershipReportSchema`.
  - Contracts & Frontend UI: added `AuthorCommitStat`, `FileOwnership`, `ReviewerRecommendation`, and `CodeOwnershipReport` to `@codeatlas/contracts`. Enhanced `PreChangeInvestigationViewer` with live interactive **Code Ownership & Recommended Reviewers** card with bus factor badges, reviewer cards, role tags, and authorship tables.
  - 100% automated test pass rate across 123 pytest tests, ruff clean, and Next.js frontend production build clean.
- **Phase 4 — Task PH4-10 (C4 Architecture & Dependency Export)**:
  - `C4ArchitectureExporter` in `app.architecture.c4_exporter`: synthesizes portable C4 System Context, Container, and Component models directly from canonical `ProjectContext`.
  - Multi-tier Mermaid diagram generator: produces Mermaid C4Context (`C4Context`), Mermaid C4Container (`C4Container`), Mermaid C4Component (`C4Component`), and portable standard Mermaid flowchart (`flowchart TB/LR`) with container subgraphs and verified dependency edges.
  - Portable architecture document generator: automatically writes comprehensive GFM specifications ready for `ARCHITECTURE.md` including stakeholder directory, container catalog, component matrix, dependency diagrams, interface directory, and governing design constraints.
  - REST endpoints: added `GET /api/v1/repositories/{id}/architecture/c4` returning `C4ArchitectureExportResponse` and `GET /api/v1/repositories/{id}/architecture/export` streaming Markdown documents, Mermaid definitions, or C4 JSON payloads.
  - Contracts & Frontend UI: added `C4Person`, `C4System`, `C4Container`, `C4Component`, `C4Relationship`, `C4Diagrams`, and `C4ArchitectureExport` to `@codeatlas/contracts`. Implemented interactive `C4ArchitectureViewer` component in Next.js UI with diagram level switcher, copy code buttons, download links, container/component inventory, and invariant tables.
  - 100% automated test pass rate across 131 pytest tests, ruff clean, and Next.js frontend production build clean.
- **Phase 5 — Task PH5-01 (System One Client & Protocol Adapter)**:
  - Implemented `SystemOneClient` supporting the `/v1/systemone` specification (`POST /v1/systemone`) for fast, non-autoregressive decision models (originally Laya / ModernBERT on local CPU; later upgraded to Cloudflare Clef / Kev — see the System One Runtime Upgrade entry below).
  - Supported all 3 core decision primitives: `ChoiceQuestion` (categorical selection), `NoulQuestion` (probabilistic boolean yes/no), and `ScoreQuestion` (continuous/ordinal scale).
  - Calibrated probability parsing with certainty distance calculation ($\max(P, 1 - P)$) and strict confidence threshold gating ($P \ge 0.85$).
  - Graceful deterministic fallback handling on connection loss, server error, or low model confidence ($< 0.85$).
  - Single-pass `evaluate_batch()` evaluating heterogeneous questions in a single forward pass without repeated network requests.
  - Created `MockSystemOneClient` for fast, offline unit and CI testing.
  - Formulated **ADR-019 (System One Non-Autoregressive Decision Models & `/v1/systemone` Protocol Adapter)**.
  - Added configuration settings in `app.core.config`: `DECISION_MODEL_URL`, `DECISION_MODEL_ENABLED`, `DECISION_MODEL_TIMEOUT`, `DECISION_CONFIDENCE_THRESHOLD`.
  - 100% automated test pass rate across 36 pytest tests, ruff lint/format clean.
- **C4 Architecture Export & Dynamic Multi-Repo Adaptation (`feat/ph5-01-systemone-client`)**:
  - `_detect_repository_layout`: dynamically detects `frontend_app`, `backend_app`, `monorepo`, `monorepo_packages`, and `standard` layouts based on repository directories, framework configurations, and code files.
  - `_infer_component_info`: partitions files across any repository into semantic architectural components (`App Router (Pages & Routes)`, `UI Components`, `State & Lifecycle Hooks`, `Utilities & Libraries`, `Controllers`, `API Endpoints & Routing`, `Data Models & Schemas`, `Services`, `Middleware & Auth`), preventing phantom services and filtering out root configs/markdown.
  - Concrete import resolution (`RelationshipAnalyzer.resolve_import_path`): resolves `@/`, `~/`, relative `../`, and Python module imports to target files in the repository.
  - C4 Component Reference Resolver (`_find_component_for_path`): maps import targets directly to C4 component IDs and populates component dependencies, ensuring connected Mermaid `C4Component` and `C4Container` relationship edges.
  - 100% automated test pass rate across 148 pytest tests and ruff clean.
- **Phase 5 — Task PH5-02 (Architectural Symbol Role Classifier)**:
  - Defined `ArchitecturalRole` enum (`controller`, `service`, `repository`, `entity`, `middleware`, `utility`) in `app.models.symbol` and `@codeatlas/contracts`.
  - Added `architectural_role` column to `Symbol` model with Alembic migration `0007_symbol_arch_role`.
  - Extended Tree-sitter AST parser (`ASTCodeParser`) to extract symbol decorators and method names across Python and TypeScript/JavaScript.
  - Implemented `SymbolRoleClassifier` in `app.semantic.symbol_classifier` using `/v1/systemone` `ChoiceQuestion` batch evaluations with calibrated confidence gating ($P \ge 0.85$) and fast deterministic heuristic rule fallback.
  - Integrated batch symbol classification directly into `IngestionEngine` and propagated `architectural_role` onto canonical `ContextEntity` model and schemas.
  - Added `role` query parameter filter to `GET /api/v1/repositories/{id}/symbols`.
  - Enriched C4 component export with aggregated `symbol_roles` counts and `dominant_role` tagging.
  - Frontend Next.js UI integration: added interactive Role filter dropdown and color-coded role badge column in Architecture Explorer Symbols tab; surfaced dominant role badges and symbol role composition chips on C4 component cards.
  - 100% automated test pass rate across 161 pytest tests (13 new unit and integration tests), ruff clean, and clean contracts/frontend typecheck.
- **Phase 5 — Task PH5-03 (Semantic Constraint & Invariant Mining)**:
  - Implemented `SemanticInvariantMiner` in `app.semantic.invariant_miner` mining unformatted natural-language architectural rules from docs (`README.md`, `ARCHITECTURE.md`, `ADRs`, design guides) into `DesignConstraint` records.
  - Multi-primitive System One evaluation: `is_invariant` (`NoulQuestion`), `domain` (`ChoiceQuestion` classifying `security`, `concurrency`, `data_integrity`, `performance`, `deployment`, `architecture`, `testing`, `general`), and `level` (`ChoiceQuestion` determining `must`, `should`, `forbidden`, `must_not`).
  - Domain and level harmonization: mapped concurrency to performance, mapped deployment to architecture, and mapped forbidden to `MUST_NOT` with preserved semantic provenance in `extra_metadata`.
  - Calibrated probability gating ($P \ge 0.85$) with fast deterministic heuristic rule fallback for offline/disabled execution.
  - Candidate directive extractor in `EngineeringContextParser.extract_candidate_sentences` filtering out code blocks, markdown tables, HTML comments, and shell commands.
  - Integrated directly into `EngineeringContextIndexer.index_document()` and `IngestionEngine` with deduplication against explicit RFC 2119 constraints.
  - 100% automated test pass rate across 175 pytest tests (14 new unit and integration tests), ruff clean, and clean contracts/frontend production builds.
- **Phase 5 — Task PH5-04 (Git History Defect Intent Categorizer)**:
  - Implemented `CommitIntentClassifier` in `app.semantic.commit_classifier` classifying commits into semantic intents (`bugfix`, `refactor`, `feature`, `chore`, `security_patch`) and defect repair status (`is_defect_fix: noul`).
  - System One protocol integration: `ChoiceQuestion` (`commit_intent`) and `NoulQuestion` (`is_defect_fix`) with calibrated probability gating ($P \ge 0.85$) and deterministic conventional commit / keyword heuristic fallback.
  - Added database columns `commit_intent` (`VARCHAR(50)`, indexed) and `is_defect_fix` (`BOOLEAN`, default `false`, indexed) to `Commit` model with Alembic migration `0008_commit_intent_defect_fix`.
  - Extended `GitHistoryIndexer.index_commits` pipeline to batch classify incoming commits, persist intent/defect tags, and backfill existing commits.
  - Refined component milestone event type classification and exposed intent/defect fields in `FileHistoryResult`, component history, and `get_component_timeline`.
  - Integrated refined defect tags directly into Kamei defect pressure calculations in `app.history.change_risk` (`mine_defect_pressure_from_db`, `compute_defect_pressure`, `assess_change_risk`), recognizing defect repairs even without conventional "fix:" prefixes.
  - Updated `@codeatlas/contracts` (`CommitItem`, `ComponentMilestoneEvent`) and frontend UI components (`ArchitectureExplorer`, `HistoricalTimelineViewer`) with intent and defect repair badges.
  - 100% automated test pass rate across 185 pytest tests (10 new unit and integration tests), ruff clean, and clean contracts/frontend production builds.
- **Phase 5 — Task PH5-05 (C4 Container Boundary & Deployable Unit Classifier)**:
  - Implemented `ContainerClassifier` in `app.semantic.container_classifier` supporting container role classification (`api`, `web_app`, `worker`, `database`, `shared_library`, `cli_tool`).
  - System One protocol integration: `ChoiceQuestion` evaluation with calibrated probability gating ($P \ge 0.85$), batch processing, and deterministic heuristic fallback.
  - Heuristic analysis evaluating directories, code files, and package manifests (`package.json`, `pyproject.toml`, `Dockerfile`, `Cargo.toml`, `go.mod`).
  - Extended `c4_exporter.py` (`_detect_repository_layout`, `_infer_component_info`, `_detect_container_technology`, `_detect_container_description`): dynamic multi-package and monorepo layout parsing (`packages/`, `services/`, `apps/`, `libs/`, `cmd/`, `workers/`, `modules/`) without manual directory mapping.
  - Added `C4ArchitectureExporter.export_from_project_context_async` enabling non-blocking System One container boundary classification.
  - Enriched Mermaid C4 diagrams: `worker` renders as `ContainerQueue`, `database` as `ContainerDb`, and other deployable units as `Container`.
  - 100% automated test pass rate across 198 pytest tests (13 new unit and integration tests), ruff clean, and clean contracts/frontend production builds.

- **Phase 5 — Task PH5-06 (Local Container Serving & Performance Benchmark)**:
  - Added dedicated `laya` container service (`ghcr.io/nandakishorm/laya-serve:latest` on port 8081) to `compose.yaml` and `podman-compose.yml`.
  - Wired `DECISION_MODEL_URL` and `DECISION_MODEL_ENABLED` settings into backend compose environment and `.env.example`.
  - Added `check_health()` async health check endpoint verification to `SystemOneClient` and `MockSystemOneClient`.
  - Implemented CPU performance benchmark suite in `backend/tests/test_systemone_benchmark.py`: verified sub-40ms execution on local CPU for single decision primitives (`choice`, `noul`, `score`) and amortized sub-millisecond per-decision batch latency (>1,000 decisions/second).
  - Implemented end-to-end repository indexing regression suite verifying enriched metadata quality across AST symbol roles, natural language doc invariants, commit defect tags, and monorepo C4 container boundaries.
  - Verified graceful deterministic heuristic fallback when decision model is offline or disabled across all 4 indexing pipelines.
  - 100% automated test pass rate across 208 pytest tests (10 new benchmark and regression tests), ruff format/lint clean, and clean contracts/frontend builds.

- **Phase 6 — Task PH6-01 (Repository Overview & Health Indicators)**:
  - `RepositoryOverviewService` in `app.overview.service`: computes 6 deterministic repository health indicators (testing protection index, knowledge distribution / bus factor, defect pressure & stability, architectural modularity & coupling density, engineering governance / ADRs / invariants, concurrent in-flight PR activity).
  - Composite normalized 0-100 repository health score with calibrated status tiers (`HEALTHY`, `STABLE`, `ATTENTION_NEEDED`).
  - Hotspot file detection aggregating historical commit churn and defect repair tags with risk classification (`high`, `medium`, `low`).
  - Top contributors and authorship blame distribution with ownership percentage and maintainer role classification.
  - REST endpoint: added `GET /api/v1/repositories/{id}/overview` returning structured `RepositoryOverviewResponse`.
  - Contracts & Frontend UI: added `HealthMetricDetail`, `RepositoryHealthIndicators`, `HotspotFileItem`, `TopContributorItem`, and `RepositoryOverviewResponse` to `@codeatlas/contracts`.
  - Implemented interactive `RepositoryOverviewViewer` dashboard in Next.js UI as default active tab in `ArchitectureExplorer` with health score gauge, 6 indicator cards, hotspot table with 1-click investigation navigation, maintainer cards, and architectural composition metrics.
- **Phase 6 — Task PH6-02 (Architecture & Component Explorer)**:
  - `RelationshipAnalyzer`: enriched `ComponentInfo` with dominant architectural roles (`service`, `controller`, `repository`, `entity`, `middleware`, `utility`), per-role symbol distribution, cross-component inbound callers (fan-in), outbound dependencies (fan-out), contained files, and test coverage status (`guarded` vs `untested`).
  - REST endpoints: enhanced `GET /api/v1/repositories/{id}/architecture` with enriched component metadata; added `GET /api/v1/repositories/{id}/components/{component_path:path}/overview` returning structured `ComponentDetailResponse` with contained AST symbols, signatures, line spans, docstrings, callers, dependencies, test bindings, and origin commit.
  - Contracts & API Client: added `ComponentOverviewItem`, `ComponentSymbolDetail`, and `ComponentDetailResponse` to `@codeatlas/contracts` and implemented `fetchComponentDetail` in `frontend/src/lib/api.ts`.
  - Frontend SaaS Experience: created interactive `ComponentExplorerViewer.tsx` featuring high-level architecture metrics (component count, coupling density, guarded ratio, role distribution), dual view switcher (Component Directory Grid vs Coupling Topology Matrix), role/coverage filters, sort controls, and interactive component inspection modal with 1-click **Investigate Change on Component** prefill.
  - 100% automated test pass rate across 215 pytest tests (3 new unit/integration tests in `test_component_explorer.py`), ruff format/lint clean, and clean contracts/frontend production builds.

- **Phase 6 — Task PH6-03 (Historical Timeline & Evolution View)**:
  - `GitHistoryIndexer.get_component_timeline`: generalized to support repository-wide evolution timelines (`component_path="all"` or `None`) alongside component-scoped timelines.
  - Multi-dimensional timeline telemetry (`TimelineStats`): computes total milestones, total commits, ADRs count, total insertions/deletions, net churn, defect repair frequency, active authors count, date range, and milestone breakdown across `introduction`, `feature_addition`, `refactor`, `bug_fix`, `architectural_decision`, and `maintenance`.
  - Monthly activity cadence & velocity ribbon (`TimelineVelocityItem`): aggregates chronological month-by-month velocity with segmented feature, bugfix, refactor, and ADR distribution bars.
  - Touched files provenance: extracts and persists touched file paths per milestone, enabling 1-click pre-change investigation prefill directly from any historical milestone.
  - REST endpoints: added `GET /api/v1/repositories/{id}/timeline` returning `RepositoryTimelineResponse` with `stats` and enriched `GET /api/v1/repositories/{id}/components/{component_path:path}/timeline`.
  - Contracts & API Client: added `TimelineVelocityItem`, `TimelineStats`, and `RepositoryTimelineResponse` to `@codeatlas/contracts` and implemented `fetchRepositoryTimeline` in `frontend/src/lib/api.ts`.
  - Frontend SaaS Experience: elevated `HistoricalTimelineViewer.tsx` into a full SaaS Evolution View with dual scope switcher (All Repository vs By Component), executive metrics scorecard, interactive monthly cadence ribbon with 1-click month drilldown, category filter chips with live counts, defect fixes only filter, chronological sort toggle (newest/oldest), touched files inspector, copy buttons for commit hashes and citations, and 1-click **Investigate Touched Files** routing to `PreChangeInvestigationViewer`.
  - Integrated as top-level **Evolution Timeline** tab in `ArchitectureExplorer.tsx` and connected 1-click navigation shortcuts from `RepositoryOverviewViewer` and `ComponentExplorerViewer`.
  - 100% automated test pass rate across 217 pytest tests (2 new unit and integration tests in `test_evolution_timeline.py`), ruff format/lint clean, and clean contracts/frontend Next.js production builds.
- **Bugfix — C4 MongoDB & Multi-Database Verification in Architecture Exports (`fix/c4-mongodb-database-detection`)**:
  - `_detect_database_engine` in `app.architecture.c4_exporter`: multi-signal database detector inspecting AST imports, relationships, evidence snippets, connection strings (`mongodb://`, `mongodb+srv://`, `MONGO_URI`), and symbols (`MongoClient`, `Schema`, `ObjectId`, etc.).
  - Resolves issue where MongoDB repositories defaulted to generic `"Relational Database"` because file paths like `src/models/user.ts` or `src/config/db.js` omit `"mongo"`.
  - Added support for MongoDB, PostgreSQL, MySQL, SQLite, Redis, DynamoDB, Supabase, and ORMs.
  - Dynamically formats NoSQL/document database container description: `Document database storing application collections and state (MongoDB)`.
  - Updated `ContainerClassifier.heuristic_classify` in `app.semantic.container_classifier` to recognize `mongo` / `mongodb` directories and manifest dependencies.
  - Connected primary backend callers (`container_backend`, `container_core`, `container_api`) to `container_db` in C4 container and component diagrams.
  - Added 3 unit tests in `backend/tests/test_c4_export.py`. All 217 backend tests passed; clean ruff lint/format and Next.js frontend production build.

- **Phase 6 — Task PH6-04 (Change-Investigation Entry Flow & Multi-Target Selector)**:
  - Repository Files API: Added `GET /api/v1/repositories/{id}/files` endpoint and updated symbol listing endpoint to join `SourceFile` and populate canonical `file_path`.
  - Deterministic Pre-Flight Impact Preview (`InvestigationEngine.preview_impact`): Computes blast radius, reach-ranked guarding test count, Kamei JIT change risk score/tier, defect pressure score, concurrent open PR collisions, and governing invariant count in <100ms with 0 LLM calls or DB writes.
  - REST endpoints: Added `POST /api/v1/investigations/preview-impact` endpoint accepting target files, symbols, and change description.
  - Contracts & API Client: Added `RepositoryFileItem`, `PreFlightImpactRequest`, `PreFlightImpactResponse`, and optional `filePath` on `SymbolItem` in `@codeatlas/contracts`, and added `fetchRepositoryFiles` and `previewInvestigationImpact` in `frontend/src/lib/api.ts`.
  - Frontend SaaS Entry Flow: Built `InvestigationEntryFlow.tsx` replacing legacy manual typing card with:
    - 3-mode selector: Accessible combobox over AST files and symbols with fuzzy autocomplete and keyboard navigation (`ArrowUp`, `ArrowDown`, `Enter`, `Escape`), 1-click Component-Scoped selector auto-populating canonical component files, and In-Flight PR selector with live concurrent target collision badges.
    - Intent Presets: 1-click query framing chips ("Refactor API", "Schema Migration", "Bug Fix", "Add Endpoint", "Security Patch").
    - Pre-flight Impact Scorecard: Instant blast radius, guarding tests count, change risk tier, and PR collision warning banner, plus "Copy Impact Summary" action.
  - 100% automated test pass rate across 221 pytest tests (4 new unit/integration tests in `test_investigation_entry_flow.py`), ruff format/lint clean, and clean contracts and Next.js frontend production builds.
- **Phase 6 — Task PH6-05 (Pre-Change Investigation Brief Interactive UI)**:
  - Executive decision header: 4 high-signal summary tiles (Blast Radius size, Quantitative Risk Tier, Invariants at Risk, Guarding Tests Count) derived from `selectedInv.evidence` metadata with `projection.contentJson` fallback, tolerant of both camelCase and snake_case payloads.
  - Progressive disclosure layout: primary scannable blueprint (recommended checks, affected callers, reach-ranked test priorities, invariant warnings, code-change cards, PR collisions) with secondary expandable drawers for Kamei mathematical breakdown ($LA, LD, NF, ND, NS, H(P)$, defect pressure), Shannon churn entropy, modular PR split decomposition, and the full evidence catalog.
  - Ownership & reviewer cards with maintainer role badges, recency/decay rationale, `mailto:` contact links, copy-email actions, and a collapsible File Authorship drawer.
  - Accessible 3-way projection switcher (`role="tablist"`, arrow-key navigation): Visual Analysis, rendered/raw Human Markdown GFM, and Dense Agent JSON, with 1-click token budget presets (Uncapped, 4k, 2k, 1k, 500), live token telemetry, copy and download export controls, and `Esc`-dismissing omission-reference modal.
  - Backend alignment: `InvestigationEngine` now always persists a full `blast-radius-analysis` evidence record when target files exist (including target-only changes with no callers); `_reconstruct_brief_data()` widened to restore `guarding-tests`, `blast-radius-analysis`, `synthesized-invariants`, and co-change evidence, deduplicates constraints, and synthesizes non-empty `recommended_checks` from blast radius, untested changes, overlaps, ownership, and invariants.
  - Added `backend/tests/test_brief_ui_projection.py` covering blast-radius/guarding-test signal reconstruction into the projection and target-only blast-radius persistence.
  - 100% automated test pass rate across the full backend pytest suite, ruff format/lint clean, and clean contracts/Next.js frontend production builds.
- **Phase 6 — Task PH6-06 (Evidence Navigation, Deep Links & Source Inspector)**:
  - Accessible source inspector modal over indexed evidence snippets: syntax-highlighted code via a dependency-free deterministic tokenizer, line numbers, repository/path breadcrumb, `role="dialog"`/`aria-modal`, focus move on open and restore on close, and `Esc` dismissal.
  - GitHub deep links: validated blob URLs with line anchors, commit/PR/issue URLs, external-link icons, and descriptive `aria-label`s. Unresolvable hops are omitted rather than fabricated.
  - Compact provenance trace pills per claim (`Claim › evidence › commit › PR › issue › ADR`), resolving only hops present in cited evidence metadata.
  - Blast-radius cross-tab shortcuts: target-aware jumps into Component Explorer (pre-filled search), Architecture Topology (focused edges with clear-focus banner), and Evolution Timeline (resolved to the matching major component).
  - Backend provenance fix: persisted claims now remap logical evidence citations (`ev-code-3`) to stored evidence UUIDs at write time, with a legacy ordinal fallback in the frontend.
  - Added `backend/tests/test_brief_ui_projection.py::test_claim_citations_are_remapped_to_persisted_evidence_ids`; full backend suite `229 passed`, ruff clean, `npm run typecheck` and `next build` clean.
- **Phase 6 — Task PH6-07 (Unknowns, Risk & Confidence Presentation)**:
  - High-contrast, dismissible **Unknowns & Risk Alerts** card in `PreChangeInvestigationViewer`: callouts for unindexed external dependencies (resolved via `GET /api/v1/repositories/{id}/dependencies` per target file), ambiguous queries / unresolved targets, missing test coverage (untested changes + stale guarding tests), concurrent in-flight PR collisions, high-risk architectural roles, and claims with incomplete evidence backing; projection `unknowns` surfaced in the UI; explicit remediation guidance per alert; reset + re-show on investigation change.
  - Accessible **Model Confidence** meter: dual progress bars (`role="progressbar"`, aria min/max/now) for model confidence and citation coverage with numeric percentages, groundedness rating badge (`HIGH`/`MODERATE`/`LOW`/`UNVERIFIED`), and cited/unsupported claim counts; `InvestigationClaim.confidence` mapped end-to-end (backend schema already persists it; `@codeatlas/contracts` + `mapInvestigation` updated) with conservative classification-based fallback for legacy claims.
  - **Architectural role impact** warnings: per-target role badges resolved from indexed `ArchitectureOverview.majorComponents` (longest-prefix ownership, `dominantRole` or `symbolRoles` fallback); high-risk `entity`/`middleware` roles flagged; `architecture` prop wired from `ArchitectureExplorer`.
  - **Missing evidence** warnings: per-claim `Missing evidence` badge + aggregated alert when claims are uncited or lack AST (`code` + `path`) or historical (`commit`/`pull_request`/`issue`) backing; claim-level confidence display; `resolveClaimEvidence` extracted (legacy `ev-*-N` ordinal fallback preserved).
  - New pure logic module `frontend/src/lib/investigationRisk.ts`.
  - Frontend unit tests: added minimal test runner (`sucrase` + Node `node:test`, `npm test` in `frontend/`); `frontend/tests/investigationRisk.test.ts` — 16 tests, all passing.
  - Verification: full backend suite `229 passed`, ruff-clean baseline unaffected, `@codeatlas/contracts` build, `npm run typecheck`, `next build`, `npm test` clean.
- **Phase 6 — Task PH6-08 (GitHub App Integration — OAuth, Webhooks & Read-Only Sync)**:
  - Minimal read-only GitHub App client (`backend/app/integrations/github_app.py`): app JWT (RS256, lazy PyJWT import), installation access tokens, installation repository discovery, OAuth code exchange, and user/installation lookups. `is_read_only_permissions()` rejects any non-`read`/`none` grant; `verify_webhook_signature()` validates `X-Hub-Signature-256` with constant-time HMAC comparison.
  - GitHub App manifest endpoint (`GET /api/v1/github/app/manifest`) declaring read-only `contents`/`metadata`/`issues`/`pull_requests` permissions and `installation`, `installation_repositories`, `push`, `pull_request` events.
  - OAuth + installation flow: `GET /oauth/start` → GitHub authorize → `GET /oauth/callback` (signed, expiring state), `GET /install/start` (session-bound signed state) → `GET /install/callback`; HttpOnly signed session cookie (`app/core/session.py`) with `SESSION_SECRET`; `GET /session` and `GET /installations` return only installations bound to the signed-in login.
  - Verified, idempotent webhook endpoint (`POST /api/v1/github/webhook`): requires configured secret and `X-GitHub-Delivery`, records deliveries for dedupe, handles `installation` (created/deleted/permissions), `installation_repositories` (add/remove), `push` (queued resync) and `pull_request` (state/title/labels update). Payloads are never logged raw.
  - Persistence: `github_installations`, `github_installation_repositories`, `github_webhook_deliveries` models + Alembic `0009_github_app`; installation sync reuses existing `GitHubRepoFetcher` + `IngestionEngine` + history linkers, refuses sync when an installation holds write permissions, and records `blocked_read_only`/`failed` status instead of silently proceeding.
  - Frontend: `GitHubAppConnection` panel on the home page showing configured/unconfigured state, GitHub sign-in, session-bound installation status (read-only/write badge, repo count, suspended), install action, sign-out, and OAuth/installation result messaging; contract types added to `@codeatlas/contracts`.
  - Config/env: `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, `GITHUB_APP_SLUG`, `GITHUB_APP_NAME`, `GITHUB_APP_WEBHOOK_SECRET`, `GITHUB_OAUTH_REDIRECT_URL`, `BACKEND_PUBLIC_URL`, `FRONTEND_URL`, `SESSION_SECRET`; `pyjwt[crypto]` dependency; documented in `.env.example`, `compose.yaml`, and `podman-compose.yml`.
  - Tests: `backend/tests/test_github_app.py` — 16 tests covering signature verification, permission classification, signed session tamper/expiry, webhook secret/signature/delivery validation, idempotent duplicate delivery, installation create/delete, write-permission flagging, pull-request webhook updates, manifest read-only declarations, OAuth/install auth requirements, and session status.
  - Verification: full backend suite `245 passed`, `ruff check` + `ruff format --check` clean, `@codeatlas/contracts` `tsc`, `npm test` 16/16, `npm run typecheck`, `next build` clean; migration `0009_github_app` applied to the local Podman database; live endpoints verified (`/session`, `/app/manifest`, `/install/start` → 401, `/webhook` without secret → 503); UI panel browser-verified with no console errors.
- **Phase 6 — Task PH6-09 (Multi-Tenant Data Isolation & Authorization)**:
  - New tenancy models: `Tenant` (personal/organization), `User`, `Organization`, and `Membership` with `owner`/`admin`/`member`/`viewer` roles; Alembic `0010_tenancy`.
  - Added nullable `tenant_id` to `repositories` and `github_installations` for compatibility-safe migration. Legacy rows with `NULL` tenant are invisible to every tenant; on GitHub login they are claimed only when the verified login owns the repository or originally installed the GitHub App.
  - Signed-session principal (`app/core/auth.py`): validates `SESSION_SECRET` payload, loads `User` + `Membership` + `Tenant`, exposes the active tenant and role, and rejects stale sessions (including pre-PH6-09 cookies).
  - Router-level `authorize_tenant_path` guard on repositories, history, engineering, and investigations routers: repository/investigation path IDs are resolved and checked against the caller's tenant before any handler runs; cross-tenant reads return `404` to avoid existence leaks.
  - Role enforcement: repository creation/connection/reindex/ingest, history ingestion/hydration, engineering ingestion, investigation creation/runs require `member` or higher; viewers are read-only.
  - GitHub OAuth now provisions/refreshes a personal workspace and owner membership, stores `user_id` + `tenant_id` in the signed session, and binds installations/organizations/repositories to that tenant. Install callbacks reject installations or organizations already owned by another workspace.
  - Webhook sync is tenant-aware: unknown installations remain unassigned and are not synced; repo creation requires an installation tenant; sync tasks refuse repositories that do not match the installation's tenant.
  - Frontend API calls now send credentials (`apiFetch` with `credentials: "include"`) so repository/investigation data is loaded under the signed session.
  - Tests: `backend/tests/test_tenant_isolation.py` covers repository/investigation cross-tenant `404`s, tenant-scoped listing, tenant assignment on create, viewer write denial, unauthenticated `401`, and "denied request creates no row". Test harness seeds a default principal and auto-assigns the default tenant for legacy fixtures.
  - Verification: full backend suite `254 passed`, ruff clean, `@codeatlas/contracts` `tsc`, `npm test` 16/16, `npm run typecheck`, `next build` clean; migration `0010_tenancy` applied to the local Podman database; live unauthenticated `/api/v1/repositories/` returns `401` and `/api/v1/github/session` remains unauthenticated-safe.
- **Phase 6 — Task PH6-10 (Asynchronous Indexing Workers)**:
  - Redis-backed ARQ worker (`backend/app/workers/`) and dedicated `codeatlas-worker` container; Redis service added to `compose.yaml` and `podman-compose.yml`.
  - Durable `indexing_jobs` table + Alembic `0011_indexing_jobs`: repository/tenant, kind (`reindex`/`sync`), status, stage, progress, attempts, max attempts, ARQ job id, error, and timestamps.
  - `POST /api/v1/repositories/{id}/reindex` now returns `202` with a queued job (deduplicating active jobs) instead of blocking on GitHub fetch/AST/history work. `GET /api/v1/repositories/{id}/indexing-status` exposes tenant-scoped progress.
  - Worker stages: `queued` → `cloning` → `ast_parsing` → `history_indexing` → `complete`/`failed`; bounded retries (`INDEXING_JOB_MAX_ATTEMPTS`, default 3); tenant and read-only installation checks before repository access.
  - GitHub App installs and webhooks now enqueue `sync` jobs instead of using FastAPI `BackgroundTasks`; queue outages are logged and do not fail webhook delivery.
  - Frontend re-index flows in the home page and architecture explorer queue a job, poll status, show stage/progress, and refresh once complete. `IndexingJob` contract type and `waitForIndexingJob` helper added.
  - Tests: `backend/tests/test_indexing_jobs.py` covers queueing, active-job dedupe, queue-unavailable `503`, successful worker progress, bounded retries/final failure, tenant-scoped status, and provisioning idempotency.
  - Verification: full backend suite `260 passed`, ruff clean, `@codeatlas/contracts` `tsc`, `npm test` 16/16, `npm run typecheck`, `next build` clean. Local Podman stack now runs Redis and `codeatlas-worker`; live re-index verified progressing `queued` → `cloning` → `history_indexing` → `complete` with repository status returning to `ready`.
- **Phase 6 — Task PH6-11 (Rate Limiting, Token Tracking & Cost Controls)**:
  - Redis fixed-window API rate limiter (`backend/app/core/rate_limit.py`) with signed-session/IP keys, `X-RateLimit-*` headers, `429` + `Retry-After`, health/docs/webhook exclusions, socket timeouts, and fail-open behavior when Redis is unavailable.
  - Tenant monthly budgets (`monthly_token_budget`, `monthly_cost_budget_usd`) and durable `usage_records` table + Alembic `0012_usage_budgets`; records provider/model, prompt/completion/total tokens, model calls, latency, and estimated USD cost.
  - Investigation runs check both budgets before any model call (`429` when exhausted) and record usage after completion with configurable per-million input/output rates.
  - `GET /api/v1/usage/summary` returns tenant-scoped current-month totals, budget percentages, investigation count, and per-model breakdown.
  - Frontend `UsageDashboard` on the home page with monthly token/cost progress bars, model calls, investigation count, and per-model cost breakdown; `UsageSummary`/`ModelUsage` contracts and API mapper added.
  - Tests: `backend/tests/test_rate_limit.py` (thresholds, middleware `429`/headers, fail-open) and `backend/tests/test_usage.py` (cost estimation, summary aggregation, tenant-scoped endpoint, budget exhaustion, usage recording on run, over-budget run blocking).
  - Verification: full backend suite `269 passed`, ruff clean, `@codeatlas/contracts` `tsc`, `npm test` 16/16, `npm run typecheck`, `next build` clean; migration `0012_usage_budgets` applied locally; live `/api/v1/usage/summary` returns tenant budgets and rate-limit headers appear on repository requests.
- **Phase 6 — Task PH6-12 (Caching Layer & Security Audit Logging)**:
  - Tenant/repository-version-scoped Redis response cache (`backend/app/core/cache.py`) for repository overview, architecture, component overview, timeline, and C4 exports; write paths and worker completion increment the repository cache version; cache failures fail open.
  - Append-only `audit_logs` table + Alembic `0013_audit_logs` with tenant/user, action, resource, status, IP/user-agent, and scrubbed metadata.
  - Audit service (`backend/app/core/audit.py`) recursively removes secret-like keys/values, authorization/cookie data, prompts, snippets, and raw source; records repository/investigation access (success and denied), investigation runs, ingestion, OAuth workspace provisioning, and GitHub installation events.
  - Owner/admin-only `GET /api/v1/audit/recent` with tenant isolation and optional action filter.
  - Config/env: `CACHE_ENABLED`, `CACHE_TTL_SECONDS`, `AUDIT_LOG_ENABLED`.
  - Tests: `backend/tests/test_cache.py` (hit/miss, invalidation, tenant-scoped keys, fail-open) and `backend/tests/test_audit.py` (metadata redaction, scrubbed persistence, access/denied audit, tenant-scoped recent logs).
  - Verification: full backend suite `277 passed`, ruff clean, Compose configs valid, migration `0013_audit_logs` applied locally; live architecture requests populate cache keys and `/api/v1/audit/recent` returns the caller's access events.
- **System One Runtime Upgrade — Cloudflare Clef & High-ROI Groundedness (`feat/cloudflare-clef-systemone`)**:
  - Updated `backend/app/semantic/systemone.py` and `SystemOneClient` (`backend/app/semantic/client.py`) to support **Cloudflare Workers AI Clef** (`@cf/cloudflare/clef-flash` 9B default, `@cf/cloudflare/clef` 27B) alongside local **Kev** (`/v1/systemone`): `criteria` wire mapping, Workers AI `result` envelope unwrapping, 64-question batch chunking, missing-credential graceful fallback, `Authorization: Bearer` auth, and Cloudflare `/ai/models/search` + Kev `/v1/models` health checks.
  - Added `DECISION_MODEL_INDEXING_ENABLED=false` default toggle (`SystemOneClient.for_indexing()`): keeps repository indexing on 0ms deterministic heuristics (0 Neurons) unless explicitly enabled, avoiding wasted zero-shot AST symbol calls.
  - Wired Cloudflare Clef into `InvestigationEngine.verify()` (`backend/app/investigation/planner.py`) to perform batch semantic entailment verification over cited evidence, downgrading unsupported `FACT` claims to `INFERENCE` and surfacing groundedness warnings in `unknowns`.
  - Added `DECISION_MODEL_PROVIDER` (`cloudflare`), `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_AUTH_TOKEN`, `DECISION_MODEL_NAME` (`clef-flash`), `DECISION_MODEL_API_KEY`, `DECISION_MODEL_URL` (`https://api.cloudflare.com/client/v4`), and `DECISION_MODEL_TIMEOUT` (`10.0`) in `app.core.config`, `.env.example`, `compose.yaml`, and `podman-compose.yml`.
  - Updated `DECISIONS.md` (ADR-019) and `ARCHITECTURE.md` (Section 21), and added Cloudflare Clef + `verify()` entailment tests in `test_systemone_client.py` and `test_investigation_engine.py`.

- **Frontend redesign — "Core Log" visual world (`feat/redesign-core-log`)**:
  - Replaced the generic slate/indigo dashboard with a dark shale core-logging system: self-hosted Archivo + Archivo Narrow, semantic tokens (`ground/well/panel/ink/rule/ochre/iron/verd/silt/warn`), rectilinear panels, hairline ledgers, tabular figures.
  - New signature **Core Column** on Overview: quarters as strata (newest at top, height = commit volume), iron field for defect share, peak-churn marker, depth tape, real component-introduction horizons from commit file changes, and a selected-sample ledger of actual commits.
  - Rebuilt the app shell: grouped section rail (Structure / Provenance / Synthesis / Intake), repository + health header, deep-linkable sections (`#section` / `?section=`), restructured intake/connect screen.
  - Restructured Overview, Components (defaults to coupling table), Symbols, Relationships, Engineering Context, ProjectContext, Change Investigation entry, Git History, and Add/Index into ledgers; removed phase badges, gradient text, emoji glyph icons, nested cards, and decorative grid/gradients. Preserved every API call, contract, state machine, and product claim.
  - Verification: `npm run typecheck`, `npm test` 16/16, `next build` clean; first-viewport checks pass at 1440×900 and 390×844; detector clear after fixing the grid-background finding; `DESIGN.md` + `.impeccable/design.json` written from the built system.
- **Frontend aesthetic replacement — "Sectional Chart" visual world (`feat/redesign-core-log`)**:
  - Replaced the Core Log palette, which echoed ConvertZone's dark console + amber system, with a chart-paper sectional-chart world: `#EFEBDD` ground, near-black chart ink, airspace magenta as the working accent, water cobalt for structure, terrain green for clear, restricted red for risk, hairline neatlines, and a faint page graticule.
  - New signature **Route profile** on Overview replacing the Core Column: quarters as stations on a horizontal route (oldest left), commit volume above the line, restricted-airspace hatch below for defect share, station rings, peak-churn triangle, first-sighting diamonds, and a selected-waypoint ledger of real commits. A single indexed quarter renders as one centred station.
  - Shell rebuilt as a chart title block: route mark, wordmark with "Sectional · pre-change" subtitle, aerodrome selector with branch, edition tag, 2px ink rule; the work-area rail became a colour-keyed legend (no numbered tabs).
  - Intake rebuilt around an investigation route strip; disabled primary buttons and the empty investigation state corrected for the light palette; Mermaid switched to its light base theme.
  - `DESIGN.md` and `.impeccable/design.json` rewritten from the built system. Verification: typecheck, 16/16 frontend tests, `next build` clean, detector clear; reviewed at 1440×900 and 390×844 plus Structure, History, Engineering Context, and Investigation views.
- **Sectional Chart section-alignment pass (`feat/redesign-core-log`)**:
  - Aligned every remaining work area to the Sectional Chart system: Structure (Components grid/topology, Symbols, Relationships, C4 export), History (Evolution, Commits, Lineage, Pull requests, Issues, Search & evidence), Context (Engineering context, ProjectContext), Investigation, and Add/index.
  - Replaced legacy card grids with divided metric strips (C4 summary, investigation blast radius, Kamei metrics, health), removed non-overlay `shadow-lift` and `rounded-xl`/`lg` card shells, and kept panels square with 1px neatlines.
  - Reserved magenta for the route and active navigation: kind, relationship-type, commit-hash, and evidence chips are neutral; PR state now maps merged→green, open→cobalt, closed→red, and issue state maps closed→green, open→warning.
  - Fixed ProjectContext provenance overflow, added a proper Lineage empty state, and aligned the Mermaid C4 diagram (external-system cobalt fill, cream text on magenta nodes) with the chart palette.
  - Verification: `npm run typecheck`, `npm test` 16/16, `next build` clean, detector clear; desktop views reviewed live at 1440 and intake at 390×844; Lighthouse accessibility 100 on Overview, Components, Symbols, C4, Commits, Pull requests, Search & evidence, Engineering context, ProjectContext, Investigation, and Add/index after contrast, meter-label, select-label, and heading-order fixes; `tests/test_c4_export.py` 20 passed, ruff clean.
- **Navigation simplification — task-first information architecture (`feat/redesign-core-log`)**:
  - Reduced the visible navigation to the human workflow: Overview; Structure (Components only); History (Timeline, Commits, Pull requests, Issues); Decisions (Engineering context only); Investigation. Add/index stays a utility.
  - Moved internal or secondary views out of the tab rows into header actions: Find symbol, Relationships, C4 diagrams (Structure); Search, Trace lineage (History); Agent context (Decisions). Deep links and `?section=` routes still resolve, and hidden views keep their breadcrumb label.
  - Renamed area Context → Decisions and facet Evolution → Timeline, ProjectContext → Agent context, Search & evidence → Search; added a one-line purpose under each area title so users know what the area is for.
  - Quietened the Engineering Context section index (Summary, ADRs, Constraints, Documents, Search) into a text index with a magenta underline instead of pill tabs; fixed singular/plural on the component count.
  - Verification: `npm run typecheck` clean; Structure, History, Decisions, and Investigation reviewed at 1440 and 390; detector clear.
- **Investigation entry redesign — "flight plan" pass (`feat/redesign-core-log`)**:
  - Removed the duplicate page intro and card header; the area purpose line is the only explanation. Target type is a tablist of sentence-case tabs, and Run investigation lives in the card title row, disabled until a target and intent exist.
  - Target selection no longer overwrites hand-written intent. Auto-prefills offer Undo, examples appear only after a target resolves (as one select), and a run requires a resolved target.
  - Impact preview is now a reserved 2×2 strip (blast radius, guarding tests, change risk, open PRs) with explicit loading, empty, and error states plus retry; autocomplete results render inline instead of covering the form; repository load failures show a retry; history refreshes after a run.
  - Copy and accessibility: plain labels and sentence case, no provider name in the run state, neutral required marker, 44px controls, tablist and combobox ARIA, sr-only h1, and contrast fixes inside the brief.
  - Verification: `npm run typecheck`, `npm test` 16/16, `next build` clean, detector clear; reviewed at 1440×900 and 390×844 against the indexed repository.
- **Investigation page — no stacked cards, one scroll (`feat/redesign-core-log`)**:
  - Removed the four independent vertical scrollers on the page (autocomplete results, component picker, PR picker, investigation history). Autocomplete now shows up to eight results; components show four with "Show all 8 components"; pull requests show three with a show-all link.
  - Replaced the separate Investigation History card with a compact **Recent investigations** selector in the page bar, so the history no longer stacks beneath the form. Selecting an entry opens its brief; the count is shown beside it.
  - On mobile, a **Plan / Brief** switch shows one pane at a time, so the brief is never buried beneath the whole form. Desktop keeps the two side-by-side panes.
  - Removed the nested scroll inside the reference-inspector modal body so the modal owns its own scroll. The document is now the only page-level scroll.
  - Recorded the rule in `DESIGN.md`: one scroll per page; long lists use a short slice plus a show-all link, or narrow by typing.
  - Verification: typecheck clean, 16/16 tests, `next build` clean, detector clear; reviewed at 1440×900 and 390×844 in both Plan and Brief states.
- **Investigation brief — one document, not a card stack (`feat/redesign-core-log`)**:
  - Wrapped the whole brief in a single paper panel and dissolved its top-level sections into 1px-ruled sections (header, metrics, projection switcher, signals, blueprint, evidence, claims).
  - Merged the unknowns and confidence cards into one bordered signal region; nested wells remain only for code, diffs, and alert fields.
  - Kept the desktop two-pane layout and the mobile Plan/Brief switch; the right pane now balances the single plan card on the left.
  - Verification: typecheck clean, 16/16 tests, `next build` clean, detector clear; reviewed first viewport and mid-document scroll states.
- **Investigation layout — brief owns the width (`feat/redesign-core-log`)**:
  - When a run is selected, the brief now spans the full content width and the plan collapses into a **Latest run** strip with a New investigation action; the empty 5-column plan gutter is gone.
  - Starting or selecting a run on mobile shows the brief; Plan/Brief still switches panes on small screens. Prose inside the full-width document is capped at 75ch.
  - Verification: typecheck clean, 16/16 tests, `next build` clean, detector clear; reviewed the full-width brief and the reopened plan at 1440×900.
- **Investigation reading layout — sticky contents rail (`feat/redesign-core-log`)**:
  - Added a 3-column **Contents** rail beside the 9-column brief on wide screens (Signals, Blueprint & blast radius, Guarding tests, Ownership, Claims, Statistics). It is sticky, tracks the section in view with an underlined active state, and smooth-scrolls to anchors with a 96px scroll margin.
  - The left column is no longer empty space while reading; the Latest run strip and New investigation action stay above. Mobile keeps the Plan/Brief switch and hides the rail.
  - Verification: typecheck clean, 16/16 tests, `next build` clean, detector clear; reviewed the reading layout at 1440×900.
- **Investigation page — mission rail and one reading surface (`feat/redesign-core-log`)**:
  - Merged the Mission summary and Contents into one 3-column rail panel: target, status, risk, affected files, guarding tests, open PRs, confidence, plus the section index. The 9-column brief sits beside it.
  - Removed the separate Latest run strip; New investigation moved to the top bar beside the Recent investigations selector. No redundant horizontal bar between the page header and the document.
  - The Contents rail now switches sections instead of scrolling: only Signals, Blueprint, Tests, Ownership, Claims, or Statistics renders at a time, so the brief no longer becomes a three-screen document. Active section is underlined; the brief scrolls back to its top on switch.
  - Verification: typecheck clean, 16/16 tests, `next build` clean, detector clear; reviewed at 1440×900.
- **Investigation brief — only what is needed (`feat/redesign-core-log`)**:
  - Removed run telemetry (tokens, latency), run ID, token-budget presets, the Visual/Markdown/JSON projection switcher, concrete code-change specifications, the file-blame breakdown, and the statistical telemetry drawers from the reading view. A single Export action stays in the header.
  - Removed Statistics from the Contents rail (six sections down to five) and stopped printing internal `claim-*` IDs inside risk alerts; the Claims section carries them.
  - The page now ends after the selected section: status, summary, target, blast radius, risk, tests, and signals. Verification: typecheck clean, 16/16 tests, `next build` clean, detector clear; reviewed in the in-app browser.
- **Blast radius block redesign (`feat/redesign-core-log`)**:
  - Replaced the nested `bg-well` card and seven-chip “Affected subsystems” row with a ruled subsection: title with `0 callers · 9 dependencies`, affected subsystems as one wrapped line, upstream callers as an arrow list, and outbound dependencies as a single-column arrow list.
  - Full dependency paths now wrap instead of truncating; the “Inspect affected code” row uses sentence case.
  - Verification: typecheck clean, 16/16 tests, `next build` clean, detector clear; reviewed live in the in-app browser.
- **History monthly activity graph (`feat/redesign-core-log`)**:
  - Made the values legible: commits per month, a legend with distinct colours (feature cobalt, bug fix red, refactor green, ADR ochre, other neutral), and an "other" segment so each stack sums to the month's total.
  - Removed the 20% minimum bar height (it exaggerated quiet months), filled missing months so gaps are visible, capped the view to the last 12 months, and hid the whole block when fewer than two months have activity.
  - Confirmed why the one-month repo showed a single bar: 30 commits over 8 days (2026-08-11 → 2026-08-18) with +8,409/−10,403 lines. The stats tiles already carry that; the monthly chart added nothing, so it is hidden for that repository. Clicking a month still filters the milestone list.
  - Verification: typecheck clean, 16/16 tests, `next build` clean, detector clear; validated a one-month repo (hidden) and a two-month repo (graph with legend and gap-filled months) in the in-app browser.
- **GitHub App repository picker (`feat/redesign-core-log`)**:
  - Installations in the GitHub App panel now expand into their repositories. Each row shows full name, index status, file count, and symbol count, with an **Index / Re-index** action that queues the existing durable re-index job and polls status.
  - Added a repository filter, an initial view of eight repositories, and “Show all N repositories”/“Show fewer”.
  - New backend `GET /api/v1/github/installations/{installation_id}/repositories` returns only the caller tenant’s installation repositories, joined to local repository status; cross-tenant access returns 404.
  - Verification: 34 backend tests passed (GitHub App, tenant isolation, fetcher), ruff clean, frontend typecheck/tests/build clean; picker reviewed in the in-app browser with 60 repositories.
- **Repository switcher cleanup (`feat/redesign-core-log`)**:
  - Renamed the masthead label **Aerodrome → Repository**; the selected repository is the workspace for every area.
  - After indexing a repository from the GitHub picker, the page now refreshes the repository list, selects the indexed repo as active, closes the connect panel, and confirms “Repository indexed and set as active.”
  - Verification: frontend typecheck, 16/16 tests, `next build` clean; header and picker reviewed in the in-app browser.
- **Dark mode — Night chart (`feat/redesign-core-log`)**:
  - Added a full dark token set (ground/well/panel/ink/rule/state colours) under `.dark`, with `color-scheme: dark`, a dimmed graticule, and an `--on-accent` token so magenta buttons keep contrast in both themes.
  - Added a sun/moon toggle in the masthead. It follows `prefers-color-scheme` on first visit, persists the choice in `localStorage`, and applies before hydration via an inline head script.
  - Mermaid diagrams now observe the theme and re-render with dark variables; all accent buttons across the app use `text-on-accent`.
  - Verification: frontend typecheck, 16/16 tests, `next build` clean, detector clear; toggled light ↔ dark in the in-app browser and confirmed persistence across reload.

## Remaining

- **Phase 7**: Grounding & Decision-Model Value — PH7-01 through PH7-05 complete.
- **Phase 8**: Evaluation & Production Hardening — implementation complete; follow-ups open: live cost/latency SLO tuning (free live model 95–157s vs <5s), model-specific cost rates, external deployed pen test, production vendor observability endpoints.
- **Phase 9**: Model Context Protocol (MCP) Integration — next; also open Phase 4 focused workflows `why_does_this_exist` / `trace_feature` planned alongside MCP tools.

## Blockers

None known.

## Next Action

Tune live-provider investigation cost/latency (or select faster model/prompt budget) and run deployed-environment pen test; then begin Phase 9 — MCP Integration.

Note: Phase 4 core engine (PH4-01–PH4-10) is complete, but the focused
"**Why Does This Exist?**" and "**Feature Archaeology**" workflows remain open and
are planned to ship alongside the Phase 9 MCP tools (`why_does_this_exist`,
`trace_feature`). Phase 4's Definition of Done is therefore not yet fully met.

## Session Rule

Update this file after meaningful development sessions. If work is incomplete,
keep the task in progress, record blockers, and set the next actionable step.

Do not advance phases until the current phase definition of done is satisfied.

## Architecture Principle

There is one canonical `ProjectContext`. Current-system, historical, and
engineering evidence enrich the same model. Human UI and AI/agent consumers
receive scoped views of that model.

## Last Updated

2026-12-29



