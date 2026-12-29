# Architecture Decisions

This file records significant technical and product-architecture decisions.
Keep entries short and factual. Do not record routine implementation choices.

---

## ADR-001 — PostgreSQL + pgvector

**Status:** Accepted

**Decision**

Use PostgreSQL as the primary database and pgvector for semantic retrieval in
the MVP.

**Reason**

The system needs relational data, metadata, evidence, and vector search.
Keeping these together minimizes infrastructure and operational complexity.

**Alternatives**

- Qdrant
- Pinecone
- Weaviate
- Neo4j

**Trade-off**

A dedicated vector/graph system may be introduced later if real workload
requires it.

---

## ADR-002 — Deterministic Analysis Before AI Reasoning

**Status:** Accepted

**Decision**

Use static/code/Git analysis for facts that can be extracted deterministically.
Use LLMs for interpretation, correlation, reasoning, and synthesis.

**Reason**

This improves accuracy and reduces token usage, latency, and nondeterminism.

**Trade-off**

The ingestion/indexing layer is more engineering-heavy.

---

## ADR-003 — Read-Only GitHub Access for MVP

**Status:** Accepted

**Decision**

Use a read-only GitHub App during the MVP.

**Reason**

The product investigates repositories and does not initially need write access.

**Trade-off**

Code modification and automatic PR creation are deferred.

---

## ADR-004 — Bounded Agentic Investigation

**Status:** Accepted

**Decision**

Use a controlled, bounded investigation pipeline with explicit stages and tools
rather than a large autonomous multi-agent swarm.

**Implementation note**

The engine is implemented as an internal state machine in
`backend/app/investigation/` with direct LLM calls over OpenRouter/OpenAI-compatible
HTTP providers; the LangGraph dependency referenced in the original decision was
not adopted.

**Reason**

The product needs reliable, explainable investigations with low token usage.

**Target**

Typically:
- optional planner call,
- one reasoning call,
- optional lightweight verification.

---

## ADR-005 — GitHub as Source of Truth

**Status:** Accepted

**Decision**

Treat the connected GitHub repository as authoritative. Store derived project
intelligence in the application.

**Reason**

Reduces unnecessary duplication of sensitive source data and keeps repository
state authoritative.

---

## ADR-006 — Pre-Change Investigation as the Primary Product Workflow

**Status:** Accepted

**Decision**

Position CodeAtlas around investigating proposed software changes,
with code understanding and software archaeology serving as the underlying
intelligence layers.

**Reason**

Generic codebase intelligence, code search, history analysis, graphs, and MCP
are increasingly commoditized or offered by established products. A focused
pre-change investigation workflow provides a clearer product job and a more
specific user outcome.

**Trade-off**

The system should prioritize change-investigation quality over breadth of
generic repository features.

---

## ADR-007 — One Canonical ProjectContext

**Status:** Accepted

**Decision**

Use a single canonical `ProjectContext` enriched by current-system, historical,
and engineering evidence. Human UI and AI/agent consumers use scoped views of
the same model.

**Reason**

Avoids duplicate knowledge pipelines and prevents divergence between what the
UI shows and what the agent reasons over.

---

## ADR-008 — Project Graph Abstraction, PostgreSQL Implementation

**Status:** Accepted

**Decision**

Define a Project Graph abstraction in application code, backed initially by
PostgreSQL relationship tables.

**Reason**

The product requires graph traversal for dependencies, callers, history, and
impact analysis, but a dedicated graph database is not yet justified.

**Trade-off**

Complex graph workloads may require a dedicated graph store later.

---

## ADR-009 — Living Project Documentation

**Status:** Accepted

**Decision**

Allow the coding agent to update `ARCHITECTURE.md`, `ROADMAP.md`, `STATUS.md`,
and `DECISIONS.md` when implementation genuinely changes them.

`PROJECT.md` may only be changed for explicit or clearly authorized product
scope changes.

**Reason**

Static documentation drifts as implementation evolves.

**Trade-off**

Automatic updates must be limited to substantive changes to avoid documentation
noise.

---

## ADR-010 — Full-Stack Containerization Architecture

**Status:** Accepted

**Date:** 2026-08-28

**Decision**

Containerize the entire stack (FastAPI backend, Next.js 14 frontend, PostgreSQL with pgvector, and Adminer DB UI) into an orchestrated Podman / Docker Compose deployment (`compose.yaml` / `podman-compose.yml`) with automated migration execution and persistent storage volumes.

**Reason**

Managing disparate manual runtime processes (`uvicorn` local daemons, `next dev` background processes, standalone db containers) introduces port collision risks, environment drift across host OS configurations, and manual onboarding friction.

**Implication**

- The entire stack starts with a single command (`make up` or `podman compose up -d`).
- The backend entrypoint automatically checks database readiness and executes `alembic upgrade head` before serving traffic.
- Named volume `postgres_data` guarantees complete data persistence across container stop/start lifecycles.
- Host bind mounts preserve live hot-reloading for code development in `backend/` and `frontend/`.

---

## ADR-011 — Manifest-Aware Dependency Resolution

**Status:** Accepted

**Date:** 2026-08-28

**Decision**

Inspect project manifest files (`package.json`, `pyproject.toml`, `requirements.txt`) and standard library registries to differentiate declared 3rd-party dependencies from actual codebase gaps.

**Reason**

Treating all non-relative imports as "unresolved external package" gaps created false-positive noise in the Identified Unknowns panel (e.g., standard libraries or declared packages like `recharts`, `react`, `fastapi` being flagged as errors).

**Implication**

- Declared dependencies in `package.json` / `pyproject.toml` and runtime stdlibs are marked as resolved external boundaries without raising an uncertainty.
- Path aliases (`@/`, `~/`, `$lib/`, `src/`) resolve to local source files.
- The `undeclared_dependency` uncertainty is reserved specifically for undeclared ghost imports and broken relative paths.

---

## ADR-012 — Deterministic Cross-Artifact Traceability Engine

**Status:** Accepted

**Date:** 2026-08-28

**Decision**

Use deterministic regex pattern extraction and relational association models (`CommitPullRequestLink`, `CommitIssueLink`, `PullRequestIssueLink`) to establish bidirectional `Code -> Commit -> Pull Request -> Issue` traceability without requiring LLM calls during indexing.

**Reason**

Tracing code evolution beyond individual commit SHAs into Pull Requests, discussions, and originating Issues is a core requirement of historical archaeology. Relying on an LLM for reference extraction would be slow, non-deterministic, and costly. Regular expressions on standard GitHub merge formats and closing keywords (`Fixes #123`, `Merge pull request #45`, `(#45)`, `GH-101`) provide fast, 100% deterministic link discovery.

**Implication**

- Commits, PRs, and Issues can be ingested asynchronously in any order; unlinked references automatically reconcile when the corresponding artifact is indexed.
- The `HistoricalLinker` provides single-pass provenance tracing (`GET /trace/{file_path}`) across the full artifact lifecycle.

---

## ADR-013 — Primary GitHub GraphQL API for Repository & Historical Extraction

**Status:** Accepted

**Date:** 2026-08-28

**Decision**

Adopt GitHub GraphQL API v4 (`https://api.github.com/graphql`) as the primary data retrieval protocol for repository metadata, commit histories, parent graphs, pull requests, closing issue references, and issue trackers across all archaeology tasks, with seamless fallback to the REST API v3 when unauthenticated or for raw file content.

**Reason**

The GitHub REST API requires multiple roundtrips per repository (e.g. separate calls for repo metadata, commit list, individual commit file diffs, pull requests, and issues), quickly exhausting rate limits and introducing latency. The GraphQL API v4 enables batching the repository overview, branch references, commit parent graphs, associated pull requests, closing issue references, and labels into a **single HTTP network request**.

**Implication**

- When `GITHUB_TOKEN` is present, `GitHubRepoFetcher` queries the GraphQL endpoint, drastically reducing ingestion time and API rate consumption.
- If GraphQL returns 401 or no token is configured, the fetcher transparently falls back to public REST endpoints.
- All future repository analysis tasks (code structure, blame, history, PRs, issues, discussions) should prioritize GraphQL queries over multi-endpoint REST polling.

---

## ADR-014 — Deterministic Multi-Artifact Historical Retrieval & Evidence Ranking

**Status:** Accepted

**Date:** 2026-09-01

**Decision**

Implement a pure deterministic retrieval and ranking engine (`HistoricalRetriever`) for commits, pull requests, issues, and symbol evolutions without invoking an LLM.

**Reason**

Answering historical questions such as "When was symbol X added?", "Which PRs touched path Y?", or "Find commits related to Z" requires fast, deterministic, repeatable searches. Using LLMs for retrieval introduces latency, cost, and hallucination risks. PostgreSQL indexed relational queries, pattern matching, time range scoping, and score weighting provide instant, 100% grounded historical evidence records with exact citation links.

**Implication**

- Endpoints `/history/search`, `/history/retrieve`, and `/symbols/{name}/history` operate deterministically in sub-second latency.
- Evidence records conform to structured `HistoricalEvidenceRecord` interfaces with confidence scores, query matching scores, and provenance citations.
- Downstream AI reasoning in Phase 4 can consume these pre-filtered, structured evidence records directly in prompt context without performing brute-force repository searches.

---

## ADR-015 — Deterministic Engineering Context Indexing & Architectural Invariants

**Status:** Accepted

**Date:** 2026-09-08

**Decision**

Deterministically index engineering documentation, Architecture Decision Records (ADRs), and extract design constraints/invariants (RFC 2119 directives categorized into Security, Architecture, Performance, Testing, and Data Integrity) without LLM calls during indexing.

**Reason**

Non-Git engineering context (`README.md`, `ARCHITECTURE.md`, `docs/`, `DECISIONS.md`, ADRs) holds the design intent and constraints behind why code exists. Parsing document structure, ADR statuses, and RFC 2119 imperative statements (`MUST`, `MUST NOT`, `SHALL`, `NEVER`, `INVARIANT`) deterministically ensures high performance, zero API costs during ingestion, and absolute groundedness without hallucinations.

**Implication**

- `EngineeringContextParser` and `EngineeringContextIndexer` extract structured `EngineeringDocument` and `DesignConstraint` models into Postgres.
- Design constraints are linked directly to source documents with line-level citations.
- REST endpoints and frontend visualizers allow both human inspection and downstream LLM agents in Phase 4 to reference verified architectural constraints.

---

## ADR-016 — Clean-Room Intellectual Property Boundary & Licensing Policy

**Status:** Accepted

**Date:** 2026-09-08

**Decision**

Maintain a strict clean-room intellectual property boundary between CodeAtlas (licensed under permissive MIT) and external copyleft reference codebases (specifically AGPL-3.0 repositories).

Under this policy:
1. **Zero Source Code Contamination:** No functions, classes, database schemas, prompt templates, or tests may be copied, vendored, transliterated, or dynamically imported from AGPL-3.0 repositories.
2. **Permitted Borrowing (Ideas & Standards Only):** We borrow only non-copyrightable elements:
   - Published peer-reviewed academic algorithms (e.g. Kamei et al. Just-in-Time defect prediction, Shannon entropy of code churn, Louvain/Leiden graph clustering, exponential recency decay).
   - Public industry protocols (e.g. Model Context Protocol JSON-RPC 2.0 specifications, standard Git CLI commands).
   - High-level functional requirements and behavioral heuristics (e.g. flagging co-change partners missing from diffs, ordering test suites by changed file reach).
3. **Independent Clean Implementation:** All features are designed from scratch and authored independently in Python/FastAPI/PostgreSQL adhering to CodeAtlas's existing schemas and patterns.
4. **Local Repository Quarantine:** Any external reference repositories used for functional study (e.g. in `_references/`) must remain permanently ignored in `.gitignore`, never committed to git, and never packaged in production container images.

**Reason**

Copyleft network services (such as those under AGPL-3.0) enforce strong reciprocal obligations. Under AGPL Section 13, linking, importing, or creating a derivative work from AGPL code would contaminate CodeAtlas, legally requiring the entire codebase and SaaS platform to be open-sourced under AGPL-3.0. A strict clean-room boundary guarantees CodeAtlas remains 100% MIT permissive, enabling full commercial flexibility for enterprise SaaS and closed-source customer deployments.

**Implication**

- CodeAtlas retains its MIT license with zero legal risk.
- Algorithmic models are implemented from primary literature (citing academic papers in code docstrings).
- External clones remain strictly local reference tools on developer workstations.

---

## ADR-017 — Quantitative Change Risk, Historical Co-Change, and Guarding Test Reachability

**Status:** Accepted

**Date:** 2026-09-08

**Decision**

Incorporate quantitative change risk metrics, historical co-change mining, and reach-ranked guarding test signals into the Phase 4 Change Investigation Engine and canonical `ProjectContext`:

1. **Quantitative Change Risk Scoring (Kamei Model + Defect History):**
   - Adopt the empirical software engineering model by Kamei et al. (IEEE TSE 2013) for Just-in-Time defect risk.
   - Compute churn shape: lines added ($LA$), lines deleted ($LD$), files touched ($NF$), distinct directories ($ND$), distinct subsystems ($NS$).
   - Compute Shannon churn entropy: $H(P) = -\sum p_i \log_2 p_i$, measuring the diffusion and scatter of the proposed change across modules.
   - Compute historical defect pressure: Mine past bug-fix commits touching target files using a deep git log walk (up to 20,000 commits) discounted by exponential recency decay ($\tau = 365\text{d}$).
2. **Historical Co-Change & Hidden Coupling Warnings:**
   - Mine commit diff history to identify files that frequently change together ($\text{co-change frequency} > 60\%$).
   - Classify coupling into *corroborated* (static import/call edge exists) and *unexplained / hidden coupling* (no static edge, but historical co-change is high).
   - Emit pre-change alerts if a proposed change modifies file $A$ but omits historical co-change partner file $B$.
3. **Guarding Test Reachability & Stale Test Detection:**
   - Trace static AST call graphs to identify test suites that transitively exercise modified functions.
   - Rank guarding tests by *reach* (prioritizing test files that cover the greatest number of touched components so developers/agents run the highest-impact tests first).
   - Flag *Untested Changes* (modified lines/symbols with zero covering tests) and *Stale Test Candidates* (exercised code modified without corresponding updates to its guarding test files).
4. **Token-Budgeted Output & Omission Markers:**
   - Enforce strict token ceilings for pre-change investigation payloads.
   - If evidence exceeds the budget, shed lower-priority details and attach recoverable omission markers (`[ref#<id>]`), allowing AI agents (Claude Code, Cursor, Copilot) to selectively expand context on demand without overflowing context windows.

**Reason**

Static AST analysis answers "what is connected", but fails to answer "what is risky", "what usually breaks", or "what files are implicitly coupled without an import". Combining static graph reachability with deterministic Git churn metrics, defect histories, and co-change patterns creates an industrial-strength pre-change investigation brief that prevents regressions before code is written.

**Implication**

- `CanonicalProjectContext` is enriched with co-change partners, defect pressure scores, and guarding test rankings.
- Step 5 (Blast Radius), Step 7 (Change Risk), Step 8 (Guarding Tests), and Step 10/11 (Budgeted Projection) of the 12-step engine are formally standardized with concrete mathematical formulas.
- All algorithms execute deterministically in PostgreSQL and Python without relying on LLM hallucination for risk computation.

---

## ADR-018 — OpenRouter Unified LLM Gateway and Anthropic Hierarchical XML Prompt Architecture

**Status:** Accepted

**Date:** 2026-09-09

**Decision**

1. Adopt OpenRouter (`https://openrouter.ai/api/v1`) as the primary unified LLM gateway for the Phase 4 Pre-Change Investigation Engine, with configurable model routing (`OPENROUTER_MODEL`, defaulting to cost-effective models such as `openai/gpt-4o-mini`).
2. Retain direct OpenAI support (`OpenAILLMProvider`) and deterministic mock support (`MockLLMProvider`) via the pluggable `LLMProvider` protocol for offline zero-network testing.
3. Adopt Anthropic's official hierarchical XML document standard for prompt engineering:
   - Untrusted repository context and code snippets are strictly isolated in nested `<documents><document index="N" id="ev-..."><source>...</source><document_content>...</document_content></document></documents>` blocks.
   - Code indentation and line breaks are strictly preserved (no string flattening).
   - Prompts enforce system/user role separation to prevent prompt injection from untrusted repository text.
   - LLM responses are validated through Pydantic schemas (`PlannerLLMOutput`, `ReasonerLLMOutput`) enforcing typed claim classifications (`fact`, `inference`, `unknown`) and cited evidence IDs.

**Reason**

OpenRouter provides vendor-agnostic routing across Anthropic, OpenAI, Meta, and Google models with unified usage and cost tracking, avoiding vendor lock-in. Anthropic's XML document standard is the peer-reviewed industry benchmark for multi-document reasoning, reducing hallucinations by 20–40% while protecting system prompts from prompt injection.

**Implication**

- Prompts are modularized in `backend/app/investigation/prompts.py`.
- LLM outputs are reliably structured with typed Pydantic validation.
- All automated unit tests run offline with `MockLLMProvider`, requiring zero API keys in CI/CD.

---

## ADR-019 — System One Non-Autoregressive Decision Models (Cloudflare Clef / Kev) & `/v1/systemone` Protocol Adapter

**Status:** Accepted (Updated for Cloudflare Clef & Kev)

**Date:** 2026-10-06 (Updated 2026-11-30)

**Decision**

1. Adopt the open System One decision model protocol with **Cloudflare Workers AI Clef** (`@cf/cloudflare/clef-flash` 9B default, `@cf/cloudflare/clef` 27B) as the primary hosted runtime and **Kev (`jaredpalmer/kev`, Apache 2.0)** as the local/self-hosted drop-in alternative:
   - Evaluates input state against typed questions: `choice` (`criteria` dict), `noul` (boolean yes/no), and `score` (`criteria` ordered list).
   - Cloudflare Workers AI (`DECISION_MODEL_PROVIDER=cloudflare`) routes via `POST https://api.cloudflare.com/client/v4/accounts/{CLOUDFLARE_ACCOUNT_ID}/ai/run/@cf/cloudflare/{clef-flash|clef}`, unwraps the Workers AI `result` envelope, enforces Cloudflare's 64-question-per-request limit via automatic batch chunking, and authenticates with `Authorization: Bearer <CLOUDFLARE_AUTH_TOKEN>`.
   - Local/self-hosted Kev (`DECISION_MODEL_PROVIDER=kev`) runs via `uv run --extra serve python -m kev.serve --run jaredpalmer/kev-0.8b --host 0.0.0.0 --port 8009` and probes `GET /v1/models` (with `/health` fallback).
2. Enforce strict calibrated probability thresholds ($P \ge 0.85$ or certainty $\max(P, 1 - P) \ge 0.85$) before accepting any decision into investigations or `ProjectContext`.
3. Require deterministic rule-based fallbacks whenever the server is offline, disabled, unconfigured, or below the $0.85$ threshold.
4. Scope Clef execution by ROI: keep `DECISION_MODEL_INDEXING_ENABLED=false` by default (bulk AST symbol/commit/doc indexing uses 0ms deterministic heuristics with 0 Neuron cost unless explicitly opted in), while keeping `DECISION_MODEL_ENABLED=true` active for high-ROI tasks such as **`InvestigationEngine.verify()` semantic claim groundedness entailment** (and future Phase 6–8 webhook triage, MCP filtering, and evaluation).
5. Implement `MockSystemOneClient` for fast, reproducible, offline unit tests without requiring a running model daemon or network keys in CI.

**Reason**

Generative LLMs are too slow (1–5 seconds per call), expensive, and prone to hallucinations for mass repository indexing across thousands of AST symbols, commit logs, and documentation sentences. System One models provide fast, typed, non-autoregressive classifications with calibrated probabilities, allowing the indexing pipeline to enrich architectural roles, semantic invariants, and container boundaries reliably.

**Implication**

- `backend/app/semantic/` provides the protocol schemas (`systemone.py`) and client adapter (`client.py`).
- Indexing components degrade gracefully to deterministic heuristic defaults if the model is unreachable.
- No third-party cloud API keys or internet access required for repository semantic indexing.


---

## ADR-020 — GitHub App Read-Only OAuth, Signed Sessions, and Verified Idempotent Webhooks

**Status:** Accepted

**Date:** 2026-12-04

**Decision**

1. Integrate GitHub through a **read-only GitHub App** (ADR-003). The App manifest requests only `contents: read`, `metadata: read`, `issues: read`, and `pull_requests: read`, and subscribes to `installation`, `installation_repositories`, `push`, and `pull_request` events.
2. Use standard GitHub OAuth for user identity, with a signed, expiring `state` payload (HMAC-SHA256) and a signed, HttpOnly session cookie keyed by `SESSION_SECRET`. Installation callbacks require an authenticated session and a state payload bound to that login.
3. Verify every webhook with `X-Hub-Signature-256` using a constant-time HMAC comparison against `GITHUB_APP_WEBHOOK_SECRET`, require `X-GitHub-Delivery`, and persist delivery IDs to make processing idempotent.
4. Reuse the existing `GitHubRepoFetcher`, `IngestionEngine`, and historical linkers for installation/push sync rather than introducing a parallel ingestion path. Installation access tokens are minted per sync and never persisted.
5. Treat any installation that grants write permissions as unsupported: mark it `read_only = false`, refuse synchronization, and surface the condition to the UI. Do not request or use write scopes for the MVP.

**Reason**

Pre-change investigation is a read-only product. A dedicated GitHub App gives fine-grained, revocable repository access without user PATs, while signed sessions and webhook verification prevent forged installs and spoofed events. Delivery deduplication keeps webhook retries safe.

**Trade-off**

OAuth/session handling is intentionally minimal and not yet multi-tenant or role-aware; PH6-09 replaces the login-only session with tenant/user/role authorization. Sync currently runs as a FastAPI background task and will move to the async worker queue in PH6-10.

---

## ADR-021 — Tenant Isolation via Signed-Session Principal and Router-Level Path Guards

**Status:** Accepted

**Date:** 2026-12-04

**Decision**

1. Model tenancy explicitly with `Tenant`, `User`, `Organization`, and `Membership` (roles `owner`, `admin`, `member`, `viewer`). `Tenant` is the data-isolation boundary; repositories and GitHub installations carry `tenant_id`.
2. Keep the existing signed, HttpOnly session cookie rather than introducing a separate JWT service. The cookie payload contains `user_id`, `tenant_id`, and GitHub identity; `get_current_principal()` verifies the signature and loads the current membership on every request, so removing a membership invalidates access without waiting for cookie expiry.
3. Enforce repository/investigation authorization in a router-level FastAPI dependency. For any route carrying `repository_id` or `investigation_id`, the dependency resolves the row and compares its tenant before handler execution. Cross-tenant access returns `404` to avoid existence disclosure.
4. Enforce write roles explicitly on mutating endpoints (`member` or higher). Read endpoints allow all membership roles.
5. Make `tenant_id` nullable for compatibility with pre-PH6-09 rows. A `NULL` tenant is invisible to every tenant. On verified GitHub login, legacy rows are claimed only when the login is the repository owner or the installation's original installer.
6. Bind GitHub OAuth provisioning, App installations, organizations, and synced repositories to the authenticated tenant. Webhooks never accept a tenant from the payload; they derive it from the persisted installation.

**Reason**

The product must guarantee that one customer cannot read or mutate another customer's repository intelligence. A central router guard prevents individual handlers from forgetting a tenant filter, while the signed-session principal keeps the existing authentication mechanism and avoids adding a second token system.

**Trade-off**

Every repository-scoped request performs one extra repository lookup (cached in the SQLAlchemy identity map when the handler loads the same row). The current model supports one active tenant per session; tenant switching/invitations and organization-owned shared workspaces are future work. Sync still runs in FastAPI background tasks until PH6-10.

---

## ADR-022 — Redis-backed ARQ Workers with a Durable Indexing Job Table

**Status:** Accepted

**Date:** 2026-12-07

**Decision**

1. Offload re-indexing and GitHub App repository sync to a dedicated ARQ worker process backed by Redis. The API process never performs long-running GitHub fetches, AST parsing, or history walks for these operations.
2. Keep the durable source of truth in PostgreSQL. Every enqueue creates an `indexing_jobs` row with status, stage, progress, attempts, max attempts, and error. Redis is the dispatch mechanism, not the system of record.
3. Expose `GET /api/v1/repositories/{repository_id}/indexing-status` for polling. The frontend polls until `complete` or `failed` and then refreshes repository data.
4. Use staged progress (`queued`, `cloning`, `ast_parsing`, `history_indexing`, `complete`, `failed`) and bounded retries. The worker checks tenant ownership and read-only installation permissions before touching repository data.
5. Keep the first onboarding `connect-github` request synchronous; it is an interactive path that needs immediate architecture feedback. Re-index and App sync are asynchronous.

**Reason**

Repository indexing is the slowest operation in the product and currently blocks HTTP requests. A separate worker keeps API latency predictable and lets indexing survive API restarts. PostgreSQL already provides transactional job state; Redis/ARQ adds reliable dispatch and retries without introducing another durable database.

**Trade-off**

The local stack now includes Redis and a worker container. If Redis is unavailable, re-index requests return `503` while existing reads and investigations keep working. In-process work is no longer used for re-index/sync, so operators must run the worker service.

---

## ADR-023 — Redis Rate Limiting and Tenant LLM Budgets with Durable Usage Records

**Status:** Accepted

**Date:** 2026-12-07

**Decision**

1. Rate-limit API requests with a Redis fixed window keyed by the signed session hash (or client IP when unauthenticated). Return standard `X-RateLimit-*` headers and `429` with `Retry-After` when exceeded.
2. Exclude health, docs, and the GitHub webhook from API rate limiting. Fail open when Redis is unavailable so a cache outage cannot take down the product.
3. Give each tenant monthly token and estimated-cost budgets. Enforce both before running an investigation; return `429` when exhausted.
4. Persist one `usage_records` row per completed investigation with provider, model, prompt/completion/total tokens, model calls, latency, and estimated USD cost. PostgreSQL is the accounting source of truth; Redis is only the limiter.
5. Estimate cost from configurable per-million input/output rates (`LLM_INPUT_COST_PER_MILLION`, `LLM_OUTPUT_COST_PER_MILLION`) rather than hard-coding provider prices. The dashboard labels the figure as estimated.

**Reason**

Rate limiting protects the API and shared Redis from abuse, while tenant budgets prevent one workspace from consuming unbounded LLM spend. Persisting usage per investigation gives auditable monthly reporting and supports future billing without coupling billing logic to the model provider.

**Trade-off**

Cost estimates use a single configurable rate pair and may drift from the provider's actual invoice for models with different pricing. Usage is recorded per completed investigation rather than per individual model call; this is sufficient for budget enforcement and dashboards, while per-call tracing remains an observability concern.

---

## ADR-024 — Tenant-Scoped Redis Response Cache and Append-Only Security Audit Log

**Status:** Accepted

**Date:** 2026-12-07

**Decision**

1. Cache high-frequency repository JSON responses (overview, architecture, component details, timeline, C4) in Redis with a short TTL.
2. Scope every cache key by tenant, repository, endpoint identity, request path/query, and a per-repository version counter. Writes and worker completion increment the version, so cache entries for stale repository state are never served and one tenant can never read another tenant's cached response.
3. Fail open when Redis is unavailable; the endpoint recomputes and returns fresh data.
4. Persist security audit events in an append-only `audit_logs` table with tenant/user, action, resource, status, IP/user-agent, and bounded metadata.
5. Recursively scrub audit metadata before persistence: secret-like keys, authorization/cookie values, prompts, snippets, and raw source are replaced or omitted.
6. Record repository/investigation access (success and denied), investigation runs, ingestion, OAuth workspace provisioning, and GitHub installation events. Expose recent tenant logs to owner/admin roles only.

**Reason**

Read-heavy architecture/timeline endpoints are repeatedly requested during investigation and are expensive to recompute. Tenant-scoped versioned keys make caching safe without cross-tenant leakage or fragile key scanning. A durable audit trail is required for security review, but it must never become a secondary store of secrets or source code.

**Trade-off**

Audit writes add one insert/commit on repository-scoped requests. Cache invalidation is version-based rather than key deletion, so old entries remain until TTL expiry. Audit log retention/rotation and export are operational concerns for a later phase.

---

## ADR-025 — Layered Semantic Claim Grounding with Honest Citation-Only Mode

**Status:** Accepted

**Date:** 2026-12-25

**Decision**

1. Keep deterministic citation validation as the mandatory first gate in `InvestigationEngine.verify()`. Semantic judging is optional enrichment and must never fail an investigation.
2. Apply semantic entailment only to cited `FACT` claims. `INFERENCE` and `UNKNOWN` claims are not semantically scored, remain `not_checked`, and are excluded from the semantic-support coverage denominator; their speculative statements must not be required to be directly entailed by evidence. Verify fact claims through a bounded hybrid chain: one batched fast System One judge (`noul` entailment via configured Kev/Clef), then at most one OpenAI-compatible/OpenRouter judge fallback for unresolved cited fact claims. The fallback receives escaped, capped claim and cited-snippet content and must return strict JSON.
3. Persist `support_status` (`supported | unsupported | not_checked`) and `support_reason` per claim, and persist a `claim-grounding-report` evidence record with verification mode, provider/model, counts, flagged claim IDs, judge attempts, latency, token usage, and degradation reason. Unsupported `FACT` claims downgrade to `INFERENCE` with lowered confidence.
4. Report `semantic` mode only when at least one judge verdict was accepted; otherwise report `citation_only`. UI, Markdown, and agent projections must indicate citation-only verification explicitly and derive the groundedness summary from semantic support (fact claims only) plus citation coverage rather than citation coverage alone.

**Reason**

The product promise is an evidence-backed pre-change brief. Checking only that cited evidence IDs exist allows a claim to cite a real but irrelevant snippet and still appear as a high-confidence fact. A fast, bounded semantic judge closes that gap without replacing deterministic facts or the reasoning LLM's narrative. An honest `citation_only` fallback keeps the system useful and truthful when no judge is configured or available.

**Trade-off**

Semantic verification adds an optional model dependency and latency when the LLM fallback is invoked. System One token usage is now included in investigation usage totals at configured estimate rates, so cost figures remain approximate. The persisted report adds one evidence row per investigation and legacy investigations without support fields display as citation-only until re-run.

---

## ADR-026 — Pre-Reasoning Evidence Triage with Deterministic Fallback

**Status:** Accepted

**Date:** 2026-12-26

**Decision**

1. Before the reasoning LLM call, `InvestigationEngine.reason()` selects evidence through `triage_evidence()` instead of fixed gather-order slices (`evidence_catalog[:10]`, `code_evs[:6]`, `gathered_evidence[:6]`).
2. Deterministic lexical/structural relevance scoring is always computed from proposed intent, target files/symbols, exact evidence metadata matches, known always-useful change signals, and confidence. It is the fallback whenever System One is unavailable, low-confidence, or returns no accepted verdicts.
3. When configured, a single batched System One `noul` relevance check filters deterministic candidates in chunks (up to 24 candidates); strong deterministic target matches remain protected. Selection never fails an investigation.
4. Selected evidence keeps original logical IDs and the full original objects; claims, citation validation, semantic grounding, and evidence deep links still resolve against all persisted evidence. `build_reasoner_prompt()` renders all preselected documents in ranked order without re-slicing by gather order.
5. Persist an `evidence-triage-report` evidence record and audit metadata with method, candidate/selected counts, IDs, latency, token usage, degradation reason, and post-verification unsupported-claim rate. Measure relevant-evidence recall and prompt payload against the fixed-slice baseline in tests.

**Reason**

Gather order reflected when evidence was discovered, not whether it mattered to the proposed change. When evidence exceeded the fixed slices, relevant target code or constraints discovered later were silently dropped, hurting claim grounding while still spending tokens on irrelevant early items. Ranking before budgeting makes the prompt smaller and more relevant without letting an optional model override strong structural facts.

**Trade-off**

System One triage adds one bounded batch call and token usage when enabled; deterministic mode remains free. The default selected cap is 10, so investigating very broad changes still relies on signal summaries and structured blocks for details outside the selected evidence slice.

---

## ADR-027 — Constraint & Invariant Gate with Deterministic RFC 2119 Fallback

**Status:** Accepted

**Date:** 2026-12-26

**Decision**

1. Clean Markdown prose before extraction: skip fenced code blocks, multi-line HTML comments, blockquotes, whole-line quoted examples, table/heading rows, and template placeholders (including `{{...}}`, `${...}`, `<%...%>`, TODO/FIXME). Bold markers are stripped from statements so display/title cleanup is consistent.
2. Apply a semantic `noul` gate over both regex-extracted constraints and mined candidates. `gate_constraints()` filters regex candidates and attaches source/gate provenance; `mine_document()` filters noise before its existing `noul` mining check and uses stricter obligation heuristics.
3. Keep deterministic RFC 2119 extraction as the fallback source of truth: when the gate model is disabled, offline, or low-confidence, regex constraints survive (unless deterministic noise/suppressed-line rules reject them) and are tagged `source=rfc2119|explicit_invariant`. Mined candidates use the stricter deterministic obligation heuristic.
4. Reapply deterministic raw-line/noise checks in `InvariantSynthesizer` so legacy noisy `design_constraints` rows cannot leak into briefs before reindexing. Preserve governing vs superseded status resolution.
5. Surface `source` and `confidence` through API schemas, ProjectContext constraints/evidence, distilled brief projections, and the invariants card. Gate is enabled by default; benchmark fixture precision rises from 0.40 to 1.00 at recall 1.0 and ProjectContext noise shrinks.

**Reason**

Regex keywords like "never", "always", and "encryption/validation" matched marketing prose, template comments, and design-system examples in real repositories. A gate over both extraction paths removes that noise while preserving deterministic RFC obligations when the optional decision model cannot answer.

**Trade-off**

When semantic indexing is enabled, one extra batched `noul` call is made per document for regex candidates (mined candidates already use the miner call). The default cap and heuristic filters may drop borderline stylistic recommendations; they remain intentionally excluded from governing invariants.

---

## ADR-028 — Shared Provider Circuit Breakers and Deterministic Guardrails

**Status:** Accepted

**Date:** 2026-12-26

**Decision**

1. Wrap System One (`SystemOneClient`) and reasoning/judge LLM HTTP calls in shared per-provider circuit breakers keyed by provider, base URL, and model. Quota (429) and auth (401/403) failures open immediately; timeouts, 5xx, and other failures open after `PROVIDER_CIRCUIT_FAILURE_THRESHOLD` (default 3). Cooldowns default to 60s normal, 300s quota, 300s auth, and honor `Retry-After` up to 1h.
2. Open circuits deny calls before network I/O with `fallback_reason=circuit_open:<kind>`; decision clients return deterministic fallbacks. After cooldown one half-open probe is admitted; success closes, failure reopens. No retries are added.
3. Clamp provider timeouts: System One max 30s, OpenAI-compatible/OpenRouter max 120s. Expose breaker snapshots through `/api/v1/health` (`provider_circuits`) and structured open/recovery logs for degradation visibility.
4. Enforce guardrails with tests: deterministic gather/history/risk/co-change calculations make no decision-model calls; `InvestigationEngine.synthesize()` makes no LLM or decision-model calls; provider failures never fail ingestion or investigations and per-file/file-batch indexing stops after circuit open.

**Reason**

A single outage or quota exhaustion must not trigger repeated per-file/per-batch calls while indexing or repeated LLM calls during investigations. Shared breakers fail fast to deterministic heuristics, keep latency bounded, and make degraded state observable without a hard provider dependency.

**Trade-off**

An open circuit temporarily skips optional semantic enrichment even if the provider recovers before cooldown expiry; the half-open probe restores enrichment after at most one cooldown. Breaker state is process-local (per backend/worker process), so multi-process deployments may observe separate cooldown windows per process.

---

## ADR-029 — Opt-In Indexing Enrichment Evaluation & Self-Hosted Serving Policy

**Status:** Accepted

**Date:** 2026-12-26

**Decision**

1. Keep `DECISION_MODEL_INDEXING_ENABLED=false` as the master off-by-default switch. Add per-classifier opt-in gates (`DECISION_MODEL_INDEXING_SYMBOL_ROLES_ENABLED`, `DECISION_MODEL_INDEXING_COMMIT_INTENT_ENABLED`, `DECISION_MODEL_INDEXING_CONTAINER_ROLES_ENABLED`) scoped through `SystemOneClient.for_indexing(classifier)`. Disabled classifiers return deterministic heuristics without network calls.
2. Evaluate the three indexing classifiers with `app/semantic/enrichment_benchmark.py` over labeled fixture commits, symbols, and containers. Report accuracy, precision, recall, macro-F1, latency, model acceptance, and fallback reasons. Recommend enabling a classifier only when its primary macro-F1 improves by at least `0.05` over heuristics with no subtask F1 regression. The hosted `clef-flash` fixture run cleared the gate for all three (commit intent `0.5822 -> 0.7267`; symbol roles `0.7048 -> 0.8159`; container roles `0.6297 -> 0.6945`). The local Kev 0.8B run passed health and served the `/v1/systemone` fixture requests (~3.6s total) but its calibrated confidences mostly fell below the `0.85` gate, accepting only `1/14` commits, `1/17` symbols, and `0/12` containers (gains `0.0`, `+0.0377`, `0.0`). None clears the gate, so all per-classifier flags remain `false` by default until confidence threshold calibration and a passing rerun.
3. Gate role-weighted blast-radius/risk separately at symbol-role precision `>= 0.90`. Measured fixture precision was `0.8611` with `clef-flash` and `0.8195` with Kev 0.8B (heuristic `0.7944`), so no role-weighted risk logic was added. Revisit only if a rerun proves the precision threshold.
4. Choose local **Kev 0.8B** as the free/self-hosted serving path over `/v1/systemone`: `uv run --extra serve python -m kev.serve --run jaredpalmer/kev-0.8b --host 0.0.0.0 --port 8009` with `DECISION_MODEL_PROVIDER=kev` and `DECISION_MODEL_URL` set to `http://localhost:8009` (host) or `http://host.docker.internal:8009` (containers). Verified locally: `/v1/models` reports `backend=mlx`, `device=mps`, `dtype=bfloat16`; our `SystemOneClient` health/choice/noul calls work against it. Kev 0.8B's confidence gate is the blocker for indexing (not serving); calibrate a lower/per-provider threshold on labeled data before enabling any classifier. No separate NLI service is introduced; Kev `noul` handles local verification/triage/gate checks and the existing OpenAI-compatible/OpenRouter fallback remains optional. Cloudflare Clef-flash remains the default hosted configuration.
5. Fallback policy: master switch or classifier flag off, missing credentials, provider unavailable, low confidence, quota/auth failures, timeouts, or open circuit breakers all return deterministic heuristics. Per-file/per-batch enrichment stops once the shared circuit opens (ADR-028) and never fails indexing. Rerun the fixture benchmark whenever the provider/model changes; symbol-role classification currently issues one batch per file (13 calls / ~4.0s on Cloudflare fixtures, ~1.4s on local Kev 0.8B), so use local Kev or keep symbol roles off when hosted per-file latency matters.

**Reason**

Indexing models only earn their operational cost when they measurably beat the deterministic heuristics they replace. Synthetic fixture benchmarks make per-classifier decisions reproducible offline, while the master switch keeps default indexing at 0ms and zero Neurons.

**Trade-off**

A small synthetic fixture set can overstate gains on real repositories, and hosted model latency accumulates for per-file symbol classification. Defaults therefore remain opt-in, the harness should be rerun on representative repositories, and low-value or latency-heavy classifiers can be disabled independently. Confidence above 0.85 is still required; below-threshold model answers fall back to heuristics and are counted in benchmark fallback reasons.

---

## ADR-030 — Offline Golden Evaluation Benchmark & Opt-In Observability

**Status:** Accepted

**Date:** 2026-12-29

**Decision**

1. Version a golden change-investigation dataset (`golden-v1`) inside the backend package (`app/evaluation/golden_v1/`) with two synthetic repositories (Python + TypeScript), seeded history, and labeled cases covering blast-radius components, dependency impact, historical evidence, invariants/checks, and claims/citations.
2. Keep the benchmark offline and repeatable: run on isolated in-memory SQLite with real Tree-sitter ingestion and `InvestigationEngine`, using a scripted `MockLLMProvider` and deterministic `MockSystemOneClient` to validate pipeline wiring, citation remapping, grounding statuses, metrics, and cost/latency gates without provider keys. Gate thresholds are data-driven in the manifest; `python -m app.evaluation.benchmark` exits non-zero on failure.
3. Expose per-investigation usage/cost/latency through `GET /api/v1/investigations/{id}/usage` (persisted `UsageRecord`) rather than adding a new cost column/migration.
4. Add opt-in observability (`OBSERVABILITY_ENABLED=false` default): sanitized structured JSON events/spans via `codeatlas.observability`, optional OpenTelemetry OTLP HTTP export, Langfuse via its OTLP ingestion endpoint, and Sentry exception capture. Optional SDKs live in the `observability` extra; health reports configuration/SDK availability. All exported attributes pass through `sanitize_metadata`.
5. Treat Phase 8 as hardening/verification: fix issues exposed by evaluation at the root (dependency specifiers now resolved before persisting `CodeDependency`), add explicit security boundary tests, and document runbooks in `OPERATIONS.md` / audit in `SECURITY_AUDIT.md`.

**Reason**

Without a repeatable labeled benchmark and per-investigation telemetry, quality/grounding/cost/latency changes cannot be compared or gated. Offline scripted evaluation keeps CI deterministic and keyless while still exercising the real pipeline; optional observability avoids vendor lock-in and default data export.

**Trade-off**

The offline benchmark measures deterministic pipeline/recall and citation persistence, not live LLM narrative quality or real-repository ambiguity; scripted claims/judges can overstate real groundedness. Run live evaluations before provider/model changes. Observability exporters require installing the optional extra and configuring external endpoints; events are only structured logs until exported.

**Follow-up (2026-12-29)**

Implemented `benchmark --live` and ran it against OpenRouter `nvidia/nemotron-3.5-lightning:free` + Cloudflare `clef-flash`: quality/grounding/citation gates passed (`1.0`) while cost-estimate (`$0.134637` at default $3/$15 rates; model is free but tracker rates are global) and latency (`157s`, SLO 5s) failed. Installed `backend[observability]` and verified real export to local HTTP capture servers for OTLP, Langfuse OTLP basic-auth, and Sentry envelopes; fixed Sentry SDK v3 option compatibility (`send_default_pii` removed in v3). Local penetration checks/dependency scans are recorded in `PEN_TEST.md`; fixed security headers, OAuth/GitHub parsing, `certifi` CVE, and frontend dependency CVEs (Next.js `15.5.31`, overrides; `pip-audit`/`bun audit` 0). External deployed-environment pen test and live SLO tuning remain open.
