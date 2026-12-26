from __future__ import annotations

import uuid

import pytest

from app.investigation.evidence_triage import (
    fixed_slice_baseline_ids,
    grounding_unsupported_claim_rate,
    relevant_evidence_recall,
    triage_evidence,
)
from app.investigation.intent import NormalizedChangeIntent
from app.investigation.llm import MockLLMProvider
from app.investigation.planner import InvestigationEngine
from app.investigation.prompts import build_reasoner_prompt
from app.investigation.state import (
    ClaimClassification,
    InvestigationClaim,
    InvestigationState,
)
from app.semantic.client import MockSystemOneClient
from app.semantic.systemone import NoulAnswer


def _ev(
    ev_id: str,
    title: str,
    snippet: str,
    *,
    source_type: str = "doc",
    source_id: str | None = None,
    path: str | None = None,
    metadata: dict | None = None,
    confidence: float = 1.0,
) -> dict:
    return {
        "id": ev_id,
        "source_type": source_type,
        "source_id": source_id or ev_id,
        "title": title,
        "snippet": snippet,
        "path": path,
        "confidence": confidence,
        "extra_metadata": metadata or {},
    }


def _noise(count: int = 12) -> list[dict]:
    return [
        _ev(
            f"ev-noise-{idx}",
            f"Unrelated design note {idx}",
            f"General styling and deployment commentary number {idx}.",
            source_id=f"docs/note-{idx}.md",
            path=f"docs/note-{idx}.md",
        )
        for idx in range(count)
    ]


def _intent() -> NormalizedChangeIntent:
    return NormalizedChangeIntent(
        raw_query="Refactor session timeout in backend/app/auth/session.py and SessionManager",
        action_verbs=["refactor"],
        target_files=["backend/app/auth/session.py"],
        target_symbols=["SessionManager"],
        intent_summary="Refactor session timeout in backend/app/auth/session.py",
    )


@pytest.mark.asyncio
async def test_deterministic_triage_ranks_target_evidence_and_preserves_ids():
    target_code = _ev(
        "ev-target-code",
        "Target File AST: backend/app/auth/session.py",
        "class SessionManager: def create_session_token(...) timeout=3600",
        source_type="code",
        source_id="backend/app/auth/session.py#SessionManager",
        path="backend/app/auth/session.py",
        metadata={"symbol_name": "SessionManager"},
    )
    linked_commit = _ev(
        "ev-linked-commit",
        "Commit: session timeout migration",
        "Refactor session timeout handling inside SessionManager token refresh.",
        source_type="commit",
        source_id="abc1234",
    )
    general_tests = _ev(
        "ev-tests",
        "Guarding Tests",
        "Untested files: backend/app/auth/session.py",
        source_type="code",
        source_id="guarding-tests",
        metadata={"untested_files": ["backend/app/auth/session.py"]},
    )
    catalog = _noise() + [target_code, linked_commit, general_tests]

    result = await triage_evidence(_intent(), catalog, system_one=None, max_items=3)
    selected_ids = [ev["id"] for ev in result.selected]

    assert selected_ids[0] == "ev-target-code"
    assert "ev-target-code" in selected_ids
    assert "ev-linked-commit" in selected_ids
    assert "ev-tests" in selected_ids
    assert result.report["method"] == "deterministic"
    assert result.report["candidate_count"] == len(catalog)
    assert result.report["selected_count"] == 3
    assert result.report["selected_ids"] == selected_ids
    assert result.report["baseline_ids"] == [f"ev-noise-{i}" for i in range(10)]
    assert result.report["latency_ms"] >= 0
    assert result.report["prompt_tokens"] == 0
    assert result.report["completion_tokens"] == 0
    # Original evidence objects and IDs remain untouched for claim verification links.
    assert result.selected[0] is target_code
    assert result.selected[0]["id"] == "ev-target-code"


@pytest.mark.asyncio
async def test_system_one_noul_triage_filters_rejected_noise_and_reports_usage():
    target = _ev(
        "ev-target",
        "Target File AST: backend/app/auth/session.py",
        "SessionManager timeout implementation",
        source_type="code",
        source_id="backend/app/auth/session.py#SessionManager",
        path="backend/app/auth/session.py",
        metadata={"symbol_name": "SessionManager"},
    )
    noise = _noise(2)

    class UsageMockSystemOne(MockSystemOneClient):
        async def evaluate_batch(self, state, questions, fallbacks, threshold=None):
            results = await super().evaluate_batch(
                state=state, questions=questions, fallbacks=fallbacks, threshold=threshold
            )
            self.last_usage = {
                "prompt_tokens": 60,
                "completion_tokens": 6,
                "latency_ms": 12,
            }
            return results

    def handler(q_id, question, state):
        if "[ev-target]" in question.instructions:
            return NoulAnswer(noul=0.98)
        if "[ev-noise-" in question.instructions:
            return NoulAnswer(noul=0.02)
        return None

    client = UsageMockSystemOne(handler=handler, confidence_threshold=0.85)
    result = await triage_evidence(_intent(), noise + [target], system_one=client, max_items=3)

    assert result.report["method"] == "system_one"
    assert result.report["selected_ids"] == ["ev-target"]
    assert result.report["prompt_tokens"] == 60
    assert result.report["completion_tokens"] == 6
    assert result.report["degradation_reason"] is None
    assert result.report["selected"][0]["semantic"] == "keep"


@pytest.mark.asyncio
async def test_triage_offline_system_one_falls_back_to_deterministic():
    target = _ev(
        "ev-target",
        "Target File AST: backend/app/auth/session.py",
        "SessionManager timeout implementation",
        source_type="code",
        source_id="backend/app/auth/session.py#SessionManager",
        path="backend/app/auth/session.py",
        metadata={"symbol_name": "SessionManager"},
    )
    client = MockSystemOneClient(offline=True)
    result = await triage_evidence(_intent(), _noise(3) + [target], system_one=client)

    assert result.report["method"] == "deterministic"
    assert result.report["selected_ids"][0] == "ev-target"
    assert result.report["degradation_reason"]


@pytest.mark.asyncio
async def test_reason_passes_triaged_evidence_and_stable_ids_to_llm():
    class CapturingLLM(MockLLMProvider):
        def __init__(self):
            super().__init__()
            self.seen_catalog_ids = []
            self.seen_context = ""

        async def reason_investigation(
            self, intent, gathered_context, signals, evidence_catalog=None
        ):
            self.seen_catalog_ids = [e["id"] for e in (evidence_catalog or [])]
            self.seen_context = gathered_context
            return await super().reason_investigation(
                intent, gathered_context, signals, evidence_catalog=evidence_catalog
            )

    target = _ev(
        "ev-target",
        "Target File AST: backend/app/auth/session.py",
        "SessionManager timeout implementation",
        source_type="code",
        source_id="backend/app/auth/session.py#SessionManager",
        path="backend/app/auth/session.py",
        metadata={"symbol_name": "SessionManager"},
    )
    noise = _noise(12)
    llm = CapturingLLM()
    engine = InvestigationEngine(llm_provider=llm)
    state = InvestigationState(
        investigation_id=uuid.uuid4(),
        repository_id=uuid.uuid4(),
        query=_intent().raw_query,
        intent=_intent(),
    )
    state.gathered_evidence = noise + [target]
    state.gathered_signals = {}

    await engine.reason(state)

    report = state.gathered_signals["evidence_triage"]
    assert report["candidate_count"] == 13
    assert report["selected_ids"] == llm.seen_catalog_ids
    assert llm.seen_catalog_ids[0] == "ev-target"
    assert set(llm.seen_catalog_ids).issubset({e["id"] for e in state.gathered_evidence})
    assert "Relevance-Ranked Evidence" in llm.seen_context
    assert "[ev-target]" in llm.seen_context


@pytest.mark.asyncio
async def test_verify_records_unsupported_claim_rate_in_triage_report():
    target = _ev(
        "ev-target",
        "Target File AST: backend/app/auth/session.py",
        "SessionManager validates timeout",
        source_type="code",
        source_id="backend/app/auth/session.py#SessionManager",
        path="backend/app/auth/session.py",
        metadata={"symbol_name": "SessionManager"},
    )
    engine = InvestigationEngine(llm_provider=MockLLMProvider())
    client = MockSystemOneClient(confidence_threshold=0.85)
    client.set_noul_response("claim_0", 0.04)
    engine.system_one = client
    state = InvestigationState(
        investigation_id=uuid.uuid4(),
        repository_id=uuid.uuid4(),
        query=_intent().raw_query,
        intent=_intent(),
    )
    state.gathered_evidence = [target]
    state.gathered_signals = {"evidence_triage": {"selected_ids": ["ev-target"]}}
    state.claims = [
        InvestigationClaim(
            id="claim-1",
            classification=ClaimClassification.FACT,
            statement="SessionManager deletes all sessions immediately.",
            evidence_ids=["ev-target"],
            confidence=0.95,
        )
    ]

    await engine.verify(state)

    assert state.gathered_signals["claim_groundedness"]["unsupported_count"] == 1
    assert state.gathered_signals["evidence_triage"]["unsupported_claim_rate"] == 1.0


@pytest.mark.asyncio
async def test_triage_metrics_vs_fixed_slice_baseline():
    relevant = [
        _ev(
            "ev-target",
            "Target File AST: backend/app/auth/session.py",
            "SessionManager timeout implementation",
            source_type="code",
            source_id="backend/app/auth/session.py#SessionManager",
            path="backend/app/auth/session.py",
            metadata={"symbol_name": "SessionManager"},
        ),
        _ev(
            "ev-commit",
            "Commit: refactor session timeout",
            "SessionManager timeout refactor in backend/app/auth/session.py",
            source_type="commit",
            source_id="deadbeef",
        ),
        _ev(
            "ev-tests",
            "Guarding Tests",
            "Untested files: backend/app/auth/session.py",
            source_type="code",
            source_id="guarding-tests",
            metadata={"untested_files": ["backend/app/auth/session.py"]},
        ),
        _ev(
            "ev-risk",
            "Quantitative Change Risk",
            "Risk in backend/app/auth/session.py timeout path",
            source_type="commit",
            source_id="kamei-change-risk",
            metadata={"target_files": ["backend/app/auth/session.py"]},
        ),
    ]
    catalog = _noise(10) + relevant
    relevant_ids = {item["id"] for item in relevant}
    baseline_ids = fixed_slice_baseline_ids(catalog)
    baseline_recall = relevant_evidence_recall(baseline_ids, relevant_ids)

    result = await triage_evidence(_intent(), catalog, system_one=None, max_items=4)
    triaged_recall = relevant_evidence_recall(result.report["selected_ids"], relevant_ids)
    baseline_prompt = build_reasoner_prompt(_intent(), "baseline", {}, catalog[:10])[1]
    triaged_prompt = build_reasoner_prompt(_intent(), "triaged", {}, result.selected)[1]

    assert baseline_recall == 0.0
    assert triaged_recall == 1.0
    assert triaged_recall > baseline_recall
    assert len(triaged_prompt) < len(baseline_prompt)
    # Baseline fixed slice could only ground claims to noisy early evidence;
    # triaged selection supports the verified fact claim.
    assert grounding_unsupported_claim_rate({"checked_count": 1, "unsupported_count": 1}) == 1.0
    assert grounding_unsupported_claim_rate({"checked_count": 1, "unsupported_count": 0}) == 0.0
