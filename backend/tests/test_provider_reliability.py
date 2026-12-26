from __future__ import annotations

import uuid

import httpx
import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.provider_circuit import (
    CircuitState,
    ProviderCircuitBreaker,
    ProviderCircuitOpenError,
    get_provider_circuit,
    reset_provider_circuits,
)
from app.history.change_risk import FileChangeStat, assess_change_risk
from app.history.co_change import detect_hidden_coupling, mine_co_change_partners
from app.ingestion.engine import IngestionEngine
from app.investigation.intent import IntentNormalizer
from app.investigation.llm import MockLLMProvider, OpenRouterLLMProvider
from app.investigation.planner import InvestigationEngine
from app.investigation.state import (
    ClaimClassification,
    InvestigationClaim,
    InvestigationState,
    InvestigationStep,
)
from app.models.investigation import Investigation
from app.models.repository import Repository
from app.models.source_file import SourceFile
from app.semantic.client import SystemOneClient
from app.semantic.invariant_miner import SemanticInvariantMiner
from app.semantic.symbol_classifier import SymbolRoleClassifier
from app.semantic.systemone import NoulQuestion


def _request() -> httpx.Request:
    return httpx.Request("POST", "http://provider.test/v1/systemone", json={})


def test_provider_circuit_breaker_quota_auth_timeout_and_half_open() -> None:
    now = [100.0]
    breaker = ProviderCircuitBreaker(
        "unit-provider",
        failure_threshold=2,
        cooldown_seconds=10.0,
        quota_cooldown_seconds=30.0,
        auth_cooldown_seconds=50.0,
        clock=lambda: now[0],
    )

    assert breaker.acquire() is None
    breaker.record_failure(kind="timeout", status_code=504, error="timed out")
    assert breaker.state == CircuitState.CLOSED
    breaker.record_failure(kind="server_error", status_code=503, error="unavailable")
    assert breaker.state == CircuitState.OPEN
    assert breaker.acquire() == "circuit_open:server_error"

    now[0] += 11.0
    assert breaker.acquire() is None
    assert breaker.state == CircuitState.HALF_OPEN
    assert breaker.acquire() == "circuit_half_open"
    breaker.record_success()
    assert breaker.state == CircuitState.CLOSED

    breaker.record_failure(kind="quota", status_code=429, retry_after=5.0, error="rate limited")
    assert breaker.state == CircuitState.OPEN
    snap = breaker.snapshot()
    assert snap["last_failure_kind"] == "quota"
    assert snap["last_status_code"] == 429
    assert snap["last_cooldown_seconds"] == 30.0
    assert snap["cooldown_remaining_seconds"] == 30.0
    assert breaker.acquire() == "circuit_open:quota"

    now[0] += 31.0
    assert breaker.acquire() is None
    breaker.record_success()
    breaker.record_failure(kind="auth", status_code=401, error="bad key")
    assert breaker.snapshot()["last_cooldown_seconds"] == 50.0
    assert breaker.acquire() == "circuit_open:auth"
    assert breaker.snapshot()["rejected_requests"] >= 3


@pytest.mark.asyncio
async def test_systemone_circuit_stops_requests_and_probes_after_cooldown() -> None:
    now = [100.0]
    breaker = ProviderCircuitBreaker(
        "systemone-test",
        failure_threshold=3,
        cooldown_seconds=10.0,
        quota_cooldown_seconds=30.0,
        auth_cooldown_seconds=50.0,
        clock=lambda: now[0],
    )
    calls: list[httpx.Request] = []
    succeed = [False]

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        if not succeed[0]:
            return httpx.Response(429, headers={"retry-after": "2"}, json={"error": "quota"})
        return httpx.Response(
            200,
            json={
                "model": "clef-flash",
                "answers": {"q_noul": {"type": "noul", "noul": 0.98}},
            },
        )

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport) as http_client:
        client = SystemOneClient(
            base_url="http://local-systemone:8081",
            enabled=True,
            confidence_threshold=0.85,
            timeout=99.0,
            http_client=http_client,
            circuit_breaker=breaker,
        )
        assert client.timeout == 30.0

        first = await client.decide_noul(state={}, instructions="q", fallback=False)
        assert first.accepted is False
        assert first.value is False
        assert first.fallback_reason and "HTTPStatusError" in first.fallback_reason
        assert breaker.state == CircuitState.OPEN
        assert len(calls) == 1

        second = await client.decide_noul(state={}, instructions="q", fallback=False)
        assert second.accepted is False
        assert second.value is False
        assert second.fallback_reason == "circuit_open:quota"
        assert len(calls) == 1

        batch = await client.evaluate_batch(
            state={},
            questions={"q_noul": NoulQuestion(instructions="q")},
            fallbacks={"q_noul": True},
        )
        assert batch["q_noul"].value is True
        assert batch["q_noul"].fallback_reason == "circuit_open:quota"
        assert len(calls) == 1

        now[0] += 29.0
        still_open = await client.decide_noul(state={}, instructions="q", fallback=False)
        assert still_open.fallback_reason == "circuit_open:quota"
        assert len(calls) == 1

        now[0] += 2.0
        succeed[0] = True
        recovered = await client.decide_noul(state={}, instructions="q", fallback=False)
        assert recovered.accepted is True
        assert recovered.value is True
        assert breaker.state == CircuitState.CLOSED
        assert len(calls) == 2


@pytest.mark.asyncio
async def test_openrouter_circuit_breaker_stops_quota_calls() -> None:
    breaker = ProviderCircuitBreaker(
        "openrouter-test",
        failure_threshold=2,
        cooldown_seconds=10.0,
        quota_cooldown_seconds=30.0,
        auth_cooldown_seconds=50.0,
    )
    calls: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return httpx.Response(429, json={"error": {"message": "rate limit"}})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        provider = OpenRouterLLMProvider(
            api_key="test-key",
            model="test-model",
            base_url="http://llm.test/v1",
            timeout=999.0,
            circuit_breaker=breaker,
        )
        assert provider.timeout == 120.0

        with pytest.raises(httpx.HTTPStatusError):
            await provider._post_chat_completion(
                http_client, [{"role": "user", "content": "hello"}]
            )
        assert breaker.state == CircuitState.OPEN
        assert len(calls) == 1

        with pytest.raises(ProviderCircuitOpenError) as exc_info:
            await provider._post_chat_completion(
                http_client, [{"role": "user", "content": "hello"}]
            )
        assert exc_info.value.reason == "circuit_open:quota"
        assert len(calls) == 1
        assert provider.circuit_status["state"] == "open"


@pytest.mark.asyncio
async def test_deterministic_gather_and_history_metrics_make_no_decision_calls(
    db_session: AsyncSession,
) -> None:
    class SpySystemOne:
        def __init__(self) -> None:
            self.calls = 0

        def _unavailable_reason(self):
            return None

        async def ask(self, *args, **kwargs):
            self.calls += 1
            raise AssertionError("deterministic gather must not call System One")

        async def evaluate_batch(self, *args, **kwargs):
            self.calls += 1
            raise AssertionError("deterministic gather must not call System One")

    spy = SpySystemOne()
    engine = InvestigationEngine(llm_provider=MockLLMProvider(), system_one=spy)
    state = InvestigationState(
        investigation_id=uuid.uuid4(),
        repository_id=uuid.uuid4(),
        query="Refactor session timeout in app/session.py",
        intent=IntentNormalizer.normalize(
            "Refactor session timeout in app/session.py", target_path="app/session.py"
        ),
    )
    signals = await engine.gather(state, db_session)
    assert spy.calls == 0
    assert isinstance(signals, dict)

    # Pure history/risk/co-change calculations remain deterministic and offline.
    risk = assess_change_risk(
        changes=[FileChangeStat(path="app/session.py", lines_added=10, lines_deleted=2)],
        commits=[],
    )
    assert risk.risk_level in ("LOW", "MEDIUM", "HIGH", "CRITICAL")
    matrix = mine_co_change_partners(commit_file_sets=[{"app/session.py", "app/config.py"}] * 3)
    warnings = detect_hidden_coupling(
        proposed_files={"app/session.py"}, co_change_matrix=matrix, known_static_edges=set()
    )
    assert warnings


@pytest.mark.asyncio
async def test_final_brief_synthesis_makes_no_model_calls(db_session: AsyncSession) -> None:
    class ExplodingLLM:
        async def plan_investigation(self, *args, **kwargs):
            raise AssertionError("synthesis must not call planner LLM")

        async def reason_investigation(self, *args, **kwargs):
            raise AssertionError("synthesis must not call reasoner LLM")

        async def verify_claims(self, *args, **kwargs):
            raise AssertionError("synthesis must not call verifier LLM")

        async def judge_claims(self, *args, **kwargs):
            raise AssertionError("synthesis must not call judge LLM")

    class SpySystemOne:
        def __init__(self) -> None:
            self.calls = 0

        async def ask(self, *args, **kwargs):
            self.calls += 1
            raise AssertionError("synthesis must not call System One")

        async def evaluate_batch(self, *args, **kwargs):
            self.calls += 1
            raise AssertionError("synthesis must not call System One")

    repo = Repository(owner="test", name="synthesis-guard", full_name="test/synthesis-guard")
    db_session.add(repo)
    await db_session.commit()
    await db_session.refresh(repo)
    inv = Investigation(repository_id=repo.id, query="Refactor app/session.py")
    db_session.add(inv)
    await db_session.commit()
    await db_session.refresh(inv)

    spy = SpySystemOne()
    engine = InvestigationEngine(llm_provider=ExplodingLLM(), system_one=spy)
    state = InvestigationState(
        investigation_id=inv.id,
        repository_id=repo.id,
        query=inv.query,
        intent=IntentNormalizer.normalize(inv.query, target_path="app/session.py"),
    )
    state.claims = [
        InvestigationClaim(
            id="claim-1",
            classification=ClaimClassification.FACT,
            statement="Synthesis only reads gathered state.",
            evidence_ids=[],
            confidence=0.9,
        )
    ]
    brief = await engine.synthesize(state, db_session)
    assert brief.summary
    assert spy.calls == 0
    await db_session.refresh(inv)
    assert inv.status.value == "completed"


@pytest.mark.asyncio
async def test_provider_failures_never_fail_ingestion_and_open_circuit_once(
    db_session: AsyncSession,
) -> None:
    repo = Repository(owner="test", name="failure-ingest", full_name="test/failure-ingest")
    db_session.add(repo)
    await db_session.commit()
    await db_session.refresh(repo)

    now = [100.0]
    breaker = ProviderCircuitBreaker(
        "failing-ingestion",
        failure_threshold=1,
        cooldown_seconds=60.0,
        quota_cooldown_seconds=60.0,
        auth_cooldown_seconds=60.0,
        clock=lambda: now[0],
    )
    calls: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        raise httpx.ConnectError("provider down", request=request)

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport) as http_client:
        failing_client = SystemOneClient(
            base_url="http://down-systemone:8081",
            enabled=True,
            http_client=http_client,
            circuit_breaker=breaker,
        )
        engine = IngestionEngine(
            db_session,
            symbol_classifier=SymbolRoleClassifier(client=failing_client),
            invariant_miner=SemanticInvariantMiner(client=failing_client),
        )
        files = {
            "src/services/PaymentService.ts": (
                "export class PaymentService { processPayment() { return true; } }"
            ),
            "src/services/AuthService.ts": (
                "export class AuthService { validateToken() { return true; } }"
            ),
            "README.md": "# Rules\n- Tokens MUST be encrypted before persistence.\n",
        }
        arch = await engine.ingest_files(repo.id, files)
        assert arch.file_count == 3
        assert breaker.state == CircuitState.OPEN
        assert len(calls) == 1  # breaker stops per-file/per-batch retry storm

    rows = (
        (await db_session.execute(select(SourceFile).where(SourceFile.repository_id == repo.id)))
        .scalars()
        .all()
    )
    assert len(rows) == 3


@pytest.mark.asyncio
async def test_provider_failures_never_fail_investigation(db_session: AsyncSession) -> None:
    repo = Repository(owner="test", name="failure-inv", full_name="test/failure-inv")
    db_session.add(repo)
    await db_session.commit()
    await db_session.refresh(repo)
    inv = Investigation(repository_id=repo.id, query="Refactor app/foo.py")
    db_session.add(inv)
    await db_session.commit()
    await db_session.refresh(inv)

    breaker = ProviderCircuitBreaker(
        "failing-investigation",
        failure_threshold=1,
        cooldown_seconds=60.0,
        quota_cooldown_seconds=60.0,
        auth_cooldown_seconds=60.0,
    )
    calls: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        raise httpx.ConnectError("provider down", request=request)

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport) as http_client:
        failing_client = SystemOneClient(
            base_url="http://down-systemone:8081",
            enabled=True,
            http_client=http_client,
            circuit_breaker=breaker,
        )
        engine = InvestigationEngine(
            llm_provider=MockLLMProvider(),
            system_one=failing_client,
        )
        state = await engine.run(
            investigation_id=inv.id,
            db=db_session,
            target_path="app/foo.py",
        )
        assert state.step == InvestigationStep.COMPLETED
        assert state.brief is not None
        assert state.gathered_signals.get("evidence_triage", {}).get("method") in (
            "deterministic",
            "system_one",
        )
        assert breaker.state == CircuitState.OPEN
        assert len(calls) == 1


@pytest.mark.asyncio
async def test_health_exposes_provider_circuit_degradation(client: AsyncClient) -> None:
    reset_provider_circuits()
    try:
        breaker = get_provider_circuit("health-test-provider")
        breaker.record_failure(kind="quota", status_code=429, error="rate limited")
        response = await client.get("/api/v1/health")
        assert response.status_code == 200
        data = response.json()
        circuit = data["provider_circuits"]["health-test-provider"]
        assert circuit["state"] == "open"
        assert circuit["last_failure_kind"] == "quota"
        assert circuit["last_status_code"] == 429
        assert circuit["cooldown_remaining_seconds"] > 0
    finally:
        reset_provider_circuits()
