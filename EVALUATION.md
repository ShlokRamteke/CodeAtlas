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

## Honest limitations

- The golden run is offline and scripted: it proves deterministic recall,
  citation persistence, metric thresholds, and cost/latency accounting, not
  live LLM narrative accuracy. Run live investigations against the same
  labeled questions when changing providers/models and compare manually or
  extend the runner with a live provider flag.
- Fixture repositories are small and synthetic. Add representative real
  repositories (with licenses/permission) before treating scores as a
  production quality claim.
- Verified citation rate is computed from citations that resolve to persisted
  evidence rows after claim remapping; semantic support is scored from the
  judge's `support_status`.
