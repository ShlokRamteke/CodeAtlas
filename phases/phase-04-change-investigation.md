# Phase 4 — Change Investigation Engine (Core Complete)

## Goal

Turn current-system, historical, and engineering context into the core
**Pre-Change Investigation** workflow: help developers understand what they are
about to change, why the relevant code exists, how it evolved, what depends on
it, and what consequences or hidden constraints should be considered before
implementation.

This is the key product differentiator.

## Prerequisites

Phase 3 complete.

## Core Investigation Pipeline

```text
Change Intent ("Replace Stripe integration with another payment provider")
    ↓
Target Identification
    ↓
Dependency / Caller Expansion (blast radius)
    ↓
Tests + API + Configuration Mapping
    ↓
Historical Changes & Origin Commits
    ↓
PRs / Issues / ADR Decisions
    ↓
Co-change / Hidden-coupling Signals
    ↓
Evidence Ranking
    ↓
Bounded LLM Synthesis (1–3 model calls)
    ↓
Verification & Citation Checks
    ↓
Pre-Change Investigation Brief
```

## Tasks

### 1. Investigation Engine
- [x] **PH4-01: Bounded Investigation Engine & Planner** *(Completed)*
  - Build a bounded investigation state machine with strict 1–3 model call limits.
  - Parse change intent (natural language query, diff, or file list) into normalized targets.
- [x] **PH4-02: Blast Radius & Co-Change Hidden Coupling** *(Completed)*
  - Compute static upstream and downstream call graph reachability.
  - Mine Git commit diff co-changes to identify hidden coupling partners (frequency $> 60\%$, $\tau = 180\text{d}$ half-life decay).
  - Flag unexplained coupling warnings when proposed changes omit historical partner files.

- [x] **PH4-03: Quantitative Change Risk & Defect Pressure** *(Completed)*
  - Compute Kamei empirical metrics ($LA, LD, NF, ND, NS$).
  - Calculate Shannon churn entropy ($H(P)$) to score dispersion vs focus.
  - Mine historical defect pressure (20,000-commit deep walk with exponential recency decay $\tau = 365\text{d}$).
- [x] **PH4-04: Guarding Test & Verification Gap Analyzer** *(Completed)*
  - Map static call paths and dependencies from tests to modified symbols and files.
  - Compute reach-ranked test ordering (tests exercising the highest number of changed files prioritized).
  - Detect *Untested Changes* and *Stale Test Candidates*.

- [x] **PH4-05: Intent Archaeology & Invariant Synthesis** *(Completed)*
  - Link ADRs, RFC 2119 design invariants, PR rationale, and origin commits.
  - Distinguish governing vs superseded decisions to explain *why* constraints exist.
- [x] **PH4-06: Token Budgeting & Dual-Format Projection** *(Completed)*
  - Implement token-budgeted distillation with 5-tier priority shedding and recoverable omission markers (`[ref#<id>]`).
  - Project canonical `ProjectContext` and `PreChangeBrief` into Human-facing Markdown and dense Agent-facing JSON.
  - Implement on-demand reference expansion endpoint (`GET /api/v1/investigations/{id}/references/{ref_id}`) enabling coding agents to inspect shed subgraphs without overflowing context windows.
  - Integrate interactive format switcher ("Visual Analysis", "Human Markdown", "Dense Agent JSON"), token budget presets, and omission inspection modal in Next.js UI.
- [x] **PH4-07: Concurrent Branch Overlap & Merge Conflict Detector** *(Completed)*
  - Query open pull requests and active branches touching target files or their direct blast radius.
  - Classify direct file collisions (`CRITICAL`/`HIGH`) and dependency overlaps (`MEDIUM`).
  - Integrate into `InvestigationEngine.gather()` (`signals["concurrent_overlaps"]` and `ev-overlap-*`), `reason()`, `synthesize()`, dual-format distillation, and Next.js UI interactive card.
  - REST endpoints: `GET /api/v1/investigations/{id}/concurrent-overlap` and `GET /api/v1/repositories/{id}/concurrent-overlap`.
- [x] **PH4-08: Independent Change Decomposition** *(Completed)*
  - Evaluate weakly-connected components across the dependency subgraph of proposed modified files.
  - Suggest splitting large, unrelated change bundles into independent, modular pull requests.
  - Integrate into `InvestigationEngine.gather()` (`signals["decomposition"]` and `ev-decomp-*`), `reason()`, `synthesize()`, dual-format distillation, and Next.js UI interactive card.
  - REST endpoint: `GET /api/v1/investigations/{id}/decomposition`.
- [x] **PH4-09: Code Ownership & Reviewer Recommender** *(Completed)*
  - Calculate authorship concentration over modified and blast-radius files using historical `CommitFileChange` blame and exponential recency decay ($\tau = 180\text{d}$).
  - Compute file-level and overall Bus Factor metrics; identify high, medium, and diffused ownership levels.
  - Recommend domain experts and reviewers best qualified to inspect the proposed change (`PRIMARY_OWNER`, `COMPONENT_EXPERT`, `BLAST_RADIUS_GUARDIAN`) with grounded rationales.
  - Detect knowledge loss risks (inactive primary authors) and single-point-of-failure alerts.
  - Integrate into `InvestigationEngine.gather()` (`signals["ownership"]` and `ev-ownership`), `reason()`, `synthesize()`, dual-format distillation (Human Markdown and Agent JSON), and Next.js UI interactive card.
  - REST endpoint: `GET /api/v1/investigations/{id}/ownership`.
- [x] **PH4-10: C4 Architecture & Dependency Export** *(Completed)*
  - Generate clean C4 container/component models and Mermaid diagram definitions (Context, Container, Component, Dependency Flowchart) from canonical `ProjectContext`.
  - Provide automated, portable architectural export for engineering documentation in Markdown, Mermaid, and JSON formats.
  - Endpoints: `GET /api/v1/repositories/{id}/architecture/c4` and `GET /api/v1/repositories/{id}/architecture/export`.
  - Interactive C4 & Diagram Export viewer in Next.js UI (`C4ArchitectureViewer`).


### 2. Specialized Workflows

> **Not implemented yet.** These two focused workflows remain open and are planned
> to ship alongside the Phase 7 MCP tools (`why_does_this_exist`, `trace_feature`).

- [ ] **Pre-Change Investigation Brief** — Core product workflow: investigate a proposed change and generate a comprehensive brief.
- [ ] **Why Does This Exist?** — Focused investigation: explain why a workaround, pattern, or dependency was introduced.
- [ ] **Feature Archaeology** — Focused investigation: trace how a capability evolved over time.

### 3. Evidence, Claims & Verification
- [ ] Classify claims: fact, inference, unknown.
- [ ] Attach Evidence IDs to every non-trivial claim.
- [ ] Verify citations against underlying source entities.
- [ ] Score investigation confidence and identify explicit gaps/unknowns.

### 4. Pre-Change Investigation Brief Output Structure
The engine produces a structured brief containing:
- Change scope (targets, normalized symbols)
- Quantitative change risk (Kamei score, Shannon entropy, defect pressure)
- Affected components (direct & transitive blast radius)
- Dependency and call paths (inbound callers & outbound callees)
- Reach-ranked guarding tests & verification gap alerts
- Historical context & origin commits
- Related PRs / issues / predecessor discussions
- Hidden coupling / co-change partner warnings
- Known constraints (ADRs, RFC 2119 invariants, governing status)
- Important unknowns & ambiguous boundaries
- Recommended pre-implementation checklist
- Evidence citations and line-level source locations

## Acceptance Criteria & Definition of Done

> PH4-01–PH4-10 are complete, but this Definition of Done is **not yet fully met**:
> the focused "Why Does This Exist?" and "Feature Archaeology" workflows above are
> still open, and Phase 7 is sequenced to deliver them as MCP tools.

- [ ] A developer can provide a proposed change and receive a grounded investigation brief covering affected scope, relationships, historical context, constraints, important signals, unknowns, and source evidence.
- [ ] Quantitative change risk score (Kamei metrics + Shannon entropy + defect pressure) is computed deterministically without LLM calls.
- [ ] Historical co-change detection alerts on omitted partner files.
- [ ] Guarding tests are reach-ranked and verification gaps flagged.
- [ ] Every non-trivial claim is linked to verified evidence with citations.
- [ ] Token-budgeted JSON output allows coding agents to operate within strict token limits with recoverable omission tokens.
- [ ] Token usage, model, and latency are tracked per investigation.
- [ ] All unit/integration tests pass.
