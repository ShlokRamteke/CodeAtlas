from __future__ import annotations

from datetime import datetime, timezone

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.endpoints.investigations import _reconstruct_brief_data
from app.investigation.distillation import TokenBudgetDistiller
from app.investigation.llm import MockLLMProvider
from app.investigation.planner import InvestigationEngine
from app.investigation.state import ClaimClassification, InvestigationClaim
from app.models.commit import Commit
from app.models.commit_file_change import ChangeType, CommitFileChange
from app.models.dependency import CodeDependency
from app.models.investigation import Investigation
from app.models.repository import Repository
from app.models.source_file import SourceFile


async def _seed_repository(db_session: AsyncSession) -> Repository:
    repo = Repository(
        owner="codeatlas",
        name="brief-ui-repo",
        full_name="codeatlas/brief-ui-repo",
        default_branch="main",
    )
    db_session.add(repo)
    await db_session.commit()
    await db_session.refresh(repo)
    return repo


@pytest.mark.asyncio
async def test_brief_reconstruction_restores_blast_radius_and_guarding_tests(
    db_session: AsyncSession,
):
    """PH6-05: reconstructed brief must expose blast radius, guarding tests, and checklist
    data used by the executive decision header tiles."""
    repo = await _seed_repository(db_session)

    target = SourceFile(
        repository_id=repo.id,
        path="backend/app/auth/session.py",
        language="python",
        content_hash="target-hash",
    )
    caller = SourceFile(
        repository_id=repo.id,
        path="backend/app/api/routes.py",
        language="python",
        content_hash="caller-hash",
    )
    test_file = SourceFile(
        repository_id=repo.id,
        path="tests/test_session.py",
        language="python",
        content_hash="test-hash",
    )
    db_session.add_all([target, caller, test_file])
    await db_session.commit()
    await db_session.refresh(target)
    await db_session.refresh(caller)
    await db_session.refresh(test_file)

    db_session.add_all(
        [
            CodeDependency(
                repository_id=repo.id,
                source_file_id=caller.id,
                source_path="backend/app/api/routes.py",
                target_path="backend/app/auth/session.py",
            ),
            CodeDependency(
                repository_id=repo.id,
                source_file_id=test_file.id,
                source_path="tests/test_session.py",
                target_path="backend/app/auth/session.py",
            ),
        ]
    )

    commit = Commit(
        repository_id=repo.id,
        commit_hash="abc1234def567890abc1234def567890abc12345",
        author_name="Alice Owner",
        author_email="alice@example.com",
        committed_at=datetime.now(timezone.utc),
        message="feat: add session manager",
    )
    db_session.add(commit)
    await db_session.commit()
    await db_session.refresh(commit)
    db_session.add(
        CommitFileChange(
            commit_id=commit.id,
            file_path="backend/app/auth/session.py",
            change_type=ChangeType.ADDED,
            insertions=120,
            deletions=0,
        )
    )

    inv = Investigation(
        repository_id=repo.id,
        query="Refactor session token issuance in backend/app/auth/session.py",
    )
    db_session.add(inv)
    await db_session.commit()
    await db_session.refresh(inv)

    engine = InvestigationEngine(llm_provider=MockLLMProvider())
    await engine.run(
        investigation_id=inv.id,
        db=db_session,
        target_path="backend/app/auth/session.py",
    )

    await db_session.refresh(inv, attribute_names=["evidence"])
    brief_data = _reconstruct_brief_data(inv)

    # 1. Blast radius signal restored from the persisted evidence record
    blast_sig = brief_data["signals"].get("blast_radius")
    assert blast_sig is not None
    assert "backend/app/api/routes.py" in [c["path"] for c in blast_sig.get("upstream_callers", [])]
    assert "backend/app" in blast_sig.get("affected_components", [])

    # 2. Guarding tests signal restored (source_id "guarding-tests")
    guarding_sig = brief_data["signals"].get("guarding_tests")
    assert guarding_sig is not None
    assert guarding_sig["total_guarding_tests"] >= 1
    assert guarding_sig["ranked_tests"][0]["test_file"] == "tests/test_session.py"

    # 3. Quantitative risk signal restored
    assert brief_data["signals"]["change_risk"]["risk_level"] in (
        "LOW",
        "MEDIUM",
        "HIGH",
        "CRITICAL",
    )

    # 4. Actionable checklist synthesized for the brief projection
    checks = brief_data["recommended_checks"]
    assert any("test_session.py" in c for c in checks)
    assert any("upstream caller" in c for c in checks)

    # 5. Projection renders blast radius + checks without LLM calls
    projection = TokenBudgetDistiller.distill_brief(
        brief_data=brief_data, token_budget=None, output_format="json"
    )
    content = projection.content_json
    assert content["blast_radius"]["callers"]
    assert content["blast_radius"]["affected_components"]
    assert content["guarding_tests"]["ranked"]
    assert content["checks"]


@pytest.mark.asyncio
async def test_brief_reconstruction_keeps_blast_radius_without_callers(
    db_session: AsyncSession,
):
    """PH6-05: target-only changes still persist a blast radius record so the executive
    tile never renders an empty/undefined state."""
    repo = await _seed_repository(db_session)

    target = SourceFile(
        repository_id=repo.id,
        path="backend/app/billing/charge.py",
        language="python",
        content_hash="billing-hash",
    )
    db_session.add(target)
    await db_session.commit()

    inv = Investigation(
        repository_id=repo.id,
        query="Refactor charge calculation in backend/app/billing/charge.py",
    )
    db_session.add(inv)
    await db_session.commit()
    await db_session.refresh(inv)

    engine = InvestigationEngine(llm_provider=MockLLMProvider())
    await engine.run(
        investigation_id=inv.id,
        db=db_session,
        target_path="backend/app/billing/charge.py",
    )

    await db_session.refresh(inv, attribute_names=["evidence"])
    blast_evidence = [e for e in inv.evidence if e.source_id == "blast-radius-analysis"]
    assert len(blast_evidence) == 1
    assert blast_evidence[0].extra_metadata["target_files"] == ["backend/app/billing/charge.py"]

    brief_data = _reconstruct_brief_data(inv)
    blast_sig = brief_data["signals"].get("blast_radius")
    assert blast_sig is not None
    assert blast_sig["target_files"] == ["backend/app/billing/charge.py"]
    assert blast_sig["upstream_callers"] == []
    # Blast radius counts the target itself, so a lone target reports 1 affected file.
    assert blast_sig["total_affected_count"] == 1


@pytest.mark.asyncio
async def test_claim_citations_are_remapped_to_persisted_evidence_ids(
    db_session: AsyncSession,
):
    """PH6-06: provenance traces need claim citations that resolve to stored evidence."""
    repo = await _seed_repository(db_session)
    target = SourceFile(
        repository_id=repo.id,
        path="app/auth/session.py",
        language="python",
        content_hash="session-hash",
    )
    db_session.add(target)
    await db_session.commit()
    await db_session.refresh(target)

    inv = Investigation(
        repository_id=repo.id,
        query="Refactor session token issuance in app/auth/session.py",
    )
    db_session.add(inv)
    await db_session.commit()
    await db_session.refresh(inv)

    provider = MockLLMProvider(
        mock_claims=[
            InvestigationClaim(
                id="claim-1",
                classification=ClaimClassification.FACT,
                statement="Session token issuance is grounded in indexed code.",
                evidence_ids=["ev-code-1"],
                confidence=1.0,
            )
        ]
    )
    engine = InvestigationEngine(llm_provider=provider)
    await engine.run(
        investigation_id=inv.id,
        db=db_session,
        target_path="app/auth/session.py",
    )

    await db_session.refresh(inv, attribute_names=["claims", "evidence"])
    persisted_ids = {str(e.id) for e in inv.evidence}
    cited_ids = inv.claims[0]["evidence_ids"]
    assert cited_ids
    assert all(cited_id in persisted_ids for cited_id in cited_ids)
