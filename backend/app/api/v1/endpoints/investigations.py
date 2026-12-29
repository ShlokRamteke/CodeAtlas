from __future__ import annotations

import uuid
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.audit import record_audit
from app.core.auth import (
    Principal,
    authorize_tenant_path,
    get_authorized_repository,
    get_current_principal,
    require_write_principal,
)
from app.core.db import get_db
from app.core.observability import emit_event, trace_span
from app.investigation import (
    ChangeDecomposer,
    CodeOwnershipAnalyzer,
    IntentNormalizer,
    InvestigationEngine,
)
from app.investigation.concurrent_overlap import ConcurrentOverlapDetector
from app.investigation.distillation import GLOBAL_OMISSION_REGISTRY, TokenBudgetDistiller
from app.models.dependency import CodeDependency
from app.models.investigation import Investigation
from app.models.usage import UsageRecord
from app.schemas.investigation import (
    ChangeDecompositionReportSchema,
    CodeOwnershipReportSchema,
    ConcurrentOverlapReportSchema,
    InvestigationCreate,
    InvestigationProjectionResponse,
    InvestigationRead,
    InvestigationRunRequest,
    InvestigationUsageRead,
    NormalizedChangeIntentSchema,
    OmissionMarkerSchema,
    PreFlightImpactRequest,
    PreFlightImpactResponse,
    ReferenceDetailResponse,
)
from app.tenancy.usage import assert_within_budget, record_investigation_usage

router = APIRouter(dependencies=[Depends(authorize_tenant_path)])


@router.get("/repository/{repository_id}", response_model=list[InvestigationRead])
async def list_repository_investigations(
    repository_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
) -> list[Investigation]:
    query = (
        select(Investigation)
        .where(Investigation.repository_id == repository_id)
        .options(selectinload(Investigation.evidence))
        .order_by(Investigation.created_at.desc())
    )
    result = await db.execute(query)
    return list(result.scalars().all())


@router.post("", response_model=InvestigationRead, status_code=status.HTTP_201_CREATED)
@router.post(
    "/",
    response_model=InvestigationRead,
    status_code=status.HTTP_201_CREATED,
    include_in_schema=False,
)
async def create_investigation(
    inv_in: InvestigationCreate,
    db: AsyncSession = Depends(get_db),
    principal: Principal = Depends(require_write_principal),
) -> Investigation:
    await get_authorized_repository(db, inv_in.repository_id, principal)

    investigation = Investigation(
        repository_id=inv_in.repository_id,
        query=inv_in.query,
        type=inv_in.type,
    )
    db.add(investigation)
    await db.commit()
    await db.refresh(investigation, attribute_names=["evidence"])
    return investigation


@router.get("/{investigation_id}", response_model=InvestigationRead)
async def get_investigation(
    investigation_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
) -> Investigation:
    query = (
        select(Investigation)
        .where(Investigation.id == investigation_id)
        .options(selectinload(Investigation.evidence))
    )
    result = await db.execute(query)
    inv = result.scalar_one_or_none()
    if not inv:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Investigation not found",
        )
    return inv


@router.post("/preview-intent", response_model=NormalizedChangeIntentSchema)
async def preview_intent(
    query: str,
    target_path: Optional[str] = None,
    target_symbol: Optional[str] = None,
) -> NormalizedChangeIntentSchema:
    intent = IntentNormalizer.normalize(
        raw_query=query,
        target_path=target_path,
        target_symbol=target_symbol,
    )
    return NormalizedChangeIntentSchema(
        raw_query=intent.raw_query,
        action_verbs=intent.action_verbs,
        target_files=intent.target_files,
        target_symbols=intent.target_symbols,
        target_components=intent.target_components,
        intent_summary=intent.intent_summary,
        is_ambiguous=intent.is_ambiguous,
    )


@router.post("/preview-impact", response_model=PreFlightImpactResponse)
async def preview_impact(
    payload: PreFlightImpactRequest,
    db: AsyncSession = Depends(get_db),
    principal: Principal = Depends(get_current_principal),
) -> PreFlightImpactResponse:
    """Pre-flight impact preview computing blast radius, guarding tests, risk tier, and PR overlaps deterministically."""
    await get_authorized_repository(db, payload.repository_id, principal)

    engine = InvestigationEngine()
    result = await engine.preview_impact(
        repository_id=payload.repository_id,
        db=db,
        query=payload.query,
        target_path=payload.target_path,
        target_symbol=payload.target_symbol,
        target_files=payload.target_files,
        diff=payload.diff,
    )
    return PreFlightImpactResponse(**result)


@router.post("/{investigation_id}/run", response_model=InvestigationRead)
async def run_investigation(
    investigation_id: uuid.UUID,
    run_req: Optional[InvestigationRunRequest] = None,
    db: AsyncSession = Depends(get_db),
    principal: Principal = Depends(require_write_principal),
) -> Investigation:
    query = (
        select(Investigation)
        .where(Investigation.id == investigation_id)
        .options(selectinload(Investigation.evidence))
    )
    result = await db.execute(query)
    inv = result.scalar_one_or_none()
    if not inv:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Investigation not found",
        )

    engine = InvestigationEngine()
    target_path = (
        run_req.target_path.strip()
        if run_req and run_req.target_path and run_req.target_path.strip()
        else None
    )
    target_symbol = (
        run_req.target_symbol.strip()
        if run_req and run_req.target_symbol and run_req.target_symbol.strip()
        else None
    )
    diff = run_req.diff.strip() if run_req and run_req.diff and run_req.diff.strip() else None

    await assert_within_budget(db, principal.tenant_id)

    with trace_span(
        "investigation.run",
        {
            "investigation_id": str(inv.id),
            "repository_id": str(inv.repository_id),
            "tenant_id": str(principal.tenant_id),
        },
    ) as span_attrs:
        state = await engine.run(
            investigation_id=inv.id,
            db=db,
            target_path=target_path,
            target_symbol=target_symbol,
            diff=diff,
        )
        span_attrs.update(
            {
                "model_calls": state.model_calls_count,
                "latency_ms": state.latency_ms,
                "total_tokens": state.token_usage.get("total_tokens", 0),
            }
        )

    # Refresh with evidence
    result = await db.execute(query)
    updated_inv = result.scalar_one()

    provider = "mock" if engine.llm.__class__.__name__ == "MockLLMProvider" else "openrouter"
    model = getattr(engine.llm, "model", None) or ("mock" if provider == "mock" else "unknown")
    usage_record = await record_investigation_usage(
        db,
        tenant_id=principal.tenant_id,
        investigation_id=updated_inv.id,
        token_usage=state.token_usage,
        model_calls=state.model_calls_count,
        model=model,
        provider=provider,
        latency_ms=state.latency_ms,
    )
    grounding_sig = getattr(state, "gathered_signals", {}).get("claim_groundedness", {}) or {}
    triage_sig = getattr(state, "gathered_signals", {}).get("evidence_triage", {}) or {}
    emit_event(
        "investigation.usage",
        {
            "investigation_id": str(updated_inv.id),
            "provider": provider,
            "model": model,
            "prompt_tokens": state.token_usage.get("prompt_tokens", 0),
            "completion_tokens": state.token_usage.get("completion_tokens", 0),
            "total_tokens": state.token_usage.get("total_tokens", 0),
            "model_calls": state.model_calls_count,
            "cost_usd": usage_record.cost_usd if usage_record else 0.0,
            "latency_ms": state.latency_ms,
            "groundedness_mode": grounding_sig.get("mode"),
            "triage_method": triage_sig.get("method"),
        },
    )
    await record_audit(
        db,
        action="investigation.run",
        resource_type="investigation",
        resource_id=str(updated_inv.id),
        tenant_id=principal.tenant_id,
        user_id=principal.user_id,
        metadata={
            "total_tokens": state.token_usage.get("total_tokens", 0),
            "model_calls": state.model_calls_count,
            "latency_ms": state.latency_ms,
            "provider": provider,
            "model": model,
            "claim_grounding": {
                "mode": grounding_sig.get("mode"),
                "provider": grounding_sig.get("provider"),
                "model": grounding_sig.get("model"),
                "checked_count": grounding_sig.get("checked_count", 0),
                "supported_count": grounding_sig.get("supported_count", 0),
                "unsupported_count": grounding_sig.get("unsupported_count", 0),
                "not_checked_count": grounding_sig.get("not_checked_count", 0),
                "latency_ms": grounding_sig.get("latency_ms", 0),
                "prompt_tokens": grounding_sig.get("prompt_tokens", 0),
                "completion_tokens": grounding_sig.get("completion_tokens", 0),
                "degradation_reason": grounding_sig.get("degradation_reason"),
            },
            "evidence_triage": {
                "method": triage_sig.get("method"),
                "candidate_count": triage_sig.get("candidate_count", 0),
                "selected_count": triage_sig.get("selected_count", 0),
                "selected_ids": triage_sig.get("selected_ids", []),
                "latency_ms": triage_sig.get("latency_ms", 0),
                "prompt_tokens": triage_sig.get("prompt_tokens", 0),
                "completion_tokens": triage_sig.get("completion_tokens", 0),
                "degradation_reason": triage_sig.get("degradation_reason"),
                "unsupported_claim_rate": triage_sig.get("unsupported_claim_rate"),
            },
        },
    )
    return updated_inv


def _reconstruct_brief_data(inv: Investigation) -> dict:
    target_files: list[str] = []
    target_symbols: list[str] = []
    signals: dict = {}
    constraints: list[dict] = []
    evidence_list: list[dict] = []
    recommended_checks: list[str] = []
    unknowns: list[str] = []
    code_changes: list[dict] = []

    for e in inv.evidence:
        ev_item = {
            "id": str(e.id),
            "source_type": (
                e.source_type.value if hasattr(e.source_type, "value") else str(e.source_type)
            ),
            "source_id": e.source_id,
            "title": e.title,
            "snippet": e.snippet,
            "path": e.path,
            "extra_metadata": e.extra_metadata or {},
        }
        evidence_list.append(ev_item)

        meta = e.extra_metadata or {}
        if e.source_id == "kamei-change-risk":
            signals["change_risk"] = meta
        elif e.source_id in ("guarding-tests", "guarding-tests-report"):
            signals["guarding_tests"] = meta
        elif e.source_id in ("blast-radius-analysis", "blast-radius-upstream"):
            signals["blast_radius"] = meta
        elif e.source_id == "co-change-signals":
            signals["co_change"] = meta
        elif e.source_id in ("concurrent-branch-overlap", "concurrent-branch-overlap-report"):
            signals["concurrent_overlaps"] = meta
        elif e.source_id in ("change-decomposition", "change-decomposition-report"):
            signals["decomposition"] = meta
        elif e.source_id in ("code-ownership", "code-ownership-report"):
            signals["ownership"] = meta
        elif e.source_id == "claim-grounding-report":
            signals["claim_groundedness"] = meta
        elif e.source_id == "evidence-triage-report":
            signals["evidence_triage"] = meta
        elif e.source_id == "synthesized-invariants":
            signals["invariants"] = meta
            if not constraints and isinstance(meta.get("invariants"), list):
                constraints.extend(meta["invariants"])
        elif e.source_id.startswith("inv-") or meta.get("governing_status"):
            inv_id = meta.get("id", e.source_id)
            if not any(c.get("id") == inv_id for c in constraints):
                constraints.append(
                    {
                        "id": inv_id,
                        "title": meta.get("title", e.title),
                        "statement": meta.get("statement", e.snippet),
                        "level": meta.get("level", "must"),
                        "category": meta.get("category", "general"),
                        "governing_status": meta.get("governing_status", "governing"),
                        "superseded_by": meta.get("superseded_by"),
                        "source_doc_title": meta.get("source_doc_title", ""),
                        "source_doc_path": meta.get("source_doc_path", e.path or ""),
                        "rationale": meta.get("rationale", ""),
                    }
                )
        elif "frequency" in meta and "co_change_count" in meta:
            signals.setdefault("co_change", {"hidden_coupling_warnings": []})
            signals["co_change"].setdefault("hidden_coupling_warnings", []).append(
                {
                    "target_file": meta.get("target_file", ""),
                    "omitted_partner": e.source_id,
                    "frequency": meta.get("frequency", 0.0),
                    "co_change_count": meta.get("co_change_count", 0),
                    "has_static_import": "Hidden Coupling" not in (e.title or ""),
                    "explanation": e.snippet,
                }
            )

    for e in inv.evidence:
        if e.path and e.path not in target_files:
            target_files.append(e.path)
        meta = e.extra_metadata or {}
        if e.source_id == "proposed-code-changes" or "code_changes" in meta:
            code_changes.extend(meta.get("code_changes", []))

    if not target_files:
        if "blast_radius" in signals and signals["blast_radius"].get("target_files"):
            target_files.extend(signals["blast_radius"]["target_files"])
        elif "ownership" in signals and signals["ownership"].get("target_files"):
            target_files.extend(signals["ownership"]["target_files"])
        elif "decomposition" in signals and signals["decomposition"].get("target_files"):
            target_files.extend(signals["decomposition"]["target_files"])
        elif "change_risk" in signals and signals["change_risk"].get("kamei_metrics", {}).get(
            "target_files"
        ):
            target_files.extend(signals["change_risk"]["kamei_metrics"]["target_files"])

    grounding_sig = signals.get("claim_groundedness", {})
    flagged_claims = grounding_sig.get("flagged_unsupported", [])
    if flagged_claims:
        unknowns.append(
            f"Semantic groundedness check flagged {len(flagged_claims)} claim(s) "
            f"({', '.join(flagged_claims[:3])}) whose cited evidence may not fully support the statement."
        )

    guarding_sig = signals.get("guarding_tests", {})
    if guarding_sig.get("untested_files"):
        unknowns.append(f"Untested targets: {', '.join(guarding_sig['untested_files'])}")
    if guarding_sig.get("ranked_tests"):
        top_t = guarding_sig["ranked_tests"][0]
        recommended_checks.append(
            f"Execute high-reach guarding test suite '{top_t.get('test_file')}' first."
        )
    if guarding_sig.get("untested_files"):
        recommended_checks.append(
            f"Author guarding test coverage for untested targets ({', '.join(guarding_sig['untested_files'][:3])})."
        )

    blast_sig = signals.get("blast_radius", {})
    if blast_sig.get("upstream_callers"):
        recommended_checks.append(
            f"Verify {len(blast_sig['upstream_callers'])} upstream caller(s) across affected components."
        )

    for c in constraints:
        if c.get("governing_status") == "governing" and c.get("level") in ("must", "must_not"):
            recommended_checks.append(
                f"Verify compliance with governing invariant: {c.get('statement', '')}"
            )

    overlap_sig = signals.get("concurrent_overlaps", {})
    if overlap_sig.get("has_direct_conflicts"):
        for ov in overlap_sig.get("overlapping_prs", [])[:2]:
            if ov.get("overlap_type") == "direct_target":
                recommended_checks.append(
                    ov.get("recommendation")
                    or f"Resolve direct file conflict with PR #{ov.get('pr_number')}."
                )

    ownership_sig = signals.get("ownership", {})
    if ownership_sig.get("recommended_reviewers"):
        top_rev = ownership_sig["recommended_reviewers"][0]
        recommended_checks.append(
            f"Request code review from domain expert {top_rev.get('author_name')} ({top_rev.get('role')})."
        )

    if not recommended_checks:
        recommended_checks = [
            "Verify all inbound callers before modifying interface signatures.",
            "Run guarding test suite covering modified symbols.",
        ]

    return {
        "summary": inv.summary or inv.query,
        "intent_summary": inv.answer or inv.query,
        "target_files": target_files,
        "target_symbols": target_symbols,
        "claims": inv.claims or [],
        "signals": signals,
        "constraints": constraints,
        "unknowns": unknowns,
        "recommended_checks": recommended_checks,
        "code_changes": code_changes,
        "evidence": evidence_list,
        "token_usage": inv.token_usage or {},
    }


@router.get(
    "/{investigation_id}/usage",
    response_model=InvestigationUsageRead,
)
async def get_investigation_usage(
    investigation_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
) -> UsageRecord:
    """Per-investigation token, cost, model-call, and latency telemetry."""
    result = await db.execute(
        select(UsageRecord)
        .where(UsageRecord.investigation_id == investigation_id)
        .order_by(UsageRecord.created_at.desc())
        .limit(1)
    )
    record = result.scalar_one_or_none()
    if record is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No usage recorded for this investigation.",
        )
    return record


@router.get(
    "/{investigation_id}/projection",
    response_model=InvestigationProjectionResponse,
)
async def get_investigation_projection(
    investigation_id: uuid.UUID,
    format: str = Query("json", description="'json' or 'markdown'"),
    token_budget: Optional[int] = Query(
        None, description="Optional token limit (e.g. 500, 1000, 2000, 4000)"
    ),
    db: AsyncSession = Depends(get_db),
) -> InvestigationProjectionResponse:
    query = (
        select(Investigation)
        .where(Investigation.id == investigation_id)
        .options(selectinload(Investigation.evidence))
    )
    result = await db.execute(query)
    inv = result.scalar_one_or_none()
    if not inv:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Investigation not found",
        )

    brief_data = _reconstruct_brief_data(inv)
    fmt = "json" if format.lower() == "json" else "markdown"
    distilled = TokenBudgetDistiller.distill_brief(
        brief_data=brief_data,
        token_budget=token_budget,
        output_format=fmt,
    )

    omissions_schema = [
        OmissionMarkerSchema(
            ref_id=o.ref_id,
            marker_type=o.marker_type,
            title=o.title,
            summary=o.summary,
        )
        for o in distilled.omissions
    ]

    return InvestigationProjectionResponse(
        investigation_id=inv.id,
        format=distilled.format,
        token_budget=distilled.token_budget,
        estimated_tokens=distilled.estimated_tokens,
        is_distilled=distilled.is_distilled,
        shed_tier=distilled.shed_tier,
        omitted_count=distilled.omitted_count,
        omissions=omissions_schema,
        content_text=distilled.content_text,
        content_json=distilled.content_json,
    )


@router.get(
    "/{investigation_id}/reference",
    response_model=ReferenceDetailResponse,
)
@router.get(
    "/{investigation_id}/references/{ref_id:path}",
    response_model=ReferenceDetailResponse,
)
async def get_investigation_reference(
    investigation_id: uuid.UUID,
    ref_id: Optional[str] = None,
    ref: Optional[str] = Query(None, alias="ref_id"),
    db: AsyncSession = Depends(get_db),
) -> ReferenceDetailResponse:
    target_ref = ref_id or ref
    if not target_ref:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="ref_id must be specified",
        )

    import urllib.parse

    decoded_ref = urllib.parse.unquote(target_ref).strip()

    # 1. First check in-memory registry (try direct, decoded, and with/without ref#)
    marker = (
        GLOBAL_OMISSION_REGISTRY.get(target_ref)
        or GLOBAL_OMISSION_REGISTRY.get(decoded_ref)
        or GLOBAL_OMISSION_REGISTRY.get(f"ref#{decoded_ref.replace('ref#', '')}")
    )
    if marker:
        return ReferenceDetailResponse(
            ref_id=marker.ref_id,
            marker_type=marker.marker_type,
            title=marker.title,
            summary=marker.summary,
            original_payload=marker.original_payload,
        )

    # 2. Fallback: inspect persisted investigation evidence
    query = (
        select(Investigation)
        .where(Investigation.id == investigation_id)
        .options(selectinload(Investigation.evidence))
    )
    result = await db.execute(query)
    inv = result.scalar_one_or_none()
    if not inv:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Investigation not found",
        )

    clean_ref = ref_id.replace("ref#", "")
    for e in inv.evidence:
        if clean_ref in str(e.id) or clean_ref == e.source_id or clean_ref in e.source_id:
            src_val = e.source_type.value if hasattr(e.source_type, "value") else str(e.source_type)
            return ReferenceDetailResponse(
                ref_id=ref_id,
                marker_type="evidence",
                title=e.title,
                summary=e.snippet[:200],
                original_payload={
                    "id": str(e.id),
                    "source_id": e.source_id,
                    "source_type": src_val,
                    "title": e.title,
                    "snippet": e.snippet,
                    "path": e.path,
                    "confidence": e.confidence,
                    "extra_metadata": e.extra_metadata or {},
                },
            )

    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail=f"Reference '{ref_id}' not found",
    )


@router.get(
    "/{investigation_id}/concurrent-overlap",
    response_model=ConcurrentOverlapReportSchema,
)
async def get_investigation_concurrent_overlap(
    investigation_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
) -> ConcurrentOverlapReportSchema:
    """Retrieve concurrent branch overlap & merge conflict report for an investigation."""
    query = (
        select(Investigation)
        .where(Investigation.id == investigation_id)
        .options(selectinload(Investigation.evidence))
    )
    result = await db.execute(query)
    inv = result.scalar_one_or_none()
    if not inv:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Investigation not found",
        )

    # 1. Check if overlap report was cached in evidence
    for e in inv.evidence:
        if e.source_id == "concurrent-branch-overlap" and e.extra_metadata:
            return ConcurrentOverlapReportSchema(**e.extra_metadata)

    # 2. Otherwise run detector live on target files
    brief_data = _reconstruct_brief_data(inv)
    target_files = brief_data.get("target_files", [])
    blast_files = brief_data.get("signals", {}).get("blast_radius", {}).get("transitive_files", [])
    detector = ConcurrentOverlapDetector()
    report = await detector.detect_overlaps(
        db=db,
        repository_id=inv.repository_id,
        target_files=target_files,
        blast_radius_files=blast_files,
    )
    return ConcurrentOverlapReportSchema(**report.to_dict())


@router.get(
    "/{investigation_id}/decomposition",
    response_model=ChangeDecompositionReportSchema,
)
async def get_investigation_decomposition(
    investigation_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
) -> ChangeDecompositionReportSchema:
    """Retrieve independent change decomposition & modular PR recommendations for an investigation."""
    query = (
        select(Investigation)
        .where(Investigation.id == investigation_id)
        .options(selectinload(Investigation.evidence))
    )
    result = await db.execute(query)
    inv = result.scalar_one_or_none()
    if not inv:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Investigation not found",
        )

    # 1. Check if decomposition report was cached in evidence
    for e in inv.evidence:
        if e.source_id == "change-decomposition" and e.extra_metadata:
            return ChangeDecompositionReportSchema(**e.extra_metadata)

    # 2. Otherwise run decomposer live on target files and dependencies
    brief_data = _reconstruct_brief_data(inv)
    target_files = brief_data.get("target_files", [])

    dep_query = select(CodeDependency).where(CodeDependency.repository_id == inv.repository_id)
    dep_res = await db.execute(dep_query)
    db_deps = dep_res.scalars().all()
    static_edges = [(d.source_path, d.target_path) for d in db_deps]

    report = ChangeDecomposer.evaluate_subgraph(
        target_files=target_files,
        dependency_edges=static_edges,
    )
    return ChangeDecompositionReportSchema(**report.to_dict())


@router.get(
    "/{investigation_id}/ownership",
    response_model=CodeOwnershipReportSchema,
)
async def get_investigation_ownership(
    investigation_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
) -> CodeOwnershipReportSchema:
    """Retrieve code ownership concentration and reviewer recommendations for an investigation."""
    query = (
        select(Investigation)
        .where(Investigation.id == investigation_id)
        .options(selectinload(Investigation.evidence))
    )
    result = await db.execute(query)
    inv = result.scalar_one_or_none()
    if not inv:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Investigation not found",
        )

    # 1. Check if ownership report was cached in evidence
    for e in inv.evidence:
        if e.source_id == "code-ownership" and e.extra_metadata:
            return CodeOwnershipReportSchema(**e.extra_metadata)

    # 2. Otherwise run analyzer live on target files and blast radius
    brief_data = _reconstruct_brief_data(inv)
    target_files = brief_data.get("target_files", [])
    blast_files = brief_data.get("signals", {}).get("blast_radius", {}).get("transitive_files", [])

    report = await CodeOwnershipAnalyzer.query_and_analyze(
        db=db,
        repository_id=inv.repository_id,
        target_files=target_files,
        blast_radius_files=blast_files,
    )
    return CodeOwnershipReportSchema(**report.to_dict())
