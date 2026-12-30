from __future__ import annotations

import uuid
from datetime import datetime, timezone

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.investigation.brief_summary import build_brief_summary
from app.investigation.intent import IntentNormalizer, NormalizedChangeIntent
from app.investigation.llm import MockLLMProvider
from app.investigation.planner import InvestigationEngine
from app.investigation.state import (
    InvestigationPlan,
    InvestigationState,
    InvestigationStep,
)
from app.models.commit import Commit
from app.models.commit_file_change import ChangeType, CommitFileChange
from app.models.investigation import Investigation, InvestigationStatus
from app.models.repository import Repository
from app.models.source_file import SourceFile
from app.models.symbol import Symbol, SymbolKind


def test_intent_normalizer_explicit_and_heuristics():
    query = "Refactor StripePaymentGateway in backend/app/payments/stripe.py and replace checkout_session"
    intent = IntentNormalizer.normalize(
        raw_query=query,
        known_files=["backend/app/payments/stripe.py", "backend/app/main.py"],
    )

    assert "refactor" in intent.action_verbs or "replace" in intent.action_verbs
    assert "backend/app/payments/stripe.py" in intent.target_files
    assert "StripePaymentGateway" in intent.target_symbols
    assert "checkout_session" in intent.target_symbols
    assert "payments" in intent.target_components or "backend" in intent.target_components
    assert intent.is_ambiguous is False


def test_intent_normalizer_ambiguous():
    query = "make it better"
    intent = IntentNormalizer.normalize(raw_query=query)
    assert intent.is_ambiguous is True
    assert len(intent.target_files) == 0
    assert len(intent.target_symbols) == 0


def test_bounded_model_call_enforcement():
    state = InvestigationState(
        investigation_id=uuid.uuid4(),
        repository_id=uuid.uuid4(),
        query="Replace payment system",
        max_model_calls=3,
    )

    assert state.can_call_model is True
    state.record_model_call(prompt_tokens=100, completion_tokens=50)
    assert state.model_calls_count == 1
    assert state.token_usage["total_tokens"] == 150

    state.record_model_call(prompt_tokens=100, completion_tokens=50)
    assert state.model_calls_count == 2
    assert state.can_call_model is True

    state.record_model_call(prompt_tokens=100, completion_tokens=50)
    assert state.model_calls_count == 3
    assert state.can_call_model is False

    # Exceeding budget raises RuntimeError
    with pytest.raises(RuntimeError, match="Bounded investigation limit exceeded"):
        state.record_model_call(prompt_tokens=10, completion_tokens=10)


def test_brief_summary_counts_cited_and_supported_claims():
    from app.investigation.state import ClaimClassification, InvestigationClaim

    claims = [
        InvestigationClaim(
            id="c1",
            classification=ClaimClassification.FACT,
            statement="Supported fact",
            evidence_ids=["ev-1"],
            support_status="supported",
        ),
        InvestigationClaim(
            id="c2",
            classification=ClaimClassification.FACT,
            statement="Unsupported fact",
            evidence_ids=["ev-2"],
            support_status="unsupported",
        ),
        InvestigationClaim(
            id="c3",
            classification=ClaimClassification.INFERENCE,
            statement="Cited inference",
            evidence_ids=["ev-1"],
            support_status="not_checked",
        ),
        InvestigationClaim(
            id="c4",
            classification=ClaimClassification.INFERENCE,
            statement="Uncited inference",
            evidence_ids=["missing"],
            support_status="not_checked",
        ),
    ]
    evidence = [{"id": "ev-1"}, {"id": "ev-2"}]
    assert build_brief_summary("Refactor auth", claims, evidence) == (
        "Investigation of 'Refactor auth' completed with 4 claims "
        "(3 cited, 1 supported, 3 unverified) across 2 evidence items."
    )

    unsupported_claims = [
        InvestigationClaim(
            id="c1",
            classification=ClaimClassification.FACT,
            statement="Cited but unchecked",
            evidence_ids=["ev-1"],
        ),
        InvestigationClaim(
            id="c2",
            classification=ClaimClassification.FACT,
            statement="Uncited",
            evidence_ids=[],
        ),
    ]
    summary = build_brief_summary("Change auth", unsupported_claims, [{"id": "ev-1"}])
    assert summary == (
        "Investigation of 'Change auth' completed with 2 claims "
        "(1 cited, 2 unverified) across 1 evidence item."
    )
    assert "verified claims" not in summary


@pytest.mark.asyncio
async def test_mock_llm_provider_flow():
    provider = MockLLMProvider()
    intent = NormalizedChangeIntent(
        raw_query="Migrate auth session token",
        action_verbs=["migrate"],
        target_files=["app/auth/session.py"],
        target_symbols=["SessionManager"],
    )

    plan, tokens = await provider.plan_investigation(intent, "preview")
    assert isinstance(plan, InvestigationPlan)
    assert tokens["prompt_tokens"] > 0

    summary, claims, tokens, code_changes = await provider.reason_investigation(
        intent, "context", {}
    )
    assert len(claims) == 3
    assert tokens["completion_tokens"] > 0
    assert isinstance(code_changes, list)
    assert len(code_changes) > 0

    # Verification checks evidence citations
    evidence_catalog = [{"id": "ev-1", "source_id": "app/auth/session.py"}]
    verified_claims, _ = await provider.verify_claims(claims, evidence_catalog)
    assert len(verified_claims) == 3
    # First claim had ev-1, should retain confidence 1.0
    assert verified_claims[0].confidence == 1.0


@pytest.mark.asyncio
async def test_investigation_engine_end_to_end(db_session: AsyncSession):
    # Setup repo and investigation
    repo = Repository(
        owner="archaeologist",
        name="test-repo",
        full_name="archaeologist/test-repo",
        default_branch="main",
    )
    db_session.add(repo)
    await db_session.commit()
    await db_session.refresh(repo)

    inv = Investigation(
        repository_id=repo.id,
        query="Refactor PaymentHandler in payments/gateway.py",
    )
    db_session.add(inv)
    await db_session.commit()
    await db_session.refresh(inv)

    # Add SourceFile and CodeDependency
    from datetime import datetime, timezone

    from app.models.commit import Commit
    from app.models.commit_file_change import ChangeType, CommitFileChange
    from app.models.dependency import CodeDependency
    from app.models.source_file import SourceFile

    src_file = SourceFile(
        repository_id=repo.id,
        path="payments/gateway.py",
        language="python",
        content_hash="h1",
        size_bytes=100,
    )
    caller_file = SourceFile(
        repository_id=repo.id,
        path="orders/service.py",
        language="python",
        content_hash="h2",
        size_bytes=100,
    )

    db_session.add_all([src_file, caller_file])
    await db_session.commit()
    await db_session.refresh(src_file)
    await db_session.refresh(caller_file)

    dep = CodeDependency(
        repository_id=repo.id,
        source_file_id=caller_file.id,
        source_path="orders/service.py",
        target_path="payments/gateway.py",
    )
    db_session.add(dep)

    # Add historical commits with co-changes: gateway.py & config/payments.yaml
    c1 = Commit(
        repository_id=repo.id,
        commit_hash="c111111111111111111111111111111111111111",
        author_name="dev",
        author_email="dev@example.com",
        committed_at=datetime.now(timezone.utc),
        message="feat: payment gateway and config",
    )
    c2 = Commit(
        repository_id=repo.id,
        commit_hash="c222222222222222222222222222222222222222",
        author_name="dev",
        author_email="dev@example.com",
        committed_at=datetime.now(timezone.utc),
        message="fix: payment retry and config",
    )
    db_session.add_all([c1, c2])
    await db_session.commit()
    await db_session.refresh(c1)
    await db_session.refresh(c2)

    fc1 = CommitFileChange(
        commit_id=c1.id, file_path="payments/gateway.py", change_type=ChangeType.MODIFIED
    )
    fc2 = CommitFileChange(
        commit_id=c1.id, file_path="config/payments.yaml", change_type=ChangeType.MODIFIED
    )
    fc3 = CommitFileChange(
        commit_id=c2.id, file_path="payments/gateway.py", change_type=ChangeType.MODIFIED
    )
    fc4 = CommitFileChange(
        commit_id=c2.id, file_path="config/payments.yaml", change_type=ChangeType.MODIFIED
    )
    db_session.add_all([fc1, fc2, fc3, fc4])
    await db_session.commit()

    mock_llm = MockLLMProvider()
    engine = InvestigationEngine(llm_provider=mock_llm)

    state = await engine.run(
        investigation_id=inv.id,
        db=db_session,
        target_path="payments/gateway.py",
        target_symbol="PaymentHandler",
        code_snippets=[
            {
                "path": "payments/gateway.py",
                "code": "class PaymentHandler:\n    def process(): pass",
                "line_start": 1,
                "line_end": 2,
            }
        ],
    )

    assert state.step == InvestigationStep.COMPLETED
    assert state.brief is not None
    assert len(state.claims) > 0
    assert len(state.gathered_evidence) >= 2
    assert state.model_calls_count <= 3
    assert state.latency_ms >= 0

    # Verify blast radius signal
    assert "blast_radius" in state.gathered_signals
    blast_sig = state.gathered_signals["blast_radius"]
    assert "orders/service.py" in [n["path"] for n in blast_sig["upstream_callers"]]
    assert "orders" in blast_sig["affected_components"]

    # Verify co-change signal & hidden coupling warning
    assert "co_change" in state.gathered_signals
    co_sig = state.gathered_signals["co_change"]
    assert co_sig["has_hidden_coupling"] is True
    omitted = [w["omitted_partner"] for w in co_sig["hidden_coupling_warnings"]]
    assert "config/payments.yaml" in omitted

    # Verify recommendations & unknowns captured in brief
    assert any("config/payments.yaml" in r for r in state.brief.recommended_checks)
    assert any("config/payments.yaml" in u for u in state.brief.unknowns)

    # Verify persisted DB entity
    await db_session.refresh(inv, attribute_names=["evidence"])
    assert inv.status == InvestigationStatus.COMPLETED
    assert inv.summary is not None
    assert len(inv.claims) > 0
    assert len(inv.evidence) >= 2


@pytest.mark.asyncio
async def test_investigation_api_preview_and_run(client: AsyncClient):
    repo_payload = {
        "owner": "testorg",
        "name": "apirepo",
        "full_name": "testorg/apirepo",
        "default_branch": "main",
    }
    repo_res = await client.post("/api/v1/repositories/", json=repo_payload)
    assert repo_res.status_code == 201
    repo_id = repo_res.json()["id"]

    # Preview intent endpoint
    preview_res = await client.post(
        "/api/v1/investigations/preview-intent",
        params={
            "query": "Upgrade AuthProvider in backend/auth/provider.py",
            "target_path": "backend/auth/provider.py",
        },
    )
    assert preview_res.status_code == 200
    intent_data = preview_res.json()
    assert "upgrade" in intent_data["action_verbs"]
    assert "backend/auth/provider.py" in intent_data["target_files"]

    # Create investigation
    inv_res = await client.post(
        "/api/v1/investigations/",
        json={
            "repository_id": repo_id,
            "query": "Upgrade AuthProvider in backend/auth/provider.py",
            "type": "before_change",
            "target_path": "backend/auth/provider.py",
            "target_symbol": "AuthProvider",
        },
    )
    assert inv_res.status_code == 201
    inv_id = inv_res.json()["id"]

    # Run investigation endpoint
    run_res = await client.post(
        f"/api/v1/investigations/{inv_id}/run",
        json={"target_path": "backend/auth/provider.py", "target_symbol": "AuthProvider"},
    )
    assert run_res.status_code == 200
    run_data = run_res.json()
    assert run_data["status"] == "completed"
    assert run_data["summary"] is not None
    assert len(run_data["claims"]) > 0
    assert len(run_data["evidence"]) > 0


def test_openrouter_provider_configuration():
    from app.investigation.llm import OpenRouterLLMProvider, get_default_llm_provider

    provider = OpenRouterLLMProvider(
        api_key="test-or-key",
        model="anthropic/claude-3.5-sonnet",
        base_url="https://openrouter.ai/api/v1",
    )
    assert provider.api_key == "test-or-key"
    assert provider.model == "anthropic/claude-3.5-sonnet"
    assert provider.headers["Authorization"] == "Bearer test-or-key"
    assert provider.headers["HTTP-Referer"] == "https://codeatlas.dev"
    assert provider.headers["X-Title"] == "CodeAtlas"

    default_provider = get_default_llm_provider()
    assert default_provider is not None


def test_extract_json_payload():
    from app.investigation.llm import extract_json_payload

    # Raw JSON
    assert extract_json_payload('{"steps": [1, 2]}') == '{"steps": [1, 2]}'

    # Markdown fenced JSON
    fenced = """```json
    {
      "summary": "analysis",
      "claims": []
    }
    ```"""
    clean = extract_json_payload(fenced)
    assert '"summary": "analysis"' in clean

    # Extra commentary surrounding JSON
    noisy = 'Here is the plan:\n{"steps": ["step1"]}\nHope this helps!'
    assert extract_json_payload(noisy) == '{"steps": ["step1"]}'


@pytest.mark.asyncio
async def test_openrouter_structured_outputs_fallback(monkeypatch):
    import httpx

    from app.investigation.llm import OpenRouterLLMProvider

    provider = OpenRouterLLMProvider(api_key="test-key", model="test-model")

    call_count = 0
    payloads_sent = []

    class MockResponse:
        def __init__(self, status_code: int, text: str, data: dict):
            self.status_code = status_code
            self.text = text
            self._data = data

        def raise_for_status(self):
            if self.status_code >= 400:
                raise httpx.HTTPStatusError("error", request=None, response=self)

        def json(self):
            return self._data

    async def mock_post(url, headers, json):
        nonlocal call_count
        call_count += 1
        payloads_sent.append(json.copy())
        if call_count == 1:
            # First call fails because model lacks structured-outputs
            return MockResponse(
                400, '{"message": "model does not support feature: structured-outputs"}', {}
            )
        # Second call succeeds without response_format
        return MockResponse(
            200,
            "OK",
            {
                "choices": [{"message": {"content": '{"steps": ["step 1"]}'}}],
                "usage": {"prompt_tokens": 10, "completion_tokens": 5},
            },
        )

    async with httpx.AsyncClient() as client:
        monkeypatch.setattr(client, "post", mock_post)
        data = await provider._post_chat_completion(client, [{"role": "user", "content": "hi"}])
        assert call_count == 2
        assert "response_format" in payloads_sent[0]
        assert "response_format" not in payloads_sent[1]
        assert data["choices"][0]["message"]["content"] == '{"steps": ["step 1"]}'


@pytest.mark.asyncio
async def test_investigation_engine_with_diff_input(db_session: AsyncSession):
    repo = Repository(
        owner="testorg",
        name="riskengine",
        full_name="testorg/riskengine",
        default_branch="main",
    )
    db_session.add(repo)
    await db_session.commit()
    await db_session.refresh(repo)

    inv = Investigation(
        repository_id=repo.id,
        query="Refactor database schema across auth and billing",
    )
    db_session.add(inv)
    await db_session.commit()
    await db_session.refresh(inv)

    sample_diff = """diff --git a/backend/app/auth/service.py b/backend/app/auth/service.py
index 0000000..1111111 100644
--- a/backend/app/auth/service.py
+++ b/backend/app/auth/service.py
@@ -1,5 +1,15 @@
+import hashlib
+def hash_token(): pass
+def verify_token(): pass
-def old_auth(): pass
diff --git a/backend/app/billing/charge.py b/backend/app/billing/charge.py
--- a/backend/app/billing/charge.py
+++ b/backend/app/billing/charge.py
@@ -10,3 +10,12 @@
+def process_charge(): pass
+def refund(): pass
"""

    mock_llm = MockLLMProvider()
    engine = InvestigationEngine(llm_provider=mock_llm)

    state = await engine.run(
        investigation_id=inv.id,
        db=db_session,
        diff=sample_diff,
    )

    assert state.step == InvestigationStep.COMPLETED
    assert "change_risk" in state.gathered_signals

    risk_sig = state.gathered_signals["change_risk"]
    assert risk_sig["lines_added"] == 5
    assert risk_sig["lines_deleted"] == 1
    assert risk_sig["file_count"] == 2
    assert risk_sig["shannon_entropy"] > 0.0
    assert risk_sig["risk_score"] >= 0.0
    assert risk_sig["risk_level"] in ("LOW", "MEDIUM", "HIGH", "CRITICAL")

    # Check evidence records
    risk_ev = next(
        (ev for ev in state.gathered_evidence if ev.get("source_id") == "kamei-change-risk"),
        None,
    )
    assert risk_ev is not None
    assert "Quantitative Change Risk" in risk_ev["title"]
    assert risk_ev["extra_metadata"]["kamei_metrics"]["lines_added"] == 5
    assert risk_ev["extra_metadata"]["kamei_metrics"]["lines_deleted"] == 1


@pytest.mark.asyncio
async def test_investigation_engine_guarding_tests_reach_ranking(db_session: AsyncSession):
    from app.models.dependency import CodeDependency
    from app.models.source_file import SourceFile

    repo = Repository(
        owner="testorg",
        name="testranking",
        full_name="testorg/testranking",
        default_branch="main",
    )
    db_session.add(repo)
    await db_session.commit()
    await db_session.refresh(repo)

    # Add source files
    sf1 = SourceFile(
        repository_id=repo.id,
        path="backend/app/auth/service.py",
        language="python",
        content_hash="h1",
    )
    sf2 = SourceFile(
        repository_id=repo.id,
        path="backend/app/billing/charge.py",
        language="python",
        content_hash="h2",
    )
    sf3 = SourceFile(
        repository_id=repo.id,
        path="tests/test_auth.py",
        language="python",
        content_hash="h3",
    )
    sf4 = SourceFile(
        repository_id=repo.id,
        path="tests/test_integration.py",
        language="python",
        content_hash="h4",
    )
    db_session.add_all([sf1, sf2, sf3, sf4])
    await db_session.commit()
    await db_session.refresh(sf1)
    await db_session.refresh(sf2)
    await db_session.refresh(sf3)
    await db_session.refresh(sf4)

    # Add test dependencies
    # test_integration guards BOTH auth and billing
    dep1 = CodeDependency(
        repository_id=repo.id,
        source_file_id=sf4.id,
        source_path="tests/test_integration.py",
        target_path="backend/app/auth/service.py",
    )
    dep2 = CodeDependency(
        repository_id=repo.id,
        source_file_id=sf4.id,
        source_path="tests/test_integration.py",
        target_path="backend/app/billing/charge.py",
    )
    # test_auth guards only auth
    dep3 = CodeDependency(
        repository_id=repo.id,
        source_file_id=sf3.id,
        source_path="tests/test_auth.py",
        target_path="backend/app/auth/service.py",
    )
    db_session.add_all([dep1, dep2, dep3])
    await db_session.commit()

    inv = Investigation(
        repository_id=repo.id,
        query="Refactor auth and billing",
    )
    db_session.add(inv)
    await db_session.commit()
    await db_session.refresh(inv)

    diff_content = """diff --git a/backend/app/auth/service.py b/backend/app/auth/service.py
--- a/backend/app/auth/service.py
+++ b/backend/app/auth/service.py
@@ -1,2 +1,3 @@
+def new_auth(): pass
diff --git a/backend/app/billing/charge.py b/backend/app/billing/charge.py
--- a/backend/app/billing/charge.py
+++ b/backend/app/billing/charge.py
@@ -1,2 +1,3 @@
+def new_charge(): pass
"""

    engine = InvestigationEngine(llm_provider=MockLLMProvider())
    state = await engine.run(
        investigation_id=inv.id,
        db=db_session,
        diff=diff_content,
    )

    assert state.step == InvestigationStep.COMPLETED
    assert "guarding_tests" in state.gathered_signals
    gt_sig = state.gathered_signals["guarding_tests"]

    assert gt_sig["total_guarding_tests"] == 2
    # Reach ranking: test_integration guards 2 targets, test_auth guards 1
    assert gt_sig["ranked_tests"][0]["test_file"] == "tests/test_integration.py"
    assert gt_sig["ranked_tests"][0]["reached_target_count"] == 2
    assert gt_sig["ranked_tests"][1]["test_file"] == "tests/test_auth.py"
    assert gt_sig["ranked_tests"][1]["reached_target_count"] == 1

    # Check evidence record
    gt_ev = next(
        (ev for ev in state.gathered_evidence if ev.get("source_id") == "guarding-tests"),
        None,
    )
    assert gt_ev is not None
    assert "Guarding Tests" in gt_ev["title"]
    assert "tests/test_integration.py" in gt_ev["snippet"]

    # Check recommendations
    assert any("test_integration.py" in r for r in state.brief.recommended_checks)


@pytest.mark.asyncio
async def test_investigation_intent_archaeology_and_invariants(
    db_session: AsyncSession,
):
    repo = Repository(
        owner="testowner",
        name="archrepo",
        full_name="testowner/archrepo",
        default_branch="main",
    )
    db_session.add(repo)
    await db_session.commit()
    await db_session.refresh(repo)

    inv = Investigation(
        repository_id=repo.id,
        query="Refactor payment gateway schema in app/payments/schema.py",
    )
    db_session.add(inv)
    await db_session.commit()
    await db_session.refresh(inv)

    mock_docs = [
        {
            "path": "docs/adr/0001-strict-schema.md",
            "title": "ADR-001: Strict Schema Validation",
            "raw_content": (
                "# ADR-001: Strict Schema Validation\n"
                "Status: Accepted\n"
                "All payment gateway payloads must strictly validate against Pydantic schema.\n"
            ),
        },
        {
            "path": "docs/adr/0002-dynamic-json.md",
            "title": "ADR-002: Dynamic JSON Payloads",
            "raw_content": (
                "# ADR-002: Dynamic JSON Payloads\n"
                "Status: Superseded by [ADR-001]\n"
                "- Gateways should accept freeform JSON dictionaries.\n"
            ),
        },
    ]

    mock_commits = [
        {
            "hash": "deadbeef000111",
            "message": "Add initial schema validation for payments (PR #34)",
            "author": "Alice Engineer",
            "committed_at": datetime(2026, 2, 1, tzinfo=timezone.utc),
        }
    ]

    engine = InvestigationEngine(llm_provider=MockLLMProvider())
    state = await engine.run(
        investigation_id=inv.id,
        db=db_session,
        target_path="app/payments/schema.py",
        engineering_docs=mock_docs,
        file_commits=mock_commits,
    )

    assert state.step == InvestigationStep.COMPLETED
    assert state.brief is not None
    assert "invariants" in state.gathered_signals
    inv_sig = state.gathered_signals["invariants"]
    assert inv_sig["total_count"] >= 2
    assert inv_sig["governing_count"] >= 1
    assert inv_sig["superseded_count"] >= 1

    # Check brief constraints populated
    assert len(state.brief.constraints) >= 2
    gov_brief_invs = [c for c in state.brief.constraints if c["governing_status"] == "governing"]
    sup_brief_invs = [c for c in state.brief.constraints if c["governing_status"] == "superseded"]

    assert len(gov_brief_invs) >= 1
    assert "deadbeef000111" in gov_brief_invs[0]["origin_commit_hash"]
    assert gov_brief_invs[0]["origin_pr_number"] == 34
    assert "PR #34" in gov_brief_invs[0]["rationale"]

    assert len(sup_brief_invs) >= 1
    assert sup_brief_invs[0]["superseded_by"] == "ADR-001"

    # Check invariant evidence item
    inv_ev = next(
        (ev for ev in state.gathered_evidence if ev.get("source_id") == "synthesized-invariants"),
        None,
    )
    assert inv_ev is not None
    assert "Intent Archaeology" in inv_ev["title"]

    # Check recommended checks
    assert any("governing invariant" in r.lower() for r in state.brief.recommended_checks)
    assert any("superseded" in r.lower() for r in state.brief.recommended_checks)


@pytest.mark.asyncio
async def test_investigation_code_changes_flow(db_session: AsyncSession):
    """Verify that AST code symbols are queried and concrete code changes are synthesized."""
    repo = Repository(
        owner="archaeologist",
        name="code-changes-repo",
        full_name="archaeologist/code-changes-repo",
        default_branch="main",
    )
    db_session.add(repo)
    await db_session.commit()
    await db_session.refresh(repo)

    source_file = SourceFile(
        repository_id=repo.id,
        path="backend/app/auth/session.py",
        language="python",
        content_hash="abc123456",
        size_bytes=1024,
    )
    db_session.add(source_file)
    await db_session.commit()
    await db_session.refresh(source_file)

    sym1 = Symbol(
        file_id=source_file.id,
        repository_id=repo.id,
        name="SessionManager",
        kind=SymbolKind.CLASS,
        line_start=10,
        line_end=45,
        signature="class SessionManager:",
    )
    sym2 = Symbol(
        file_id=source_file.id,
        repository_id=repo.id,
        name="create_session_token",
        kind=SymbolKind.METHOD,
        line_start=20,
        line_end=35,
        signature="def create_session_token(self, user_id: str, ttl: int = 3600) -> str:",
    )
    db_session.add_all([sym1, sym2])
    await db_session.commit()

    inv = Investigation(
        repository_id=repo.id,
        query="Migrate session token to include tenant ID in SessionManager",
        status=InvestigationStatus.PENDING,
    )
    db_session.add(inv)
    await db_session.commit()
    await db_session.refresh(inv)

    custom_mock_changes = [
        {
            "file_path": "backend/app/auth/session.py",
            "symbol_name": "SessionManager.create_session_token",
            "action": "modify",
            "description": "Add tenant_id parameter to token payload signature and verification.",
            "signature_or_snippet": "def create_session_token(self, user_id: str, tenant_id: str, ttl: int = 3600) -> str:",
            "affected_callers": ["backend/app/api/auth.py:login_endpoint"],
        }
    ]

    mock_llm = MockLLMProvider(mock_code_changes=custom_mock_changes)
    engine = InvestigationEngine(llm_provider=mock_llm)

    state = await engine.run(
        investigation_id=inv.id,
        db=db_session,
        target_path="backend/app/auth/session.py",
        target_symbol="SessionManager",
    )

    assert state.step == InvestigationStep.COMPLETED
    assert state.brief is not None

    # 1. Verify AST evidence gathered
    ast_ev = next(
        (
            ev
            for ev in state.gathered_evidence
            if ev.get("source_type") == "code" and "SessionManager" in ev.get("title", "")
        ),
        None,
    )
    assert ast_ev is not None
    assert ast_ev.get("path") == "backend/app/auth/session.py"

    # 2. Verify code_changes on state and brief
    assert len(state.code_changes) == 1
    assert state.code_changes[0]["symbol_name"] == "SessionManager.create_session_token"
    assert state.code_changes[0]["action"] == "modify"
    assert len(state.brief.code_changes) == 1
    assert state.brief.code_changes[0]["file_path"] == "backend/app/auth/session.py"

    # 3. Verify evidence record persisted in DB
    changes_ev = next(
        (ev for ev in state.gathered_evidence if ev.get("source_id") == "proposed-code-changes"),
        None,
    )
    assert changes_ev is not None
    assert "Implementation Blueprint" in changes_ev["title"]

    # 4. Verify recommended checks include code modification item and affected caller check
    assert any(
        "MODIFY" in c and "backend/app/auth/session.py" in c for c in state.brief.recommended_checks
    )
    assert any("login_endpoint" in c for c in state.brief.recommended_checks)

    # 5. Verify human markdown projection includes implementation blueprint
    md = state.brief.to_human_markdown()
    assert "### 💻 Implementation Blueprint & Code Changes" in md
    assert "**`[MODIFY]`**" in md
    assert "backend/app/auth/session.py" in md
    assert "def create_session_token" in md
    assert "Affected Callers" in md

    # 6. Verify dense agent JSON projection includes code_changes
    agent_json = state.brief.to_agent_json()
    assert "code_changes" in agent_json
    assert len(agent_json["code_changes"]) == 1
    assert agent_json["code_changes"][0]["action"] == "modify"


@pytest.mark.asyncio
async def test_investigation_independent_change_decomposition(
    db_session: AsyncSession,
):
    repo = Repository(
        owner="testowner",
        name="decomprepo",
        full_name="testowner/decomprepo",
        default_branch="main",
    )
    db_session.add(repo)
    await db_session.commit()
    await db_session.refresh(repo)

    inv = Investigation(
        repository_id=repo.id,
        query="Update auth session in backend/app/auth/session.py and billing in backend/app/billing/charge.py",
    )
    db_session.add(inv)
    await db_session.commit()
    await db_session.refresh(inv)

    engine = InvestigationEngine(llm_provider=MockLLMProvider())
    state = await engine.run(
        investigation_id=inv.id,
        db=db_session,
    )

    assert state.step == InvestigationStep.COMPLETED
    assert state.brief is not None

    # 1. Verify decomposition signals
    decomp_sig = state.gathered_signals.get("decomposition")
    assert decomp_sig is not None
    assert decomp_sig["is_decomposable"] is True
    assert decomp_sig["component_count"] == 2
    assert len(decomp_sig["clusters"]) == 2

    # 2. Verify evidence record emitted
    decomp_ev = next(
        (ev for ev in state.gathered_evidence if ev.get("source_id") == "change-decomposition"),
        None,
    )
    assert decomp_ev is not None
    assert "Independent Change Decomposition" in decomp_ev["title"]

    # 3. Verify recommended checks
    assert any("Decompose change into 2 modular PRs" in c for c in state.brief.recommended_checks)

    # 4. Verify human markdown projection
    md = state.brief.to_human_markdown()
    assert "### 🔀 Independent Change Decomposition" in md
    assert "MODULAR DECOMPOSITION" in md

    # 5. Verify dense agent JSON projection
    agent_json = state.brief.to_agent_json()
    assert "decomposition" in agent_json
    assert agent_json["decomposition"]["is_decomposable"] is True
    assert agent_json["decomposition"]["component_count"] == 2
    assert len(agent_json["decomposition"]["clusters"]) == 2


@pytest.mark.asyncio
async def test_investigation_code_ownership_and_reviewer_recommender(
    db_session: AsyncSession,
):
    repo = Repository(
        owner="testowner",
        name="ownershiprepo",
        full_name="testowner/ownershiprepo",
        default_branch="main",
    )
    db_session.add(repo)
    await db_session.commit()
    await db_session.refresh(repo)

    # Add commit and file change records
    commit1 = Commit(
        repository_id=repo.id,
        commit_hash="a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0",
        author_name="Alice Owner",
        author_email="alice@example.com",
        committed_at=datetime.now(timezone.utc),
        message="feat: implement core auth provider",
    )
    db_session.add(commit1)
    await db_session.commit()
    await db_session.refresh(commit1)

    cfc1 = CommitFileChange(
        commit_id=commit1.id,
        file_path="backend/app/auth/provider.py",
        change_type=ChangeType.ADDED,
        insertions=350,
        deletions=10,
    )
    db_session.add(cfc1)
    await db_session.commit()

    inv = Investigation(
        repository_id=repo.id,
        query="Refactor auth tokens in backend/app/auth/provider.py",
    )
    db_session.add(inv)
    await db_session.commit()
    await db_session.refresh(inv)

    engine = InvestigationEngine(llm_provider=MockLLMProvider())
    state = await engine.run(
        investigation_id=inv.id,
        db=db_session,
    )

    assert state.step == InvestigationStep.COMPLETED
    assert state.brief is not None

    # 1. Verify ownership signals
    own_sig = state.gathered_signals.get("ownership")
    assert own_sig is not None
    assert own_sig["overall_bus_factor"] == 1
    assert len(own_sig["recommended_reviewers"]) >= 1
    top_rev = own_sig["recommended_reviewers"][0]
    assert top_rev["author_name"] == "Alice Owner"
    assert top_rev["role"] == "PRIMARY_OWNER"

    # 2. Verify evidence record
    own_ev = next(
        (ev for ev in state.gathered_evidence if ev.get("source_id") == "code-ownership"),
        None,
    )
    assert own_ev is not None
    assert "Code Ownership" in own_ev["title"]

    # 3. Verify recommended check
    assert any("Alice Owner" in c for c in state.brief.recommended_checks)

    # 4. Verify human markdown projection
    md = state.brief.to_human_markdown()
    assert "### 👥 Code Ownership & Recommended Reviewers" in md
    assert "Alice Owner" in md

    # 5. Verify dense agent JSON projection
    agent_json = state.brief.to_agent_json()
    assert "ownership" in agent_json
    assert agent_json["ownership"]["bus_factor"] == 1
    assert len(agent_json["ownership"]["reviewers"]) >= 1
    assert agent_json["ownership"]["reviewers"][0]["name"] == "Alice Owner"


@pytest.mark.asyncio
async def test_investigation_without_target_file_succeeds(db_session: AsyncSession):
    """Verify that an investigation without an explicit target file succeeds cleanly without crashing."""
    repo = Repository(
        owner="testowner",
        name="nofilerepo",
        full_name="testowner/nofilerepo",
        default_branch="main",
    )
    db_session.add(repo)
    await db_session.commit()
    await db_session.refresh(repo)

    inv = Investigation(
        repository_id=repo.id,
        query="Refactor global error handling and retry mechanics",
    )
    db_session.add(inv)
    await db_session.commit()
    await db_session.refresh(inv)

    engine = InvestigationEngine(llm_provider=MockLLMProvider())
    state = await engine.run(
        investigation_id=inv.id,
        db=db_session,
        target_path=None,
        target_symbol=None,
    )

    assert state.step == InvestigationStep.COMPLETED
    assert state.brief is not None
    assert inv.status == InvestigationStatus.COMPLETED
    assert len(state.errors) == 0

    # Signals exist and have safe defaults
    assert "decomposition" in state.gathered_signals
    assert "ownership" in state.gathered_signals
    assert state.gathered_signals["ownership"]["overall_bus_factor"] == 1


@pytest.mark.asyncio
async def test_investigation_with_target_symbol_only_resolves_file(db_session: AsyncSession):
    """Verify that when only target_symbol is provided, the engine discovers the owning file and succeeds."""
    from app.models.source_file import SourceFile
    from app.models.symbol import Symbol, SymbolKind

    repo = Repository(
        owner="testowner",
        name="symrepo",
        full_name="testowner/symrepo",
        default_branch="main",
    )
    db_session.add(repo)
    await db_session.commit()
    await db_session.refresh(repo)

    sf = SourceFile(
        repository_id=repo.id,
        path="backend/app/auth/session.py",
        language="python",
        content_hash="1234567890abcdef",
    )
    db_session.add(sf)
    await db_session.commit()
    await db_session.refresh(sf)

    sym = Symbol(
        repository_id=repo.id,
        file_id=sf.id,
        name="SessionManager",
        kind=SymbolKind.CLASS,
        line_start=10,
        line_end=50,
    )
    db_session.add(sym)
    await db_session.commit()

    inv = Investigation(
        repository_id=repo.id,
        query="Upgrade session token timeout handling",
    )
    db_session.add(inv)
    await db_session.commit()
    await db_session.refresh(inv)

    engine = InvestigationEngine(llm_provider=MockLLMProvider())
    state = await engine.run(
        investigation_id=inv.id,
        db=db_session,
        target_path=None,
        target_symbol="SessionManager",
    )

    assert state.step == InvestigationStep.COMPLETED
    assert inv.status == InvestigationStatus.COMPLETED
    assert "backend/app/auth/session.py" in state.intent.target_files


@pytest.mark.asyncio
async def test_investigation_infers_files_from_query_when_target_file_omitted(
    db_session: AsyncSession,
):
    """Verify that when target_path is omitted, query keywords automatically resolve to matching repository files."""
    from app.models.source_file import SourceFile

    repo = Repository(
        owner="testowner",
        name="inferrepo",
        full_name="testowner/inferrepo",
        default_branch="main",
    )
    db_session.add(repo)
    await db_session.commit()
    await db_session.refresh(repo)

    sf1 = SourceFile(
        repository_id=repo.id,
        path="backend/app/payments/gateway.py",
        language="python",
        content_hash="abcdef1234567890",
    )
    db_session.add(sf1)
    await db_session.commit()

    inv = Investigation(
        repository_id=repo.id,
        query="Refactor gateway timeout and retry handling",
    )
    db_session.add(inv)
    await db_session.commit()
    await db_session.refresh(inv)

    engine = InvestigationEngine(llm_provider=MockLLMProvider())
    state = await engine.run(
        investigation_id=inv.id,
        db=db_session,
        target_path=None,
        target_symbol=None,
    )

    assert state.step == InvestigationStep.COMPLETED
    assert inv.status == InvestigationStatus.COMPLETED
    assert "backend/app/payments/gateway.py" in state.intent.target_files


@pytest.mark.asyncio
async def test_investigation_resolves_llm_file_for_openai_query(db_session: AsyncSession):
    """Verify that 'Move to openai based llms' resolves backend/app/investigation/llm.py and populates ownership."""
    from app.models.commit import Commit
    from app.models.commit_file_change import ChangeType, CommitFileChange
    from app.models.source_file import SourceFile
    from app.models.symbol import Symbol, SymbolKind

    repo = Repository(
        owner="ShlokRamteke",
        name="CodeAtlas",
        full_name="ShlokRamteke/CodeAtlas",
        default_branch="main",
    )
    db_session.add(repo)
    await db_session.commit()
    await db_session.refresh(repo)

    sf = SourceFile(
        repository_id=repo.id,
        path="backend/app/investigation/llm.py",
        language="python",
        content_hash="feedbeef12345678",
    )
    db_session.add(sf)
    await db_session.commit()
    await db_session.refresh(sf)

    sym = Symbol(
        repository_id=repo.id,
        file_id=sf.id,
        name="OpenAILLMProvider",
        kind=SymbolKind.CLASS,
        line_start=15,
        line_end=80,
    )
    db_session.add(sym)

    commit = Commit(
        repository_id=repo.id,
        commit_hash="c0ffee1234567890c0ffee1234567890c0ffee12",
        author_name="Shlok Dev",
        author_email="shlok@example.com",
        committed_at=datetime.now(timezone.utc),
        message="feat: add openai llm provider",
    )
    db_session.add(commit)
    await db_session.commit()
    await db_session.refresh(commit)

    cfc = CommitFileChange(
        commit_id=commit.id,
        file_path="backend/app/investigation/llm.py",
        change_type=ChangeType.ADDED,
        insertions=200,
        deletions=0,
    )
    db_session.add(cfc)
    await db_session.commit()

    inv = Investigation(
        repository_id=repo.id,
        query="Move to openai based llms",
    )
    db_session.add(inv)
    await db_session.commit()
    await db_session.refresh(inv)

    engine = InvestigationEngine(llm_provider=MockLLMProvider())
    state = await engine.run(
        investigation_id=inv.id,
        db=db_session,
        target_path=None,
        target_symbol=None,
    )

    assert state.step == InvestigationStep.COMPLETED
    assert inv.status == InvestigationStatus.COMPLETED
    assert "backend/app/investigation/llm.py" in state.intent.target_files

    own_sig = state.gathered_signals.get("ownership")
    assert own_sig is not None
    assert own_sig["overall_bus_factor"] >= 1
    assert len(own_sig["recommended_reviewers"]) >= 1
    assert own_sig["recommended_reviewers"][0]["author_name"] == "Shlok Dev"


@pytest.mark.asyncio
async def test_investigation_verify_clef_semantic_groundedness(
    db_session: AsyncSession,
):
    """Verify Clef entailment check in verify() downgrades unsupported FACT claims despite valid IDs."""
    from app.investigation.state import ClaimClassification, InvestigationClaim, InvestigationState
    from app.semantic.client import MockSystemOneClient

    mock_claims = [
        InvestigationClaim(
            id="claim-supported",
            classification=ClaimClassification.FACT,
            statement="AuthService calls validate_token before issuing a session.",
            evidence_ids=["ev-1"],
            confidence=0.95,
        ),
        InvestigationClaim(
            id="claim-unsupported",
            classification=ClaimClassification.FACT,
            statement="AuthService deletes all user records on logout.",
            evidence_ids=["ev-1"],
            confidence=0.95,
        ),
    ]
    mock_sys1 = MockSystemOneClient(confidence_threshold=0.85)
    mock_sys1.set_noul_response("claim_0", 0.96)  # Supported
    mock_sys1.set_noul_response(
        "claim_1", 0.04
    )  # Contradicted / unsupported (0.96 certainty False)

    engine = InvestigationEngine(
        llm_provider=MockLLMProvider(mock_claims=mock_claims),
        system_one=mock_sys1,
    )
    state = InvestigationState(
        investigation_id=uuid.uuid4(),
        repository_id=uuid.uuid4(),
        query="Modify AuthService",
        claims=mock_claims,
        gathered_evidence=[
            {
                "id": "ev-1",
                "source_id": "app/auth/service.py",
                "title": "Code: app/auth/service.py",
                "snippet": "def login(): validate_token()",
            }
        ],
    )

    verified = await engine.verify(state)
    assert verified[0].classification == ClaimClassification.FACT
    assert verified[0].confidence == 0.95

    assert verified[1].classification == ClaimClassification.INFERENCE
    assert verified[1].confidence < 0.5
    assert state.gathered_signals["claim_groundedness"]["flagged_unsupported"] == [
        "claim-unsupported"
    ]

    brief = await engine.synthesize(state, db_session)
    assert any("claim-unsupported" in u for u in brief.unknowns)
    assert brief.summary == (
        "Investigation of 'Modify AuthService' completed with 2 claims "
        "(2 cited, 1 supported, 1 unverified) across 1 evidence item."
    )
