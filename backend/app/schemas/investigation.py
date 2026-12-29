from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, ConfigDict, Field

from app.models.evidence import EvidenceSourceType
from app.models.investigation import InvestigationStatus, InvestigationType


class EvidenceItemSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    source_type: EvidenceSourceType
    source_id: str
    title: str
    snippet: str
    path: Optional[str] = None
    line_start: Optional[int] = None
    line_end: Optional[int] = None
    confidence: float = 1.0
    extra_metadata: Dict[str, Any] = Field(default_factory=dict)


class InvestigationClaimSchema(BaseModel):
    id: str
    classification: str  # 'fact' | 'inference' | 'unknown'
    statement: str
    evidence_ids: List[str] = Field(default_factory=list)
    confidence: float = 1.0
    support_status: str = "not_checked"  # 'supported' | 'unsupported' | 'not_checked'
    support_reason: Optional[str] = None


class ReachableNodeSchema(BaseModel):
    path: str
    depth: int
    direction: str
    via: Optional[str] = None
    component: str = ""


class BlastRadiusResultSchema(BaseModel):
    target_files: List[str] = Field(default_factory=list)
    upstream_callers: List[ReachableNodeSchema] = Field(default_factory=list)
    downstream_dependencies: List[ReachableNodeSchema] = Field(default_factory=list)
    transitive_files: List[str] = Field(default_factory=list)
    affected_components: List[str] = Field(default_factory=list)
    max_depth_reached: int = 0
    total_affected_count: int = 0


class HiddenCouplingWarningSchema(BaseModel):
    target_file: str
    omitted_partner: str
    frequency: float
    co_change_count: int
    has_static_import: bool
    explanation: str


class NormalizedChangeIntentSchema(BaseModel):
    raw_query: str
    action_verbs: List[str] = Field(default_factory=list)
    target_files: List[str] = Field(default_factory=list)
    target_symbols: List[str] = Field(default_factory=list)
    target_components: List[str] = Field(default_factory=list)
    intent_summary: str = ""
    is_ambiguous: bool = False


class InvestigationPlanSchema(BaseModel):
    steps: List[str] = Field(default_factory=list)
    target_files: List[str] = Field(default_factory=list)
    target_symbols: List[str] = Field(default_factory=list)
    gather_tasks: List[str] = Field(default_factory=list)
    reasoning_focus: str = ""


class SynthesizedInvariantSchema(BaseModel):
    id: str
    title: str
    statement: str
    level: str  # "must" | "should" | "must_not"
    category: str  # "security" | "architecture" | "performance" | "testing" | "data_integrity" | "general"
    governing_status: str  # "governing" | "superseded" | "proposed" | "deprecated"
    superseded_by: Optional[str] = None
    source_doc_title: str = ""
    source_doc_path: str = ""
    line_start: Optional[int] = None
    line_end: Optional[int] = None
    rationale: str = ""
    origin_commit_hash: Optional[str] = None
    origin_commit_message: Optional[str] = None
    origin_pr_number: Optional[int] = None
    origin_pr_title: Optional[str] = None
    origin_author: Optional[str] = None
    relevant_files: List[str] = Field(default_factory=list)


class ProposedCodeChangeSchema(BaseModel):
    file_path: str
    symbol_name: Optional[str] = None
    action: str = "modify"  # "modify" | "add" | "delete" | "refactor"
    description: str
    signature_or_snippet: Optional[str] = None
    affected_callers: List[str] = Field(default_factory=list)


class PreChangeBriefSchema(BaseModel):
    summary: str
    intent_summary: str
    target_files: List[str] = Field(default_factory=list)
    target_symbols: List[str] = Field(default_factory=list)
    claims: List[InvestigationClaimSchema] = Field(default_factory=list)
    signals: Dict[str, Any] = Field(default_factory=dict)
    constraints: List[SynthesizedInvariantSchema] = Field(default_factory=list)
    unknowns: List[str] = Field(default_factory=list)
    recommended_checks: List[str] = Field(default_factory=list)
    code_changes: List[ProposedCodeChangeSchema] = Field(default_factory=list)
    model_calls_count: int = 0
    token_usage: Dict[str, int] = Field(default_factory=dict)


class KameiMetricsSchema(BaseModel):
    lines_added: int = 0
    lines_deleted: int = 0
    files_touched: int = 0
    distinct_directories: int = 0
    distinct_subsystems: int = 0
    shannon_entropy: float = 0.0


class ChangeRiskSchema(BaseModel):
    risk_score: float = 0.0
    risk_level: str = "LOW"
    kamei_metrics: KameiMetricsSchema = Field(default_factory=KameiMetricsSchema)
    defect_pressure: float = 0.0
    explanatory_factors: List[str] = Field(default_factory=list)
    fix_commit_count: int = 0


class ReachRankedTestSchema(BaseModel):
    test_file: str
    reached_target_count: int
    reached_targets: List[str] = Field(default_factory=list)


class UntestedChangeSchema(BaseModel):
    target_file: str
    explanation: str


class StaleTestCandidateSchema(BaseModel):
    target_file: str
    guarding_tests: List[str] = Field(default_factory=list)
    explanation: str


class GuardingTestReportSchema(BaseModel):
    ranked_tests: List[ReachRankedTestSchema] = Field(default_factory=list)
    untested_changes: List[UntestedChangeSchema] = Field(default_factory=list)
    stale_test_candidates: List[StaleTestCandidateSchema] = Field(default_factory=list)
    total_guarding_tests: int = 0
    has_coverage_gaps: bool = False
    untested_files: List[str] = Field(default_factory=list)


class InvestigationCreate(BaseModel):
    repository_id: uuid.UUID
    query: str
    type: InvestigationType = InvestigationType.UNDERSTAND
    target_path: Optional[str] = None
    target_symbol: Optional[str] = None
    diff: Optional[str] = None


class InvestigationRunRequest(BaseModel):
    target_path: Optional[str] = None
    target_symbol: Optional[str] = None
    diff: Optional[str] = None


class InvestigationRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    repository_id: uuid.UUID
    query: str
    type: InvestigationType
    status: InvestigationStatus
    summary: Optional[str] = None
    answer: Optional[str] = None
    claims: List[Dict[str, Any]] = Field(default_factory=list)
    evidence: List[EvidenceItemSchema] = Field(default_factory=list)
    token_usage: Optional[Dict[str, Any]] = None
    latency_ms: Optional[int] = None
    created_at: datetime


class OmissionMarkerSchema(BaseModel):
    ref_id: str
    marker_type: str
    title: str
    summary: str


class InvestigationUsageRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    investigation_id: uuid.UUID
    provider: str
    model: str
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0
    model_calls: int = 0
    cost_usd: float = 0.0
    latency_ms: Optional[int] = None
    created_at: datetime


class InvestigationProjectionResponse(BaseModel):
    investigation_id: uuid.UUID
    format: str  # "json" | "markdown"
    token_budget: Optional[int] = None
    estimated_tokens: int
    is_distilled: bool
    shed_tier: int
    omitted_count: int
    omissions: List[OmissionMarkerSchema] = Field(default_factory=list)
    content_text: str
    content_json: Optional[Dict[str, Any]] = None


class ReferenceDetailResponse(BaseModel):
    ref_id: str
    marker_type: str
    title: str
    summary: str
    original_payload: Dict[str, Any] = Field(default_factory=dict)


class ConcurrentPROverlapSchema(BaseModel):
    pr_number: int
    pr_title: str
    pr_author: str
    pr_html_url: Optional[str] = None
    head_branch: Optional[str] = None
    base_branch: Optional[str] = None
    overlap_type: str  # "direct_target" | "blast_radius"
    direct_overlapping_files: List[str] = Field(default_factory=list)
    blast_overlapping_files: List[str] = Field(default_factory=list)
    overlapping_files: List[str] = Field(default_factory=list)
    risk_level: str  # "CRITICAL" | "HIGH" | "MEDIUM" | "LOW"
    recommendation: str = ""


class ConcurrentOverlapReportSchema(BaseModel):
    total_open_prs: int = 0
    overlapping_pr_count: int = 0
    has_direct_conflicts: bool = False
    has_blast_conflicts: bool = False
    highest_risk_level: str = "NONE"
    overlapping_prs: List[ConcurrentPROverlapSchema] = Field(default_factory=list)
    target_files_analyzed: List[str] = Field(default_factory=list)
    blast_radius_files_analyzed: List[str] = Field(default_factory=list)
    summary: str = ""


class ChangeClusterSchema(BaseModel):
    cluster_id: str
    name: str
    dominant_component: str
    files: List[str] = Field(default_factory=list)
    internal_edge_count: int = 0
    external_dependencies: List[str] = Field(default_factory=list)
    suggested_pr_title: str = ""
    suggested_branch_name: str = ""
    rationale: str = ""
    recommended_order: int = 1


class ChangeDecompositionReportSchema(BaseModel):
    target_files: List[str] = Field(default_factory=list)
    total_files: int = 0
    component_count: int = 0
    is_decomposable: bool = False
    modularity_score: float = 0.0
    clusters: List[ChangeClusterSchema] = Field(default_factory=list)
    summary: str = ""


class AuthorCommitStatSchema(BaseModel):
    author_name: str
    author_email: str
    commit_count: int = 0
    lines_added: int = 0
    lines_deleted: int = 0
    raw_churn: int = 0
    decayed_churn: float = 0.0
    ownership_percentage: float = 0.0
    last_committed_at: Optional[str] = None
    days_since_last_commit: Optional[int] = None


class FileOwnershipSchema(BaseModel):
    file_path: str
    total_commits: int = 0
    primary_owner: Optional[AuthorCommitStatSchema] = None
    co_owners: List[AuthorCommitStatSchema] = Field(default_factory=list)
    all_contributors: List[AuthorCommitStatSchema] = Field(default_factory=list)
    ownership_level: str = "DIFFUSED"
    bus_factor: int = 1


class ReviewerRecommendationSchema(BaseModel):
    author_name: str
    author_email: str
    score: float = 0.0
    role: str = "COMPONENT_EXPERT"
    rationale: str = ""
    target_files_owned: List[str] = Field(default_factory=list)
    blast_radius_files_owned: List[str] = Field(default_factory=list)
    commits_count: int = 0
    days_since_last_commit: Optional[int] = None


class CodeOwnershipReportSchema(BaseModel):
    target_files: List[str] = Field(default_factory=list)
    blast_radius_files: List[str] = Field(default_factory=list)
    file_ownerships: List[FileOwnershipSchema] = Field(default_factory=list)
    recommended_reviewers: List[ReviewerRecommendationSchema] = Field(default_factory=list)
    overall_bus_factor: int = 1
    knowledge_loss_warnings: List[str] = Field(default_factory=list)
    summary: str = ""


class PreFlightImpactRequest(BaseModel):
    repository_id: uuid.UUID
    query: Optional[str] = None
    target_path: Optional[str] = None
    target_symbol: Optional[str] = None
    target_files: List[str] = Field(default_factory=list)
    diff: Optional[str] = None


class PreFlightImpactResponse(BaseModel):
    normalized_intent: NormalizedChangeIntentSchema
    target_files: List[str] = Field(default_factory=list)
    target_symbols: List[str] = Field(default_factory=list)
    blast_radius: Dict[str, Any] = Field(default_factory=dict)
    guarding_tests: Dict[str, Any] = Field(default_factory=dict)
    change_risk: Dict[str, Any] = Field(default_factory=dict)
    concurrent_overlaps: Dict[str, Any] = Field(default_factory=dict)
    governing_constraints_count: int = 0
    estimated_model_calls: int = 1
