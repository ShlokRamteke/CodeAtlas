from __future__ import annotations

import logging
import re
import time
import uuid
from collections import defaultdict
from datetime import datetime
from typing import Any, Dict, List, Optional, Set

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.history.change_risk import (
    FileChangeStat,
    HistoricalCommitInfo,
    assess_change_risk,
    compute_defect_pressure,
    is_fix_commit,
    mine_defect_pressure_from_db,
    parse_unified_diff,
)
from app.history.co_change import (
    detect_hidden_coupling,
    mine_co_change_partners,
)
from app.history.guarding_tests import (
    analyze_guarding_tests,
    build_test_coverage_mapping,
)
from app.investigation.blast_radius import BlastRadiusAnalyzer
from app.investigation.concurrent_overlap import ConcurrentOverlapDetector
from app.investigation.decomposition import ChangeDecomposer
from app.investigation.evidence_triage import (
    grounding_unsupported_claim_rate,
    triage_evidence,
)
from app.investigation.grounding import verify_claim_grounding
from app.investigation.intent import (
    ACTION_VERBS,
    COMMON_STOPWORDS,
    IntentNormalizer,
)
from app.investigation.invariants import (
    InvariantSynthesizer,
)
from app.investigation.llm import LLMProvider, MockLLMProvider, get_default_llm_provider
from app.investigation.ownership import CodeOwnershipAnalyzer
from app.investigation.state import (
    ClaimClassification,
    InvestigationClaim,
    InvestigationPlan,
    InvestigationState,
    InvestigationStep,
    PreChangeBrief,
)
from app.models.commit import Commit
from app.models.commit_file_change import CommitFileChange
from app.models.dependency import CodeDependency
from app.models.evidence import Evidence, EvidenceSourceType
from app.models.investigation import Investigation, InvestigationStatus
from app.models.source_file import SourceFile
from app.models.symbol import Symbol
from app.semantic.client import SystemOneClient

logger = logging.getLogger(__name__)


def _brief_summary(
    query: str,
    claims: List[InvestigationClaim],
    evidence: List[Dict[str, Any]],
) -> str:
    """Build an honest summary from verified citation/support state, never a template claim."""
    valid_ids = {str(e.get("id") or e.get("source_id")) for e in evidence}
    cited = 0
    supported = 0
    for claim in claims:
        if any(str(eid) in valid_ids for eid in claim.evidence_ids):
            cited += 1
            if claim.support_status == "supported":
                supported += 1
    unverified = len(claims) - supported
    parts = [f"{cited} cited"]
    if supported:
        parts.append(f"{supported} supported")
    parts.append(f"{unverified} unverified")
    item_label = "item" if len(evidence) == 1 else "items"
    return (
        f"Investigation of '{query}' completed with {len(claims)} claims "
        f"({', '.join(parts)}) across {len(evidence)} evidence {item_label}."
    )


class InvestigationEngine:
    """Bounded, stateful Pre-Change Investigation Engine.

    Enforces strict 1-3 model call limits per investigation.
    Runs deterministic gathering and risk calculations prior to LLM reasoning.
    """

    def __init__(
        self,
        llm_provider: Optional[LLMProvider] = None,
        system_one: Optional[SystemOneClient] = None,
    ):
        self.llm = llm_provider or get_default_llm_provider()
        if system_one is not None:
            self.system_one = system_one
        elif isinstance(self.llm, MockLLMProvider):
            self.system_one = SystemOneClient(enabled=False)
        else:
            self.system_one = SystemOneClient()

    async def initialize_state(
        self,
        investigation_id: uuid.UUID,
        repository_id: uuid.UUID,
        query: str,
        target_path: Optional[str] = None,
        target_symbol: Optional[str] = None,
        diff: Optional[str] = None,
        known_files: Optional[List[str]] = None,
        known_symbols: Optional[List[str]] = None,
    ) -> InvestigationState:
        """Step 1: Intake & Normalization."""
        intent = IntentNormalizer.normalize(
            raw_query=query,
            target_path=target_path,
            target_symbol=target_symbol,
            known_files=known_files,
            known_symbols=known_symbols,
        )

        if diff:
            parsed = parse_unified_diff(diff)
            for ps in parsed:
                if ps.path not in intent.target_files:
                    intent.target_files.append(ps.path)

        return InvestigationState(
            investigation_id=investigation_id,
            repository_id=repository_id,
            query=query,
            diff=diff,
            step=InvestigationStep.INTAKE,
            intent=intent,
        )

    async def plan(
        self,
        state: InvestigationState,
        known_files: Optional[List[str]] = None,
    ) -> InvestigationPlan:
        """Step 2: Investigation Planning.

        Uses LLM only if intent is ambiguous and model calls remain within budget.
        """
        state.step = InvestigationStep.PLAN

        # Ambiguous if flagged ambiguous or if no target files could be deterministically extracted
        is_ambiguous = bool(
            state.intent and (state.intent.is_ambiguous or not state.intent.target_files)
        )

        if is_ambiguous and state.can_call_model:
            try:
                if known_files:
                    keywords = [
                        tok
                        for tok in re.findall(r"\b[a-zA-Z0-9_-]{3,}\b", state.query.lower())
                        if tok not in COMMON_STOPWORDS and tok not in ACTION_VERBS
                    ]
                    domain_hints = [
                        "service",
                        "model",
                        "rag",
                        "llm",
                        "ai",
                        "config",
                        "api",
                        "controller",
                        "client",
                        "auth",
                        "payment",
                        "db",
                        "worker",
                    ]

                    def file_priority(f: str) -> tuple[int, str]:
                        f_lower = f.lower()
                        has_kw = any(kw in f_lower for kw in keywords)
                        has_hint = any(h in f_lower for h in domain_hints)
                        if has_kw:
                            return (0, f)
                        if has_hint:
                            return (1, f)
                        return (2, f)

                    sorted_files = sorted(known_files, key=file_priority)
                    preview = f"Query: {state.query}\nRepository files:\n" + "\n".join(
                        sorted_files[:120]
                    )
                else:
                    preview = f"Query: {state.query}"

                plan, tokens = await self.llm.plan_investigation(
                    intent=state.intent,
                    context_preview=preview,
                )
                state.record_model_call(
                    prompt_tokens=tokens.get("prompt_tokens", 0),
                    completion_tokens=tokens.get("completion_tokens", 0),
                )

                # Propagate identified targets to intent so downstream stages (gather, ownership, changes) use them
                if plan.target_files and state.intent:
                    for tf in plan.target_files:
                        if known_files:
                            if tf in known_files and tf not in state.intent.target_files:
                                state.intent.target_files.append(tf)
                        elif tf not in state.intent.target_files:
                            state.intent.target_files.append(tf)
                    if not state.intent.target_files:
                        for tf in plan.target_files[:5]:
                            if tf not in state.intent.target_files:
                                state.intent.target_files.append(tf)

                if plan.target_symbols and state.intent:
                    for ts in plan.target_symbols:
                        if ts not in state.intent.target_symbols:
                            state.intent.target_symbols.append(ts)

                state.plan = plan
                return plan
            except Exception as e:
                logger.warning(f"Planner LLM call failed, falling back to deterministic: {e}")

        # Deterministic plan
        target_files = state.intent.target_files if state.intent else []
        target_symbols = state.intent.target_symbols if state.intent else []
        plan = InvestigationPlan(
            steps=["target_analysis", "historical_context", "risk_signals", "synthesis"],
            target_files=target_files,
            target_symbols=target_symbols,
            gather_tasks=["ast_context", "git_commits", "engineering_docs", "risk_metrics"],
            reasoning_focus=state.intent.intent_summary if state.intent else state.query,
        )
        state.plan = plan
        return plan

    async def gather(
        self,
        state: InvestigationState,
        db: AsyncSession,
        file_commits: Optional[List[Dict[str, Any]]] = None,
        code_snippets: Optional[List[Dict[str, Any]]] = None,
        engineering_docs: Optional[List[Dict[str, Any]]] = None,
    ) -> Dict[str, Any]:
        """Step 3: Deterministic Evidence & Risk Metric Gathering."""
        state.step = InvestigationStep.GATHER
        evidence_items: List[Dict[str, Any]] = []
        signals: Dict[str, Any] = {}

        target_files = (
            state.intent.target_files
            if (state.intent and state.intent.target_files)
            else (state.plan.target_files if state.plan else [])
        )
        target_symbols = (
            state.intent.target_symbols
            if (state.intent and state.intent.target_symbols)
            else (state.plan.target_symbols if state.plan else [])
        )

        # 1. Gather code evidence
        if code_snippets:
            for snippet in code_snippets:
                ev = {
                    "id": f"ev-code-{len(evidence_items) + 1}",
                    "source_type": EvidenceSourceType.CODE,
                    "source_id": snippet.get("path", "unknown"),
                    "title": f"Code: {snippet.get('path')}",
                    "snippet": snippet.get("code", "")[:400],
                    "path": snippet.get("path"),
                    "line_start": snippet.get("line_start"),
                    "line_end": snippet.get("line_end"),
                    "confidence": 1.0,
                }
                evidence_items.append(ev)
        elif target_files:
            # Query AST symbols for target files to provide real function/class/method context
            sym_stmt = (
                select(Symbol, SourceFile.path)
                .join(SourceFile, Symbol.file_id == SourceFile.id)
                .where(
                    SourceFile.repository_id == state.repository_id,
                    SourceFile.path.in_(target_files),
                )
                .order_by(SourceFile.path, Symbol.line_start)
            )
            sym_res = await db.execute(sym_stmt)
            ast_symbols = sym_res.all()

            symbols_by_file: Dict[str, List[Any]] = defaultdict(list)
            for sym, fpath in ast_symbols:
                symbols_by_file[fpath].append(sym)

            for tf in target_files:
                file_syms = symbols_by_file.get(tf, [])
                if file_syms:
                    sym_summaries = [
                        f"{s.kind.value if hasattr(s.kind, 'value') else s.kind} {s.name}"
                        + (f": {s.signature}" if s.signature else "")
                        for s in file_syms[:8]
                    ]
                    snippet_text = f"Defined AST Symbols in {tf}:\n" + "\n".join(
                        f"- {ss}" for ss in sym_summaries
                    )
                    ev = {
                        "id": f"ev-code-{len(evidence_items) + 1}",
                        "source_type": EvidenceSourceType.CODE,
                        "source_id": tf,
                        "title": f"Target File AST: {tf} ({len(file_syms)} symbols)",
                        "snippet": snippet_text[:500],
                        "path": tf,
                        "confidence": 1.0,
                        "extra_metadata": {
                            "symbols": [
                                {
                                    "name": s.name,
                                    "kind": (
                                        s.kind.value if hasattr(s.kind, "value") else str(s.kind)
                                    ),
                                    "line_start": s.line_start,
                                    "line_end": s.line_end,
                                    "signature": s.signature,
                                }
                                for s in file_syms[:10]
                            ]
                        },
                    }
                    evidence_items.append(ev)

                    # Add detailed evidence for matching target_symbols or first few symbols
                    for s in file_syms:
                        if (
                            not target_symbols
                            or s.name in target_symbols
                            or any(ts.lower() in s.name.lower() for ts in target_symbols)
                        ):
                            ev_sym = {
                                "id": f"ev-code-{len(evidence_items) + 1}",
                                "source_type": EvidenceSourceType.CODE,
                                "source_id": f"{tf}#{s.name}",
                                "title": f"Symbol: {s.name} ({s.kind.value if hasattr(s.kind, 'value') else s.kind})",
                                "snippet": s.signature
                                or f"{s.name} lines {s.line_start}-{s.line_end}",
                                "path": tf,
                                "line_start": s.line_start,
                                "line_end": s.line_end,
                                "confidence": 1.0,
                                "extra_metadata": {
                                    "symbol_name": s.name,
                                    "kind": (
                                        s.kind.value if hasattr(s.kind, "value") else str(s.kind)
                                    ),
                                    "signature": s.signature,
                                    "docstring": s.docstring,
                                },
                            }
                            evidence_items.append(ev_sym)
                            if len(evidence_items) >= 15:
                                break
                else:
                    ev = {
                        "id": f"ev-code-{len(evidence_items) + 1}",
                        "source_type": EvidenceSourceType.CODE,
                        "source_id": tf,
                        "title": f"Target File: {tf}",
                        "snippet": f"Target file identified for change: {tf}",
                        "path": tf,
                        "confidence": 1.0,
                    }
                    evidence_items.append(ev)

        # 2. Gather commit history evidence
        if file_commits:
            for commit in file_commits[:5]:
                ev = {
                    "id": f"ev-commit-{len(evidence_items) + 1}",
                    "source_type": EvidenceSourceType.COMMIT,
                    "source_id": commit.get("hash", "unknown"),
                    "title": f"Commit: {commit.get('hash', '')[:7]} - {commit.get('message', '')[:60]}",
                    "snippet": commit.get("message", ""),
                    "confidence": 0.95,
                    "extra_metadata": {"author": commit.get("author")},
                }
                evidence_items.append(ev)

        # 3. Intent Archaeology & Invariant Synthesis (ADRs, RFC 2119 invariants, PR rationale, origin commits)
        synthesized_invariants = await InvariantSynthesizer.synthesize_invariants(
            repository_id=state.repository_id,
            target_files=target_files,
            target_symbols=target_symbols,
            db=db,
            engineering_docs=engineering_docs,
            file_commits=file_commits,
        )
        signals["invariants"] = {
            "invariants": [inv.to_dict() for inv in synthesized_invariants],
            "total_count": len(synthesized_invariants),
            "governing_count": sum(
                1 for inv in synthesized_invariants if inv.governing_status == "governing"
            ),
            "superseded_count": sum(
                1 for inv in synthesized_invariants if inv.governing_status == "superseded"
            ),
        }

        if synthesized_invariants:
            gov_invs = [
                inv for inv in synthesized_invariants if inv.governing_status == "governing"
            ]
            sup_invs = [
                inv for inv in synthesized_invariants if inv.governing_status == "superseded"
            ]
            ev_inv = {
                "id": f"ev-inv-{len(evidence_items) + 1}",
                "source_type": EvidenceSourceType.DOC,
                "source_id": "synthesized-invariants",
                "title": f"Intent Archaeology: {len(synthesized_invariants)} Invariants ({len(gov_invs)} governing, {len(sup_invs)} superseded)",
                "snippet": (
                    f"Governing: {', '.join(i.title for i in gov_invs[:3]) if gov_invs else 'None'}. "
                    f"Superseded: {', '.join(i.title for i in sup_invs[:2]) if sup_invs else 'None'}."
                ),
                "confidence": 1.0,
                "extra_metadata": signals["invariants"],
            }
            evidence_items.append(ev_inv)

            for inv in synthesized_invariants[:4]:
                ev_single = {
                    "id": f"ev-inv-{inv.id}",
                    "source_type": EvidenceSourceType.DOC,
                    "source_id": inv.source_doc_path or inv.id,
                    "title": f"[{inv.governing_status.upper()}] {inv.title}",
                    "snippet": f"{inv.statement} | Rationale: {inv.rationale}",
                    "path": inv.source_doc_path,
                    "line_start": inv.line_start,
                    "line_end": inv.line_end,
                    "confidence": 0.95,
                    "extra_metadata": inv.to_dict(),
                }
                evidence_items.append(ev_single)

        # Ingest general engineering doc evidence if provided
        if engineering_docs:
            for doc in engineering_docs:
                ev = {
                    "id": f"ev-doc-{len(evidence_items) + 1}",
                    "source_type": EvidenceSourceType.DOC,
                    "source_id": doc.get("id", "doc"),
                    "title": doc.get("title", "Engineering Document"),
                    "snippet": doc.get("summary", "")[:300],
                    "confidence": 0.9,
                }
                evidence_items.append(ev)

        # 4. Compute deterministic blast radius, risk, and co-change signals
        # Query static dependencies for repository
        dep_query = select(CodeDependency).where(
            CodeDependency.repository_id == state.repository_id
        )
        dep_res = await db.execute(dep_query)
        db_deps = dep_res.scalars().all()
        static_edges = [(d.source_path, d.target_path) for d in db_deps]

        if target_files:
            # Query source files to discover all test files in repository
            sf_query = select(SourceFile.path).where(
                SourceFile.repository_id == state.repository_id
            )
            sf_res = await db.execute(sf_query)
            all_repo_files = [r for r in sf_res.scalars().all()]

            # Compute Blast Radius
            blast_radius = BlastRadiusAnalyzer.compute_blast_radius(
                target_files=target_files,
                dependency_edges=static_edges,
                max_depth=3,
            )
            signals["blast_radius"] = {
                "target_files": blast_radius.target_files,
                "upstream_callers": [
                    {
                        "path": n.path,
                        "depth": n.depth,
                        "direction": n.direction,
                        "via": n.via,
                        "component": n.component,
                    }
                    for n in blast_radius.upstream_callers
                ],
                "downstream_dependencies": [
                    {
                        "path": n.path,
                        "depth": n.depth,
                        "direction": n.direction,
                        "via": n.via,
                        "component": n.component,
                    }
                    for n in blast_radius.downstream_dependencies
                ],
                "transitive_files": blast_radius.transitive_files,
                "affected_components": blast_radius.affected_components,
                "max_depth_reached": blast_radius.max_depth_reached,
                "total_affected_count": blast_radius.total_affected_count,
            }

            # Add blast radius evidence
            up_paths = [n.path for n in blast_radius.upstream_callers[:5]]
            down_paths = [n.path for n in blast_radius.downstream_dependencies[:5]]
            ev = {
                "id": f"ev-blast-up-{len(evidence_items) + 1}",
                "source_type": EvidenceSourceType.CODE,
                "source_id": "blast-radius-analysis",
                "title": (
                    f"Blast Radius: {blast_radius.total_affected_count} affected files "
                    f"({len(blast_radius.upstream_callers)} upstream callers, "
                    f"{len(blast_radius.downstream_dependencies)} downstream dependencies)"
                ),
                "snippet": (
                    f"Affected components: {', '.join(blast_radius.affected_components[:5]) or 'None'}. "
                    f"Upstream callers: {', '.join(up_paths) or 'None'}. "
                    f"Downstream dependencies: {', '.join(down_paths) or 'None'}."
                ),
                "confidence": 1.0,
                "extra_metadata": {
                    **signals["blast_radius"],
                    "affected_count": len(blast_radius.upstream_callers),
                },
            }
            evidence_items.append(ev)

            # Query historical commit diffs for co-change mining
            cfc_query = (
                select(CommitFileChange.commit_id, CommitFileChange.file_path, Commit.committed_at)
                .join(Commit, CommitFileChange.commit_id == Commit.id)
                .where(Commit.repository_id == state.repository_id)
                .order_by(Commit.committed_at.desc())
            )
            cfc_res = await db.execute(cfc_query)
            cfc_rows = cfc_res.all()

            commit_files_map: Dict[uuid.UUID, Set[str]] = defaultdict(set)
            commit_time_map: Dict[uuid.UUID, datetime] = {}
            for c_id, f_path, c_time in cfc_rows:
                if f_path:
                    commit_files_map[c_id].add(f_path)
                    commit_time_map[c_id] = c_time

            commit_diff_tuples = [
                (files, commit_time_map[c_id]) for c_id, files in commit_files_map.items()
            ]

            co_change_matrix = mine_co_change_partners(
                commit_file_sets=commit_diff_tuples,
                min_co_changes=2,
                min_frequency=0.5,
                half_life_days=180.0,
            )

            known_static_set = set(static_edges)
            hidden_warnings = detect_hidden_coupling(
                proposed_files=set(target_files),
                co_change_matrix=co_change_matrix,
                known_static_edges=known_static_set,
            )

            signals["co_change"] = {
                "hidden_coupling_warnings": [
                    {
                        "target_file": w.target_file,
                        "omitted_partner": w.omitted_partner,
                        "frequency": w.frequency,
                        "co_change_count": w.co_change_count,
                        "has_static_import": w.has_static_import,
                        "explanation": w.explanation,
                    }
                    for w in hidden_warnings
                ],
                "has_hidden_coupling": any(not w.has_static_import for w in hidden_warnings),
            }

            for hw in hidden_warnings:
                ev = {
                    "id": f"ev-coupling-{len(evidence_items) + 1}",
                    "source_type": EvidenceSourceType.COMMIT,
                    "source_id": hw.omitted_partner,
                    "title": f"{'Hidden Coupling' if not hw.has_static_import else 'Coupled Partner'}: {hw.omitted_partner}",
                    "snippet": hw.explanation,
                    "confidence": 0.9,
                    "extra_metadata": {
                        "target_file": hw.target_file,
                        "frequency": hw.frequency,
                        "co_change_count": hw.co_change_count,
                    },
                }
                evidence_items.append(ev)

            # Quantitative Change Risk & Defect Pressure calculation
            file_stats: list[FileChangeStat] = []
            if state.diff:
                parsed_stats = parse_unified_diff(state.diff)
                if parsed_stats:
                    file_stats = parsed_stats

            if not file_stats and target_files:
                # Query historical average insertions/deletions from CommitFileChange if available
                clean_target_set = {f.lstrip("/") for f in target_files}
                cfc_stats_query = (
                    select(
                        CommitFileChange.file_path,
                        CommitFileChange.insertions,
                        CommitFileChange.deletions,
                    )
                    .join(Commit, CommitFileChange.commit_id == Commit.id)
                    .where(
                        Commit.repository_id == state.repository_id,
                        CommitFileChange.file_path.in_(clean_target_set),
                    )
                )
                cfc_stats_res = await db.execute(cfc_stats_query)
                cfc_stat_rows = cfc_stats_res.all()

                per_file_avg: dict[str, list[tuple[int, int]]] = defaultdict(list)
                for f_path, ins, dels in cfc_stat_rows:
                    per_file_avg[f_path].append((ins, dels))

                for tf in target_files:
                    clean_tf = tf.lstrip("/")
                    if clean_tf in per_file_avg and per_file_avg[clean_tf]:
                        entries = per_file_avg[clean_tf]
                        avg_ins = max(1, sum(x[0] for x in entries) // len(entries))
                        avg_del = max(0, sum(x[1] for x in entries) // len(entries))
                        file_stats.append(
                            FileChangeStat(
                                path=clean_tf, lines_added=avg_ins, lines_deleted=avg_del
                            )
                        )
                    else:
                        file_stats.append(
                            FileChangeStat(path=clean_tf, lines_added=50, lines_deleted=10)
                        )

            # Mine historical defect pressure (deep walk up to 20,000 commits with half-life = 365d)
            if file_commits:
                mock_historical_commits = [
                    HistoricalCommitInfo(
                        hash=fc.get("hash", f"c{i}"),
                        message=fc.get("message", ""),
                        timestamp=fc.get("timestamp", datetime.now()),
                        touched_files=tuple(fc.get("touched_files", ())),
                        is_fix=fc.get("is_fix", False),
                    )
                    for i, fc in enumerate(file_commits)
                ]
                clean_targets = {f.lstrip("/") for f in target_files}
                defect_pressure = compute_defect_pressure(mock_historical_commits, clean_targets)
                fix_commits = [
                    c
                    for c in mock_historical_commits
                    if (c.is_fix or is_fix_commit(c.message))
                    and any(f in clean_targets for f in c.touched_files)
                ]
            else:
                defect_pressure, fix_commits = await mine_defect_pressure_from_db(
                    db=db,
                    repository_id=state.repository_id,
                    target_files=set(target_files),
                    limit=20000,
                    half_life_days=365.0,
                )

            risk_report = assess_change_risk(
                changes=file_stats,
                commits=fix_commits,
            )

            signals["change_risk"] = {
                "risk_score": risk_report.risk_score,
                "risk_level": risk_report.risk_level,
                "lines_added": risk_report.kamei_metrics.lines_added,
                "lines_deleted": risk_report.kamei_metrics.lines_deleted,
                "file_count": risk_report.kamei_metrics.files_touched,
                "distinct_directories": risk_report.kamei_metrics.distinct_directories,
                "distinct_subsystems": risk_report.kamei_metrics.distinct_subsystems,
                "shannon_entropy": risk_report.kamei_metrics.shannon_entropy,
                "defect_pressure": risk_report.defect_pressure,
                "fix_commit_count": risk_report.fix_commit_count,
                "explanatory_factors": risk_report.explanatory_factors,
            }

            ev_risk = {
                "id": f"ev-risk-{len(evidence_items) + 1}",
                "source_type": EvidenceSourceType.COMMIT,
                "source_id": "kamei-change-risk",
                "title": f"Quantitative Change Risk: {risk_report.risk_level} ({risk_report.risk_score:.2f})",
                "snippet": (
                    f"Kamei Churn: +{risk_report.kamei_metrics.lines_added}/-{risk_report.kamei_metrics.lines_deleted} lines "
                    f"across {risk_report.kamei_metrics.files_touched} files in {risk_report.kamei_metrics.distinct_subsystems} subsystems. "
                    f"Shannon entropy: {risk_report.kamei_metrics.shannon_entropy}. "
                    f"Defect pressure: {risk_report.defect_pressure:.2f} ({risk_report.fix_commit_count} prior fix commits)."
                ),
                "confidence": 1.0,
                "extra_metadata": {
                    "risk_score": risk_report.risk_score,
                    "risk_level": risk_report.risk_level,
                    "kamei_metrics": {
                        "lines_added": risk_report.kamei_metrics.lines_added,
                        "lines_deleted": risk_report.kamei_metrics.lines_deleted,
                        "files_touched": risk_report.kamei_metrics.files_touched,
                        "distinct_directories": risk_report.kamei_metrics.distinct_directories,
                        "distinct_subsystems": risk_report.kamei_metrics.distinct_subsystems,
                        "shannon_entropy": risk_report.kamei_metrics.shannon_entropy,
                    },
                    "defect_pressure": risk_report.defect_pressure,
                    "fix_commit_count": risk_report.fix_commit_count,
                    "explanatory_factors": risk_report.explanatory_factors,
                },
            }
            evidence_items.append(ev_risk)

            # Guarding tests check & verification gap detection
            diff_files = set(target_files) | {f.path for f in file_stats}
            coverage_mapping = build_test_coverage_mapping(
                target_files=set(target_files),
                dependency_edges=static_edges,
                all_files=all_repo_files,
            )
            guarding_report = analyze_guarding_tests(
                proposed_files=set(target_files),
                file_to_covering_tests=coverage_mapping,
                files_in_diff=diff_files,
            )
            signals["guarding_tests"] = guarding_report.to_dict()

            top_ranked = [t.test_file for t in guarding_report.ranked_tests[:3]]
            untested_names = [w.target_file for w in guarding_report.untested_changes[:3]]
            stale_names = [w.target_file for w in guarding_report.stale_test_candidates[:3]]

            ev_tests = {
                "id": f"ev-tests-{len(evidence_items) + 1}",
                "source_type": EvidenceSourceType.CODE,
                "source_id": "guarding-tests",
                "title": f"Guarding Tests ({guarding_report.total_guarding_tests} suites, {len(guarding_report.untested_changes)} untested, {len(guarding_report.stale_test_candidates)} stale)",
                "snippet": (
                    f"Reach-ranked guarding test suites: {', '.join(top_ranked) if top_ranked else 'None'}. "
                    f"Untested files: {', '.join(untested_names) if untested_names else 'None'}. "
                    f"Stale test candidates: {', '.join(stale_names) if stale_names else 'None'}."
                ),
                "confidence": 1.0,
                "extra_metadata": guarding_report.to_dict(),
            }
            evidence_items.append(ev_tests)

        # Concurrent branch overlap & merge conflict detection
        overlap_detector = ConcurrentOverlapDetector()
        blast_files = signals.get("blast_radius", {}).get("transitive_files", [])
        overlap_report = await overlap_detector.detect_overlaps(
            db=db,
            repository_id=state.repository_id,
            target_files=target_files,
            blast_radius_files=blast_files,
        )
        signals["concurrent_overlaps"] = overlap_report.to_dict()

        if overlap_report.overlapping_prs:
            top_overlaps = overlap_report.overlapping_prs[:3]
            ev_snippet_parts = []
            for ov in top_overlaps:
                ev_snippet_parts.append(
                    f"PR #{ov.pr_number} by @{ov.pr_author} ({ov.risk_level}): {', '.join(ov.overlapping_files)}"
                )
            ev_overlap = {
                "id": f"ev-overlap-{len(evidence_items) + 1}",
                "source_type": EvidenceSourceType.PULL_REQUEST,
                "source_id": "concurrent-branch-overlap",
                "title": f"Concurrent In-Flight PRs ({overlap_report.overlapping_pr_count} overlapping, {overlap_report.highest_risk_level} risk)",
                "snippet": f"{overlap_report.summary} Details: {'; '.join(ev_snippet_parts)}",
                "confidence": 1.0,
                "extra_metadata": overlap_report.to_dict(),
            }
            evidence_items.append(ev_overlap)

        # Independent change decomposition (Weakly-Connected Components over target files)
        decomp_report = ChangeDecomposer.evaluate_subgraph(
            target_files=target_files,
            dependency_edges=static_edges,
        )
        signals["decomposition"] = decomp_report.to_dict()

        if decomp_report.is_decomposable:
            cluster_snippets = [
                f"{c.cluster_id} ({c.name}): {len(c.files)} files -> {c.suggested_pr_title}"
                for c in decomp_report.clusters[:3]
            ]
            ev_decomp = {
                "id": f"ev-decomp-{len(evidence_items) + 1}",
                "source_type": EvidenceSourceType.CODE,
                "source_id": "change-decomposition",
                "title": f"Independent Change Decomposition ({decomp_report.component_count} decoupled clusters)",
                "snippet": f"{decomp_report.summary} Recommended splits: {'; '.join(cluster_snippets)}",
                "confidence": 1.0,
                "extra_metadata": decomp_report.to_dict(),
            }
            evidence_items.append(ev_decomp)

        # Code ownership & reviewer recommendation
        ownership_report = await CodeOwnershipAnalyzer.query_and_analyze(
            db=db,
            repository_id=state.repository_id,
            target_files=target_files,
            blast_radius_files=blast_files,
            current_author=None,
        )
        signals["ownership"] = ownership_report.to_dict()

        rev_snippets = [
            f"{r.author_name} ({r.role}, score {r.score:.2f}): {r.rationale}"
            for r in ownership_report.recommended_reviewers[:3]
        ]
        ev_ownership = {
            "id": f"ev-ownership-{len(evidence_items) + 1}",
            "source_type": EvidenceSourceType.COMMIT,
            "source_id": "code-ownership",
            "title": f"Code Ownership & Reviewers (Bus Factor: {ownership_report.overall_bus_factor})",
            "snippet": (
                f"{ownership_report.summary}"
                + (f" Recommended: {'; '.join(rev_snippets)}" if rev_snippets else "")
            ),
            "confidence": 1.0,
            "extra_metadata": ownership_report.to_dict(),
        }
        evidence_items.append(ev_ownership)

        state.gathered_evidence = evidence_items

        state.gathered_signals = signals
        state.gathered_context = {
            "target_files": target_files,
            "target_symbols": target_symbols,
            "evidence_count": len(evidence_items),
        }
        return signals

    async def reason(self, state: InvestigationState) -> List[InvestigationClaim]:
        """Step 4: Bounded Reasoning & Claim Generation."""
        state.step = InvestigationStep.REASON

        if not state.can_call_model:
            # Model budget reached: fallback to deterministic synthesis
            state.token_usage["is_fallback"] = True
            state.token_usage["fallback_reason"] = "Model call budget reached"
            claims = [
                InvestigationClaim(
                    id="claim-fallback-1",
                    classification=ClaimClassification.FACT,
                    statement=f"Investigation target: {state.intent.intent_summary if state.intent else state.query}",
                    evidence_ids=[e["id"] for e in state.gathered_evidence[:1]],
                    confidence=1.0,
                )
            ]
            state.claims = claims
            return claims

        intent = state.intent or IntentNormalizer.normalize(state.query)
        triage = await triage_evidence(
            intent,
            state.gathered_evidence,
            system_one=self.system_one,
        )
        state.gathered_signals["evidence_triage"] = triage.report
        selected_evidence = triage.selected
        if triage.report.get("prompt_tokens") or triage.report.get("completion_tokens"):
            state.token_usage["prompt_tokens"] += int(triage.report.get("prompt_tokens", 0))
            state.token_usage["completion_tokens"] += int(triage.report.get("completion_tokens", 0))
            state.token_usage["total_tokens"] += int(triage.report.get("prompt_tokens", 0)) + int(
                triage.report.get("completion_tokens", 0)
            )

        # Prepare relevance-selected context summary
        context_str = f"Intent: {intent.raw_query}\n"
        context_str += f"Target Files: {intent.target_files}\n"
        context_str += f"Target Symbols: {intent.target_symbols}\n"
        context_str += (
            f"Evidence Triage: selected {len(selected_evidence)} of "
            f"{len(state.gathered_evidence)} items by relevance "
            f"({triage.report.get('method')}).\n"
        )
        if selected_evidence:
            context_str += "Relevance-Ranked Evidence:\n"
            for selected_ev in selected_evidence:
                snippet = " ".join(str(selected_ev.get("snippet") or "").split())[:160]
                context_str += (
                    f"- [{selected_ev['id']}] {selected_ev.get('title', '')}: {snippet}\n"
                )

        inv_sig = state.gathered_signals.get("invariants", {})
        if inv_sig.get("invariants"):
            context_str += "Architectural Invariants & Intent Archaeology:\n"
            for inv_data in inv_sig["invariants"][:5]:
                context_str += (
                    f"- [{inv_data['governing_status'].upper()}] ({inv_data['level'].upper()}) "
                    f"{inv_data['title']}: {inv_data['statement']}. Rationale: {inv_data['rationale']}\n"
                )

        overlap_sig = state.gathered_signals.get("concurrent_overlaps", {})
        if overlap_sig.get("overlapping_prs"):
            context_str += "Concurrent Open PR Overlaps:\n"
            for ov in overlap_sig["overlapping_prs"][:3]:
                context_str += (
                    f"- [{ov['risk_level']}] PR #{ov['pr_number']} by @{ov['pr_author']} "
                    f"({ov['overlap_type']}): modifies {', '.join(ov['overlapping_files'])}. {ov['recommendation']}\n"
                )

        decomp_sig = state.gathered_signals.get("decomposition", {})
        if decomp_sig.get("is_decomposable"):
            context_str += "Independent Change Decomposition (Modular PR Splits):\n"
            for c in decomp_sig.get("clusters", []):
                context_str += (
                    f"- Order {c['recommended_order']}: [{c['name']}] "
                    f"({', '.join(c['files'])}). Suggested PR: '{c['suggested_pr_title']}'. "
                    f"Branch: '{c['suggested_branch_name']}'. Rationale: {c['rationale']}\n"
                )

        ownership_sig = state.gathered_signals.get("ownership", {})
        if ownership_sig.get("recommended_reviewers"):
            context_str += (
                f"Code Ownership (Bus Factor: {ownership_sig.get('overall_bus_factor', 1)}):\n"
            )
            for rev in ownership_sig["recommended_reviewers"][:3]:
                context_str += f"- Recommended Reviewer: {rev['author_name']} ({rev['role']}, score: {rev['score']}): {rev['rationale']}\n"
            for warn in ownership_sig.get("knowledge_loss_warnings", [])[:2]:
                context_str += f"- Ownership Alert: {warn}\n"

        try:
            summary, claims, tokens, code_changes = await self.llm.reason_investigation(
                intent=intent,
                gathered_context=context_str,
                signals=state.gathered_signals,
                evidence_catalog=selected_evidence,
            )
            state.record_model_call(
                prompt_tokens=tokens.get("prompt_tokens", 0),
                completion_tokens=tokens.get("completion_tokens", 0),
            )
            if tokens.get("is_fallback"):
                state.token_usage["is_fallback"] = True
                state.token_usage["fallback_reason"] = tokens.get("fallback_reason")
            state.claims = claims
            state.code_changes = code_changes
            return claims
        except Exception as e:
            logger.warning(f"Reasoner LLM call failed, fallback: {e}")
            state.token_usage["is_fallback"] = True
            state.token_usage["fallback_reason"] = f"Reasoner LLM call failed: {e}"
            claims = [
                InvestigationClaim(
                    id="claim-1",
                    classification=ClaimClassification.FACT,
                    statement=f"Proposed change affects {state.intent.target_files if state.intent else 'targets'}.",
                    evidence_ids=([selected_evidence[0]["id"]] if selected_evidence else []),
                    confidence=0.9,
                )
            ]
            state.claims = claims
            state.code_changes = [
                {
                    "file_path": tf,
                    "symbol_name": (
                        state.intent.target_symbols[0]
                        if state.intent and state.intent.target_symbols
                        else None
                    ),
                    "action": "modify",
                    "description": f"Implement changes for '{state.query}' in {tf}",
                    "signature_or_snippet": None,
                    "affected_callers": [],
                }
                for tf in (state.intent.target_files if state.intent else ["unknown"])
            ]
            return claims

    async def verify(self, state: InvestigationState) -> List[InvestigationClaim]:
        """Step 5: Claim Verification against Gathered Evidence.

        Deterministic citation-ID validation always runs first. Optional semantic
        grounding then tries the configured fast System One judge (local Kev/Clef)
        and falls back to one bounded LLM judge call for unresolved claims. When no
        semantic verdict is accepted, the report honestly records citation_only.
        """
        state.step = InvestigationStep.VERIFY

        verified_claims, tokens = await self.llm.verify_claims(
            claims=state.claims,
            evidence_catalog=state.gathered_evidence,
        )
        if tokens.get("prompt_tokens") or tokens.get("completion_tokens"):
            if state.can_call_model:
                state.record_model_call(
                    prompt_tokens=tokens.get("prompt_tokens", 0),
                    completion_tokens=tokens.get("completion_tokens", 0),
                )

        outcome = await verify_claim_grounding(
            verified_claims,
            state.gathered_evidence,
            system_one=self.system_one,
            llm=self.llm,
            allow_llm_fallback=state.can_call_model,
            confidence_threshold=getattr(self.system_one, "confidence_threshold", 0.85),
        )

        if outcome.llm_call_made and state.can_call_model:
            state.record_model_call(
                prompt_tokens=outcome.llm_prompt_tokens,
                completion_tokens=outcome.llm_completion_tokens,
            )
        elif outcome.llm_call_made:
            # Budget changed between check and call is not expected; still account tokens.
            state.token_usage["prompt_tokens"] += outcome.llm_prompt_tokens
            state.token_usage["completion_tokens"] += outcome.llm_completion_tokens
            state.token_usage["total_tokens"] += (
                outcome.llm_prompt_tokens + outcome.llm_completion_tokens
            )

        if outcome.system_one_prompt_tokens or outcome.system_one_completion_tokens:
            state.token_usage["prompt_tokens"] += outcome.system_one_prompt_tokens
            state.token_usage["completion_tokens"] += outcome.system_one_completion_tokens
            state.token_usage["total_tokens"] += (
                outcome.system_one_prompt_tokens + outcome.system_one_completion_tokens
            )

        state.gathered_signals["claim_groundedness"] = outcome.report
        triage_sig = state.gathered_signals.get("evidence_triage")
        if isinstance(triage_sig, dict):
            triage_sig["unsupported_claim_rate"] = grounding_unsupported_claim_rate(outcome.report)
        state.claims = verified_claims
        return verified_claims

    async def synthesize(
        self,
        state: InvestigationState,
        db: AsyncSession,
    ) -> PreChangeBrief:
        """Step 6: Pre-Change Investigation Brief Assembly & Database Persistence."""
        state.step = InvestigationStep.SYNTHESIZE

        # Extract unknowns and checks
        unknowns: List[str] = [
            c.statement for c in state.claims if c.classification == ClaimClassification.UNKNOWN
        ]
        groundedness_sig = state.gathered_signals.get("claim_groundedness", {})
        flagged_claims = groundedness_sig.get("flagged_unsupported", [])
        if flagged_claims:
            unknowns.append(
                f"Semantic groundedness check flagged {len(flagged_claims)} claim(s) "
                f"({', '.join(flagged_claims[:3])}) whose cited evidence may not fully support the statement."
            )
        recommended_checks: List[str] = [
            "Verify all inbound callers before modifying interface signatures.",
            "Run guarding test suite covering modified symbols.",
        ]
        blast_sig = state.gathered_signals.get("blast_radius", {})
        if blast_sig.get("total_affected_count", 0) > 3:
            affected_comps = blast_sig.get("affected_components", [])
            recommended_checks.append(
                f"Broad blast radius ({blast_sig.get('total_affected_count')} files across {len(affected_comps)} components): stage rollouts incrementally."
            )

        co_change_sig = state.gathered_signals.get("co_change", {})
        hidden_warnings = co_change_sig.get("hidden_coupling_warnings", [])
        if hidden_warnings:
            omitted_list = [w["omitted_partner"] for w in hidden_warnings]
            recommended_checks.append(
                f"Historical co-change coupling: inspect omitted partner files ({', '.join(omitted_list[:3])}) before completing change."
            )
            unknowns.append(
                f"Potential omitted partner files: {', '.join(omitted_list[:3])} frequently co-change with targets."
            )

        guarding_sig = state.gathered_signals.get("guarding_tests", {})
        ranked_tests = guarding_sig.get("ranked_tests", [])
        if ranked_tests:
            top_t = ranked_tests[0]
            recommended_checks.append(
                f"Execute high-reach guarding test suite '{top_t['test_file']}' first (guards {top_t['reached_target_count']} modified target files)."
            )
        stale_candidates = guarding_sig.get("stale_test_candidates", [])
        if stale_candidates:
            stale_w = stale_candidates[0]
            guarding_preview = ", ".join(stale_w["guarding_tests"][:2])
            recommended_checks.append(
                f"Update guarding test suite ({guarding_preview}) to assert modified behavior in '{stale_w['target_file']}'."
            )
        untested_files = guarding_sig.get("untested_files", [])
        if untested_files:
            recommended_checks.append(
                f"Author guarding test coverage for untested targets ({', '.join(untested_files[:3])}) before deployment."
            )
            unknowns.append(
                f"Verification gap: {len(untested_files)} target file(s) lack guarding tests ({', '.join(untested_files[:3])})."
            )

        # Invariant-driven checks and unknowns
        inv_sig = state.gathered_signals.get("invariants", {})
        raw_invs = inv_sig.get("invariants", [])
        for inv_d in raw_invs:
            lvl = str(inv_d.get("level", "must")).lower()
            gov = str(inv_d.get("governing_status", "governing")).lower()
            stmt = inv_d.get("statement", "")
            title = inv_d.get("title", "")
            doc_title = inv_d.get("source_doc_title", "")

            if gov == "governing":
                if lvl in ("must", "must_not"):
                    recommended_checks.append(
                        f"Verify compliance with governing invariant: {stmt} (defined in '{doc_title}')."
                    )
            elif gov == "superseded":
                sup_by = inv_d.get("superseded_by")
                sup_msg = f" (superseded by {sup_by})" if sup_by else ""
                recommended_checks.append(
                    f"Caution against resurrecting superseded pattern '{title}'{sup_msg}."
                )
                unknowns.append(
                    f"Verify proposed changes do not re-introduce superseded constraint '{title}'."
                )

        # Concurrent branch overlap checks and unknowns
        overlap_sig = state.gathered_signals.get("concurrent_overlaps", {})
        if overlap_sig.get("has_direct_conflicts"):
            for ov in overlap_sig.get("overlapping_prs", []):
                if ov.get("overlap_type") == "direct_target":
                    recommended_checks.append(
                        ov.get("recommendation")
                        or f"Resolve direct file conflict with PR #{ov['pr_number']}."
                    )
                    unknowns.append(
                        f"In-flight branch overlap: PR #{ov['pr_number']} ('{ov['pr_title']}') modifies {', '.join(ov.get('direct_overlapping_files', []))}."
                    )
        elif overlap_sig.get("has_blast_conflicts"):
            for ov in overlap_sig.get("overlapping_prs", [])[:2]:
                recommended_checks.append(
                    ov.get("recommendation")
                    or f"Check interface compatibility with PR #{ov['pr_number']}."
                )

        # Independent change decomposition checks
        decomp_sig = state.gathered_signals.get("decomposition", {})
        if decomp_sig.get("is_decomposable"):
            clusters = decomp_sig.get("clusters", [])
            split_desc = ", ".join(f"{c['name']} ({len(c['files'])} files)" for c in clusters)
            recommended_checks.append(
                f"Decompose change into {len(clusters)} modular PRs: {split_desc}."
            )
            for c in clusters:
                recommended_checks.append(
                    f"PR #{c['recommended_order']} ({c['name']}): branch `{c['suggested_branch_name']}` -> {c['suggested_pr_title']}."
                )

        # Code ownership and reviewer recommendations
        ownership_sig = state.gathered_signals.get("ownership", {})
        if ownership_sig.get("recommended_reviewers"):
            top_rev = ownership_sig["recommended_reviewers"][0]
            recommended_checks.append(
                f"Request code review from domain expert {top_rev['author_name']} ({top_rev['role']})."
            )
        for warn in ownership_sig.get("knowledge_loss_warnings", []):
            if warn not in unknowns:
                unknowns.append(warn)

        if state.gathered_signals.get("change_risk", {}).get("shannon_entropy", 0) > 1.5:
            recommended_checks.append("High churn entropy detected: ensure changes remain modular.")

        # Code-driven implementation checks
        for ch in state.code_changes:
            act = (ch.get("action") or "modify").upper()
            fp = ch.get("file_path")
            sym = ch.get("symbol_name")
            sym_part = f" (`{sym}`)" if sym else ""
            desc = ch.get("description", "")
            check_msg = f"[{act}] {fp}{sym_part}: {desc}" if desc else f"[{act}] {fp}{sym_part}"
            if check_msg not in recommended_checks:
                recommended_checks.append(check_msg)
            for caller in ch.get("affected_callers", [])[:2]:
                caller_check = f"Update caller '{caller}' to match modified interface in '{fp}'."
                if caller_check not in recommended_checks:
                    recommended_checks.append(caller_check)

        brief = PreChangeBrief(
            summary=_brief_summary(state.query, state.claims, state.gathered_evidence),
            intent_summary=state.intent.intent_summary if state.intent else state.query,
            target_files=state.intent.target_files if state.intent else [],
            target_symbols=state.intent.target_symbols if state.intent else [],
            claims=state.claims,
            signals=state.gathered_signals,
            constraints=raw_invs,
            unknowns=unknowns,
            recommended_checks=recommended_checks,
            code_changes=state.code_changes,
            model_calls_count=state.model_calls_count,
            token_usage=state.token_usage,
        )
        state.brief = brief
        state.step = InvestigationStep.COMPLETED

        # Persist to DB Investigation record
        inv = await db.get(Investigation, state.investigation_id)
        if inv:
            inv.status = InvestigationStatus.COMPLETED
            inv.summary = brief.summary
            inv.answer = brief.intent_summary
            inv.token_usage = state.token_usage
            inv.latency_ms = state.latency_ms

            # Persist proposed code changes evidence
            if state.code_changes:
                ev_changes = {
                    "id": f"ev-code-changes-{len(state.gathered_evidence) + 1}",
                    "source_type": EvidenceSourceType.CODE,
                    "source_id": "proposed-code-changes",
                    "title": f"Implementation Blueprint: {len(state.code_changes)} Code Modifications",
                    "snippet": "; ".join(
                        f"[{c.get('action', 'modify').upper()}] {c.get('file_path')}"
                        + (f" ({c.get('symbol_name')})" if c.get("symbol_name") else "")
                        for c in state.code_changes[:5]
                    ),
                    "confidence": 1.0,
                    "extra_metadata": {"code_changes": state.code_changes},
                }
                state.gathered_evidence.append(ev_changes)

            triage_report = state.gathered_signals.get("evidence_triage")
            if triage_report:
                t_method = triage_report.get("method", "deterministic")
                t_selected = triage_report.get("selected_count", 0)
                t_candidates = triage_report.get("candidate_count", 0)
                t_snippet = (
                    f"Triage method: {t_method}. Selected {t_selected}/{t_candidates} evidence items. "
                    f"Latency: {triage_report.get('latency_ms', 0)} ms."
                )
                if triage_report.get("degradation_reason"):
                    t_snippet += f" Degradation: {triage_report['degradation_reason']}"
                ev_triage = {
                    "id": f"ev-triage-{len(state.gathered_evidence) + 1}",
                    "source_type": EvidenceSourceType.DOC,
                    "source_id": "evidence-triage-report",
                    "title": f"Evidence Triage ({t_method}): {t_selected} selected"[:510],
                    "snippet": t_snippet[:1000],
                    "confidence": 1.0,
                    "extra_metadata": triage_report,
                }
                state.gathered_evidence.append(ev_triage)

            grounding_report = state.gathered_signals.get("claim_groundedness")
            if grounding_report:
                g_mode = grounding_report.get("mode", "citation_only")
                g_title = (
                    f"Claim Grounding ({g_mode.replace('_', ' ')}): "
                    f"{grounding_report.get('supported_count', 0)} supported, "
                    f"{grounding_report.get('unsupported_count', 0)} unsupported, "
                    f"{grounding_report.get('not_checked_count', 0)} not checked"
                )
                g_snippet = (
                    f"Verification mode: {g_mode}. "
                    f"Provider: {grounding_report.get('provider', 'none')}/"
                    f"{grounding_report.get('model', 'none')}. "
                    f"Checked {grounding_report.get('checked_count', 0)} claims semantically."
                )
                if grounding_report.get("flagged_unsupported"):
                    g_snippet += " Flagged unsupported: " + ", ".join(
                        str(x) for x in grounding_report["flagged_unsupported"][:5]
                    )
                if grounding_report.get("degradation_reason"):
                    g_snippet += f" Degradation: {grounding_report['degradation_reason']}"
                ev_grounding = {
                    "id": f"ev-grounding-{len(state.gathered_evidence) + 1}",
                    "source_type": EvidenceSourceType.DOC,
                    "source_id": "claim-grounding-report",
                    "title": g_title[:510],
                    "snippet": g_snippet[:1000],
                    "confidence": 1.0,
                    "extra_metadata": grounding_report,
                }
                state.gathered_evidence.append(ev_grounding)

            # Persist Evidence records and align claim citations with persisted IDs.
            logical_to_persisted_ids: Dict[str, str] = {}
            for ev_data in state.gathered_evidence:
                ev_record = Evidence(
                    investigation=inv,
                    source_type=ev_data["source_type"],
                    source_id=ev_data["source_id"],
                    title=ev_data["title"],
                    snippet=ev_data["snippet"],
                    path=ev_data.get("path"),
                    line_start=ev_data.get("line_start"),
                    line_end=ev_data.get("line_end"),
                    confidence=ev_data.get("confidence", 1.0),
                    extra_metadata=ev_data.get("extra_metadata", {}),
                )
                db.add(ev_record)
                await db.flush()
                logical_id = ev_data.get("id")
                if logical_id:
                    logical_to_persisted_ids[str(logical_id)] = str(ev_record.id)

            inv.claims = [
                {
                    "id": c.id,
                    "classification": c.classification.value,
                    "statement": c.statement,
                    "evidence_ids": [
                        logical_to_persisted_ids.get(eid, eid) for eid in c.evidence_ids
                    ],
                    "confidence": c.confidence,
                    "support_status": getattr(c, "support_status", "not_checked"),
                    "support_reason": getattr(c, "support_reason", None),
                }
                for c in state.claims
            ]

            await db.commit()
            await db.refresh(inv, attribute_names=["evidence"])

        return brief

    async def run(
        self,
        investigation_id: uuid.UUID,
        db: AsyncSession,
        target_path: Optional[str] = None,
        target_symbol: Optional[str] = None,
        diff: Optional[str] = None,
        code_snippets: Optional[List[Dict[str, Any]]] = None,
        file_commits: Optional[List[Dict[str, Any]]] = None,
        engineering_docs: Optional[List[Dict[str, Any]]] = None,
    ) -> InvestigationState:
        """Run bounded investigation pipeline end-to-end."""
        start_time = time.perf_counter()

        inv = await db.get(Investigation, investigation_id)
        if not inv:
            raise ValueError(f"Investigation {investigation_id} not found")

        inv.status = InvestigationStatus.PLANNING
        await db.commit()

        # Populate known repository files and symbols to assist intent normalization
        known_files: List[str] = []
        known_symbols: List[str] = []
        try:
            sf_query = select(SourceFile.path).where(SourceFile.repository_id == inv.repository_id)
            sf_res = await db.execute(sf_query)
            known_files = [r for r in sf_res.scalars().all()]

            sym_query = (
                select(Symbol.name)
                .join(SourceFile, Symbol.file_id == SourceFile.id)
                .where(SourceFile.repository_id == inv.repository_id)
                .limit(500)
            )
            sym_res = await db.execute(sym_query)
            known_symbols = [r for r in sym_res.scalars().all()]
        except Exception as e:
            logger.debug(f"Could not load repository files/symbols for intent normalization: {e}")

        state = await self.initialize_state(
            investigation_id=inv.id,
            repository_id=inv.repository_id,
            query=inv.query,
            target_path=target_path,
            target_symbol=target_symbol,
            diff=diff,
            known_files=known_files,
            known_symbols=known_symbols,
        )

        # If target_symbol was provided or detected but no target_files, resolve the file(s) owning the symbol
        if state.intent and not state.intent.target_files and state.intent.target_symbols:
            try:
                sym_file_stmt = (
                    select(SourceFile.path)
                    .join(Symbol, Symbol.file_id == SourceFile.id)
                    .where(
                        SourceFile.repository_id == inv.repository_id,
                        Symbol.name.in_(state.intent.target_symbols),
                    )
                    .limit(5)
                )
                sym_file_res = await db.execute(sym_file_stmt)
                for sp in sym_file_res.scalars().all():
                    if sp not in state.intent.target_files:
                        state.intent.target_files.append(sp)
            except Exception as e:
                logger.debug(f"Could not resolve file from symbol: {e}")

        # If still no target_files detected, match query keywords against known repository file paths & symbols
        if state.intent and not state.intent.target_files:
            query_tokens = [
                tok
                for tok in re.findall(r"\b[a-zA-Z0-9_-]{3,}\b", inv.query.lower())
                if tok not in COMMON_STOPWORDS and tok not in ACTION_VERBS
            ]
            if known_files:
                for tok in query_tokens:
                    tok_root = tok[:-1] if tok.endswith("s") and len(tok) > 3 else tok
                    for kf in known_files:
                        kf_lower = kf.lower()
                        stem = kf_lower.split("/")[-1].split(".")[0]
                        if (
                            tok in kf_lower
                            or tok_root in kf_lower
                            or stem in tok
                            or (len(stem) >= 3 and stem in query_tokens)
                        ) and kf not in state.intent.target_files:
                            state.intent.target_files.append(kf)
                        if len(state.intent.target_files) >= 5:
                            break
                    if len(state.intent.target_files) >= 5:
                        break

            # If still no target_files, match query tokens against Symbol names in repository
            if not state.intent.target_files and query_tokens:
                try:
                    sym_conditions = []
                    for tok in query_tokens[:5]:
                        tok_root = tok[:-1] if tok.endswith("s") and len(tok) > 3 else tok
                        sym_conditions.append(Symbol.name.ilike(f"%{tok}%"))
                        if tok_root != tok:
                            sym_conditions.append(Symbol.name.ilike(f"%{tok_root}%"))

                    if sym_conditions:
                        sym_match_stmt = (
                            select(SourceFile.path)
                            .join(Symbol, Symbol.file_id == SourceFile.id)
                            .where(
                                SourceFile.repository_id == inv.repository_id,
                                or_(*sym_conditions),
                            )
                            .limit(5)
                        )
                        sym_matches = await db.execute(sym_match_stmt)
                        for sp in sym_matches.scalars().all():
                            if sp not in state.intent.target_files:
                                state.intent.target_files.append(sp)
                except Exception as e:
                    logger.debug(f"Could not match symbols by query tokens: {e}")

        try:
            await self.plan(state, known_files=known_files)
            inv.status = InvestigationStatus.GATHERING
            await db.commit()

            await self.gather(
                state=state,
                db=db,
                file_commits=file_commits,
                code_snippets=code_snippets,
                engineering_docs=engineering_docs,
            )

            inv.status = InvestigationStatus.REASONING
            await db.commit()

            await self.reason(state)
            await self.verify(state)

            state.latency_ms = int((time.perf_counter() - start_time) * 1000)
            await self.synthesize(state, db)

        except Exception as e:
            logger.exception(f"Investigation execution failed: {e}")
            state.step = InvestigationStep.FAILED
            state.errors.append(str(e))
            inv.status = InvestigationStatus.FAILED
            await db.commit()

        return state

    async def preview_impact(
        self,
        repository_id: uuid.UUID,
        db: AsyncSession,
        query: Optional[str] = None,
        target_path: Optional[str] = None,
        target_symbol: Optional[str] = None,
        target_files: Optional[List[str]] = None,
        diff: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Fast, 100% deterministic pre-flight impact preview without LLM reasoning or database persistence."""
        sf_query = select(SourceFile.path).where(SourceFile.repository_id == repository_id)
        sf_res = await db.execute(sf_query)
        all_repo_files = [r for r in sf_res.scalars().all()]

        raw_query = query.strip() if query and query.strip() else ""
        intent = IntentNormalizer.normalize(
            raw_query=raw_query,
            target_path=target_path,
            target_symbol=target_symbol,
            known_files=all_repo_files,
        )

        resolved_targets: List[str] = list(intent.target_files)
        if target_files:
            for tf in target_files:
                if tf and tf not in resolved_targets:
                    resolved_targets.append(tf)

        if diff:
            parsed = parse_unified_diff(diff)
            for ps in parsed:
                if ps.path not in resolved_targets:
                    resolved_targets.append(ps.path)

        resolved_symbols = list(intent.target_symbols)
        if target_symbol and target_symbol not in resolved_symbols:
            resolved_symbols.append(target_symbol)

        if not resolved_targets and resolved_symbols:
            sym_stmt = (
                select(SourceFile.path)
                .join(Symbol, Symbol.file_id == SourceFile.id)
                .where(
                    SourceFile.repository_id == repository_id,
                    Symbol.name.in_(resolved_symbols),
                )
            )
            sym_res = await db.execute(sym_stmt)
            for p in sym_res.scalars().all():
                if p not in resolved_targets:
                    resolved_targets.append(p)

        dep_query = select(CodeDependency).where(CodeDependency.repository_id == repository_id)
        dep_res = await db.execute(dep_query)
        db_deps = dep_res.scalars().all()
        static_edges = [(d.source_path, d.target_path) for d in db_deps]

        blast_data: Dict[str, Any] = {}
        blast_files: List[str] = []
        if resolved_targets:
            blast_radius = BlastRadiusAnalyzer.compute_blast_radius(
                target_files=resolved_targets,
                dependency_edges=static_edges,
                max_depth=3,
            )
            blast_files = blast_radius.transitive_files
            blast_data = {
                "target_files": blast_radius.target_files,
                "upstream_callers": [
                    {
                        "path": n.path,
                        "depth": n.depth,
                        "direction": n.direction,
                        "component": n.component,
                    }
                    for n in blast_radius.upstream_callers
                ],
                "downstream_dependencies": [
                    {
                        "path": n.path,
                        "depth": n.depth,
                        "direction": n.direction,
                        "component": n.component,
                    }
                    for n in blast_radius.downstream_dependencies
                ],
                "transitive_files": blast_radius.transitive_files,
                "affected_components": blast_radius.affected_components,
                "max_depth_reached": blast_radius.max_depth_reached,
                "total_affected_count": blast_radius.total_affected_count,
            }

        guarding_data: Dict[str, Any] = {}
        if resolved_targets:
            diff_files = set(resolved_targets)
            if diff:
                parsed_diff = parse_unified_diff(diff)
                diff_files |= {p.path for p in parsed_diff}
            coverage_mapping = build_test_coverage_mapping(
                target_files=set(resolved_targets),
                dependency_edges=static_edges,
                all_files=all_repo_files,
            )
            guarding_report = analyze_guarding_tests(
                proposed_files=set(resolved_targets),
                file_to_covering_tests=coverage_mapping,
                files_in_diff=diff_files,
            )
            guarding_data = guarding_report.to_dict()

        risk_data: Dict[str, Any] = {}
        if resolved_targets:
            file_stats = []
            if diff:
                file_stats = parse_unified_diff(diff)
            if not file_stats:
                clean_target_set = {f.lstrip("/") for f in resolved_targets}
                cfc_stats_query = (
                    select(
                        CommitFileChange.file_path,
                        CommitFileChange.insertions,
                        CommitFileChange.deletions,
                    )
                    .join(Commit, CommitFileChange.commit_id == Commit.id)
                    .where(
                        Commit.repository_id == repository_id,
                        CommitFileChange.file_path.in_(clean_target_set),
                    )
                )
                cfc_stats_res = await db.execute(cfc_stats_query)
                cfc_stat_rows = cfc_stats_res.all()
                per_file_avg = defaultdict(list)
                for f_path, ins, dels in cfc_stat_rows:
                    per_file_avg[f_path].append((ins, dels))
                for tf in resolved_targets:
                    clean_tf = tf.lstrip("/")
                    if clean_tf in per_file_avg and per_file_avg[clean_tf]:
                        entries = per_file_avg[clean_tf]
                        avg_ins = max(1, sum(x[0] for x in entries) // len(entries))
                        avg_del = max(0, sum(x[1] for x in entries) // len(entries))
                        file_stats.append(
                            FileChangeStat(
                                path=clean_tf, lines_added=avg_ins, lines_deleted=avg_del
                            )
                        )
                    else:
                        file_stats.append(
                            FileChangeStat(path=clean_tf, lines_added=30, lines_deleted=10)
                        )

            defect_pressure, fix_commits = await mine_defect_pressure_from_db(
                db=db,
                repository_id=repository_id,
                target_files=set(resolved_targets),
                limit=1000,
                half_life_days=365.0,
            )
            risk_report = assess_change_risk(
                changes=file_stats,
                commits=fix_commits,
            )
            risk_data = {
                "risk_score": risk_report.risk_score,
                "risk_level": risk_report.risk_level,
                "lines_added": risk_report.kamei_metrics.lines_added,
                "lines_deleted": risk_report.kamei_metrics.lines_deleted,
                "file_count": risk_report.kamei_metrics.files_touched,
                "distinct_directories": risk_report.kamei_metrics.distinct_directories,
                "distinct_subsystems": risk_report.kamei_metrics.distinct_subsystems,
                "shannon_entropy": risk_report.kamei_metrics.shannon_entropy,
                "defect_pressure": risk_report.defect_pressure,
                "fix_commit_count": risk_report.fix_commit_count,
                "explanatory_factors": risk_report.explanatory_factors,
            }

        overlap_data: Dict[str, Any] = {}
        if resolved_targets:
            overlap_detector = ConcurrentOverlapDetector()
            overlap_report = await overlap_detector.detect_overlaps(
                db=db,
                repository_id=repository_id,
                target_files=resolved_targets,
                blast_radius_files=blast_files,
            )
            overlap_data = overlap_report.to_dict()

        gov_count = 0
        if resolved_targets:
            invariants = await InvariantSynthesizer.synthesize_invariants(
                repository_id=repository_id,
                target_files=resolved_targets,
                target_symbols=resolved_symbols,
                db=db,
            )
            gov_count = sum(1 for inv in invariants if inv.governing_status == "governing")

        return {
            "normalized_intent": {
                "raw_query": intent.raw_query,
                "action_verbs": intent.action_verbs,
                "target_files": resolved_targets,
                "target_symbols": resolved_symbols,
                "target_components": intent.target_components,
                "intent_summary": intent.intent_summary,
                "is_ambiguous": intent.is_ambiguous,
            },
            "target_files": resolved_targets,
            "target_symbols": resolved_symbols,
            "blast_radius": blast_data,
            "guarding_tests": guarding_data,
            "change_risk": risk_data,
            "concurrent_overlaps": overlap_data,
            "governing_constraints_count": gov_count,
            "estimated_model_calls": 1 if not diff else 2,
        }
