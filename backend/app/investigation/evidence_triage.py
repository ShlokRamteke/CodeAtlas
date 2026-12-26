"""Pre-reasoning relevance triage for investigation evidence.

Ranks gathered evidence against the proposed change intent before the reasoning
LLM prompt is assembled, optionally applying a batched System One ``noul``
relevance check. Deterministic lexical/structural ranking is always available
and selected evidence keeps original IDs so claim citations remain stable.
"""

from __future__ import annotations

import json
import re
import time
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Set

from app.investigation.intent import (
    ACTION_VERBS,
    COMMON_STOPWORDS,
    NormalizedChangeIntent,
)
from app.semantic.systemone import NoulQuestion, SystemOneQuestion

DEFAULT_EVIDENCE_BUDGET = 10
DEFAULT_SEMANTIC_CANDIDATES = 24
DETERMINISTIC_MIN_SCORE = 0.12
PROTECTED_DETERMINISTIC_SCORE = 0.6

# Aggregate evidence that is broadly useful for any pre-change investigation.
GENERAL_EVIDENCE_PRIORITY: Dict[str, float] = {
    "synthesized-invariants": 0.25,
    "kamei-change-risk": 0.20,
    "guarding-tests": 0.20,
    "blast-radius-analysis": 0.20,
    "code-ownership": 0.15,
    "concurrent-branch-overlap": 0.15,
    "change-decomposition": 0.10,
}

_TOKEN_RE = re.compile(r"[A-Za-z0-9_]+")


def _normalize_path(path: Any) -> str:
    return str(path or "").strip().lstrip("/").lower()


def _tokenize(text: Any) -> Set[str]:
    tokens: Set[str] = set()
    if not text:
        return tokens
    for raw in _TOKEN_RE.findall(str(text)):
        lowered = raw.lower()
        parts = re.split(r"_|(?<=[a-z0-9])(?=[A-Z])", raw)
        for part in [lowered, *(p.lower() for p in parts)]:
            if (
                len(part) >= 3
                and part not in COMMON_STOPWORDS
                and part not in ACTION_VERBS
                and not part.isdigit()
            ):
                tokens.add(part)
    return tokens


def _evidence_id(evidence: Dict[str, Any], fallback_index: int) -> str:
    return str(evidence.get("id") or evidence.get("source_id") or f"ev-{fallback_index}")


def fixed_slice_baseline_ids(evidence_catalog: List[Dict[str, Any]]) -> List[str]:
    """IDs the old gather-order prompt slice selected (``evidence_catalog[:10]``)."""
    return [_evidence_id(ev, idx) for idx, ev in enumerate(evidence_catalog[:10])]


def relevant_evidence_recall(selected_ids: List[str], relevant_ids: Set[str]) -> float:
    """Fraction of labeled relevant evidence IDs present in a selection."""
    if not relevant_ids:
        return 1.0
    selected = set(str(i) for i in selected_ids)
    hits = len(selected & {str(i) for i in relevant_ids})
    return round(hits / len(relevant_ids), 4)


def grounding_unsupported_claim_rate(report: Optional[Dict[str, Any]]) -> Optional[float]:
    """Unsupported semantic fact verdicts divided by checked fact claims."""
    if not report:
        return None
    checked = int(report.get("checked_count") or 0)
    if checked <= 0:
        return None
    unsupported = int(report.get("unsupported_count") or 0)
    return round(unsupported / checked, 4)


@dataclass
class RankedEvidence:
    original_index: int
    evidence_id: str
    score: float
    evidence: Dict[str, Any]


@dataclass
class EvidenceTriageResult:
    selected: List[Dict[str, Any]]
    report: Dict[str, Any]


def _score_candidate(
    evidence: Dict[str, Any],
    intent: NormalizedChangeIntent,
    intent_tokens: Set[str],
    target_files: List[str],
    target_symbols: List[str],
) -> float:
    """Deterministic lexical + structural relevance score in [0, 1]."""
    source_id = str(evidence.get("source_id") or "")
    path = _normalize_path(evidence.get("path"))
    title = str(evidence.get("title") or "")
    snippet = str(evidence.get("snippet") or "")
    metadata = evidence.get("extra_metadata") or {}
    try:
        metadata_text = json.dumps(metadata, default=str)[:4000]
    except Exception:
        metadata_text = str(metadata)[:4000]
    combined_text = f"{source_id} {path} {title} {snippet} {metadata_text}"
    lowered_text = combined_text.lower()

    source_path = _normalize_path(source_id.split("#", 1)[0])
    path_match = 0.0
    for target_file in target_files:
        normalized_target = _normalize_path(target_file)
        if not normalized_target:
            continue
        if (
            path == normalized_target
            or source_path == normalized_target
            or path.endswith(f"/{normalized_target}")
            or normalized_target.endswith(f"/{path}" if path else "###")
        ):
            path_match = 1.0
            break
    if path_match == 0.0 and source_id:
        for target_file in target_files:
            normalized_target = _normalize_path(target_file)
            if normalized_target and (
                normalized_target in source_id.lower()
                or (source_path and source_path in normalized_target)
            ):
                path_match = 0.8
                break

    file_link = 0.0
    if any(_normalize_path(tf) and _normalize_path(tf) in lowered_text for tf in target_files):
        file_link = 1.0

    symbol_match = 0.0
    for symbol in target_symbols:
        normalized_symbol = str(symbol).strip().lower()
        if normalized_symbol and normalized_symbol in lowered_text:
            symbol_match = 1.0
            break

    evidence_tokens = _tokenize(combined_text)
    lexical = (
        len(intent_tokens & evidence_tokens) / max(len(intent_tokens), 1) if intent_tokens else 0.0
    )
    lexical = min(1.0, lexical)
    prior = GENERAL_EVIDENCE_PRIORITY.get(source_id, 0.0)
    confidence = float(evidence.get("confidence") or 0.0)
    confidence = max(0.0, min(1.0, confidence))

    score = (
        0.35 * lexical
        + 0.25 * path_match
        + 0.15 * file_link
        + 0.10 * symbol_match
        + 0.10 * prior
        + 0.05 * confidence
    )
    return round(min(1.0, score), 6)


def _question_instructions(evidence: Dict[str, Any], evidence_id: str) -> str:
    source_type = str(evidence.get("source_type") or "unknown")
    source = str(evidence.get("source_id") or evidence.get("path") or "unknown")
    title = str(evidence.get("title") or "").strip()
    snippet = " ".join(str(evidence.get("snippet") or "").split())[:320]
    return (
        f"Evidence [{evidence_id}] type={source_type} source={source} title={title}. "
        f"Snippet: {snippet}. Is this evidence relevant to investigating the proposed change?"
    )


async def triage_evidence(
    intent: NormalizedChangeIntent,
    evidence_catalog: List[Dict[str, Any]],
    *,
    system_one: Optional[Any] = None,
    max_items: int = DEFAULT_EVIDENCE_BUDGET,
    max_semantic_candidates: int = DEFAULT_SEMANTIC_CANDIDATES,
) -> EvidenceTriageResult:
    """Rank and optionally filter evidence before the reasoning prompt is built."""
    started = time.perf_counter()
    catalog = list(evidence_catalog or [])
    baseline_ids = fixed_slice_baseline_ids(catalog)
    if not catalog or max_items <= 0:
        elapsed_ms = int((time.perf_counter() - started) * 1000)
        return EvidenceTriageResult(
            selected=[],
            report={
                "method": "deterministic",
                "candidate_count": len(catalog),
                "selected_count": 0,
                "selected_ids": [],
                "baseline_ids": baseline_ids,
                "selected": [],
                "latency_ms": elapsed_ms,
                "prompt_tokens": 0,
                "completion_tokens": 0,
                "degradation_reason": "no_evidence_candidates" if not catalog else None,
                "unsupported_claim_rate": None,
            },
        )

    intent_tokens: Set[str] = set()
    intent_tokens.update(_tokenize(intent.raw_query))
    for tf in intent.target_files:
        intent_tokens.update(_tokenize(tf))
    for ts in intent.target_symbols:
        intent_tokens.update(_tokenize(ts))
    for component in intent.target_components:
        intent_tokens.update(_tokenize(component))

    ranked: List[RankedEvidence] = []
    for idx, evidence in enumerate(catalog):
        score = _score_candidate(
            evidence,
            intent,
            intent_tokens,
            intent.target_files,
            intent.target_symbols,
        )
        ranked.append(
            RankedEvidence(
                original_index=idx,
                evidence_id=_evidence_id(evidence, idx + 1),
                score=score,
                evidence=evidence,
            )
        )
    ranked.sort(key=lambda item: (-item.score, item.evidence_id, item.original_index))

    method = "deterministic"
    degradation_reason: Optional[str] = None
    semantic_verdicts: Dict[int, str] = {}
    prompt_tokens = 0
    completion_tokens = 0

    if system_one is not None:
        unavailable_fn = getattr(system_one, "_unavailable_reason", None)
        unavailable = unavailable_fn() if callable(unavailable_fn) else None
        if unavailable:
            degradation_reason = str(unavailable)
        else:
            pool = ranked[:max_semantic_candidates]
            questions: Dict[str, SystemOneQuestion] = {}
            fallbacks: Dict[str, Any] = {}
            for pos, item in enumerate(pool):
                q_id = f"ev_{pos}"
                questions[q_id] = NoulQuestion(
                    instructions=_question_instructions(item.evidence, item.evidence_id)
                )
                fallbacks[q_id] = item.score >= DETERMINISTIC_MIN_SCORE

            state_payload = {
                "proposed_change": intent.raw_query,
                "intent_summary": intent.intent_summary,
                "target_files": list(intent.target_files),
                "target_symbols": list(intent.target_symbols),
                "action_verbs": list(intent.action_verbs),
            }
            try:
                results = await system_one.evaluate_batch(
                    state=state_payload,
                    questions=questions,
                    fallbacks=fallbacks,
                )
                usage = getattr(system_one, "last_usage", {}) or {}
                prompt_tokens = int(usage.get("prompt_tokens") or 0)
                completion_tokens = int(usage.get("completion_tokens") or 0)
            except Exception as exc:  # noqa: BLE001 - triage must never fail reasoning
                results = {}
                degradation_reason = f"triage_error:{type(exc).__name__}"

            accepted_verdicts = 0
            strong_deterministic = {
                item.original_index
                for item in ranked[:3]
                if item.score >= PROTECTED_DETERMINISTIC_SCORE
            }
            for pos, item in enumerate(pool):
                res = results.get(f"ev_{pos}") if results else None
                if res is not None and getattr(res, "accepted", False):
                    accepted_verdicts += 1
                    verdict = "keep" if res.value else "drop"
                    if verdict == "drop" and item.original_index in strong_deterministic:
                        verdict = "keep"  # strong deterministic match stays authoritative
                    semantic_verdicts[item.original_index] = verdict
                else:
                    if degradation_reason is None and res is not None:
                        reason = getattr(res, "fallback_reason", None)
                        if reason:
                            degradation_reason = str(reason)

            if accepted_verdicts > 0:
                kept = [
                    item for item in ranked if semantic_verdicts.get(item.original_index) != "drop"
                ]
                if kept:
                    method = "system_one"
                    kept.sort(
                        key=lambda item: (
                            0 if semantic_verdicts.get(item.original_index) == "keep" else 1,
                            -item.score,
                            item.evidence_id,
                            item.original_index,
                        )
                    )
                    ranked = kept
                else:
                    degradation_reason = degradation_reason or "all_semantic_verdicts_rejected"
                    method = "deterministic"
            else:
                degradation_reason = degradation_reason or "no_accepted_semantic_verdicts"
                method = "deterministic"

    selected_items = ranked[:max_items]
    selected = [item.evidence for item in selected_items]
    elapsed_ms = int((time.perf_counter() - started) * 1000)
    report = {
        "method": method,
        "candidate_count": len(catalog),
        "selected_count": len(selected),
        "selected_ids": [item.evidence_id for item in selected_items],
        "baseline_ids": baseline_ids,
        "selected": [
            {
                "id": item.evidence_id,
                "score": item.score,
                "semantic": semantic_verdicts.get(item.original_index, "not_checked"),
            }
            for item in selected_items
        ],
        "latency_ms": elapsed_ms,
        "prompt_tokens": prompt_tokens,
        "completion_tokens": completion_tokens,
        "degradation_reason": degradation_reason,
        "unsupported_claim_rate": None,
    }
    return EvidenceTriageResult(selected=selected, report=report)
