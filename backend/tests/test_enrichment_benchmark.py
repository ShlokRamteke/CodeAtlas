"""Tests for opt-in indexing enrichment benchmark and per-classifier gating (PH7-05)."""

from __future__ import annotations

import json
from typing import Any

import httpx
import pytest

from app.core.config import Settings, settings
from app.core.provider_circuit import CircuitState, ProviderCircuitBreaker, reset_provider_circuits
from app.semantic.client import MockSystemOneClient, SystemOneClient
from app.semantic.commit_classifier import CommitIntentClassifier
from app.semantic.container_classifier import ContainerClassifier
from app.semantic.enrichment_benchmark import (
    CLASSIFIER_COMMIT,
    CLASSIFIER_CONTAINERS,
    CLASSIFIER_SYMBOLS,
    COMMIT_FIXTURES,
    CONTAINER_FIXTURES,
    MIN_ENRICHMENT_GAIN,
    ROLE_WEIGHTING_MIN_PRECISION,
    SYMBOL_FIXTURES,
    ClassificationMetrics,
    ClassifierBenchmarkResult,
    evaluate_predictions,
    role_weighted_risk_supported,
    run_enrichment_benchmark,
    should_enable_classifier,
)
from app.semantic.symbol_classifier import SymbolRoleClassifier
from app.semantic.systemone import ChoiceAnswer, NoulAnswer


@pytest.fixture(autouse=True)
def _reset_provider_circuits():
    reset_provider_circuits()
    yield
    reset_provider_circuits()


def _ideal_handler(container_mode: str = "ideal"):
    commit_by_hash = {fixture.commit_hash: fixture for fixture in COMMIT_FIXTURES}
    symbol_by_name = {fixture.name: fixture for fixture in SYMBOL_FIXTURES}
    container_by_path = {fixture.path: fixture for fixture in CONTAINER_FIXTURES}

    def handler(q_id: str, question: Any, state: Any) -> ChoiceAnswer | NoulAnswer | None:
        if isinstance(state, dict) and "commits" in state:
            prefix, _, commit_hash = q_id.partition("_")
            fixture = commit_by_hash[commit_hash]
            if prefix == "defect":
                return NoulAnswer(noul=0.95 if fixture.expected_defect else 0.05)
            choice = fixture.expected_intent.value
            return ChoiceAnswer(choice=choice, probabilities={choice: 0.95}, confidence=0.95)

        if isinstance(state, dict) and "symbols" in state:
            entry = next(item for item in state["symbols"] if item["question_id"] == q_id)
            choice = symbol_by_name[entry["name"]].expected_role.value
            return ChoiceAnswer(choice=choice, probabilities={choice: 0.95}, confidence=0.95)

        if isinstance(state, dict) and "containers" in state:
            entry = next(item for item in state["containers"] if item["id"] == q_id)
            fixture = container_by_path[entry["path"]]
            if container_mode == "heuristic":
                role = ContainerClassifier.heuristic_classify(
                    fixture.path, fixture.files, fixture.manifest_content
                )
                choice = role.value
            else:
                choice = fixture.expected_role.value
            return ChoiceAnswer(choice=choice, probabilities={choice: 0.95}, confidence=0.95)
        return None

    return handler


@pytest.mark.asyncio
async def test_offline_benchmark_reports_heuristic_baseline_and_keeps_flags_off():
    result = await run_enrichment_benchmark(client=None)

    assert set(result.classifiers) == {
        CLASSIFIER_COMMIT,
        CLASSIFIER_SYMBOLS,
        CLASSIFIER_CONTAINERS,
    }
    commit = result.classifiers[CLASSIFIER_COMMIT]
    assert commit.dataset_size == len(COMMIT_FIXTURES)
    assert commit.heuristic_metrics["intent"].f1 == pytest.approx(0.5822)
    assert commit.heuristic_metrics["intent"].accuracy == pytest.approx(0.6429)
    assert commit.heuristic_metrics["defect"].recall == pytest.approx(0.3333)
    assert commit.heuristic_metrics["defect"].precision == pytest.approx(1.0)

    symbols = result.classifiers[CLASSIFIER_SYMBOLS]
    assert symbols.dataset_size == len(SYMBOL_FIXTURES)
    assert symbols.heuristic_metrics["role"].f1 == pytest.approx(0.7048)
    assert symbols.heuristic_metrics["role"].precision == pytest.approx(0.7944)

    containers = result.classifiers[CLASSIFIER_CONTAINERS]
    assert containers.dataset_size == len(CONTAINER_FIXTURES)
    assert containers.heuristic_metrics["role"].f1 == pytest.approx(0.6297)

    for item in result.classifiers.values():
        assert item.model_metrics is None
        assert item.model_latency_ms is None
        assert item.heuristic_latency_ms >= 0.0
        assert item.recommended_enabled is False
    assert result.symbol_role_precision == pytest.approx(0.7944)
    assert result.role_weighted_risk_supported is False
    assert result.recommended_flags == {
        CLASSIFIER_COMMIT: False,
        CLASSIFIER_SYMBOLS: False,
        CLASSIFIER_CONTAINERS: False,
    }
    json.dumps(result.to_dict())


@pytest.mark.asyncio
async def test_ideal_model_beats_heuristics_and_enables_only_winning_classifiers():
    class_idx = _ideal_handler(container_mode="heuristic")
    client = MockSystemOneClient(handler=class_idx, confidence_threshold=0.85)
    result = await run_enrichment_benchmark(client)

    commit = result.classifiers[CLASSIFIER_COMMIT]
    assert commit.model_metrics is not None
    assert commit.model_metrics["intent"].f1 > commit.heuristic_metrics["intent"].f1
    assert commit.model_metrics["defect"].f1 > commit.heuristic_metrics["defect"].f1
    assert commit.model_accepted == len(COMMIT_FIXTURES)
    assert commit.recommended_enabled is True
    assert commit.gain >= MIN_ENRICHMENT_GAIN

    symbols = result.classifiers[CLASSIFIER_SYMBOLS]
    assert symbols.model_metrics is not None
    assert symbols.model_metrics["role"].f1 == pytest.approx(1.0)
    assert symbols.model_accepted == len(SYMBOL_FIXTURES)
    assert symbols.recommended_enabled is True

    containers = result.classifiers[CLASSIFIER_CONTAINERS]
    assert containers.model_metrics is not None
    # Model returns the same heuristic labels, so there is no measurable gain.
    assert containers.model_metrics["role"].f1 == pytest.approx(
        containers.heuristic_metrics["role"].f1
    )
    assert containers.gain == 0.0
    assert containers.recommended_enabled is False
    assert containers.model_accepted == len(CONTAINER_FIXTURES)

    assert result.recommended_flags == {
        CLASSIFIER_COMMIT: True,
        CLASSIFIER_SYMBOLS: True,
        CLASSIFIER_CONTAINERS: False,
    }
    assert result.symbol_role_precision == pytest.approx(1.0)
    assert result.role_weighted_risk_supported is True


def test_enablement_requires_measured_gain_and_no_subtask_regression():
    heuristic = {
        "intent": ClassificationMetrics(0.6, 0.6, 0.6, 0.6, 10),
        "defect": ClassificationMetrics(0.7, 1.0, 0.5, 0.6667, 10),
    }
    base = dict(
        classifier=CLASSIFIER_COMMIT,
        dataset_size=10,
        primary_metric="intent",
        heuristic_metrics=heuristic,
        heuristic_latency_ms=1.0,
    )

    below_margin = ClassifierBenchmarkResult(
        **base,
        model_metrics={
            "intent": ClassificationMetrics(0.63, 0.63, 0.63, 0.63, 10),
            "defect": heuristic["defect"],
        },
    )
    assert should_enable_classifier(below_margin) is False

    at_threshold = ClassifierBenchmarkResult(
        **base,
        model_metrics={
            "intent": ClassificationMetrics(0.65, 0.65, 0.65, 0.65, 10),
            "defect": heuristic["defect"],
        },
    )
    assert should_enable_classifier(at_threshold) is True

    regressed_defect = ClassifierBenchmarkResult(
        **base,
        model_metrics={
            "intent": ClassificationMetrics(0.8, 0.8, 0.8, 0.8, 10),
            "defect": ClassificationMetrics(0.5, 0.5, 0.5, 0.5, 10),
        },
    )
    assert should_enable_classifier(regressed_defect) is False
    assert should_enable_classifier(below_margin, min_gain=0.01) is True


def test_role_weighted_risk_requires_high_symbol_role_precision():
    assert ROLE_WEIGHTING_MIN_PRECISION == 0.9
    assert role_weighted_risk_supported(0.8999) is False
    assert role_weighted_risk_supported(0.90) is True
    assert role_weighted_risk_supported(1.0) is True

    # Verify metric helper computes binary defect precision/recall as expected.
    metrics = evaluate_predictions(
        ["defect", "clean", "clean", "defect"],
        ["defect", "clean", "defect", "clean"],
        positive_label="defect",
    )
    assert metrics.precision == pytest.approx(0.5)
    assert metrics.recall == pytest.approx(0.5)
    assert metrics.accuracy == pytest.approx(0.5)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("failure_mode", "expected_circuit_reason"),
    [
        ("quota", "circuit_open:quota"),
        ("network", None),
    ],
)
async def test_quota_or_failure_degrades_to_heuristics_without_call_storm(
    failure_mode: str,
    expected_circuit_reason: str | None,
):
    calls: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        if failure_mode == "quota":
            return httpx.Response(429, headers={"retry-after": "5"}, json={"error": "quota"})
        raise httpx.ConnectError("provider down", request=request)

    breaker = ProviderCircuitBreaker(
        f"benchmark-{failure_mode}",
        failure_threshold=1,
        cooldown_seconds=60.0,
        quota_cooldown_seconds=300.0,
        auth_cooldown_seconds=300.0,
    )
    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport) as http_client:
        client = SystemOneClient(
            base_url="http://benchmark-model:8081",
            enabled=True,
            http_client=http_client,
            circuit_breaker=breaker,
        )
        result = await run_enrichment_benchmark(client)

    baseline = await run_enrichment_benchmark(None)
    assert len(calls) == 1
    assert breaker.state == CircuitState.OPEN

    all_reasons: list[str] = []
    for key, item in result.classifiers.items():
        assert item.model_metrics is not None
        assert item.model_metrics == item.heuristic_metrics
        assert item.model_metrics == baseline.classifiers[key].heuristic_metrics
        assert item.model_accepted == 0
        assert item.model_fallbacks == item.dataset_size
        assert item.model_latency_ms is not None and item.model_latency_ms >= 0.0
        assert item.recommended_enabled is False
        assert item.fallback_reasons
        all_reasons.extend(item.fallback_reasons)

    assert any(reason.startswith("error_") for reason in all_reasons)
    assert any(reason.startswith("circuit_open:") for reason in all_reasons)
    if expected_circuit_reason is not None:
        assert expected_circuit_reason in all_reasons
    assert result.recommended_flags == {
        CLASSIFIER_COMMIT: False,
        CLASSIFIER_SYMBOLS: False,
        CLASSIFIER_CONTAINERS: False,
    }


def test_per_classifier_indexing_flags_gate_clients(monkeypatch):
    assert Settings.model_fields["DECISION_MODEL_INDEXING_ENABLED"].default is False
    for field_name in (
        "DECISION_MODEL_INDEXING_SYMBOL_ROLES_ENABLED",
        "DECISION_MODEL_INDEXING_COMMIT_INTENT_ENABLED",
        "DECISION_MODEL_INDEXING_CONTAINER_ROLES_ENABLED",
    ):
        assert Settings.model_fields[field_name].default is True

    monkeypatch.setattr(settings, "DECISION_MODEL_ENABLED", True)
    monkeypatch.setattr(settings, "DECISION_MODEL_INDEXING_ENABLED", False)
    for field_name in (
        "DECISION_MODEL_INDEXING_SYMBOL_ROLES_ENABLED",
        "DECISION_MODEL_INDEXING_COMMIT_INTENT_ENABLED",
        "DECISION_MODEL_INDEXING_CONTAINER_ROLES_ENABLED",
    ):
        monkeypatch.setattr(settings, field_name, False)

    assert SystemOneClient.for_indexing("symbol_roles").enabled is False
    assert SystemOneClient.for_indexing("commit_intent").enabled is False
    assert SystemOneClient.for_indexing("container_roles").enabled is False
    with pytest.raises(ValueError):
        SystemOneClient.for_indexing("unknown")

    # Master opt-in still enables the legacy unscoped indexing client (invariant miner).
    monkeypatch.setattr(settings, "DECISION_MODEL_INDEXING_ENABLED", True)
    assert SystemOneClient.for_indexing().enabled is True
    assert SystemOneClient.for_indexing("symbol_roles").enabled is False

    monkeypatch.setattr(settings, "DECISION_MODEL_INDEXING_SYMBOL_ROLES_ENABLED", True)
    assert SystemOneClient.for_indexing("symbol_roles").enabled is True
    assert SystemOneClient.for_indexing("commit_intent").enabled is False
    assert SystemOneClient.for_indexing("container_roles").enabled is False

    monkeypatch.setattr(settings, "DECISION_MODEL_INDEXING_COMMIT_INTENT_ENABLED", True)
    monkeypatch.setattr(settings, "DECISION_MODEL_INDEXING_CONTAINER_ROLES_ENABLED", True)
    assert SymbolRoleClassifier().client.enabled is True
    assert CommitIntentClassifier().client.enabled is True
    assert ContainerClassifier().client.enabled is True

    # Without the master switch, per-classifier opt-ins remain off.
    monkeypatch.setattr(settings, "DECISION_MODEL_INDEXING_ENABLED", False)
    assert SymbolRoleClassifier().client.enabled is False
    assert CommitIntentClassifier().client.enabled is False
    assert ContainerClassifier().client.enabled is False
