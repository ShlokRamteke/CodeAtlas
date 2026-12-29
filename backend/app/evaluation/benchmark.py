"""Golden-repository benchmark for change investigations (Phase 8).

Runs the versioned ``golden_v1`` dataset against an isolated in-memory SQLite
database, exercising real ingestion (Tree-sitter + docs), historical seeding,
deterministic gathering, offline-scripted reasoning/System One mocks by default,
or configured live providers with ``--live``, plus usage/cost/latency capture.

Metrics:
- ``affected_component_recall``: blast-radius component recall vs labeled labels
- ``dependency_recall``: upstream + downstream affected-file recall
- ``historical_evidence_recall`` / ``precision``: historical retrieval vs labels
- ``verified_citation_rate``: persisted citations resolving to stored evidence
- ``groundedness``: supported fact claims / labeled fact claims
- ``claim_accuracy``: classification, citation target, and support match
- ``investigation_completeness``: target resolution + invariant/check coverage
- per-case token usage, estimated cost, latency, and model call counts

The CLI exits non-zero when any gate in the dataset's ``thresholds`` fails.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

import app.models  # noqa: F401 - register all ORM tables on Base.metadata
from app.core.provider_circuit import reset_provider_circuits
from app.history.git_indexer import GitHistoryIndexer
from app.history.historical_linker import HistoricalLinker
from app.history.retriever import HistoricalRetriever
from app.ingestion.engine import IngestionEngine
from app.investigation.llm import MockLLMProvider, get_default_llm_provider
from app.investigation.planner import InvestigationEngine
from app.investigation.state import ClaimClassification, InvestigationClaim
from app.models.base import Base
from app.models.investigation import Investigation
from app.models.repository import Repository
from app.schemas.history import HistoricalRetrievalRequest
from app.semantic.client import MockSystemOneClient, SystemOneClient
from app.semantic.systemone import NoulAnswer
from app.tenancy.usage import estimate_cost_usd

DATASET_DIR = Path(__file__).resolve().parent / "golden_v1"
DEFAULT_DATASET_PATH = DATASET_DIR / "manifest.json"

_CITATION_KEYS = ("source_type", "path", "source_id")


@dataclass
class CaseResult:
    case_id: str
    repository_id: str
    affected_component_recall: float
    dependency_recall: float
    historical_evidence_recall: float
    historical_evidence_precision: float
    verified_citation_rate: float
    groundedness: float
    claim_accuracy: float
    investigation_completeness: float
    prompt_tokens: int
    completion_tokens: int
    total_tokens: int
    model_calls: int
    cost_usd: float
    latency_ms: int
    total_citations: int
    verified_citations: int
    grounding_mode: str = "offline"
    failures: List[str] = field(default_factory=list)


@dataclass
class EvaluationReport:
    dataset_version: str
    passed: bool
    metrics: Dict[str, float]
    thresholds: Dict[str, float]
    failures: List[str]
    cases: List[CaseResult]
    mode: str = "offline"
    providers: Dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)

    def to_json(self) -> str:
        return json.dumps(self.to_dict(), indent=2, sort_keys=True)

    def to_human(self) -> str:
        status = "PASS" if self.passed else "FAIL"
        lines = [
            f"CodeAtlas evaluation [{self.dataset_version}] [{self.mode}] {status}",
            f"  affected_component_recall  {self.metrics['affected_component_recall']:.4f}",
            f"  dependency_recall          {self.metrics['dependency_recall']:.4f}",
            f"  historical_recall          {self.metrics['historical_evidence_recall']:.4f}",
            f"  historical_precision       {self.metrics['historical_evidence_precision']:.4f}",
            f"  verified_citation_rate     {self.metrics['verified_citation_rate']:.4f}",
            f"  groundedness               {self.metrics['groundedness']:.4f}",
            f"  claim_accuracy             {self.metrics['claim_accuracy']:.4f}",
            f"  investigation_completeness {self.metrics['investigation_completeness']:.4f}",
            f"  max_cost_usd               {self.metrics['max_cost_usd']:.6f}",
            f"  max_latency_ms             {self.metrics['max_latency_ms']:.1f}",
            f"  cases                      {len(self.cases)}",
        ]
        if self.providers:
            provider_summary = ", ".join(
                f"{key}={value}" for key, value in sorted(self.providers.items()) if value
            )
            if provider_summary:
                lines.append(f"  providers                  {provider_summary}")
        for failure in self.failures:
            lines.append(f"  FAIL: {failure}")
        return "\n".join(lines)


class ScriptedBenchmarkLLM(MockLLMProvider):
    """Offline reasoning provider that emits the dataset's labeled claims."""

    def __init__(self, claim_specs: Sequence[Dict[str, Any]]):
        super().__init__()
        self.claim_specs = list(claim_specs)

    async def reason_investigation(
        self,
        intent,
        gathered_context: str,
        signals: Dict[str, Any],
        evidence_catalog: Optional[List[Dict[str, Any]]] = None,
    ):
        self.calls_count += 1
        catalog = evidence_catalog or []
        claims: List[InvestigationClaim] = []
        for spec in self.claim_specs:
            evidence_ids: List[str] = []
            selector = spec.get("cite")
            if selector:
                matched = _select_evidence(catalog, selector)
                if matched is not None:
                    evidence_ids.append(str(matched["id"]))
            claims.append(
                InvestigationClaim(
                    id=spec["id"],
                    classification=ClaimClassification(spec["classification"]),
                    statement=spec["statement"],
                    evidence_ids=evidence_ids,
                    confidence=0.95,
                )
            )
        return (
            "Benchmark offline synthesis.",
            claims,
            {"prompt_tokens": 250, "completion_tokens": 90},
            [],
        )


def _select_evidence(
    catalog: Sequence[Dict[str, Any]], selector: Dict[str, Any]
) -> Optional[Dict[str, Any]]:
    for evidence in catalog:
        if all(evidence.get(key) == value for key, value in selector.items()):
            return evidence
    return None


def _grounding_client(claim_specs: Sequence[Dict[str, Any]]) -> MockSystemOneClient:
    support_by_index = {
        idx: bool(spec.get("expected_supported", True))
        for idx, spec in enumerate(claim_specs)
        if spec.get("classification") == "fact" and spec.get("cite")
    }

    def handler(q_id: str, question: Any, state: Any):
        if q_id.startswith("claim_"):
            try:
                idx = int(q_id.split("_", 1)[1])
            except ValueError:
                return None
            supported = support_by_index.get(idx, True)
            return NoulAnswer(noul=0.97 if supported else 0.03)
        return None

    return MockSystemOneClient(handler=handler, confidence_threshold=0.85)


def _recall(expected: Sequence[str], retrieved: Iterable[str]) -> float:
    expected_set = {item for item in expected if item}
    if not expected_set:
        return 1.0
    retrieved_set = set(retrieved)
    return round(len(expected_set & retrieved_set) / len(expected_set), 4)


def _historical_scores(
    expected: Sequence[Dict[str, str]], retrieved: Sequence[Any]
) -> Tuple[float, float, int, int]:
    expected_tuples = [(item["source_type"], str(item["source_id"])) for item in expected]
    retrieved_tuples = [(item.source_type, str(item.source_id)) for item in retrieved]
    if not expected_tuples:
        return 1.0, (1.0 if not retrieved_tuples else 0.0), 0, len(retrieved_tuples)
    hits = len(set(expected_tuples) & set(retrieved_tuples))
    recall = round(hits / len(set(expected_tuples)), 4)
    precision = round(hits / len(retrieved_tuples), 4) if retrieved_tuples else 0.0
    return recall, precision, hits, len(retrieved_tuples)


def _matches_citation(evidence: Any, selector: Dict[str, Any]) -> bool:
    for key, expected in selector.items():
        if key == "source_type":
            actual = (
                evidence.source_type.value
                if hasattr(evidence.source_type, "value")
                else str(evidence.source_type)
            )
        elif key == "path":
            actual = (evidence.path or "").lstrip("/")
            expected = str(expected).lstrip("/")
        elif key == "source_id":
            actual = evidence.source_id
        else:
            return False
        if actual != expected:
            return False
    return True


def _score_claims(
    case: Dict[str, Any],
    claims: Sequence[Dict[str, Any]],
    evidence: Sequence[Any],
) -> Tuple[float, float, float, int, int, List[str]]:
    """Return (groundedness, claim_accuracy, verified_citation_rate, citations, verified, failures)."""
    failures: List[str] = []
    evidence_by_id = {str(item.id): item for item in evidence}
    claim_by_id = {str(claim.get("id")): claim for claim in claims}

    total_citations = 0
    verified_citations = 0
    for claim in claims:
        for evidence_id in claim.get("evidence_ids") or []:
            total_citations += 1
            if str(evidence_id) in evidence_by_id:
                verified_citations += 1
    citation_rate = round(verified_citations / total_citations, 4) if total_citations else 0.0
    if total_citations == 0:
        failures.append(f"{case['id']}: no claim citations were persisted")

    matched_claims = 0
    supported_facts = 0
    total_expected_facts = 0
    expected_claims = case.get("claims", [])
    for spec in expected_claims:
        emitted = claim_by_id.get(str(spec["id"]))
        if emitted is None:
            failures.append(f"{case['id']}: missing claim {spec['id']}")
            continue
        expected_is_fact = spec["classification"] == "fact"
        if expected_is_fact:
            total_expected_facts += 1
        ok = str(emitted.get("classification")) == spec["classification"]
        selector = spec.get("cite")
        cited = [
            evidence_by_id[str(eid)]
            for eid in emitted.get("evidence_ids") or []
            if str(eid) in evidence_by_id
        ]
        citation_matches = (
            any(_matches_citation(ev, selector) for ev in cited)
            if selector
            else len(emitted.get("evidence_ids") or []) == 0
        )
        ok = ok and citation_matches
        if expected_is_fact:
            fact_supported = (
                emitted.get("classification") == "fact"
                and emitted.get("support_status") == "supported"
                and bool(cited)
                and citation_matches
            )
            if fact_supported:
                supported_facts += 1
        if "expected_supported" in spec and expected_is_fact:
            expected_status = "supported" if spec["expected_supported"] else "unsupported"
            if emitted.get("support_status") != expected_status:
                ok = False
        if ok:
            matched_claims += 1
        else:
            failures.append(f"{case['id']}: claim {spec['id']} did not match expected label")

    groundedness = round(supported_facts / total_expected_facts, 4) if total_expected_facts else 1.0
    claim_accuracy = round(matched_claims / len(expected_claims), 4) if expected_claims else 1.0
    return (
        groundedness,
        claim_accuracy,
        citation_rate,
        total_citations,
        verified_citations,
        failures,
    )


def _score_live_claims(
    case: Dict[str, Any],
    claims: Sequence[Dict[str, Any]],
    evidence: Sequence[Any],
    grounding_report: Optional[Dict[str, Any]] = None,
) -> Tuple[float, float, float, int, int, List[str]]:
    """Score real provider output without relying on scripted expected claims.

    ``claim_accuracy`` is claim integrity for live runs: FACT claims must carry
    resolved citations and be semantically supported; INFERENCE/UNKNOWN claims
    must not contain invalid citations. Groundedness penalizes unsupported and
    unverified cited facts, so citation-only mode cannot pass the gate.
    """
    failures: List[str] = []
    evidence_by_id = {str(item.id): item for item in evidence}
    total_citations = 0
    verified_citations = 0
    for claim in claims:
        for evidence_id in claim.get("evidence_ids") or []:
            total_citations += 1
            if str(evidence_id) in evidence_by_id:
                verified_citations += 1
    citation_rate = round(verified_citations / total_citations, 4) if total_citations else 0.0
    if total_citations == 0:
        failures.append(f"{case['id']}: live claims contained no citations")
    if not claims:
        failures.append(f"{case['id']}: live provider returned no claims")

    report = grounding_report or {}
    flagged_unsupported = set(str(item) for item in report.get("flagged_unsupported") or [])
    supported_facts = 0
    unverified_cited_facts = 0
    valid_claims = 0
    for claim in claims:
        if str(claim.get("id")) in flagged_unsupported:
            continue
        classification = str(claim.get("classification") or "")
        evidence_ids = claim.get("evidence_ids") or []
        citations_valid = all(str(eid) in evidence_by_id for eid in evidence_ids)
        status = claim.get("support_status")
        if classification == "fact":
            if evidence_ids and citations_valid and status == "supported":
                supported_facts += 1
                valid_claims += 1
            elif evidence_ids and citations_valid and status == "not_checked":
                unverified_cited_facts += 1
        elif citations_valid:
            valid_claims += 1

    denominator = supported_facts + len(flagged_unsupported) + unverified_cited_facts
    groundedness = round(supported_facts / denominator, 4) if denominator else 0.0
    claim_accuracy = round(valid_claims / len(claims), 4) if claims else 0.0
    return (
        groundedness,
        claim_accuracy,
        citation_rate,
        total_citations,
        verified_citations,
        failures,
    )


def _score_completeness(
    case: Dict[str, Any],
    state: Any,
    brief: Any,
) -> float:
    checks: List[float] = []
    target_files = list(getattr(getattr(state, "intent", None), "target_files", []) or [])
    checks.append(1.0 if case["target_path"] in target_files else 0.0)

    invariant_text = " ".join(
        f"{item.get('title', '')} {item.get('statement', '')}".lower()
        for item in (brief.constraints or [])
        if isinstance(item, dict)
    )
    for keyword in case.get("expected_invariant_keywords", []):
        checks.append(1.0 if keyword.lower() in invariant_text else 0.0)

    checks_text = " ".join(str(item).lower() for item in brief.recommended_checks or [])
    for keyword in case.get("expected_check_keywords", []):
        checks.append(1.0 if keyword.lower() in checks_text else 0.0)

    return round(sum(checks) / len(checks), 4) if checks else 1.0


async def _seed_repositories(
    db: AsyncSession,
    dataset: Dict[str, Any],
    dataset_dir: Path,
) -> Dict[str, Repository]:
    repositories: Dict[str, Repository] = {}
    linker = HistoricalLinker()
    indexer = GitHistoryIndexer()
    ingestor = IngestionEngine(db)

    for repo_spec in dataset["repositories"]:
        repo = Repository(
            owner=repo_spec["owner"],
            name=repo_spec["name"],
            full_name=f"{repo_spec['owner']}/{repo_spec['name']}",
            default_branch="main",
        )
        db.add(repo)
        await db.commit()
        await db.refresh(repo)

        await ingestor.ingest_directory(repo.id, dataset_dir / repo_spec["root"])

        if repo_spec.get("pull_requests"):
            await linker.index_pull_requests(
                repo.id,
                linker.parse_synthetic_prs(repo_spec["pull_requests"]),
                db,
            )
        if repo_spec.get("issues"):
            await linker.index_issues(
                repo.id,
                linker.parse_synthetic_issues(repo_spec["issues"]),
                db,
            )
        if repo_spec.get("commits"):
            await indexer.index_commits(
                repo.id,
                indexer.parse_synthetic_payload(repo_spec["commits"]),
                db,
            )
        repositories[repo_spec["id"]] = repo
    return repositories


async def _run_case(
    db: AsyncSession,
    repo: Repository,
    case: Dict[str, Any],
    *,
    live: bool = False,
    live_llm: Optional[Any] = None,
    live_system_one: Optional[Any] = None,
) -> CaseResult:
    failures: List[str] = []
    inv = Investigation(
        repository_id=repo.id,
        query=case["query"],
    )
    db.add(inv)
    await db.commit()
    await db.refresh(inv)

    if live:
        llm = live_llm if live_llm is not None else get_default_llm_provider()
        system_one = live_system_one if live_system_one is not None else SystemOneClient()
    else:
        llm = ScriptedBenchmarkLLM(case.get("claims", []))
        system_one = _grounding_client(case.get("claims", []))
    engine = InvestigationEngine(llm_provider=llm, system_one=system_one)

    started = time.perf_counter()
    state = await engine.run(
        investigation_id=inv.id,
        db=db,
        target_path=case["target_path"],
        target_symbol=case.get("target_symbol"),
    )
    measured_latency_ms = int((time.perf_counter() - started) * 1000)
    latency_ms = max(measured_latency_ms, int(getattr(state, "latency_ms", 0) or 0))

    await db.refresh(inv, attribute_names=["claims", "evidence"])

    blast = state.gathered_signals.get("blast_radius", {}) or {}
    retrieved_components = set(blast.get("affected_components", []) or [])
    retrieved_upstream = {node.get("path") for node in blast.get("upstream_callers", []) or []}
    retrieved_downstream = {
        node.get("path") for node in blast.get("downstream_dependencies", []) or []
    }
    affected_component_recall = _recall(case.get("expected_components", []), retrieved_components)
    expected_dependency_files = list(case.get("expected_upstream", [])) + list(
        case.get("expected_downstream", [])
    )
    dependency_recall = _recall(
        expected_dependency_files,
        retrieved_upstream | retrieved_downstream,
    )

    historical = await HistoricalRetriever().retrieve_historical_evidence(
        repository_id=repo.id,
        req=HistoricalRetrievalRequest(
            query=case.get("historical_query"),
            file_path=case["target_path"],
            limit=10,
        ),
        db=db,
    )
    hist_recall, hist_precision, _, _ = _historical_scores(
        case.get("historical_expected", []), historical.evidence
    )

    claims = inv.claims or []
    evidence = inv.evidence or []
    grounding_report = state.gathered_signals.get("claim_groundedness", {}) or {}
    if live:
        (
            groundedness,
            claim_accuracy,
            verified_citation_rate,
            total_citations,
            verified_citations,
            claim_failures,
        ) = _score_live_claims(case, claims, evidence, grounding_report)
        fallback_reason = (state.token_usage or {}).get("fallback_reason")
        if fallback_reason:
            failures.append(f"{case['id']}: live provider fallback: {fallback_reason}")
    else:
        (
            groundedness,
            claim_accuracy,
            verified_citation_rate,
            total_citations,
            verified_citations,
            claim_failures,
        ) = _score_claims(case, claims, evidence)
    failures.extend(claim_failures)

    brief = state.brief
    completeness = _score_completeness(case, state, brief) if brief else 0.0
    if brief is None:
        failures.append(f"{case['id']}: investigation produced no brief")

    token_usage = state.token_usage or {}
    prompt_tokens = int(token_usage.get("prompt_tokens") or 0)
    completion_tokens = int(token_usage.get("completion_tokens") or 0)
    total_tokens = int(token_usage.get("total_tokens") or (prompt_tokens + completion_tokens))
    cost_usd = estimate_cost_usd(prompt_tokens, completion_tokens)

    if state.errors:
        failures.extend(f"{case['id']}: engine error: {err}" for err in state.errors)

    grounding_mode = str(grounding_report.get("mode") or ("offline" if not live else "none"))
    return CaseResult(
        case_id=case["id"],
        repository_id=case["repository_id"],
        affected_component_recall=affected_component_recall,
        dependency_recall=dependency_recall,
        historical_evidence_recall=hist_recall,
        historical_evidence_precision=hist_precision,
        verified_citation_rate=verified_citation_rate,
        groundedness=groundedness,
        claim_accuracy=claim_accuracy,
        investigation_completeness=completeness,
        prompt_tokens=prompt_tokens,
        completion_tokens=completion_tokens,
        total_tokens=total_tokens,
        model_calls=int(state.model_calls_count),
        cost_usd=round(cost_usd, 6),
        latency_ms=latency_ms,
        total_citations=total_citations,
        verified_citations=verified_citations,
        grounding_mode=grounding_mode,
        failures=failures,
    )


def _aggregate(
    results: Sequence[CaseResult],
    thresholds: Dict[str, float],
    *,
    mode: str = "offline",
    providers: Optional[Dict[str, Any]] = None,
) -> EvaluationReport:
    def avg(attr: str) -> float:
        if not results:
            return 0.0
        return round(sum(getattr(r, attr) for r in results) / len(results), 4)

    metrics: Dict[str, float] = {
        "affected_component_recall": avg("affected_component_recall"),
        "dependency_recall": avg("dependency_recall"),
        "historical_evidence_recall": avg("historical_evidence_recall"),
        "historical_evidence_precision": avg("historical_evidence_precision"),
        "verified_citation_rate": avg("verified_citation_rate"),
        "groundedness": avg("groundedness"),
        "claim_accuracy": avg("claim_accuracy"),
        "investigation_completeness": avg("investigation_completeness"),
        "max_cost_usd": round(max((r.cost_usd for r in results), default=0.0), 6),
        "max_latency_ms": round(max((r.latency_ms for r in results), default=0.0), 1),
    }

    failures: List[str] = []
    for result in results:
        failures.extend(result.failures)

    gate_specs = (
        ("affected_component_recall", "affected_component_recall", True),
        ("dependency_recall", "dependency_recall", True),
        ("historical_evidence_recall", "historical_evidence_recall", True),
        ("verified_citation_rate", "verified_citation_rate", True),
        ("groundedness", "groundedness", True),
        ("claim_accuracy", "claim_accuracy", True),
        ("investigation_completeness", "investigation_completeness", True),
        ("max_cost_usd", "max_cost_usd", False),
        ("max_latency_ms", "max_latency_ms", False),
    )
    for metric_name, threshold_name, higher_is_better in gate_specs:
        if threshold_name not in thresholds:
            continue
        threshold = float(thresholds[threshold_name])
        value = metrics[metric_name]
        passed = value >= threshold if higher_is_better else value <= threshold
        if not passed:
            comparator = ">=" if higher_is_better else "<="
            failures.append(f"{metric_name} {value} failed gate {comparator} {threshold}")
    if not results:
        failures.append("No benchmark cases were executed")

    # Deduplicate preserving order for stable report output.
    failures = list(dict.fromkeys(failures))
    return EvaluationReport(
        dataset_version="",
        passed=not failures,
        metrics=metrics,
        thresholds={k: float(v) for k, v in thresholds.items()},
        failures=failures,
        cases=list(results),
        mode=mode,
        providers=providers or {},
    )


async def run_benchmark(
    dataset_path: Optional[Path] = None,
    database_url: str = "sqlite+aiosqlite:///:memory:",
    *,
    live: bool = False,
) -> EvaluationReport:
    """Run the versioned golden dataset against an isolated database.

    ``live=True`` uses the configured LLM and System One providers instead of the
    scripted offline providers; it requires credentials and may incur provider cost.
    """
    manifest_path = Path(dataset_path or DEFAULT_DATASET_PATH)
    dataset = json.loads(manifest_path.read_text(encoding="utf-8"))
    dataset_dir = manifest_path.parent

    providers: Dict[str, Any] = {}
    live_llm = None
    live_system_one = None
    if live:
        reset_provider_circuits()
        live_llm = get_default_llm_provider()
        live_system_one = SystemOneClient()
        providers = {
            "llm_provider": getattr(live_llm, "provider_name", type(live_llm).__name__),
            "llm_model": getattr(live_llm, "model", None),
            "system_one_provider": getattr(live_system_one, "provider", None),
            "system_one_model": getattr(live_system_one, "model", None),
        }

    engine = create_async_engine(database_url, future=True)
    session_factory = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    results: List[CaseResult] = []
    try:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        async with session_factory() as db:
            repositories = await _seed_repositories(db, dataset, dataset_dir)
            for case in dataset["cases"]:
                repo = repositories[case["repository_id"]]
                results.append(
                    await _run_case(
                        db,
                        repo,
                        case,
                        live=live,
                        live_llm=live_llm,
                        live_system_one=live_system_one,
                    )
                )
    finally:
        await engine.dispose()

    report = _aggregate(
        results,
        dataset.get("thresholds", {}),
        mode="live" if live else "offline",
        providers=providers,
    )
    report.dataset_version = dataset.get("version", "unknown")
    return report


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Run the CodeAtlas Phase 8 golden benchmark")
    parser.add_argument(
        "--dataset",
        type=Path,
        default=DEFAULT_DATASET_PATH,
        help="Path to the versioned benchmark manifest JSON",
    )
    parser.add_argument("--json", action="store_true", help="Emit machine-readable JSON")
    parser.add_argument(
        "--live",
        action="store_true",
        help="Use configured live LLM/System One providers (requires credentials; may cost money)",
    )
    args = parser.parse_args(argv)

    report = asyncio.run(run_benchmark(args.dataset, live=args.live))
    if args.json:
        print(report.to_json())
    else:
        print(report.to_human())
    return 0 if report.passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
