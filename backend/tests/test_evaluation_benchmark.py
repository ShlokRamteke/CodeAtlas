from __future__ import annotations

from types import SimpleNamespace

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.evaluation.benchmark import (
    DATASET_DIR,
    DEFAULT_DATASET_PATH,
    CaseResult,
    _aggregate,
    _score_claims,
    _score_live_claims,
    run_benchmark,
)
from app.ingestion.engine import IngestionEngine
from app.investigation.llm import MockLLMProvider
from app.investigation.state import ClaimClassification, InvestigationClaim
from app.models.dependency import CodeDependency, DependencyKind
from app.models.repository import Repository
from app.semantic.client import MockSystemOneClient
from app.semantic.systemone import NoulAnswer


@pytest.mark.asyncio
async def test_golden_v1_benchmark_passes_gates_and_is_repeatable():
    first = await run_benchmark()
    second = await run_benchmark()

    assert first.dataset_version == "golden-v1"
    assert first.passed, first.failures
    assert len(first.cases) == 4
    assert first.metrics["affected_component_recall"] == 1.0
    assert first.metrics["dependency_recall"] == 1.0
    assert first.metrics["historical_evidence_recall"] == 1.0
    assert first.metrics["verified_citation_rate"] >= 0.95
    assert first.metrics["groundedness"] >= 0.95
    assert first.metrics["claim_accuracy"] >= 0.9
    assert first.metrics["investigation_completeness"] >= 0.9
    assert first.metrics["max_cost_usd"] < 0.05
    assert first.metrics["max_latency_ms"] < 5000
    assert all(case.total_citations >= 2 for case in first.cases)
    assert all(case.failures == [] for case in first.cases)

    # Timing varies between runs; every scored metric and usage/cost value is deterministic.
    deterministic_keys = (
        "affected_component_recall",
        "dependency_recall",
        "historical_evidence_recall",
        "historical_evidence_precision",
        "verified_citation_rate",
        "groundedness",
        "claim_accuracy",
        "investigation_completeness",
        "max_cost_usd",
    )
    for key in deterministic_keys:
        assert first.metrics[key] == second.metrics[key]
    assert [(c.case_id, c.total_tokens, c.model_calls) for c in first.cases] == [
        (c.case_id, c.total_tokens, c.model_calls) for c in second.cases
    ]


def test_aggregate_fails_when_gates_or_case_failures_are_violated():
    weak_case = CaseResult(
        case_id="weak-case",
        repository_id="repo",
        affected_component_recall=0.5,
        dependency_recall=1.0,
        historical_evidence_recall=1.0,
        historical_evidence_precision=1.0,
        verified_citation_rate=1.0,
        groundedness=1.0,
        claim_accuracy=1.0,
        investigation_completeness=1.0,
        prompt_tokens=100,
        completion_tokens=50,
        total_tokens=150,
        model_calls=1,
        cost_usd=0.01,
        latency_ms=100,
        total_citations=1,
        verified_citations=1,
        failures=[],
    )
    report = _aggregate(
        [weak_case],
        {"affected_component_recall": 0.95, "max_cost_usd": 0.05},
    )
    assert not report.passed
    assert any("affected_component_recall" in failure for failure in report.failures)

    over_budget_case = CaseResult(
        **{**weak_case.__dict__, "affected_component_recall": 1.0, "cost_usd": 0.06}
    )
    report = _aggregate(
        [over_budget_case],
        {"affected_component_recall": 0.95, "max_cost_usd": 0.05},
    )
    assert not report.passed
    assert any("max_cost_usd" in failure for failure in report.failures)


def test_claim_scoring_penalizes_hallucinated_citations_and_misclassification():
    evidence = [
        SimpleNamespace(
            id="ev-1",
            source_type=SimpleNamespace(value="code"),
            path="services/orders/service.py",
            source_id="services/orders/service.py",
        )
    ]
    case = {
        "id": "case-1",
        "claims": [
            {
                "id": "claim-1",
                "classification": "fact",
                "statement": "OrderService exists.",
                "cite": {"source_type": "code", "path": "services/orders/service.py"},
                "expected_supported": True,
            },
            {
                "id": "claim-2",
                "classification": "fact",
                "statement": "Fabricated coupling exists.",
                "cite": {"source_id": "blast-radius-analysis"},
                "expected_supported": True,
            },
        ],
    }
    claims = [
        {
            "id": "claim-1",
            "classification": "fact",
            "statement": "OrderService exists.",
            "evidence_ids": ["ev-1"],
            "support_status": "supported",
        },
        {
            "id": "claim-2",
            "classification": "fact",
            "statement": "Fabricated coupling exists.",
            "evidence_ids": ["ev-does-not-exist"],
            "support_status": "supported",
        },
    ]

    groundedness, accuracy, citation_rate, total, verified, failures = _score_claims(
        case, claims, evidence
    )

    assert total == 2
    assert verified == 1
    assert citation_rate == 0.5
    assert groundedness == 0.5
    assert accuracy == 0.5
    assert any("claim-2" in failure for failure in failures)


@pytest.mark.asyncio
async def test_ingestion_stores_resolved_dependency_paths(db_session: AsyncSession):
    repo = Repository(
        owner="golden",
        name="ledger-resolve",
        full_name="golden/ledger-resolve",
        default_branch="main",
    )
    db_session.add(repo)
    await db_session.commit()
    await db_session.refresh(repo)

    await IngestionEngine(db_session).ingest_directory(
        repo.id, DATASET_DIR / "repositories" / "ledger_api"
    )

    deps = (
        (
            await db_session.execute(
                select(CodeDependency).where(CodeDependency.repository_id == repo.id)
            )
        )
        .scalars()
        .all()
    )
    service_edges = {
        (dep.source_path, dep.target_path, dep.kind)
        for dep in deps
        if dep.source_path == "services/orders/service.py"
    }
    assert (
        "services/orders/service.py",
        "services/billing/gateway.py",
        DependencyKind.INTERNAL,
    ) in service_edges
    assert (
        "services/orders/service.py",
        "services/orders/repository.py",
        DependencyKind.INTERNAL,
    ) in service_edges
    assert any(dep.kind == DependencyKind.EXTERNAL for dep in deps)
    assert DEFAULT_DATASET_PATH.exists()


def test_live_claim_scoring_penalizes_unsupported_and_uncited_claims():
    evidence = [
        SimpleNamespace(
            id="ev-1",
            source_type=SimpleNamespace(value="code"),
            path="services/orders/service.py",
            source_id="services/orders/service.py",
        )
    ]
    claims = [
        {
            "id": "claim-1",
            "classification": "fact",
            "evidence_ids": ["ev-1"],
            "support_status": "supported",
        },
        {
            "id": "claim-2",
            "classification": "fact",
            "evidence_ids": ["ev-1"],
            "support_status": "not_checked",
        },
    ]
    grounding = {"flagged_unsupported": ["claim-2"]}
    groundedness, accuracy, citation_rate, total, verified, failures = _score_live_claims(
        {"id": "case-1"}, claims, evidence, grounding
    )
    assert total == 2
    assert verified == 2
    assert citation_rate == 1.0
    assert groundedness == 0.5
    assert accuracy == 0.5
    assert failures == []

    empty_groundedness, _, empty_rate, _, _, empty_failures = _score_live_claims(
        {"id": "case-2"}, [], evidence, {}
    )
    assert empty_groundedness == 0.0
    assert empty_rate == 0.0
    assert any("no claims" in failure for failure in empty_failures)
    assert any("no citations" in failure for failure in empty_failures)


@pytest.mark.asyncio
async def test_live_mode_uses_configured_providers(monkeypatch):
    class FakeLiveLLM(MockLLMProvider):
        provider_name = "live-fake"
        model = "live-fake-model"

        async def reason_investigation(
            self,
            intent,
            gathered_context: str,
            signals: dict,
            evidence_catalog=None,
        ):
            self.calls_count += 1
            catalog = evidence_catalog or []
            target = intent.target_files[0] if intent.target_files else ""
            cited = [str(ev["id"]) for ev in catalog if ev.get("path") == target]
            return (
                "Live fake summary",
                [
                    InvestigationClaim(
                        id="claim-live-1",
                        classification=ClaimClassification.FACT,
                        statement=f"{target} is present in the repository.",
                        evidence_ids=cited[:1],
                        confidence=0.9,
                    )
                ],
                {"prompt_tokens": 100, "completion_tokens": 20},
                [],
            )

    def handler(q_id, question, state):
        if q_id.startswith("claim_"):
            return NoulAnswer(noul=0.97)
        return None

    fake_llm = FakeLiveLLM()
    fake_system_one = MockSystemOneClient(handler=handler, confidence_threshold=0.85)
    monkeypatch.setattr("app.evaluation.benchmark.get_default_llm_provider", lambda: fake_llm)
    monkeypatch.setattr("app.evaluation.benchmark.SystemOneClient", lambda: fake_system_one)

    report = await run_benchmark(live=True)

    assert report.mode == "live"
    assert report.providers["llm_provider"] == "live-fake"
    assert report.providers["llm_model"] == "live-fake-model"
    assert report.passed, report.failures
    assert all(case.grounding_mode == "semantic" for case in report.cases)
    assert report.metrics["verified_citation_rate"] == 1.0
    assert report.metrics["groundedness"] == 1.0
    assert report.metrics["claim_accuracy"] == 1.0
