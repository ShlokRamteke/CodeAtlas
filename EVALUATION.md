# Evaluation — Golden Benchmark `golden-v1`

CodeAtlas ships a repeatable, offline change-investigation benchmark under
`backend/app/evaluation/`.

## Dataset

`backend/app/evaluation/golden_v1/manifest.json` is the versioned dataset
(currently `golden-v1`). It contains:

- Two golden repositories with real fixture trees:
  - `ledger_api` (Python orders + billing services, test, ADR)
  - `portal_web` (TypeScript cart + checkout features, test, ADR)
- Seeded historical artifacts (commits, pull requests, issues, file changes)
  used by `HistoricalRetriever`.
- Four labeled change-investigation cases with expected:
  - affected components (`BlastRadiusAnalyzer` output),
  - upstream callers and downstream dependencies,
  - historical evidence (`source_type` + `source_id`),
  - governing invariant keywords and recommended-check keywords,
  - claims (classification, expected citation target, semantic support).

To evolve the benchmark, add cases/fixtures and bump `version` when the
dataset changes so historical runs remain comparable.

## What runs

`python -m app.evaluation.benchmark` boots an isolated in-memory SQLite
database and runs the full pipeline per case:

1. `IngestionEngine.ingest_directory` (Tree-sitter parsing, dependency
   resolution, symbol roles, engineering docs/invariants).
2. Historical seeding through `GitHistoryIndexer` and `HistoricalLinker`.
3. `InvestigationEngine.run` with a scripted offline `MockLLMProvider` that
   emits the case's labeled claims and a deterministic `MockSystemOneClient`
   judge. This validates pipeline wiring, citation remapping, grounding
   statuses, metrics, and cost/latency capture without provider keys or
   network calls.
4. `HistoricalRetriever.retrieve_historical_evidence` for historical recall.
5. Metric/gate aggregation and exit code (`0` pass, `1` fail).

Useful commands from `backend/`:

```bash
python -m app.evaluation.benchmark
python -m app.evaluation.benchmark --json
# Live providers (uses configured LLM + System One credentials; may cost money):
python -m app.evaluation.benchmark --live --json
# or from the repository root:
make eval
```

## Metrics and gates (`golden-v1`)

| Metric | Gate | Current |
|---|---:|---:|
| Affected component recall | ≥ 0.95 | 1.0000 |
| Dependency/impact recall | ≥ 0.95 | 1.0000 |
| Historical evidence recall | ≥ 0.90 | 1.0000 |
| Historical evidence precision | reported | 1.0000 |
| Verified citation rate | ≥ 0.95 | 1.0000 |
| Groundedness (supported facts) | ≥ 0.95 | 1.0000 |
| Claim accuracy | ≥ 0.90 | 1.0000 |
| Investigation completeness | ≥ 0.90 | 1.0000 |
| Max cost per case | ≤ $0.05 | $0.00279 |
| Max latency per case | ≤ 5000 ms | ~22 ms |

Metrics are deterministic; latency varies per run and is reported but not
part of repeatability comparisons. Tests in
`backend/tests/test_evaluation_benchmark.py` assert gates, repeatability,
failure detection, hallucinated-citation penalties, and resolved dependency
storage.

## Live-provider run (2026-12-29)

`--live` uses the configured reasoning LLM (`get_default_llm_provider`) and
System One client instead of scripted mocks. A real run with
`openrouter/nvidia/nemotron-3.5-lightning:free` + Cloudflare `clef-flash` scored:

| Metric | Result |
|---|---:|
| Affected component recall | 1.0 |
| Dependency recall | 1.0 |
| Historical recall / precision | 1.0 / 1.0 |
| Verified citation rate | 1.0 |
| Groundedness (semantic mode) | 1.0 |
| Claim integrity | 1.0 |
| Investigation completeness | 1.0 |
| Tokens per case | 10,513–13,747 |
| Estimated max cost (default $3/$15 rates) | $0.134637 |
| Max latency | 157,215 ms |

The live run **passed quality/grounding gates and failed the cost/latency
gates** (`max_cost_usd <= 0.05`, `max_latency_ms <= 5000`). The free model's
actual OpenRouter charge was $0, but the local cost estimator uses configured
per-million rates; configure model-specific rates to match billing. The 95–157s
latency is a real SLO gap for the free model (likely provider queue/verbosity:
completion tokens 5.4k–7.8k per case) and needs a faster/cheaper provider or
prompt/token tuning before claiming production latency.

## Honest limitations

- The default golden run is offline and scripted: it proves deterministic
  recall, citation persistence, metric thresholds, and cost/latency accounting.
  The `--live` run adds real provider quality and SLO evidence; rerun it when
  changing providers/models and compare before production rollout.
- Fixture repositories are small and synthetic. Add representative real
  repositories (with licenses/permission) before treating scores as a
  production quality claim.
- Verified citation rate is computed from citations that resolve to persisted
  evidence rows after claim remapping; semantic support is scored from the
  judge's `support_status`.
