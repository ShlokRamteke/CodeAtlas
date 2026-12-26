"""Fixture benchmark and enablement gates for opt-in indexing enrichment (PH7-05).

Compares the deterministic heuristic classifiers for commit intent/defect tags,
symbol architectural roles, and C4 container roles against the configured System
One model on labeled fixture repositories. Records precision/recall/F1, batch
latency, model acceptance, and fallback reasons (including quota/circuit trips).

Per-classifier enablement requires a primary macro-F1 gain of at least
``MIN_ENRICHMENT_GAIN`` with no subtask F1 regression. Role-weighted blast
radius/risk is only supported when symbol-role precision reaches
``ROLE_WEIGHTING_MIN_PRECISION``.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import time
from collections import Counter
from dataclasses import asdict, dataclass, field
from typing import Any, Dict, List, Optional, Sequence, Tuple

from app.models.symbol import ArchitecturalRole
from app.parser.ast_parser import ExtractedSymbol
from app.semantic.client import SystemOneClient
from app.semantic.commit_classifier import CommitIntent, CommitIntentClassifier
from app.semantic.container_classifier import ContainerClassifier, ContainerRole
from app.semantic.symbol_classifier import SymbolRoleClassifier

CLASSIFIER_COMMIT = "commit_intent"
CLASSIFIER_SYMBOLS = "symbol_roles"
CLASSIFIER_CONTAINERS = "container_roles"
CLASSIFIER_KEYS = (CLASSIFIER_COMMIT, CLASSIFIER_SYMBOLS, CLASSIFIER_CONTAINERS)

MIN_ENRICHMENT_GAIN = 0.05
ROLE_WEIGHTING_MIN_PRECISION = 0.90


@dataclass(frozen=True)
class CommitFixture:
    commit_hash: str
    message: str
    touched_files: Tuple[str, ...]
    expected_intent: CommitIntent
    expected_defect: bool


@dataclass(frozen=True)
class SymbolFixture:
    name: str
    file_path: str
    kind: str
    expected_role: ArchitecturalRole
    decorators: Tuple[str, ...] = ()
    method_names: Tuple[str, ...] = ()
    docstring: Optional[str] = None


@dataclass(frozen=True)
class ContainerFixture:
    path: str
    files: Tuple[str, ...]
    expected_role: ContainerRole
    manifest_content: Optional[str] = None


COMMIT_FIXTURES: List[CommitFixture] = [
    CommitFixture(
        commit_hash="c01",
        message="fix(api): resolve null pointer in order serializer",
        touched_files=("backend/app/orders/serializer.py",),
        expected_intent=CommitIntent.BUGFIX,
        expected_defect=True,
    ),
    CommitFixture(
        commit_hash="c02",
        message="patch memory leak in cache eviction worker",
        touched_files=("backend/app/cache/evictor.py",),
        expected_intent=CommitIntent.BUGFIX,
        expected_defect=True,
    ),
    CommitFixture(
        commit_hash="c03",
        message="prevent duplicate webhook deliveries after retry timeout",
        touched_files=("backend/app/webhooks/dispatcher.py",),
        expected_intent=CommitIntent.BUGFIX,
        expected_defect=True,
    ),
    CommitFixture(
        commit_hash="c04",
        message="stop stale session reads after logout",
        touched_files=("backend/app/auth/session.py",),
        expected_intent=CommitIntent.BUGFIX,
        expected_defect=True,
    ),
    CommitFixture(
        commit_hash="c05",
        message="add export format for mermaid diagrams",
        touched_files=("backend/app/architecture/c4_exporter.py",),
        expected_intent=CommitIntent.FEATURE,
        expected_defect=False,
    ),
    CommitFixture(
        commit_hash="c06",
        message="extend session TTL to 24 hours",
        touched_files=("backend/app/auth/session.py",),
        expected_intent=CommitIntent.FEATURE,
        expected_defect=False,
    ),
    CommitFixture(
        commit_hash="c07",
        message="support cursor pagination on repository history",
        touched_files=("backend/app/history/git_indexer.py",),
        expected_intent=CommitIntent.FEATURE,
        expected_defect=False,
    ),
    CommitFixture(
        commit_hash="c08",
        message="refactor engine: decouple parser from indexer",
        touched_files=("backend/app/ingestion/engine.py",),
        expected_intent=CommitIntent.REFACTOR,
        expected_defect=False,
    ),
    CommitFixture(
        commit_hash="c09",
        message="simplify component tree and consolidate handlers",
        touched_files=("frontend/src/components/tree.ts",),
        expected_intent=CommitIntent.REFACTOR,
        expected_defect=False,
    ),
    CommitFixture(
        commit_hash="c10",
        message="reorganize billing modules into domain folders",
        touched_files=("backend/app/billing/__init__.py",),
        expected_intent=CommitIntent.REFACTOR,
        expected_defect=False,
    ),
    CommitFixture(
        commit_hash="c11",
        message="chore(deps): bump pydantic from 2.8 to 2.9",
        touched_files=("backend/pyproject.toml",),
        expected_intent=CommitIntent.CHORE,
        expected_defect=False,
    ),
    CommitFixture(
        commit_hash="c12",
        message="update onboarding guide with deployment screenshots",
        touched_files=("docs/onboarding.md",),
        expected_intent=CommitIntent.CHORE,
        expected_defect=False,
    ),
    CommitFixture(
        commit_hash="c13",
        message="harden JWT signature verification against alg=none",
        touched_files=("backend/app/auth/tokens.py",),
        expected_intent=CommitIntent.SECURITY_PATCH,
        expected_defect=True,
    ),
    CommitFixture(
        commit_hash="c14",
        message="escape user HTML in profile bio to block stored cross-site scripting",
        touched_files=("backend/app/users/profile.py",),
        expected_intent=CommitIntent.SECURITY_PATCH,
        expected_defect=True,
    ),
]


SYMBOL_FIXTURES: List[SymbolFixture] = [
    SymbolFixture(
        name="OrderRouter",
        file_path="backend/app/api/v1/endpoints/orders.py",
        kind="class",
        expected_role=ArchitecturalRole.CONTROLLER,
    ),
    SymbolFixture(
        name="list_orders",
        file_path="backend/app/api/v1/endpoints/orders.py",
        kind="function",
        expected_role=ArchitecturalRole.CONTROLLER,
        decorators=("@router.get('/orders')",),
    ),
    SymbolFixture(
        name="parse_cursor",
        file_path="backend/app/api/pagination.py",
        kind="function",
        expected_role=ArchitecturalRole.UTILITY,
    ),
    SymbolFixture(
        name="OrderLedger",
        file_path="backend/app/orders/ledger.py",
        kind="class",
        expected_role=ArchitecturalRole.REPOSITORY,
        method_names=("persist_order", "lookup_order", "list_open_orders"),
        docstring="Repository that persists and queries orders.",
    ),
    SymbolFixture(
        name="Order",
        file_path="backend/app/orders/ledger.py",
        kind="class",
        expected_role=ArchitecturalRole.ENTITY,
        decorators=("@dataclass",),
        docstring="Entity representing a customer order.",
    ),
    SymbolFixture(
        name="Address",
        file_path="backend/app/orders/address.py",
        kind="class",
        expected_role=ArchitecturalRole.ENTITY,
        docstring="Value entity storing street and postal fields.",
    ),
    SymbolFixture(
        name="CheckoutService",
        file_path="backend/app/orders/service.py",
        kind="class",
        expected_role=ArchitecturalRole.SERVICE,
    ),
    SymbolFixture(
        name="process_order",
        file_path="backend/app/orders/service.py",
        kind="function",
        expected_role=ArchitecturalRole.SERVICE,
        docstring="Service function orchestrating order fulfillment.",
    ),
    SymbolFixture(
        name="require_tenant",
        file_path="backend/app/security/tenant.py",
        kind="function",
        expected_role=ArchitecturalRole.MIDDLEWARE,
        decorators=("@wraps(get_current_user)",),
    ),
    SymbolFixture(
        name="AuthGuard",
        file_path="backend/app/security/guards.py",
        kind="class",
        expected_role=ArchitecturalRole.MIDDLEWARE,
    ),
    SymbolFixture(
        name="calculate_tax",
        file_path="backend/app/billing/rules.py",
        kind="function",
        expected_role=ArchitecturalRole.UTILITY,
    ),
    SymbolFixture(
        name="BillingService",
        file_path="backend/app/billing/rules.py",
        kind="class",
        expected_role=ArchitecturalRole.SERVICE,
    ),
    SymbolFixture(
        name="LegacyStore",
        file_path="backend/app/billing/legacy_repository.py",
        kind="class",
        expected_role=ArchitecturalRole.REPOSITORY,
        method_names=("find_by_id", "save"),
    ),
    SymbolFixture(
        name="InvoiceModel",
        file_path="backend/app/models/invoice.py",
        kind="class",
        expected_role=ArchitecturalRole.ENTITY,
    ),
    SymbolFixture(
        name="format_invoice_total",
        file_path="backend/app/shared/formatting.py",
        kind="function",
        expected_role=ArchitecturalRole.UTILITY,
    ),
    SymbolFixture(
        name="OrderStatus",
        file_path="backend/app/orders/contracts.py",
        kind="interface",
        expected_role=ArchitecturalRole.ENTITY,
    ),
    SymbolFixture(
        name="orchestrate_checkout",
        file_path="backend/app/checkout/workflow.py",
        kind="function",
        expected_role=ArchitecturalRole.SERVICE,
        docstring="Coordinates inventory reservation and payment capture.",
    ),
]


CONTAINER_FIXTURES: List[ContainerFixture] = [
    ContainerFixture(
        path="backend",
        files=("backend/app/main.py", "backend/app/api/routes.py"),
        expected_role=ContainerRole.API,
        manifest_content="[project.dependencies]\nfastapi = '>=0.115'\nuvicorn = '>=0.32'",
    ),
    ContainerFixture(
        path="services/orders",
        files=("services/orders/server.ts", "services/orders/routes.ts"),
        expected_role=ContainerRole.API,
        manifest_content='{"dependencies": {"express": "^4.18.2"}}',
    ),
    ContainerFixture(
        path="frontend",
        files=("frontend/src/app/page.tsx", "frontend/package.json"),
        expected_role=ContainerRole.WEB_APP,
        manifest_content='{"dependencies": {"next": "14.2.0", "react-dom": "18.3.0"}}',
    ),
    ContainerFixture(
        path="apps/docs-site",
        files=("apps/docs-site/docusaurus.config.js", "apps/docs-site/docs/intro.mdx"),
        expected_role=ContainerRole.WEB_APP,
        manifest_content='{"dependencies": {"@docusaurus/core": "^3.0.0"}}',
    ),
    ContainerFixture(
        path="services/notifications",
        files=("services/notifications/worker.py", "services/notifications/dispatch.py"),
        expected_role=ContainerRole.WORKER,
    ),
    ContainerFixture(
        path="apps/ingest",
        files=("apps/ingest/pipeline.py", "apps/ingest/settings.py"),
        expected_role=ContainerRole.WORKER,
        manifest_content='{"dependencies": {"dramatiq": "^1.15.0"}}',
    ),
    ContainerFixture(
        path="cmd/cli",
        files=("cmd/cli/main.go", "cmd/cli/root.go"),
        expected_role=ContainerRole.CLI_TOOL,
    ),
    ContainerFixture(
        path="scripts/migrate",
        files=("scripts/migrate/migrate.py", "scripts/migrate/pyproject.toml"),
        expected_role=ContainerRole.CLI_TOOL,
        manifest_content='[project.scripts]\nmigrate = "migrate:main"\ndependencies = ["typer"]',
    ),
    ContainerFixture(
        path="packages/contracts",
        files=("packages/contracts/src/types.ts", "packages/contracts/package.json"),
        expected_role=ContainerRole.SHARED_LIBRARY,
        manifest_content='{"name": "@acme/contracts", "types": "dist/index.d.ts"}',
    ),
    ContainerFixture(
        path="apps/sdk-client",
        files=("apps/sdk-client/src/index.ts", "apps/sdk-client/package.json"),
        expected_role=ContainerRole.SHARED_LIBRARY,
        manifest_content='{"name": "@acme/sdk-client", "types": "dist/index.d.ts"}',
    ),
    ContainerFixture(
        path="database/migrations",
        files=("database/migrations/0001_init.sql",),
        expected_role=ContainerRole.DATABASE,
    ),
    ContainerFixture(
        path="services/analytics",
        files=("services/analytics/schema.sql", "services/analytics/load.py"),
        expected_role=ContainerRole.DATABASE,
        manifest_content="psycopg2 = '>=2.9'",
    ),
]


@dataclass(frozen=True)
class ClassificationMetrics:
    accuracy: float
    precision: float
    recall: float
    f1: float
    support: int
    per_class: Dict[str, Dict[str, float]] = field(default_factory=dict)

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


def _rounded(value: float) -> float:
    return round(value, 4)


def evaluate_predictions(
    truth: Sequence[str],
    predicted: Sequence[str],
    positive_label: Optional[str] = None,
) -> ClassificationMetrics:
    """Compute accuracy plus macro (or positive-label) precision, recall, and F1."""
    if len(truth) != len(predicted):
        raise ValueError("truth and predicted must have the same length")
    total = len(truth)
    if total == 0:
        return ClassificationMetrics(0.0, 0.0, 0.0, 0.0, 0, {})

    labels = sorted(set(truth) | set(predicted))
    per_class: Dict[str, Dict[str, float]] = {}
    for label in labels:
        tp = sum(1 for t, p in zip(truth, predicted) if t == label and p == label)
        fp = sum(1 for t, p in zip(truth, predicted) if t != label and p == label)
        fn = sum(1 for t, p in zip(truth, predicted) if t == label and p != label)
        precision = tp / (tp + fp) if tp + fp else 0.0
        recall = tp / (tp + fn) if tp + fn else 0.0
        f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
        per_class[label] = {
            "precision": _rounded(precision),
            "recall": _rounded(recall),
            "f1": _rounded(f1),
            "support": sum(1 for t in truth if t == label),
        }

    accuracy = sum(1 for t, p in zip(truth, predicted) if t == p) / total
    if positive_label is not None:
        positive = per_class.get(positive_label, {"precision": 0.0, "recall": 0.0, "f1": 0.0})
        precision = positive["precision"]
        recall = positive["recall"]
        f1 = positive["f1"]
    else:
        precision = sum(row["precision"] for row in per_class.values()) / len(labels)
        recall = sum(row["recall"] for row in per_class.values()) / len(labels)
        f1 = sum(row["f1"] for row in per_class.values()) / len(labels)

    return ClassificationMetrics(
        accuracy=_rounded(accuracy),
        precision=_rounded(precision),
        recall=_rounded(recall),
        f1=_rounded(f1),
        support=total,
        per_class=per_class,
    )


@dataclass
class ClassifierBenchmarkResult:
    classifier: str
    dataset_size: int
    primary_metric: str
    heuristic_metrics: Dict[str, ClassificationMetrics]
    heuristic_latency_ms: float
    model_metrics: Optional[Dict[str, ClassificationMetrics]] = None
    model_latency_ms: Optional[float] = None
    model_accepted: int = 0
    model_fallbacks: int = 0
    fallback_reasons: Dict[str, int] = field(default_factory=dict)
    gain: float = 0.0
    recommended_enabled: bool = False

    def to_dict(self) -> Dict[str, Any]:
        return {
            "classifier": self.classifier,
            "dataset_size": self.dataset_size,
            "primary_metric": self.primary_metric,
            "heuristic_metrics": {
                key: value.to_dict() for key, value in self.heuristic_metrics.items()
            },
            "heuristic_latency_ms": self.heuristic_latency_ms,
            "model_metrics": (
                {key: value.to_dict() for key, value in self.model_metrics.items()}
                if self.model_metrics is not None
                else None
            ),
            "model_latency_ms": self.model_latency_ms,
            "model_accepted": self.model_accepted,
            "model_fallbacks": self.model_fallbacks,
            "fallback_reasons": self.fallback_reasons,
            "gain": self.gain,
            "recommended_enabled": self.recommended_enabled,
        }


def should_enable_classifier(
    result: ClassifierBenchmarkResult,
    min_gain: float = MIN_ENRICHMENT_GAIN,
) -> bool:
    """Enable a classifier only when its model gain clears the threshold with no regression."""
    if result.model_metrics is None:
        return False
    heuristic = result.heuristic_metrics.get(result.primary_metric)
    model = result.model_metrics.get(result.primary_metric)
    if heuristic is None or model is None:
        return False
    if model.f1 - heuristic.f1 + 1e-9 < min_gain:
        return False
    for key, baseline in result.heuristic_metrics.items():
        candidate = result.model_metrics.get(key)
        if candidate is None or candidate.f1 + 1e-9 < baseline.f1:
            return False
    return True


def role_weighted_risk_supported(symbol_role_precision: float) -> bool:
    """Role-weighted risk requires high symbol-role precision before adoption."""
    return symbol_role_precision >= ROLE_WEIGHTING_MIN_PRECISION


@dataclass
class EnrichmentBenchmarkResult:
    classifiers: Dict[str, ClassifierBenchmarkResult]
    symbol_role_precision: float
    role_weighted_risk_supported: bool

    @property
    def recommended_flags(self) -> Dict[str, bool]:
        return {
            classifier: result.recommended_enabled
            for classifier, result in self.classifiers.items()
        }

    def to_dict(self) -> Dict[str, Any]:
        return {
            "min_enrichment_gain": MIN_ENRICHMENT_GAIN,
            "role_weighting_min_precision": ROLE_WEIGHTING_MIN_PRECISION,
            "symbol_role_precision": self.symbol_role_precision,
            "role_weighted_risk_supported": self.role_weighted_risk_supported,
            "recommended_flags": self.recommended_flags,
            "classifiers": {key: value.to_dict() for key, value in self.classifiers.items()},
        }


def _commit_metrics(
    intents: Sequence[str],
    defects: Sequence[str],
) -> Dict[str, ClassificationMetrics]:
    truth_intents = [fixture.expected_intent.value for fixture in COMMIT_FIXTURES]
    truth_defects = [
        "defect" if fixture.expected_defect else "clean" for fixture in COMMIT_FIXTURES
    ]
    return {
        "intent": evaluate_predictions(truth_intents, intents),
        "defect": evaluate_predictions(truth_defects, defects, positive_label="defect"),
    }


def _run_heuristic_commit() -> Tuple[List[str], List[str], float]:
    intents: List[str] = []
    defects: List[str] = []
    start = time.perf_counter()
    for fixture in COMMIT_FIXTURES:
        intent, is_defect = CommitIntentClassifier.heuristic_classify(
            fixture.message, fixture.touched_files
        )
        intents.append(intent.value)
        defects.append("defect" if is_defect else "clean")
    return intents, defects, round((time.perf_counter() - start) * 1000, 3)


def _run_heuristic_symbols() -> Tuple[List[str], float]:
    roles: List[str] = []
    start = time.perf_counter()
    for fixture in SYMBOL_FIXTURES:
        role = SymbolRoleClassifier.heuristic_classify(
            name=fixture.name,
            file_path=fixture.file_path,
            kind=fixture.kind,
            decorators=list(fixture.decorators),
            method_names=list(fixture.method_names),
            docstring=fixture.docstring,
        )
        roles.append(role.value)
    return roles, round((time.perf_counter() - start) * 1000, 3)


def _run_heuristic_containers() -> Tuple[List[str], float]:
    roles: List[str] = []
    start = time.perf_counter()
    for fixture in CONTAINER_FIXTURES:
        role = ContainerClassifier.heuristic_classify(
            fixture.path, fixture.files, fixture.manifest_content
        )
        roles.append(role.value)
    return roles, round((time.perf_counter() - start) * 1000, 3)


def _extracted(fixture: SymbolFixture) -> ExtractedSymbol:
    return ExtractedSymbol(
        name=fixture.name,
        kind=fixture.kind,
        line_start=1,
        line_end=10,
        decorators=list(fixture.decorators),
        method_names=list(fixture.method_names),
        docstring=fixture.docstring,
    )


def _count_fallback(reasons: Counter, reason: Optional[str]) -> None:
    key = (reason or "unknown")[:120]
    reasons[key] += 1


async def _run_model_commit(
    client: SystemOneClient,
) -> Tuple[List[str], List[str], float, int, Dict[str, int]]:
    classifier = CommitIntentClassifier(client=client)
    payload = [
        {
            "commit_hash": fixture.commit_hash,
            "message": fixture.message,
            "touched_files": list(fixture.touched_files),
        }
        for fixture in COMMIT_FIXTURES
    ]
    start = time.perf_counter()
    results = await classifier.classify_commits_batch(payload)
    elapsed_ms = round((time.perf_counter() - start) * 1000, 3)

    intents: List[str] = []
    defects: List[str] = []
    accepted = 0
    reasons: Counter = Counter()
    for fixture in COMMIT_FIXTURES:
        result = results[fixture.commit_hash]
        intents.append(result.commit_intent.value)
        defects.append("defect" if result.is_defect_fix else "clean")
        if result.source == "model":
            accepted += 1
        else:
            _count_fallback(reasons, result.fallback_reason)
    return intents, defects, elapsed_ms, accepted, dict(reasons)


async def _run_model_symbols(
    client: SystemOneClient,
) -> Tuple[List[str], float, int, Dict[str, int]]:
    classifier = SymbolRoleClassifier(client=client)
    grouped: Dict[str, List[Tuple[int, SymbolFixture]]] = {}
    for idx, fixture in enumerate(SYMBOL_FIXTURES):
        grouped.setdefault(fixture.file_path, []).append((idx, fixture))

    roles = [""] * len(SYMBOL_FIXTURES)
    accepted = 0
    reasons: Counter = Counter()
    start = time.perf_counter()
    for path, items in grouped.items():
        symbols = [_extracted(fixture) for _, fixture in items]
        results = await classifier.classify_symbols_batch(symbols, path)
        for local_idx, (fixture_idx, fixture) in enumerate(items):
            result = results[f"q_{local_idx}_{fixture.name}"]
            roles[fixture_idx] = result.value.value
            if result.source == "model":
                accepted += 1
            else:
                _count_fallback(reasons, result.fallback_reason)
    elapsed_ms = round((time.perf_counter() - start) * 1000, 3)
    return roles, elapsed_ms, accepted, dict(reasons)


async def _run_model_containers(
    client: SystemOneClient,
) -> Tuple[List[str], float, int, Dict[str, int]]:
    classifier = ContainerClassifier(client=client)
    payload = [
        {
            "path": fixture.path,
            "files": list(fixture.files),
            "manifest_content": fixture.manifest_content,
        }
        for fixture in CONTAINER_FIXTURES
    ]
    start = time.perf_counter()
    results = await classifier.classify_containers_batch(payload)
    elapsed_ms = round((time.perf_counter() - start) * 1000, 3)

    roles: List[str] = []
    accepted = 0
    reasons: Counter = Counter()
    for fixture in CONTAINER_FIXTURES:
        result = results[fixture.path]
        roles.append(result.role.value)
        if result.source == "model":
            accepted += 1
        else:
            _count_fallback(reasons, result.fallback_reason)
    return roles, elapsed_ms, accepted, dict(reasons)


def _finalize(
    classifier: str,
    dataset_size: int,
    primary_metric: str,
    heuristic_metrics: Dict[str, ClassificationMetrics],
    heuristic_latency_ms: float,
    model_metrics: Optional[Dict[str, ClassificationMetrics]] = None,
    model_latency_ms: Optional[float] = None,
    accepted: int = 0,
    fallback_reasons: Optional[Dict[str, int]] = None,
) -> ClassifierBenchmarkResult:
    gain = 0.0
    if model_metrics is not None:
        baseline = heuristic_metrics[primary_metric].f1
        candidate = model_metrics[primary_metric].f1
        gain = _rounded(candidate - baseline)
    result = ClassifierBenchmarkResult(
        classifier=classifier,
        dataset_size=dataset_size,
        primary_metric=primary_metric,
        heuristic_metrics=heuristic_metrics,
        heuristic_latency_ms=heuristic_latency_ms,
        model_metrics=model_metrics,
        model_latency_ms=model_latency_ms,
        model_accepted=accepted,
        model_fallbacks=max(0, dataset_size - accepted) if model_metrics is not None else 0,
        fallback_reasons=fallback_reasons or {},
        gain=gain,
    )
    result.recommended_enabled = should_enable_classifier(result)
    return result


async def run_enrichment_benchmark(
    client: Optional[SystemOneClient] = None,
) -> EnrichmentBenchmarkResult:
    """Run the fixture benchmark for heuristics and an optional System One model."""
    commit_intents, commit_defects, commit_heuristic_ms = _run_heuristic_commit()
    symbol_roles, symbol_heuristic_ms = _run_heuristic_symbols()
    container_roles, container_heuristic_ms = _run_heuristic_containers()

    heuristic_commit_metrics = _commit_metrics(commit_intents, commit_defects)
    truth_symbols = [fixture.expected_role.value for fixture in SYMBOL_FIXTURES]
    truth_containers = [fixture.expected_role.value for fixture in CONTAINER_FIXTURES]
    heuristic_symbol_metrics = {"role": evaluate_predictions(truth_symbols, symbol_roles)}
    heuristic_container_metrics = {"role": evaluate_predictions(truth_containers, container_roles)}

    model_commit_metrics: Optional[Dict[str, ClassificationMetrics]] = None
    model_commit_ms: Optional[float] = None
    commit_accepted = 0
    commit_reasons: Dict[str, int] = {}
    model_symbol_metrics: Optional[Dict[str, ClassificationMetrics]] = None
    model_symbol_ms: Optional[float] = None
    symbol_accepted = 0
    symbol_reasons: Dict[str, int] = {}
    model_container_metrics: Optional[Dict[str, ClassificationMetrics]] = None
    model_container_ms: Optional[float] = None
    container_accepted = 0
    container_reasons: Dict[str, int] = {}

    if client is not None:
        (
            m_intents,
            m_defects,
            model_commit_ms,
            commit_accepted,
            commit_reasons,
        ) = await _run_model_commit(client)
        model_commit_metrics = _commit_metrics(m_intents, m_defects)

        m_roles, model_symbol_ms, symbol_accepted, symbol_reasons = await _run_model_symbols(client)
        model_symbol_metrics = {"role": evaluate_predictions(truth_symbols, m_roles)}

        (
            m_containers,
            model_container_ms,
            container_accepted,
            container_reasons,
        ) = await _run_model_containers(client)
        model_container_metrics = {"role": evaluate_predictions(truth_containers, m_containers)}

    commit_result = _finalize(
        CLASSIFIER_COMMIT,
        len(COMMIT_FIXTURES),
        "intent",
        heuristic_commit_metrics,
        commit_heuristic_ms,
        model_commit_metrics,
        model_commit_ms,
        commit_accepted,
        commit_reasons,
    )
    symbol_result = _finalize(
        CLASSIFIER_SYMBOLS,
        len(SYMBOL_FIXTURES),
        "role",
        heuristic_symbol_metrics,
        symbol_heuristic_ms,
        model_symbol_metrics,
        model_symbol_ms,
        symbol_accepted,
        symbol_reasons,
    )
    container_result = _finalize(
        CLASSIFIER_CONTAINERS,
        len(CONTAINER_FIXTURES),
        "role",
        heuristic_container_metrics,
        container_heuristic_ms,
        model_container_metrics,
        model_container_ms,
        container_accepted,
        container_reasons,
    )

    symbol_metrics = symbol_result.model_metrics or symbol_result.heuristic_metrics
    symbol_precision = symbol_metrics["role"].precision
    return EnrichmentBenchmarkResult(
        classifiers={
            CLASSIFIER_COMMIT: commit_result,
            CLASSIFIER_SYMBOLS: symbol_result,
            CLASSIFIER_CONTAINERS: container_result,
        },
        symbol_role_precision=symbol_precision,
        role_weighted_risk_supported=role_weighted_risk_supported(symbol_precision),
    )


def _main() -> None:
    parser = argparse.ArgumentParser(
        description="Benchmark opt-in indexing enrichment classifiers."
    )
    parser.add_argument(
        "--model",
        action="store_true",
        help="Evaluate the configured System One provider (Kev/Clef) instead of heuristics only.",
    )
    args = parser.parse_args()
    client = SystemOneClient(enabled=True) if args.model else None
    result = asyncio.run(run_enrichment_benchmark(client))
    print(json.dumps(result.to_dict(), indent=2))


if __name__ == "__main__":
    _main()
