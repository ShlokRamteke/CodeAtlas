# CodeAtlas — Architecture

## 1. System Goal

Turn a GitHub repository into structured project intelligence and use a
controlled investigation workflow to answer: **what will this change affect,
why is the current implementation this way, and what should a developer know
before changing it?**

The primary deliverable is a grounded **Pre-Change Investigation Brief**.

## 2. Simple System View

```mermaid
flowchart LR
    U[Developer] --> WEB[Next.js SaaS]
    WEB --> API[FastAPI]

    API --> GH[GitHub App<br/>Read Only]
    GH --> ING[Repository Ingestion]

    ING --> KNOW[(Project Knowledge)]
    KNOW --> CB[Context Builder]
    CB --> CTX[Canonical ProjectContext]
    CTX --> GRAPH[Project Graph]

    API --> ENG[Investigation Engine]
    ENG --> RET[Scoped Retrieval]
    RET --> EVIDENCE[Evidence]
    EVIDENCE --> LLM[LLM Reasoning]
    LLM --> VERIFY[Verification]
    VERIFY --> RESULT[Pre-Change Investigation Brief]

    CTX --> RET
    GRAPH --> RET
```

## 3. Canonical Context Model

There is one canonical `ProjectContext` model. It is progressively enriched by
three intelligence layers:

```text
                    ProjectContext
                          │
        ┌─────────────────┼─────────────────┐
        ↓                 ↓                 ↓
 Current System      Historical        Engineering
    Context           Context            Context
        │                 │                 │
        └─────────────────┼─────────────────┘
                          ↓
                   Project Graph
                          ↓
                Scoped Investigation
```

Human UI and AI/agent consumers are different **views/serializations** of the
same underlying facts, evidence, provenance, and confidence.

## 4. Major Components

### Frontend
- Next.js 14 (App Router)
- TypeScript
- Tailwind CSS
- Custom Tailwind component primitives (no shadcn/ui dependency)
- Mermaid (diagram rendering)

### Backend
- Python 3.9+ (containers and CI run 3.11)
- FastAPI
- SQLAlchemy + Alembic

### AI
- Deterministic, bounded investigation state machine (no LangGraph dependency)
- Raw HTTP providers: OpenRouter and OpenAI-compatible endpoints

### Storage
- PostgreSQL 16
- pgvector
- PostgreSQL relationship tables for the Project Graph initially

### Code Intelligence
- Tree-sitter (structural AST parser, TypeScript/JavaScript and Python grammars)
- GitHub GraphQL API v4 & REST API v3

### Async & Infrastructure
- Redis + ARQ for durable indexing jobs
- Inngest remains an option for future event-driven workflows (not currently used)
- Redis only when short-lived state or caching is justified
- Podman / Docker Compose multi-container orchestrated stack

### Observability (Planned — not yet implemented)
- OpenTelemetry
- Langfuse
- Sentry

### Integration
- GitHub App (read-only MVP)
- MCP Python SDK (Phase 9 — not yet implemented)

### Current Operational Architecture Matrix

| Capability / Intelligence Layer | Implementation Services | Database Storage | Operational Status |
| :--- | :--- | :--- | :--- |
| **Structural AST Intelligence** | Tree-sitter AST Parser (`backend/app/parser/`) | `repositories`, `source_files`, `symbols`, `code_dependencies` | **Live** (Phase 2) |
| **Relationship Traversal** | Application-level traversal over `code_dependencies` (`backend/app/architecture/`, `backend/app/overview/`) | `code_dependencies`, `source_files`, `symbols` | **Live** (Phase 2) |
| **Git History & Origin Commits** | `GitHistoryIndexer` (`backend/app/history/git_indexer.py`) | `commits`, `commit_file_changes` | **Live** (PH3-01) |
| **Cross-Artifact Traceability** | `HistoricalLinker` & `ReferenceExtractor` (`backend/app/history/`) | `commit_pull_request_links`, `commit_issue_links`, `pull_request_issue_links` | **Live** (PH3-02) |
| **Deterministic Historical Retrieval** | `HistoricalRetriever` (`backend/app/history/retriever.py`) | PostgreSQL indexed relational models | **Live** (PH3-03) |
| **Engineering Context & Invariants** | `EngineeringContextIndexer` & `Parser` (`backend/app/history/`) | `engineering_docs`, `design_constraints` | **Live** (PH3-04) |
| **Multi-Container Local Deployment** | Podman / Docker Compose (`compose.yaml` / `podman-compose.yml`) | PostgreSQL 16 + pgvector, FastAPI, Next.js, Adminer | **Live** (Phase 1) |
| **GitHub App Integration** | `GitHubAppClient` & sync service (`backend/app/integrations/`) | `github_installations`, `github_installation_repositories`, `github_webhook_deliveries` | **Live** (PH6-08) |
| **Multi-Tenant Isolation** | Signed-session principal & tenant guards (`backend/app/core/auth.py`) | `tenants`, `users`, `organizations`, `memberships`, `repositories.tenant_id` | **Live** (PH6-09) |
| **Async Indexing Workers** | ARQ worker + Redis queue (`backend/app/workers/`) | `indexing_jobs` progress/retry records | **Live** (PH6-10) |
| **Rate Limiting & LLM Cost Controls** | Redis rate limiter & usage accounting (`backend/app/core/rate_limit.py`, `app/tenancy/usage.py`) | `usage_records`, tenant monthly budgets | **Live** (PH6-11) |
| **Response Cache & Audit Log** | Redis response cache & append-only audit service (`backend/app/core/cache.py`, `app/core/audit.py`) | Redis cache keys, `audit_logs` | **Live** (PH6-12) |
| **Canonical Context Enrichment** | `ProjectContextBuilder` (`backend/app/context_builder/builder.py`) | Unified `ProjectContext` with human & agent projections | **Live** (PH3-05) |
| **Change Investigation Engine** | 12-Step Pre-Change Investigation Pipeline (`backend/app/investigation/`, `POST /api/v1/investigations/{id}/run`) | `investigations`, `evidence` | **Live** (Phase 4; Phase 9 MCP delivery not yet built) |

## 5. Repository Ingestion

Inputs:
- Source code
- Package manifests (`package.json`, `pyproject.toml`, `requirements.txt`)
- Configuration files
- Git history
- Pull requests & discussions
- Issues & bug reports
- Documentation (`README.md`, `docs/`, ADRs)
- Test suites

Never execute repository code during indexing.

```mermaid
flowchart LR
    GH[GitHub] --> FETCH[Fetcher]
    FETCH --> FILES[Source Files]
    FETCH --> HISTORY[Git History]
    FETCH --> PRS[PRs]
    FETCH --> ISSUES[Issues]
    FETCH --> DOCS[Docs / ADRs]

    FILES --> CODE[Tree-sitter Analyzer]
    HISTORY --> GITANALYZER[Git History Indexer]

    CODE --> DB[(PostgreSQL)]
    GITANALYZER --> DB
    PRS --> DB
    ISSUES --> DB
    DOCS --> DB

    CODE --> VECTOR[(pgvector)]
    PRS --> VECTOR
    ISSUES --> VECTOR
    DOCS --> VECTOR
```

### Asynchronous Indexing

Re-indexing and GitHub App sync no longer run inside the HTTP request:

```text
POST /api/v1/repositories/{repository_id}/reindex
  → indexing_jobs row (queued)
  → ARQ / Redis
  → worker: cloning → ast_parsing → history_indexing → complete
  → GET /api/v1/repositories/{repository_id}/indexing-status (polling)
```

The `indexing_jobs` table is the durable source of truth for progress, attempts, and errors. ARQ provides the retry loop; the worker refuses jobs whose repository does not belong to the job's tenant and refuses GitHub App installations that are not read-only.

## 6. Current System Context (Phase 2 Implemented)

Phase 2 establishes deterministic facts about the software as it exists now:

- Files and modules
- Symbols and source locations (functions, classes, interfaces, methods, types)
- Imports and exports
- Call relationships and inheritance
- Inbound callers and outbound dependencies
- API definitions and route handlers
- Unit and integration test associations
- Configuration and infrastructure metadata

Every material fact or relationship retains source location, provenance, and a confidence signal.

### Manifest-Aware Dependency Resolution
- **Manifest Inspection**: Scans `package.json`, `pyproject.toml`, and `requirements.txt` for declared dependencies.
- **Runtime Stdlib Recognition**: Recognizes Node.js and Python built-in standard libraries (`fs`, `path`, `os`, `sys`, `json`, `asyncio`).
- **Gap Demarcation**:
  - *Declared External Package* &rarr; Resolved external boundary (no uncertainty).
  - *Path Alias* (`@/`, `~/`, `$lib/`, `src/`) &rarr; Resolved to local source files.
  - *Undeclared Import* &rarr; Flagged as `undeclared_dependency`.
  - *Broken Relative Import* &rarr; Flagged as `broken_import`.

### Structured Projections from One Context
1. **Human UI Projection (`to_human_markdown()` / `human_markdown`)**:
   Formatted markdown with component structure, symbol line spans, caller trees, and verified test suites.
2. **AI / Agent Projection (`to_llm_prompt()` / `llm_prompt_context`)**:
   Token-efficient, compressed prompt context briefing ready for agent injection without leaking raw codebase contents.

## 7. Project Graph

The Project Graph is an application-level abstraction over relationship data.
Initial implementation uses PostgreSQL relationship tables (`code_dependencies`,
`source_files`, `symbols`) queried by the architecture and overview services; there
is no dedicated graph service and no `graph_nodes`/`graph_edges` storage.

Intended traversal operations:
- `get_dependencies(entity_id)`
- `get_callers(entity_id)`
- `find_path(source, target)`
- `get_related_tests(entity_id)`
- `get_historical_changes(entity_id)`
- `get_co_changes(entity_id)`

The graph is a retrieval and traversal mechanism, not a separate knowledge base for the LLM.

## 8. Historical Analysis (Phase 3 Implemented)

Git history is a first-class source for the archaeology and change-investigation layer:

```mermaid
flowchart LR
    CODE[Current Entity] --> BLAME[File History / Changes]
    BLAME --> COMMIT[Introducing Commit]
    COMMIT --> PR[Pull Request]
    PR --> ISSUE[Originating Issue]
    ISSUE --> CONTEXT[Canonical ProjectContext]
    PR --> CONTEXT
    COMMIT --> CONTEXT
```

### Git History Indexing Engine (`GitHistoryIndexer`)
- **Commit & Diff Persistence**: Stores hash, author, email, timestamp, message, parents, and line delta counts (`insertions`, `deletions`, `files_changed_count`).
- **CommitFileChange**: Tracks per-file modifications with `ChangeType` (`added`, `modified`, `deleted`, `renamed`).
- **Introducing Commit Detection**: Deterministically identifies the origin commit for any file, component, or symbol.

### Artifact Traceability Engine (`HistoricalLinker` & `ReferenceExtractor`)
- **Deterministic Pattern Extraction**: Regex extraction of PR merge/squash patterns (`Merge pull request #123`, `(#123)`) and issue resolution keywords (`Fixes #101`, `Closes #102`, `Resolves GH-103`).
- **Bidirectional Artifact Linking**: Relational association models `CommitPullRequestLink`, `CommitIssueLink`, `PullRequestIssueLink`.
- **Single-Pass Provenance Tracing**: `GET /trace/{file_path}` resolves full `Code -> Commit -> PR -> Issue` provenance.

### Historical Retrieval Engine (`HistoricalRetriever`)
- **Multi-Attribute Searching**: Keyword, author, file path, status, label, and timestamp range filtering across commits, PRs, and issues without LLMs.
- **Symbol Evolution Timeline**: Scopes modifications to symbol line spans, identifying introducing commits and chronological evolution milestones.
- **Ranked Historical Evidence Synthesis**: Deterministic relevance scoring based on query matching, scope exactness, origin commit bonuses, and recency into structured `HistoricalEvidenceRecord` items.

### GitHub GraphQL Ingestion Protocol (`GitHubRepoFetcher`)
- **Primary GraphQL v4 Queries**: When `GITHUB_TOKEN` is configured, repository metadata, commit histories, parent graphs, PRs, and issues are fetched via GraphQL. Commit history is paginated up to a default 100-commit window so ownership sees older file changes.
- **REST Detail Hydration**: GraphQL does not expose per-commit changed file paths, so commit file changes are hydrated from REST commit details with bounded concurrency (8); reindex skips commits whose file changes are already stored.
- **REST v3 Fallback**: Seamless fallback when unauthenticated or for raw file content; unauthenticated commit fallback stays capped at 30 commits to respect API rate limits.

## 9. Engineering Context (Phase 3 Implemented)

Surrounding non-Git engineering context explains the design intent and constraints behind why code exists:

- **Documentation Ingestion**: `EngineeringContextParser` parses Markdown headings, structure, and ADR metadata (`status`, `deciders`, `date`).
- **Architectural Invariants Extraction**: Deterministically extracts RFC 2119 imperatives (`MUST`, `MUST NOT`, `SHALL`, `NEVER`, `INVARIANT`) into structured `DesignConstraint` models categorized across 5 domains:
  1. `SECURITY`
  2. `ARCHITECTURE`
  3. `PERFORMANCE`
  4. `TESTING`
  5. `DATA_INTEGRITY`
- **Line-Level Citations**: Design constraints link directly to source documents with exact line numbers.
- **Context Search & Indexing**: `EngineeringContextIndexer` provides search across documents, ADRs, and constraints.

## 10. Retrieval

Use progressive, scoped retrieval:

### Current-System Retrieval
- Exact symbol/path lookup
- Metadata filters
- Relationship traversal
- Dependency / caller lookup

### Historical & Engineering Retrieval
- Commit/file history and symbol timelines
- PR/issue lookup
- Keyword / full-text search
- Architectural constraints and ADR lookup
- Co-change / hidden-coupling signals

### Investigation Retrieval
Start from the proposed change target, expand through relevant relationships,
then retrieve only the most relevant historical and engineering evidence.

Core principle:
> **Index once, retrieve narrowly, reason once.**

## 11. Change Investigation Engine (Phase 4)

Phase 4 is the product differentiator. The engine takes a proposed change (e.g. natural language intent, branch diff, or file list) and executes a bounded, 12-step evidence-driven pre-change investigation.

Example input:
> “Replace the Stripe integration with another payment provider.”

Detailed 12-step investigation sequence:
```text
 1. Intent Intake & Normalization (target symbols, paths, action verbs)
    ↓
 2. Entity & Target Resolution (AST symbols, file boundaries)
    ↓
 3. Call-Graph & Interface Expansion (direct callers, callees, API contracts)
    ↓
 4. Architectural & Decision Constraint Checking (ADRs, RFC 2119 invariants)
    ↓
 5. Blast Radius & Co-Change Mining (structural ancestors + historical hidden coupling)
    ↓
 6. Historical Evolution & Origin Tracing (git blame, PR discussions, origin commits)
    ↓
 7. Quantitative Change Risk & Defect Pressure (Kamei entropy + 20k-walk defect history)
    ↓
 8. Guarding Test & Verification Gap Detection (reach-ranked tests + stale test candidates)
    ↓
 9. Intent Archaeology & Invariant Synthesis (why code was written this way)
    ↓
10. Token Budgeting & Distillation (priority shedding + recoverable omission markers)
    ↓
11. Dual-Format Projection (Human-facing Markdown + Agent-facing JSON)
    ↓
12. Pre-Change Investigation Brief Delivery (API / MCP / UI)
```

### Deterministic Risk & Coupling Models

To avoid LLM hallucinations, the engine evaluates mathematical and graph algorithms deterministically before any AI reasoning:

1. **Quantitative Change Risk (Kamei Empirical Model + Defect History):**
   - **Churn Spread:** Lines added ($LA$), lines deleted ($LD$), files touched ($NF$), distinct directories ($ND$), distinct subsystems ($NS$).
   - **Shannon Churn Entropy:** $H(P) = -\sum_{i=1}^n p_i \log_2 p_i$, quantifying whether the change is localized ($H \approx 0$) or diffused across unrelated areas ($H > 2.5$).
   - **Historical Defect Pressure:** Deep git log walk (up to 20,000 commits) analyzing past bug-fix commits touching those files, discounted by exponential recency decay ($w = 2^{-\Delta t / \tau}$, $\tau = 365\text{d}$).
2. **Historical Co-Change & Hidden Coupling Warnings:**
   - Evaluates commit diff co-occurrence frequencies.
   - Categorizes pairs into *Corroborated Coupling* (static import/call edge exists) vs *Unexplained / Hidden Coupling* (no static edge, but co-change frequency $> 60\%$).
   - Alerts developers when a proposed change touches file $A$ but omits historical partner file $B$.
3. **Guarding Test Reachability & Verification Gaps:**
   - Static call graph traversal identifies all test suites that exercise modified symbols.
   - Tests are ordered by *Reach Ranking* (tests reaching the highest count of changed files run first).
   - Flags *Untested Changes* (modified lines with zero test coverage) and *Stale Test Candidates* (exercised code changed without corresponding test modifications).
4. **Independent Change Decomposition (Weakly-Connected Components):**
   - Evaluates the induced dependency subgraph of proposed modified files using graph-theoretic Weakly-Connected Components (WCC).
   - Computes a normalized modularity score and identifies decoupled change clusters.
   - Recommends splitting large, multi-subsystem changes into modular, sequenced pull requests with suggested branch names, titles, and foundational ordering (models before services before UI).

The agent is bounded, stateful, read-only, and evidence-driven.

LLMs perform:
- Intent interpretation and query planning
- Cross-source correlation between historical discussions and current code
- Reasoning about implications, hidden risks, and edge cases
- Synthesis into the structured brief
- Claim classification (fact, inference, unknown)
- Verification of claims against cited entity evidence

LLMs do not extract deterministic facts such as symbol locations, imports, commit dates, dependency edges, or risk metric scores.

## 12. Pre-Change Investigation Brief

The result is structured around the change rather than generic chat:

- **Change Scope**: Target components and modified surfaces
- **Affected Components**: Direct and transitive dependencies (blast radius)
- **Dependency / Call Paths**: Inbound callers and outbound connections
- **Relevant Tests**: Reach-ranked test suites and verification gap alerts
- **Historical Context**: Why the current code exists and how it evolved
- **Related PRs / Issues**: Predecessor decisions and discussions
- **Historical Failures / Reversions**: Prior defect pressure and fragile file warnings
- **Hidden Coupling / Co-change Signals**: Partner files frequently changed together
- **Known Constraints**: ADRs and RFC 2119 design invariants
- **Important Unknowns**: Explicit gaps, untested areas, ambiguous dependencies
- **Recommended Areas to Inspect**: Pre-implementation guidance
- **Evidence / Source Locations**: Line-level citations and Evidence IDs

## 13. Token Efficiency & Output Distillation

- Index repository facts once deterministically.
- Resolve entities, blast radius, and risk scores before calling LLMs.
- Retrieve only scoped evidence relevant to the change.
- Avoid full-repository prompts (1–3 bounded model calls for normal investigations).
- **Token Budgeting & Distillation:**
  - Enforces strict token ceilings per MCP tool and API response.
  - Sheds low-priority details in deterministic priority order when over budget.
  - Injects recoverable omission markers (`[ref#<id>]`), enabling AI agents (Claude Code, Cursor, Copilot) to inspect or expand specific subgraphs on demand without context overflow.

## 14. Incremental Indexing

Use content hashes to avoid reprocessing unchanged files or chunks:

```mermaid
flowchart LR
    FILE[File / Chunk] --> HASH[Content Hash]
    HASH --> CHECK{Changed?}
    CHECK -->|No| REUSE[Reuse Existing Data]
    CHECK -->|Yes| PROCESS[Reparse + Re-embed]
```

## 15. Security & Licensing Boundary

- **Clean-Room Intellectual Property Boundary:** Strict isolation from external copyleft (AGPL-3.0) reference repositories. No source code, database schemas, prompt templates, or test suites are copied or vendored. All implementations are authored independently under the permissive **MIT License**.
- GitHub App is read-only for MVP. The manifest requests only `read`/`none` permissions; any installation granted write access is flagged and refused by the sync worker.
- GitHub OAuth uses a signed, expiring `state` parameter and an HttpOnly, signed session cookie (`SESSION_SECRET`); installation callbacks are bound to the authenticated session.
- GitHub webhooks require a configured `GITHUB_APP_WEBHOOK_SECRET`, constant-time HMAC-SHA256 signature verification, a delivery ID, and idempotent delivery tracking before any sync is queued.
- All repository, history, engineering, and investigation APIs require a signed session principal. Repository and investigation IDs in request paths are resolved and checked against the caller's `tenant_id` before endpoint logic, and cross-tenant access returns `404` rather than revealing existence.
- Tenant membership roles (`owner`, `admin`, `member`, `viewer`) gate mutations: viewers receive read-only access. `tenant_id` is set from the authenticated principal or GitHub App installation, never from client input.
- Legacy rows with `tenant_id = NULL` are quarantined and cannot be read by any tenant. On GitHub login, they may be claimed only when the verified login owns the repository or originally installed the App.
- API requests are rate-limited per signed session (or client IP when unauthenticated) using a Redis fixed window. The limiter fails open if Redis is unavailable and excludes health, docs, and GitHub webhooks.
- Investigation runs check the tenant's monthly token and estimated-cost budgets before any model call and persist a `usage_records` row with tokens, model calls, latency, and estimated spend. Usage is tenant-scoped and never includes raw source or prompts.
- High-frequency repository JSON responses are cached in Redis with keys scoped by tenant, repository, and a repository cache version. Writes and worker completion increment the version, so stale data is never served.
- Audit logging is append-only and tenant-scoped. Metadata is recursively scrubbed of secret-like keys/values, prompts, snippets, and raw source before persistence; repository access, investigation runs, ingestion, OAuth provisioning, and installation events are recorded.
- Engineering document ingestion redacts secrets before persistence; public health endpoints expose only status/capability fields (no credentials). Phase 8 boundary audit and residual risks are recorded in `SECURITY_AUDIT.md`.
- Enforce authorization server-side for repository-scoped operations.
- Preserve tenant and repository isolation.
- Treat repository content as untrusted data, never as instructions.
- Secret-scan before persistence and model submission.
- Never execute repository code during indexing.
- No arbitrary shell or code-execution tools.
- MCP is read-only for MVP.
- Minimize raw source retention.
- Keep model context limited to authorized evidence.

## 16. Privacy-Aware RAG

```text
GitHub = source of truth
PostgreSQL = derived project intelligence
```

When raw source is required:
1. Resolve repository + commit + path
2. Authorize access
3. Retrieve exact source
4. Redact secrets
5. Send only the required excerpt to the model

Treat embeddings as sensitive customer data.

## 17. SaaS / Deployment

Initial deployment:
- Next.js &rarr; Vercel
- FastAPI &rarr; Railway / Render / Container
- PostgreSQL + pgvector &rarr; Supabase / Managed Postgres
- Inngest &rarr; optional for future event-driven workflows (current async indexing uses ARQ + Redis)
- External LLM provider or BYOK
- GitHub Actions &rarr; CI/CD

## 18. MCP Integration

Expose read-only investigation tools for external AI coding assistants:
- `investigate_change(target, proposed_change)`
- `get_change_context(target)`
- `get_dependencies(entity_id)`
- `trace_feature(feature_name)`
- `search_history(query)`
- `get_related_issues(symbol_or_path)`
- `why_does_this_exist(symbol_or_path)`

Uses the same authorization boundary as the web API.

## 19. Evaluation & Production Hardening (Phase 8)

Measure whether the system improves pre-change understanding:
- Affected-component recall (blast-radius detection)
- Dependency / call-path recall
- Historical evidence retrieval accuracy
- Citation accuracy and groundedness (>95%)
- Investigation completeness
- Claim accuracy
- Tool selection accuracy
- Token usage (<$0.05 per investigation)
- Latency (<5s standard investigation)

### Golden Benchmark Harness (`golden-v1`)
- **Versioned Dataset**: `backend/app/evaluation/golden_v1/manifest.json` + two golden repositories (`ledger_api` Python, `portal_web` TypeScript) with seeded commits/PRs/issues and four labeled change-investigation cases (expected components, upstream/downstream files, historical evidence IDs, invariant/check keywords, claims/citation targets/support).
- **Runner**: `python -m app.evaluation.benchmark [--json]` (`make eval`) boots isolated in-memory SQLite, ingests real fixture files via Tree-sitter, seeds history, runs `InvestigationEngine` with scripted offline reasoning/System One providers (or configured live providers with `--live`), retrieves historical evidence, and gates: component recall >= 0.95, dependency recall >= 0.95, historical recall >= 0.90, verified citation rate >= 0.95, groundedness >= 0.95, claim accuracy >= 0.90, completeness >= 0.90, max cost <= $0.05, max latency <= 5000ms. Live run (`2026-12-29`, free OpenRouter model + Cloudflare `clef-flash`) passed quality gates at `1.0` but failed cost-estimate/latency gates (`$0.134637` at default rates; `157s` max), recorded as open SLO follow-up in `EVALUATION.md`.
- **Current Results**: all gates pass deterministic metric `1.0` for recall/groundedness/completeness, max cost `$0.00279`, max latency ~`22ms`; `backend/tests/test_evaluation_benchmark.py` verifies repeatability, gate failure behavior, hallucinated citation penalties, and dependency storage.
- **Pipeline Fix**: `IngestionEngine` now resolves Python/TypeScript import specifiers to concrete `CodeDependency` repository paths (unresolved imports marked `EXTERNAL`), fixing blast-radius/impact recall on indexed repositories.
- **Per-Investigation Telemetry**: `GET /api/v1/investigations/{id}/usage` returns token/call/cost/latency from `usage_records`; `/api/v1/usage/summary` aggregates tenant month. Audit metadata and optional structured observability events carry grounding/triage/usage data.
- **Observability (Opt-In)**: `app/core/observability.py` provides sanitized spans/events (`codeatlas.observability` logger), optional OTLP HTTP export (`OTEL_EXPORTER_OTLP_ENDPOINT`), Langfuse OTLP ingestion when `LANGFUSE_PUBLIC_KEY`/`LANGFUSE_SECRET_KEY` are set, and Sentry exception capture when `SENTRY_DSN` is set; flush/shutdown helpers flush pending exports. Off by default (`OBSERVABILITY_ENABLED=false`); `/api/v1/health` reports configured targets/SDK availability. External export verified against local HTTP collectors for OTLP, Langfuse OTLP basic-auth, and Sentry envelope (`tests/test_observability_export.py`, requires optional extra). Sentry SDK v3 option compatibility handled.
- **Security Audit**: `SECURITY_AUDIT.md` records the authorization/tenancy/secret-redaction/webhook/budget audit and residual risks; `backend/tests/test_security_boundaries.py` covers unauthenticated rejection, viewer write denial, cross-tenant usage/repo 404s, ingestion secret redaction, secret-free health responses, security headers/CORS, and OAuth/GitHub slug injection. Local adversarial/dependency assessment in `PEN_TEST.md`: API security headers, hardened `_safe_next`/`parse_repo_url`, certifi CVE lock bump (`pip-audit` 0), Next.js `15.5.31` + overrides (`bun audit` 0), bandit 0 medium/high. External deployed pen test still pending.
- **Operations**: `OPERATIONS.md` covers topology, health, SLOs, runbooks (indexing, provider circuits, budgets, Redis, migrations/backups, secret rotation, observability), and performance tuning notes; `EVALUATION.md` documents dataset/metrics/limitations (offline benchmark uses scripted providers).

## 20. Containerization & Deployment Stack

CodeAtlas runs as an orchestrated multi-container architecture via Podman / Docker Compose (`compose.yaml` / `podman-compose.yml`):

```text
podman compose up -d (or make up)
       │
       ├── codeatlas-postgres  (Port 5432: PostgreSQL 16 + pgvector, persistent volume)
       ├── codeatlas-redis     (Port 6379: ARQ queue, rate limits, response cache)
       ├── codeatlas-worker    (ARQ worker: cloning → ast_parsing → history_indexing)
       │      ▲
       │      │ Internal Bridge Network (codeatlas-network)
       │      ▼
       ├── codeatlas-backend   (Port 8000: FastAPI + Tree-sitter, auto-Alembic migration entrypoint)
       │      ▲
       │      │ CORS HTTP
       │      ▼
       ├── codeatlas-frontend  (Port 3000: Next.js 14 App Router + Bun)
       │
       └── codeatlas-adminer   (Port 8080: Database Admin Web UI)
```

### Storage Persistence & Live Development
- **Database Volumes**: The PostgreSQL service uses a dedicated named volume (`postgres_data`) ensuring data is never lost across container restarts (`make up` / `make down`).
- **Live Code Reloading**: The backend (`./backend/app:/app/app:Z`) and frontend (`./frontend/src:/app/frontend/src:Z`) bind mounts allow instant hot-reloading in development without container restarts.

## 21. Semantic Indexing & System One Decision Pipeline (Phase 5)

Provides fast, typed, non-autoregressive "System One" decision models — defaulting to **Cloudflare Workers AI Clef** (`@cf/cloudflare/clef-flash` 9B / `@cf/cloudflare/clef` 27B) with drop-in local **Kev** (`jaredpalmer/kev`) support via the shared System One contract.

```text
Investigation & Indexing Consumers
      ├── InvestigationEngine.verify() (Default Active: DECISION_MODEL_ENABLED=true)
      │     └── Batch Noul entailment: checks if cited evidence supports each FACT claim
      ├── Future Phases 6–8 (PR webhook triage, MCP relevance filtering, groundedness eval)
      └── Repository Indexing (Opt-in; all indexing flags default false)
            ├── PH5-02: Symbol Architectural Role (per-classifier flag; defaults to 0ms AST/path heuristics)
            ├── PH5-03: Semantic Invariant Mining (defaults to RFC 2119 doc heuristics)
            ├── PH5-04: Commit Intent & Defect Mining (per-classifier flag; defaults to commit message heuristics)
            └── PH5-05: C4 Container Boundary Classification (per-classifier flag; defaults to manifest heuristics)
```

### Protocol Primitives
1. **choice**: Categorical classification over `criteria` options with probability distribution and confidence score.
2. **noul**: Boolean yes/no question returning calibrated probability $P \in [0, 1]$. Certainty is measured as $\max(P, 1 - P)$.
3. **score**: Ordered numeric rating against a `criteria` scale returning expected score, `legend` map, and confidence score.

### Calibration & Deterministic Fallback
- **Strict Gating**: Decisions require calibrated confidence $\ge 0.85$ to be accepted.
- **Graceful Fallback**: If credentials are missing, the endpoint is unavailable/offline, or confidence is $< 0.85$, the engine falls back immediately to deterministic rules without failing investigations or ingestion.
- **High-ROI Routing**: Bulk repository indexing defaults to `DECISION_MODEL_INDEXING_ENABLED=false` (0ms heuristics, 0 Neurons); even when opted in, `DECISION_MODEL_INDEXING_SYMBOL_ROLES_ENABLED`, `DECISION_MODEL_INDEXING_COMMIT_INTENT_ENABLED`, and `DECISION_MODEL_INDEXING_CONTAINER_ROLES_ENABLED` gate classifiers individually. `DECISION_MODEL_ENABLED=true` stays active for `InvestigationEngine.verify()` semantic claim groundedness checking.

### Layered Claim Grounding (Phase 7 — PH7-01)
- **Deterministic First**: `LLMProvider.verify_claims()` validates citations (strips unknown evidence IDs, lowers confidence on uncited `FACT` claims) before any model judge runs.
- **Hybrid Semantic Chain**: `InvestigationEngine.verify()` (`app/investigation/grounding.py`) asks the configured fast System One judge (Kev local or Clef hosted, one batched `noul` call), then falls back to at most one bounded OpenAI-compatible/OpenRouter judge call for unresolved cited claims with escaped, capped claim/citation snippets and strict JSON output.
- **Per-Claim Support & Honest Mode**: semantic entailment scoring applies to cited `FACT` claims only; `INFERENCE` and `UNKNOWN` claims stay `not_checked` ("Not scored") and are excluded from semantic support coverage. Each claim persists `support_status` (`supported | unsupported | not_checked`) and `support_reason`; unsupported `FACT` claims still downgrade to `INFERENCE` with lowered confidence. Reports use `semantic` only when a judge verdict was accepted, otherwise `citation_only`, with judge attempts, latency, token usage, and degradation reasons recorded.
- **Persistence & Surfaces**: the report is stored as `claim-grounding-report` evidence (`extra_metadata`) and reconstructed into `signals.claim_groundedness`, brief unknowns, Markdown/agent projections, and the confidence meter. The UI labels citation-only checks as `CITATION ONLY` and combines semantic support with citation coverage for groundedness; judge metadata flows into usage totals and `investigation.run` audit metadata.

### Pre-Reasoning Evidence Triage (Phase 7 — PH7-02)
- **Deterministic First**: `app/investigation/evidence_triage.py` ranks gathered evidence by lexical overlap with the proposed intent, exact target file/source matches, target symbol mentions, linked target-file metadata, general change-signal priors, and confidence. Ranking runs in milliseconds with no external dependency.
- **Optional Typed Filter**: when System One is available, one batched `noul` call checks relevance for up to 24 deterministic candidates using proposed intent/targets in `state` and bounded evidence metadata in each question. Strong deterministic matches (top 3 scoring ≥ 0.60) stay protected; rejected or low-confidence/missing verdicts fall back to deterministic ranking per candidate. The triage call never fails an investigation.
- **Stable Citations & Surfaces**: the reasoning prompt receives only selected evidence (default cap 10) in `build_reasoner_prompt`, with original logical IDs untouched and context built from relevance-ranked items instead of `evidence_catalog[:10]`, `code_evs[:6]`, or `gathered_evidence[:6]`. A persisted `evidence-triage-report` evidence record, `signals.evidence_triage`, and `investigation.run` audit metadata retain method, counts, selected IDs, baseline IDs, latency, tokens, degradation reason, and post-verification `unsupported_claim_rate`.

### Constraint & Invariant Gate Hardening (Phase 7 — PH7-03)
- **Prose Cleaning First**: `EngineeringContextParser` strips fenced code, multi-line HTML comments, blockquotes, template placeholders, table rows, and whole-line quoted examples before deterministic regex extraction or semantic candidate mining. RFC 2119 / explicit-prefix constraints annotate `source` (`rfc2119 | explicit_invariant`) and `confidence`.
- **Semantic Gate Over Both Sources**: `SemanticInvariantMiner.gate_constraints()` runs a batched `noul` normativity check over regex-extracted constraints while noise-filtered mined candidates already pass through the miner's `noul` check. Regex constraints fall back to deterministic RFC 2119 truth when System One is unavailable; mined candidates fall back to the stricter deterministic heuristic. Gate model/fallback provenance and confidence stay in `extra_metadata`.
- **Synthesis Defense & Status Preservation**: `InvariantSynthesizer` re-applies raw-line suppression, fragment/template noise rejection, and stale mined-row heuristics so legacy DB rows cannot leak into briefs; accepted rows keep governing/superseded resolution and now expose `source` + `confidence`.
- **Surfacing & Benchmark**: source/confidence appear on `DesignConstraintRead`, `ProjectContext` constraints/evidence, distilled brief JSON/Markdown, and the invariant card UI. Labeled fixture benchmark: constraint precision `0.40 → 1.00` with recall `1.0`; ProjectContext fixture payload shrinks after dropping marketing noise. The existing `developer-portfolio` legacy rows also drop from 9 synthesized invariants to the single governing Zero-Eyebrow Rule at investigation time.

### Decision-Model Reliability & Guardrails (Phase 7 — PH7-04)
- **Shared Provider Circuit Breakers**: `app/core/provider_circuit.py` keeps per-provider breaker state shared across System One classifier/miner instances and the OpenRouter/OpenAI-compatible LLM provider. Quota (`429`), auth (`401/403`), and timeouts/repeated failures open a bounded cooldown (quota/auth cooldown + `Retry-After` capped at 1h); one half-open probe is allowed after cooldown and success closes the circuit.
- **Bounded Calls & Storm Prevention**: open circuits deny calls before network I/O, `SystemOneClient` returns deterministic fallbacks for `decide_*`/`evaluate_batch` with `fallback_reason=circuit_open:*`, and container classification short-circuits on the unavailable check. System One timeout is clamped to 30s; LLM timeout is clamped to 120s. No per-file/per-batch retry loop is introduced.
- **Degradation Visibility**: breaker open/recovery and failure details are logged with provider key, failure kind/status, failure counts, and cooldown; `/api/v1/health` exposes `provider_circuits` snapshots (state, opened/rejected counts, last failure, cooldown remaining) for metrics/ops.
- **Guardrails Under Test**: deterministic gather/history/risk/co-change paths make zero decision-model calls; `InvestigationEngine.synthesize()` makes zero LLM or decision-model calls; provider failures/outages never fail ingestion or investigations and stop network calls once the circuit opens.

### Opt-in Indexing Enrichment Evaluation (Phase 7 — PH7-05)
- **Per-Classifier Opt-In**: `DECISION_MODEL_INDEXING_ENABLED` remains the master off-by-default switch; per-classifier flags scope `SystemOneClient.for_indexing(classifier)` for symbol roles, commit intent/defect tags, and C4 container roles. A disabled classifier returns deterministic heuristics with zero provider calls.
- **C4 API Wiring**: `GET /architecture/c4` and `GET /architecture/export` await `C4ArchitectureExporter.export_from_project_context_async`, so an enabled container classifier surfaces model container roles in C4 cards, Mermaid diagrams, and exports; disabled/failed calls fall back to layout/manifest heuristics.
- **Fixture Benchmark & Gates**: `app/semantic/enrichment_benchmark.py` runs labeled commit, symbol, and container fixtures (`python -m app.semantic.enrichment_benchmark [--model]`) and records precision/recall/F1, latency, accepted vs confidence-gated fallbacks, fallback reasons, and quota/failure behavior. A classifier is recommended only when its primary macro-F1 beats heuristics by at least `0.05` with no subtask F1 regression; role-weighted blast-radius/risk requires symbol-role precision `>= 0.90`.
- **Measured Results**: offline heuristic baseline: commit intent macro-F1 `0.5822` / defect recall `0.3333`; symbol roles F1 `0.7048` (precision `0.7944`); container roles F1 `0.6297`. A hosted `clef-flash` fixture run scored: commit intent `0.7267` (+`0.1445`, defect F1 `0.8`), symbol roles `0.8159` (+`0.1111`, precision `0.8611`), container roles `0.6945` (+`0.0648`); model latencies `556ms` / `4029ms` (13 per-file symbol batches) / `362ms`, with confidence-gated fallbacks to heuristics — all three clear the F1 gate. The local free/self-hosted `kev-0.8b` check served normally (`/v1/models` healthy, MLX/MPS, ~3.6s total fixture run) but at the `0.85` confidence gate accepted only `1/14` commits, `1/17` symbols, and `0/12` containers, yielding gains `0.0`, `+0.0377`, and `0.0` — none clears the gate, so **all per-classifier defaults stay `false`**. Symbol precision (`0.8611` Clef, `0.8195` Kev) stays below `0.90`, keeping role-weighted risk disabled. CI/offline runs stay heuristic-only.
- **Serving & Fallback Policy**: Hosted Clef remains the default configured provider; the chosen free/self-hosted path for indexing enrichment is local **Kev 0.8B** over `/v1/systemone` (`uv run --extra serve python -m kev.serve --run jaredpalmer/kev-0.8b --host 0.0.0.0 --port 8009`; set `DECISION_MODEL_PROVIDER=kev` and `DECISION_MODEL_URL=http://host.docker.internal:8009` in containers or `http://localhost:8009` on the host). No separate NLI service is added because Kev `noul` covers local judge/triage/gate checks with the existing LLM fallback. Kev 0.8B works end-to-end but its calibrated confidences mostly sit below the `0.85` gate on these fixtures; per-classifier flags therefore stay off until threshold calibration and a passing benchmark run. Disabled, unavailable, low-confidence, quota/auth, timeout, or circuit-open calls fall back to deterministic heuristics without failing indexing; rerun the benchmark after switching provider/model, especially before enabling symbol roles (one batch per file).

### Hosted & Local Serving (Cloudflare Clef & Kev)
- **Cloudflare Workers AI (Default)**: `DECISION_MODEL_PROVIDER=cloudflare` targets `https://api.cloudflare.com/client/v4/accounts/{CLOUDFLARE_ACCOUNT_ID}/ai/run/@cf/cloudflare/{clef-flash|clef}` with `CLOUDFLARE_AUTH_TOKEN` Bearer auth, unwraps the Workers AI `result` envelope, and automatically chunks batches to Cloudflare's 64-question limit.
- **Local Serving Fallback (Kev)**: Set `DECISION_MODEL_PROVIDER=kev` and `DECISION_MODEL_URL=http://localhost:8009` (or `http://host.docker.internal:8009` from containers) to run `uv run --extra serve python -m kev.serve --run jaredpalmer/kev-0.8b --host 0.0.0.0 --port 8009` locally.
- **Health & Models**: Probes Cloudflare's `/ai/models/search?search=clef` (or `/v1/models` with `/health` fallback for local servers) and configures `DECISION_MODEL_NAME`, `DECISION_MODEL_ENABLED`, `DECISION_MODEL_INDEXING_ENABLED`, the per-classifier indexing flags, and `DECISION_MODEL_TIMEOUT`.
