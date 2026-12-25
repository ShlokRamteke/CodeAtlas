"""Layered claim-grounding verification.

Deterministic citation-ID validation runs first in ``LLMProvider.verify_claims``.
This module adds optional semantic entailment gating on top of it:

1. Fast System One decision-model judge (Kev / Clef) via one batched call.
2. Bounded single-call LLM fallback through the configured OpenAI-compatible
   provider for claims the fast judge could not resolve.

Every claim ends with ``support_status`` in ``supported | unsupported | not_checked``.
When no semantic verdict is accepted the report's mode is ``citation_only``;
failures are reported honestly and never fail an investigation.
"""

from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Set

from app.investigation.state import ClaimClassification, InvestigationClaim
from app.semantic.client import SystemOneClient
from app.semantic.systemone import NoulQuestion, SystemOneQuestion

SUPPORT_SUPPORTED = "supported"
SUPPORT_UNSUPPORTED = "unsupported"
SUPPORT_NOT_CHECKED = "not_checked"

MODE_SEMANTIC = "semantic"
MODE_CITATION_ONLY = "citation_only"

MAX_REASON_CHARS = 240
CITED_SNIPPET_CHARS = 1200


def _truncate_reason(reason: Optional[str]) -> Optional[str]:
    if not reason:
        return None
    text = " ".join(str(reason).split())
    if len(text) <= MAX_REASON_CHARS:
        return text
    return text[: MAX_REASON_CHARS - 1].rstrip() + "…"


@dataclass
class GroundingOutcome:
    """Result of semantic grounding verification, ready for persistence and usage accounting."""

    report: Dict[str, Any]
    llm_call_made: bool = False
    llm_prompt_tokens: int = 0
    llm_completion_tokens: int = 0
    system_one_prompt_tokens: int = 0
    system_one_completion_tokens: int = 0
    system_one_latency_ms: int = 0
    llm_latency_ms: int = 0


def _append_support_reason(claim: InvestigationClaim, extra: Optional[str]) -> None:
    extra_text = _truncate_reason(extra)
    if not extra_text:
        return
    if not claim.support_reason:
        claim.support_reason = extra_text
    elif extra_text not in claim.support_reason:
        claim.support_reason = _truncate_reason(f"{claim.support_reason}; {extra_text}")


def _apply_verdict(
    claim: InvestigationClaim,
    *,
    supported: bool,
    confidence: float,
    reason: Optional[str],
    source: str,
) -> None:
    if supported:
        claim.support_status = SUPPORT_SUPPORTED
        claim.support_reason = _truncate_reason(reason) or "Cited evidence supports the claim."
        return

    claim.support_status = SUPPORT_UNSUPPORTED
    claim.support_reason = _truncate_reason(reason) or "Cited evidence does not support the claim."
    if claim.classification == ClaimClassification.FACT:
        claim.classification = ClaimClassification.INFERENCE
    claim.confidence = min(claim.confidence, round(max(0.2, 1.0 - confidence), 3))


async def verify_claim_grounding(
    claims: List[InvestigationClaim],
    evidence_catalog: List[Dict[str, Any]],
    *,
    system_one: SystemOneClient,
    llm: Any,
    allow_llm_fallback: bool = True,
    confidence_threshold: float = 0.85,
) -> GroundingOutcome:
    """Run fast judge then optional LLM fallback and return an honest grounding report.

    Mutates claim support fields/classification/confidence in place. Never raises for
    judge/provider failures; those degrade to ``citation_only`` or ``not_checked``.
    """
    for claim in claims:
        claim.support_status = SUPPORT_NOT_CHECKED
        if not claim.evidence_ids:
            claim.support_reason = "No cited evidence to verify."
        elif claim.classification != ClaimClassification.FACT:
            claim_type = (
                claim.classification.value
                if hasattr(claim.classification, "value")
                else str(claim.classification)
            )
            claim.support_reason = (
                f"Not semantically scored ({claim_type} claim; semantic check applies to facts)."
            )
        else:
            claim.support_reason = None

    cited_claims = [
        c for c in claims if c.evidence_ids and c.classification == ClaimClassification.FACT
    ]
    degradation_reasons: List[str] = []

    system_one_attempt: Optional[Dict[str, Any]] = None
    system_one_prompt_tokens = 0
    system_one_completion_tokens = 0
    system_one_latency_ms = 0
    system_one_verdicts = 0

    # Stage 1: fast System One judge (local Kev / NLI / Clef configured by env).
    if cited_claims:
        unavailable = system_one._unavailable_reason()
        if unavailable is not None:
            degradation_reasons.append(unavailable)
        else:
            evidence_lookup = {str(e.get("id") or e.get("source_id")): e for e in evidence_catalog}
            questions: Dict[str, SystemOneQuestion] = {}
            fallbacks: Dict[str, bool] = {}
            claim_by_qid: Dict[str, InvestigationClaim] = {}
            cited_ids_used: Set[str] = set()
            first_fallback_reason: Optional[str] = None

            for idx, claim in enumerate(claims):
                if not claim.evidence_ids or claim.classification != ClaimClassification.FACT:
                    continue
                q_id = f"claim_{idx}"
                questions[q_id] = NoulQuestion(
                    instructions=(
                        f"Does the cited evidence ({', '.join(claim.evidence_ids)}) "
                        f"support this claim: {claim.statement}"
                    )
                )
                fallbacks[q_id] = True
                claim_by_qid[q_id] = claim
                cited_ids_used.update(str(eid) for eid in claim.evidence_ids)

            cited_evidence_state: Dict[str, Dict[str, Any]] = {}
            for eid in sorted(cited_ids_used):
                ev = evidence_lookup.get(eid)
                if ev is not None:
                    cited_evidence_state[eid] = {
                        "source": ev.get("source_id"),
                        "title": ev.get("title"),
                        "snippet": str(ev.get("content") or ev.get("snippet") or "")[
                            :CITED_SNIPPET_CHARS
                        ],
                    }

            started = time.perf_counter()
            try:
                entailment = await system_one.evaluate_batch(
                    state={"cited_evidence": cited_evidence_state},
                    questions=questions,
                    fallbacks=fallbacks,
                )
            except Exception as exc:  # noqa: BLE001 - defense in depth; client already falls back
                entailment = {}
                first_fallback_reason = f"judge_error:{type(exc).__name__}"
                degradation_reasons.append(first_fallback_reason)
            elapsed_ms = int((time.perf_counter() - started) * 1000)

            usage = getattr(system_one, "last_usage", {}) or {}
            system_one_prompt_tokens = int(usage.get("prompt_tokens") or 0)
            system_one_completion_tokens = int(usage.get("completion_tokens") or 0)
            system_one_latency_ms = max(elapsed_ms, int(usage.get("latency_ms") or 0))

            for q_id, claim in claim_by_qid.items():
                res = entailment.get(q_id)
                if res is not None and res.accepted and isinstance(res.value, bool):
                    _apply_verdict(
                        claim,
                        supported=res.value,
                        confidence=float(res.confidence),
                        reason=(
                            "System One judge confirmed the cited evidence supports the claim."
                            if res.value
                            else "System One judge found the cited evidence does not support the claim."
                        ),
                        source="system_one",
                    )
                    system_one_verdicts += 1
                else:
                    reason = (
                        getattr(res, "fallback_reason", None)
                        if res is not None
                        else "question_id_not_in_response"
                    )
                    if reason and first_fallback_reason is None:
                        first_fallback_reason = str(reason)
                    if claim.support_reason is None and reason:
                        claim.support_reason = _truncate_reason(str(reason))

            system_one_attempt = {
                "stage": "system_one",
                "provider": getattr(system_one, "provider", "unknown"),
                "model": getattr(system_one, "model", "unknown"),
                "latency_ms": system_one_latency_ms,
                "prompt_tokens": system_one_prompt_tokens,
                "completion_tokens": system_one_completion_tokens,
                "submitted_count": len(questions),
                "checked_count": system_one_verdicts,
                "degraded_reason": (
                    first_fallback_reason if system_one_verdicts < len(questions) else None
                ),
            }
            if first_fallback_reason:
                degradation_reasons.append(first_fallback_reason)

    # Stage 2: one bounded LLM judge fallback for claims still unresolved.
    unresolved = [c for c in cited_claims if c.support_status == SUPPORT_NOT_CHECKED]
    llm_attempt: Optional[Dict[str, Any]] = None
    llm_call_made = False
    llm_prompt_tokens = 0
    llm_completion_tokens = 0
    llm_latency_ms = 0
    llm_verdicts = 0

    if unresolved:
        if not allow_llm_fallback:
            degradation_reasons.append("llm_judge_skipped_model_budget_exhausted")
        elif not hasattr(llm, "judge_claims"):
            degradation_reasons.append("llm_judge_provider_unsupported")
        else:
            try:
                judgments, info = await llm.judge_claims(unresolved, evidence_catalog)
            except Exception as exc:  # noqa: BLE001 - never fail investigation
                judgments, info = (
                    {},
                    {
                        "call_made": True,
                        "prompt_tokens": 0,
                        "completion_tokens": 0,
                        "latency_ms": 0,
                        "fallback_reason": f"llm_judge_failed:{type(exc).__name__}",
                    },
                )
            info = info or {}
            llm_call_made = bool(info.get("call_made"))
            llm_prompt_tokens = int(info.get("prompt_tokens") or 0)
            llm_completion_tokens = int(info.get("completion_tokens") or 0)
            llm_latency_ms = int(info.get("latency_ms") or 0)
            provider_name = getattr(llm, "provider_name", None) or type(llm).__name__.lower()
            model_name = getattr(llm, "model", None) or "unknown"
            fallback_reason = info.get("fallback_reason")
            if fallback_reason:
                degradation_reasons.append(str(fallback_reason))

            fallback_notes: List[str] = []
            for claim in unresolved:
                judgment = judgments.get(claim.id) if isinstance(judgments, dict) else None
                if not judgment:
                    note = "LLM fallback returned no verdict"
                    if fallback_reason:
                        note += f" ({fallback_reason})"
                    _append_support_reason(claim, note)
                    fallback_notes.append(note)
                    continue
                supported = judgment.get("supported")
                confidence = float(judgment.get("confidence") or 0.0)
                reason = judgment.get("reason")
                if not isinstance(supported, bool) or confidence < confidence_threshold:
                    detail = f"LLM fallback confidence {confidence:.2f} below threshold {confidence_threshold:.2f}"
                    if reason:
                        detail += f": {reason}"
                    _append_support_reason(claim, detail)
                    fallback_notes.append(detail)
                    continue
                _apply_verdict(
                    claim,
                    supported=supported,
                    confidence=confidence,
                    reason=reason,
                    source="llm_fallback",
                )
                llm_verdicts += 1

            if llm_call_made:
                attempt_notes: List[str] = []
                if llm_verdicts < len(unresolved):
                    attempt_notes = list(fallback_notes)
                    if fallback_reason and str(fallback_reason) not in attempt_notes:
                        attempt_notes.insert(0, str(fallback_reason))
                llm_attempt = {
                    "stage": "llm_fallback",
                    "provider": provider_name,
                    "model": model_name,
                    "latency_ms": llm_latency_ms,
                    "prompt_tokens": llm_prompt_tokens,
                    "completion_tokens": llm_completion_tokens,
                    "submitted_count": len(unresolved),
                    "checked_count": llm_verdicts,
                    "degraded_reason": (
                        _truncate_reason("; ".join(dict.fromkeys(attempt_notes)))
                        if attempt_notes
                        else None
                    ),
                }

    # Finalize unresolved reasons and build the persisted report.
    for claim in cited_claims:
        if claim.support_status == SUPPORT_NOT_CHECKED and claim.support_reason is None:
            claim.support_reason = _truncate_reason(
                "; ".join(dict.fromkeys(degradation_reasons)) or "Semantic judge unavailable."
            )

    supported = [c for c in claims if c.support_status == SUPPORT_SUPPORTED]
    unsupported = [c for c in claims if c.support_status == SUPPORT_UNSUPPORTED]
    not_checked = [c for c in claims if c.support_status == SUPPORT_NOT_CHECKED]
    flagged_unsupported = [c.id for c in unsupported]
    checked_count = len(supported) + len(unsupported)
    mode = MODE_SEMANTIC if checked_count > 0 else MODE_CITATION_ONLY

    judges = [attempt for attempt in (system_one_attempt, llm_attempt) if attempt is not None]
    verdict_judges = [attempt for attempt in judges if attempt.get("checked_count", 0) > 0]
    primary = verdict_judges[0] if verdict_judges else None

    not_checked_cited = [c for c in cited_claims if c.support_status == SUPPORT_NOT_CHECKED]
    degradation_reason: Optional[str] = None
    if not_checked_cited:
        reasons: List[str] = []
        for reason in degradation_reasons + [
            c.support_reason
            for c in not_checked_cited
            if c.support_reason and c.support_reason != "No cited evidence to verify."
        ]:
            text = _truncate_reason(reason)
            if text and text not in reasons:
                reasons.append(text)
        degradation_reason = (
            f"{len(not_checked_cited)} cited claim(s) not semantically verified"
            + (f": {'; '.join(reasons[:3])}" if reasons else "")
        )
        degradation_reason = _truncate_reason(degradation_reason)

    report: Dict[str, Any] = {
        "mode": mode,
        "provider": primary["provider"] if primary else "none",
        "model": primary["model"] if primary else "none",
        "checked_count": checked_count,
        "supported_count": len(supported),
        "unsupported_count": len(unsupported),
        "not_checked_count": len(not_checked),
        "flagged_unsupported": flagged_unsupported,
        "judges": judges,
        "latency_ms": system_one_latency_ms + llm_latency_ms,
        "prompt_tokens": system_one_prompt_tokens + llm_prompt_tokens,
        "completion_tokens": system_one_completion_tokens + llm_completion_tokens,
        "degradation_reason": degradation_reason,
        "claims": {
            c.id: {
                "support_status": c.support_status,
                "support_reason": c.support_reason,
            }
            for c in claims
        },
    }

    return GroundingOutcome(
        report=report,
        llm_call_made=llm_call_made,
        llm_prompt_tokens=llm_prompt_tokens,
        llm_completion_tokens=llm_completion_tokens,
        system_one_prompt_tokens=system_one_prompt_tokens,
        system_one_completion_tokens=system_one_completion_tokens,
        system_one_latency_ms=system_one_latency_ms,
        llm_latency_ms=llm_latency_ms,
    )
