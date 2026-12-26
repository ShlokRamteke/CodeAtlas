from __future__ import annotations

import uuid

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.context_builder.builder import CurrentSystemContextBuilder
from app.history.engineering_indexer import EngineeringContextIndexer
from app.investigation.invariants import InvariantSynthesizer
from app.parser.doc_parser import (
    EngineeringContextParser,
    ParsedConstraint,
    ParsedConstraintCategory,
    ParsedConstraintLevel,
)
from app.semantic.client import MockSystemOneClient
from app.semantic.invariant_miner import SemanticInvariantMiner
from app.semantic.systemone import NoulAnswer


def _constraint(statement: str, *, source: str = "rfc2119", semantic: bool = False):
    extra = {
        "source": source,
        "confidence": 0.9,
        "extraction": "semantic_miner" if semantic else "regex",
    }
    if semantic:
        extra["semantic_mined"] = True
    return ParsedConstraint(
        category=ParsedConstraintCategory.GENERAL,
        level=ParsedConstraintLevel.MUST,
        title=statement[:60],
        statement=statement,
        source_path="docs/GUIDELINES.md",
        line_start=1,
        line_end=1,
        confidence=0.9,
        extra_metadata=extra,
    )


def test_doc_parser_drops_comments_code_quotes_and_templates() -> None:
    content = """# Security Guidelines
- Tokens MUST be encrypted before persistence.

```python
# ENABLE_DEBUG MUST never be set in production
```

<!--
TIP: More context isn't always better.
Never use the template placeholder {{token}}.
-->

> Never log plaintext credentials.

"Never commit secrets to the repository."

- Placeholder: {{your_api_key}} MUST be replaced.
- All API handlers MUST validate tenant isolation tokens.
"""
    constraints = EngineeringContextParser.extract_constraints("docs/guidelines.md", content)
    statements = [c.statement for c in constraints]

    assert len(constraints) == 2
    assert any("Tokens MUST be encrypted" in s for s in statements)
    assert any("tenant isolation tokens" in s for s in statements)
    assert not any("ENABLE_DEBUG" in s for s in statements)
    assert not any("More context" in s for s in statements)
    assert not any("plaintext credentials" in s for s in statements)
    assert not any("commit secrets" in s for s in statements)
    assert not any("your_api_key" in s for s in statements)
    assert all(c.extra_metadata["source"] == "rfc2119" for c in constraints)
    assert all(c.extra_metadata["confidence"] == c.confidence for c in constraints)
    assert EngineeringContextParser.is_line_suppressed(content, 5) is True
    assert EngineeringContextParser.is_line_suppressed(content, 11) is True
    assert EngineeringContextParser.is_line_suppressed(content, 2) is False


@pytest.mark.asyncio
async def test_gate_filters_regex_constraints_with_model_and_falls_back_to_rfc2119():
    real = _constraint("Tokens MUST be encrypted before persistence.")
    weak = _constraint("Product documentation MUST highlight encryption features prominently.")

    def handler(q_id, question, state):
        if "Product documentation" in question.instructions:
            return NoulAnswer(noul=0.02)
        if "Tokens MUST be encrypted" in question.instructions:
            return NoulAnswer(noul=0.98)
        return None

    client = MockSystemOneClient(handler=handler, confidence_threshold=0.85)
    miner = SemanticInvariantMiner(client=client)
    kept = await miner.gate_constraints([weak, real], path="docs/GUIDELINES.md")

    assert [c.statement for c in kept] == ["Tokens MUST be encrypted before persistence."]
    assert kept[0].extra_metadata["source"] == "rfc2119"
    assert kept[0].extra_metadata["gate_source"] == "model"
    assert kept[0].extra_metadata["gate_confidence"] > 0.85

    offline = SemanticInvariantMiner(client=MockSystemOneClient(offline=True))
    fallback_kept = await offline.gate_constraints([real], path="docs/GUIDELINES.md")
    assert len(fallback_kept) == 1
    assert fallback_kept[0].extra_metadata["source"] == "rfc2119"
    assert fallback_kept[0].extra_metadata["gate_source"] == "fallback"


@pytest.mark.asyncio
async def test_semantic_miner_rejects_marketing_noise_in_deterministic_fallback():
    miner = SemanticInvariantMiner(client=MockSystemOneClient(enabled=False))
    content = """# Product Overview
Showcases live systems and active services: CipherForm with AES-256-GCM field encryption.
Web3Forms Contact Gateway: Direct async submission with client-side state handling and validation.
Precision over hype: Focus on concrete architectural decisions (e.g. AES-256-GCM encryption).
Tokens MUST be encrypted before persistence.
"""
    mined = await miner.mine_document("README.md", content)
    assert [c.statement for c in mined] == ["Tokens MUST be encrypted before persistence."]
    assert mined[0].extra_metadata["source"] == "fallback"
    assert mined[0].confidence >= 0.85


@pytest.mark.asyncio
async def test_engineering_indexer_gates_regex_and_mined_candidates(
    db_session: AsyncSession,
) -> None:
    from app.models.repository import Repository

    repo = Repository(
        owner="test-org",
        name="gate-docs",
        full_name="test-org/gate-docs",
    )
    db_session.add(repo)
    await db_session.commit()
    await db_session.refresh(repo)

    def handler(q_id, question, state):
        if "Product documentation MUST highlight" in question.instructions:
            return NoulAnswer(noul=0.01)
        if "Tokens MUST be encrypted" in question.instructions:
            return NoulAnswer(noul=0.97)
        # Mining questions for noise lines fall back to strict heuristics.
        if q_id.endswith("_is_inv") and "Precision over hype" in question.instructions:
            return NoulAnswer(noul=0.06)
        return None

    client = MockSystemOneClient(handler=handler, confidence_threshold=0.85)
    indexer = EngineeringContextIndexer(
        db_session,
        miner=SemanticInvariantMiner(client=client),
    )
    content = """# Security Rules
- Tokens MUST be encrypted before persistence.
- Product documentation MUST highlight encryption features prominently.
- Precision over hype: Focus on concrete architectural decisions with AES-256-GCM encryption.

<!-- Never use the template placeholder {{token}}. -->
```
MUST NOT enable debug mode in production.
```
"""
    await indexer.index_document(repo.id, "docs/GUIDELINES.md", content)
    constraints = await indexer.get_constraints(repo.id)

    assert len(constraints) == 1
    c = constraints[0]
    assert "Tokens MUST be encrypted" in c.statement
    assert c.extra_metadata["source"] == "rfc2119"
    assert c.extra_metadata["gate_source"] == "model"
    assert c.confidence == 0.9


@pytest.mark.asyncio
async def test_synthesizer_filters_noise_and_keeps_governing_vs_superseded() -> None:
    docs = [
        {
            "path": "docs/adr/0001-token-security.md",
            "title": "ADR-001: Token Security",
            "raw_content": (
                "# ADR-001: Token Security\n"
                "Status: Accepted\n"
                "- Tokens MUST be encrypted before persistence.\n"
                "<!-- Never put templates like {{token}} in logs. -->\n"
                "```\nNEVER run debug mode in production.\n```\n"
            ),
        },
        {
            "path": "docs/adr/0002-legacy-cookies.md",
            "title": "ADR-002: Legacy Cookies",
            "raw_content": (
                "# ADR-002: Legacy Cookies\n"
                "Status: Superseded by [ADR-001]\n"
                "- Legacy sessions MUST store raw cookie tokens.\n"
            ),
        },
    ]
    invariants = await InvariantSynthesizer.synthesize_invariants(
        repository_id=uuid.uuid4(),
        target_files=["app/auth/token.py"],
        target_symbols=[],
        db=None,
        engineering_docs=docs,
        file_commits=[],
    )
    statements = [inv.statement for inv in invariants]
    assert any("Tokens MUST be encrypted" in s for s in statements)
    assert any("Legacy sessions MUST store" in s for s in statements)
    assert not any("templates like" in s for s in statements)
    assert not any("debug mode" in s for s in statements)

    gov = next(inv for inv in invariants if "Tokens MUST be encrypted" in inv.statement)
    sup = next(inv for inv in invariants if "Legacy sessions MUST store" in inv.statement)
    assert gov.governing_status == "governing"
    assert sup.governing_status == "superseded"
    assert sup.superseded_by == "ADR-001"
    assert gov.source == "rfc2119"
    assert sup.source == "rfc2119"
    assert 0.0 < gov.confidence <= 1.0
    assert gov.to_dict()["source"] == "rfc2119"
    assert gov.to_dict()["confidence"] == gov.confidence


@pytest.mark.asyncio
async def test_gate_benchmark_improves_constraint_precision_and_context_quality() -> None:
    labeled_relevant = [
        "Tokens MUST be encrypted before persistence.",
        "All API handlers MUST validate tenant isolation tokens.",
        "Never log plaintext secrets or unencrypted keys to stdout.",
        "Sanitize all user-supplied parameters before executing database queries.",
    ]
    noise = [
        "Showcases live systems and active services: CipherForm with AES-256-GCM field encryption.",
        "Precision over hype: Focus on concrete architectural decisions rather than generic marketing.",
        "CipherForm: Zero-knowledge AES-256-GCM encrypted form builder with Gemini RAG.",
        "Web3Forms Contact Gateway: Direct async submission with validation.",
        "TIP: More context isn't always better.",
        "Never use the floating action button with the bottom toolbar.",
    ]
    candidates = [
        _constraint(s)
        if "MUST" in s or "Never log" in s
        else _constraint(s, source="fallback", semantic=True)
        for s in labeled_relevant + noise
    ]

    def handler(q_id, question, state):
        if any(noise_text[:35] in question.instructions for noise_text in noise):
            return NoulAnswer(noul=0.02)
        return NoulAnswer(noul=0.97)

    miner = SemanticInvariantMiner(
        client=MockSystemOneClient(handler=handler, confidence_threshold=0.85)
    )
    gated = await miner.gate_constraints(candidates, path="docs/GUIDELINES.md")
    gated_statements = [c.statement for c in gated]
    true_positives = sum(1 for s in gated_statements if s in labeled_relevant)
    baseline_precision = len(labeled_relevant) / len(candidates)
    gated_precision = true_positives / len(gated_statements) if gated_statements else 0.0
    recall = true_positives / len(labeled_relevant)

    assert baseline_precision == pytest.approx(0.4)
    assert gated_precision == 1.0
    assert recall == 1.0
    assert len(gated) == len(labeled_relevant)

    # ProjectContext with gated constraints has no marketing noise and surfaces source/confidence.
    builder = CurrentSystemContextBuilder()
    baseline_constraints = [
        {
            "id": f"dc-{idx}",
            "domain": "security",
            "constraint_text": c.statement,
            "source_doc_path": "docs/GUIDELINES.md",
            "priority": "MUST",
            "confidence": c.confidence,
            "source": (c.extra_metadata or {}).get("source", "rfc2119"),
        }
        for idx, c in enumerate(candidates)
    ]
    gated_constraints = [
        {
            "id": f"dc-{idx}",
            "domain": "security",
            "constraint_text": c.statement,
            "source_doc_path": "docs/GUIDELINES.md",
            "priority": "MUST",
            "confidence": c.confidence,
            "source": (c.extra_metadata or {}).get("source", "rfc2119"),
        }
        for idx, c in enumerate(gated)
    ]
    baseline_context = builder.build_project_context(
        target_id="repo",
        target_name="demo",
        target_type="repository",
        files=[],
        symbols=[],
        dependencies=[],
        relationships=[],
        design_constraints=baseline_constraints,
    )
    gated_context = builder.build_project_context(
        target_id="repo",
        target_name="demo",
        target_type="repository",
        files=[],
        symbols=[],
        dependencies=[],
        relationships=[],
        design_constraints=gated_constraints,
    )
    assert len(gated_context.design_constraints) == 4
    assert all(dc.source in ("rfc2119", "fallback") for dc in gated_context.design_constraints)
    gated_md = gated_context.to_human_markdown()
    assert "Showcases live systems" not in gated_md
    assert "Precision over hype" not in gated_md
    assert "rfc2119" in gated_md and "conf" in gated_md
    assert len(gated_md) < len(baseline_context.to_human_markdown())
