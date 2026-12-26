# Phase 7 — Grounding & Decision-Model Value

## Goal

Make the optional System One decision-model layer earn its place in the core
pre-change workflow: visible semantic groundedness, relevance-ranked evidence
selection, cleaner constraint signal, and reliable free/self-hosted operation —
without replacing deterministic facts or the reasoning LLM's narrative.

## Prerequisites

Phases 1–6 complete (Phase 5 System One primitives and Phase 6 SaaS surface in place).

## Guardrails

- Deterministic layers stay authoritative: Tree-sitter AST, imports/call graphs,
  PR/issue link extraction, co-change counts, Kamei metrics, and Shannon entropy
  never call a decision model.
- The reasoning LLM alone turns verified evidence into the final narrative brief;
  decision models return typed `noul` / `choice` / `score` outputs only.
- No hard dependency on a model provider: deterministic fallbacks always run and
  ingestion/investigations never fail when a model is unavailable, slow, or out
  of quota.
- Keep `DECISION_MODEL_INDEXING_ENABLED=false` by default until an opt-in
  classifier proves a measurable gain over heuristics.

## Tasks

### PH7-01 — Visible Claim Grounding & Hybrid Verification

- [x] Persist the claim-grounding report (provider/model, checked count,
  unsupported claim IDs/reasons) alongside claims/evidence so
  `_reconstruct_brief_data()` and projections keep it.
- [x] Surface per-claim support (`supported | unsupported | not_checked`) and
  honest verification mode (`semantic | citation_only`) in the brief and UI;
  base the groundedness summary on semantic support + citation coverage and stop
  labelling citation-only checks as semantic groundedness. Semantic entailment
  applies only to cited `FACT` claims; `INFERENCE`/`UNKNOWN` stay `not_checked`
  ("Not scored") and are excluded from the support denominator.
- [x] Add a bounded hybrid verification chain: deterministic citation validation
  always runs; optional local judge (Kev or a small NLI model) first; existing
  OpenAI-compatible/OpenRouter provider as fallback for uncertain or unavailable
  local calls (one batched call, capped snippets, sanitized input).
- [x] Record judge provider, model, latency, token usage, and
  failure/degradation reason in usage and audit records.
- [x] Keep unsupported `FACT` downgrade behavior and tests; never mark citations
  as semantically verified when only ID checks ran.

### PH7-02 — Pre-Reasoning Evidence Triage

- [ ] Replace gather-order prompt slices (`evidence_catalog[:10]`, `code_evs[:6]`,
  `gathered_evidence[:6]`) with relevance-ranked evidence selection before the
  reasoning call.
- [ ] Score/filter candidates with a typed `noul`/`score` relevance check (or a
  local reranker) using task intent + evidence metadata; deterministic
  lexical/structural ranking remains the fallback.
- [ ] Keep selected citation IDs stable so claims, verification, and evidence
  links still resolve.
- [ ] Measure unsupported-claim rate, relevant-evidence recall, token usage, and
  latency against the current fixed-slice baseline.

### PH7-03 — Constraint & Invariant Gate Hardening

- [ ] Turn the semantic invariant check into a filter/gate over both
  regex-extracted constraints and mined candidates; drop template/comment/
  quoted-example noise and keep governing vs superseded status correct.
- [ ] Preserve deterministic RFC 2119 extraction as the fallback source of truth;
  surface source and confidence on constraints.
- [ ] Benchmark `ProjectContext` / constraint precision and brief quality before
  enabling the gate by default.

### PH7-04 — Decision-Model Reliability & Guardrails

- [ ] Add a provider circuit breaker/cooldown for quota exhaustion (429), auth
  errors, timeouts, and repeated failures; stop per-file/per-batch retry storms
  while indexing, record the degraded state, and continue on deterministic
  heuristics.
- [ ] Add regression tests enforcing the guardrails: deterministic graph/history
  metrics make no decision-model calls; final brief synthesis makes no
  decision-model or narrative LLM call; decision-model failures never fail
  ingestion or investigations.
- [ ] Add degradation visibility in logs/metrics and keep timeouts bounded.

### PH7-05 — Opt-in Indexing Enrichment Evaluation

- [ ] Benchmark commit intent/defect tagging, symbol roles, and C4 container
  roles against deterministic heuristics on fixture repositories (precision/
  recall, ingestion latency, quota/failure behavior).
- [ ] Enable per-classifier only where it beats heuristics; keep low-value
  classifiers off.
- [ ] Evaluate role-weighted blast-radius/risk only if symbol-role precision
  supports it.
- [ ] Document the chosen free/self-hosted serving path (Kev 0.8B / NLI / other)
  and fallback policy.

## Acceptance Criteria & Definition of Done

- [ ] Semantic claim verification is persisted, visible in the brief/UI, and
  honest when unavailable (`citation_only`).
- [ ] Reasoning prompts select evidence by relevance with deterministic fallback;
  quality is measured against the current baseline.
- [ ] Constraint noise is reduced by a real gate; deterministic extraction
  remains the fallback.
- [ ] Quota/provider outages degrade to heuristics without failing indexing or
  investigations and without per-file call storms.
- [ ] Each opt-in indexing classifier is enabled only after a measured
  improvement over heuristics.
