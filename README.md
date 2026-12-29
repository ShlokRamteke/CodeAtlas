# CodeAtlas

> **Investigate software before you change it.**

CodeAtlas is an AI-powered software change-investigation system.
It reconstructs the current codebase, its relationships, and its history so
developers can understand the consequences and constraints of a proposed
change before implementation.

## The Problem

When you inherit unfamiliar software, the important context is rarely in one
place. It is spread across source code, dependencies, tests, Git history, PRs,
issues, documentation, and architectural decisions.

CodeAtlas connects these sources and turns them into a grounded
investigation.

## Core Workflow

```text
GitHub Repository
      ↓
Deterministic Code + History Analysis
      ↓
Project Knowledge
      ↓
Canonical ProjectContext + Project Graph (PostgreSQL)
      ↓
Change Investigation
      ↓
Evidence + Reasoning + Verification
      ↓
Pre-Change Investigation Brief
```

## Example

> “I want to replace Stripe in the payment service. What should I know before
> changing it?”

The system investigates affected code, callers, dependencies, tests, related
historical changes, PRs/issues, and other relevant evidence, then presents a
scoped brief with sources and unknowns.

## What It Understands

- current code structure and symbols
- imports, calls, dependencies, and relationships
- APIs and tests where detectable
- Git history and file evolution
- pull requests and issues
- documentation and engineering decisions
- historical and change-related evidence

## Current Functioning & Live Capabilities

The system currently has a fully operational foundation (Phase 1), repository understanding layer (Phase 2), historical & engineering context layer (Phase 3), change-investigation engine (Phase 4), semantic decision models (Phase 5), and SaaS core (Phase 6) running locally across a multi-container stack:

### 1. Interactive Web Application (Next.js 14)
- **Repository Ingestion & Management:** Connect remote GitHub repositories (GraphQL v4 & REST v3) or paste source files / use prebuilt templates for local exploration. There is no local directory picker or clone-from-disk flow.
- **Component & Architecture Explorer:** Interactive breakdown of modules, directories, files, and Tree-sitter AST symbols with line spans and confidence ratings.
- **Dependency Inspection:** Edge-list and structural views of static call graphs, imports, and dependency relationships with manifest-aware gap demarcation (flags actual ghost imports while treating declared packages and stdlib as resolved). A node/edge graph canvas is not implemented.
- **Git History & Origin Commit Inspector:** File-by-file evolution view identifying the exact introducing commit (origin commit), author, line delta, and commit message.
- **Artifact Traceability Sub-Views:** Interactive cross-referencing between Commits, Pull Requests, and Issues (`Code -> Commit -> PR -> Issue`) with direct GitHub links and resolution keywords (`Fixes #123`, `Merged in PR #45`).
- **Deterministic Historical Search & Symbol Evolution:** Sub-second searching across commits, PRs, and issues by keyword, author, path, state, and dates, plus symbol evolution timelines with ranked evidence cards.
- **Engineering Context Viewer:** Architecture Decision Records (ADRs) catalog, RFC 2119 architectural invariants matrix (categorized into Security, Architecture, Performance, Testing, and Data Integrity), and documentation search.
- **Pre-Change Investigation UI:** Target selection from AST files/symbols or components, pre-flight impact preview, executive summary tiles, blast radius, Kamei change-risk/entropy/decomposition drawers, ownership and reviewer cards, guarding tests, unknowns/confidence presentation, and Visual / Human Markdown / Dense Agent JSON projections.
- **SaaS Features:** GitHub App connection panel, tenant-scoped access, usage and cost dashboard, asynchronous indexing status, and repository health scorecard.

### 2. Backend Engines & Services (FastAPI + PostgreSQL)
- **Tree-sitter Structural AST Parsing:** Deterministic extraction of functions, classes, interfaces, imports, and exports for TypeScript/JavaScript and Python.
- **Git History Indexing (`GitHistoryIndexer`):** Git log extraction and diff tracking with `CommitFileChange` relational mapping (`added`, `modified`, `deleted`, `renamed`).
- **Artifact Traceability (`HistoricalLinker` & `ReferenceExtractor`):** Single-pass deterministic regex link discovery reconciling commits, PRs, and issues without LLM hallucination.
- **Deterministic Historical Retrieval (`HistoricalRetriever`):** Multi-attribute search, symbol milestone extraction, and score-ranked `HistoricalEvidenceRecord` generation.
- **Engineering Context Engine (`EngineeringContextIndexer` & `EngineeringContextParser`):** Markdown parsing, ADR status/decider indexing, and RFC 2119 imperative directive extraction with line-level citations.
- **Bounded Investigation Engine (`backend/app/investigation/`):** Intent normalization, entity resolution, blast radius, co-change coupling, Kamei risk, guarding tests, invariants, ownership, decomposition, concurrent-branch overlap, token budgeting, and dual projections. LLM calls use OpenRouter or OpenAI-compatible HTTP providers (no LangGraph/LiteLLM).
- **Semantic Decision Models (`backend/app/semantic/`):** Cloudflare Workers AI Clef (or local Kev) choice/score/noul primitives with confidence gating and deterministic fallback.
- **SaaS Core:** Read-only GitHub App OAuth/webhooks, tenant isolation, ARQ/Redis async indexing, rate limiting and budgets, Redis response cache, and append-only audit logs.
- **Evaluation & Production Hardening (Phase 8):** Repeatable offline `golden-v1` change-investigation benchmark (`make eval`), per-investigation usage/cost/latency endpoint, opt-in OpenTelemetry/Langfuse/Sentry observability, security boundary audit, and operations playbook (`EVALUATION.md`, `SECURITY_AUDIT.md`, `OPERATIONS.md`).

### 3. Quickstart & Local Execution

The entire stack is containerized with automatic database migrations and persistent storage volumes:

```bash
# Start all services (PostgreSQL + pgvector, FastAPI backend, Next.js frontend, Adminer DB UI)
make up
# Or using Podman / Docker directly:
podman compose -f podman-compose.yml up -d
# docker compose -f compose.yaml up -d
```

- **Frontend UI:** `http://localhost:3000`
- **FastAPI Documentation (Swagger):** `http://localhost:8000/docs`
- **Adminer DB Manager:** `http://localhost:8080`

### 4. Verified Automated Test Suite
- **340 passing automated pytest tests** covering AST parsing, graph traversal, Git history indexing, PR/Issue linking, historical retrieval, engineering context extraction, Kamei change risk scoring, co-change hidden coupling detection, component milestone timeline, reach-ranked guarding tests, investigation engine, semantic decisions, multi-tenancy, caching, rate limits, audit logging, golden evaluation benchmark, observability, and security boundaries.
- Clean TypeScript contracts typecheck (`packages/contracts`) and Next.js production build (`frontend`).

## Development Context

- `AGENTS.md` — coding-agent development rules
- `PROJECT.md` — product intent and scope (authoritative)
- `PRODUCT.md` — design-facing product record derived from `PROJECT.md` (not an additional scope authority)
- `ARCHITECTURE.md` — technical design
- `ROADMAP.md` — phase plan
- `STATUS.md` — current implementation state
- `DECISIONS.md` — significant decisions
- `phases/` — phase-specific goals and acceptance criteria

For coding-agent work, start with `AGENTS.md` and `STATUS.md`.

## Current Status

See [`STATUS.md`](STATUS.md).

## License

[MIT License](LICENSE) — Copyright (c) 2026 Shlok Prashant Ramteke.

