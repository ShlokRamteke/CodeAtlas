from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, ConfigDict, Field

from app.models.dependency import DependencyKind
from app.models.repository import RepositoryStatus
from app.models.symbol import ArchitecturalRole, SymbolKind


class RepositoryBase(BaseModel):
    owner: str
    name: str
    full_name: str
    default_branch: str = "main"


class RepositoryCreate(RepositoryBase):
    pass


class RepositoryRead(RepositoryBase):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    status: RepositoryStatus
    indexed_at: Optional[datetime] = None
    file_count: int = 0
    symbol_count: int = 0
    commit_count: int = 0
    created_at: datetime
    updated_at: datetime


class RepositoryFileItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    repository_id: uuid.UUID
    path: str
    language: str
    size_bytes: int
    symbol_count: int = 0


class SymbolRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    file_id: uuid.UUID
    repository_id: uuid.UUID
    name: str
    kind: SymbolKind
    line_start: int
    line_end: int
    signature: Optional[str] = None
    docstring: Optional[str] = None
    architectural_role: Optional[ArchitecturalRole] = None
    file_path: Optional[str] = None


class CodeDependencyRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    repository_id: uuid.UUID
    source_file_id: uuid.UUID
    source_path: str
    target_path: str
    imported_symbol: Optional[str] = None
    kind: DependencyKind


class ComponentOverview(BaseModel):
    name: str
    path: str
    symbol_count: int
    file_count: int
    dependencies: List[str]
    tested_by: Optional[str] = None
    dominant_role: Optional[str] = None
    symbol_roles: Dict[str, int] = Field(default_factory=dict)
    inbound_callers: List[str] = Field(default_factory=list)
    files: List[str] = Field(default_factory=list)
    test_coverage_status: str = "untested"


class ComponentSymbolItem(BaseModel):
    id: uuid.UUID
    file_id: uuid.UUID
    file_path: Optional[str] = None
    name: str
    kind: SymbolKind
    line_start: int
    line_end: int
    signature: Optional[str] = None
    docstring: Optional[str] = None
    architectural_role: Optional[ArchitecturalRole] = None


class ComponentDetailResponse(BaseModel):
    repository_id: uuid.UUID
    name: str
    path: str
    dominant_role: Optional[str] = None
    symbol_roles: Dict[str, int] = Field(default_factory=dict)
    symbol_count: int
    file_count: int
    files: List[str] = Field(default_factory=list)
    symbols: List[ComponentSymbolItem] = Field(default_factory=list)
    dependencies: List[str] = Field(default_factory=list)
    inbound_callers: List[str] = Field(default_factory=list)
    tested_by: Optional[str] = None
    test_coverage_status: str = "untested"
    origin_commit: Optional[str] = None


class ComponentRelationshipSchema(BaseModel):
    source_name: str
    source_path: str
    target_name: str
    target_path: str
    type: str
    confidence: float = 1.0
    resolution_method: str = "tree_sitter_ast"


class ArchitectureOverviewResponse(BaseModel):
    repository_id: uuid.UUID
    file_count: int
    symbol_count: int
    dependency_count: int
    languages: Dict[str, int]
    major_components: List[ComponentOverview]
    relationships: List[ComponentRelationshipSchema]


class IngestFilesRequest(BaseModel):
    files: Dict[str, str]


class ConnectGitHubRequest(BaseModel):
    url_or_slug: str


class ConnectGitHubResponse(BaseModel):
    repository: RepositoryRead
    architecture: ArchitectureOverviewResponse


class ContextEntitySchema(BaseModel):
    id: str
    name: str
    kind: str
    path: str
    language: Optional[str] = None
    signature: Optional[str] = None
    line_start: Optional[int] = None
    line_end: Optional[int] = None
    introducing_commit: Optional[str] = None
    introducing_date: Optional[str] = None
    last_modified_commit: Optional[str] = None
    last_modified_date: Optional[str] = None
    change_count: int = 0
    active_authors: List[str] = []
    related_adrs: List[str] = []
    architectural_role: Optional[str] = None


class ContextRelationshipSchema(BaseModel):
    source_name: str
    source_path: str
    target_name: str
    target_path: str
    type: str
    confidence: float = 1.0
    resolution_method: str = "tree_sitter_ast"


class ContextEvidenceSchema(BaseModel):
    id: str
    source_path: str
    kind: str
    content: str
    confidence: float = 1.0
    provenance: str = "tree_sitter_ast"


class ContextUnknownSchema(BaseModel):
    kind: str
    target: str
    description: str
    severity: str = "medium"


class ContextHistoricalChangeSchema(BaseModel):
    commit_hash: str
    message: str
    author: str
    committed_at: str
    change_type: str = "modified"
    files_changed: List[str] = []
    is_introducing: bool = False
    pr_number: Optional[int] = None


class ContextPullRequestSchema(BaseModel):
    pr_number: int
    title: str
    state: str
    author: str
    merged_at: Optional[str] = None
    url: Optional[str] = None
    linked_issue_numbers: List[int] = []


class ContextIssueSchema(BaseModel):
    issue_number: int
    title: str
    state: str
    author: str
    closed_at: Optional[str] = None
    labels: List[str] = []
    url: Optional[str] = None


class ContextDocumentSchema(BaseModel):
    id: str
    path: str
    title: str
    doc_type: str
    status: Optional[str] = None
    deciders: Optional[str] = None
    summary: Optional[str] = None


class ContextDesignConstraintSchema(BaseModel):
    id: str
    domain: str
    constraint_text: str
    source_doc_path: str
    priority: str = "MUST"
    confidence: float = 1.0
    source: str = "rfc2119"


class ProjectContextRead(BaseModel):
    target_type: str
    target_id: str
    target_name: str
    summary: str
    confidence: float = 1.0
    provenance: str = "tree_sitter_ast"
    entities: List[ContextEntitySchema]
    relationships: List[ContextRelationshipSchema]
    evidence: List[ContextEvidenceSchema]
    unknowns: List[ContextUnknownSchema]
    historical_changes: List[ContextHistoricalChangeSchema] = []
    related_prs: List[ContextPullRequestSchema] = []
    related_issues: List[ContextIssueSchema] = []
    documents: List[ContextDocumentSchema] = []
    design_constraints: List[ContextDesignConstraintSchema] = []
    human_markdown: str
    llm_prompt_context: str


# Backwards compatibility alias for Phase 2 ContextBrief
class ComponentBriefSchema(BaseModel):
    name: str
    path: str
    language: str
    symbol_count: int
    symbols: List[Dict[str, str]]
    dependencies: List[Dict[str, str]]
    callers: List[Dict[str, str]]
    tests: List[str]
    human_summary: str
    llm_context: str


class ContextBriefResponse(BaseModel):
    repository_id: uuid.UUID
    full_name: str
    file_count: int
    symbol_count: int
    dependency_count: int
    languages: Dict[str, int]
    components: List[ComponentBriefSchema]
    human_summary: str
    llm_context: str
    project_context: Optional[ProjectContextRead] = None


class HealthMetricDetail(BaseModel):
    name: str
    category: str
    score: float
    status: str  # healthy, warning, alert
    summary: str
    details: Dict[str, Any] = {}


class RepositoryHealthIndicators(BaseModel):
    composite_score: float
    status: str  # healthy, stable, attention_needed
    summary: str
    metrics: Dict[str, HealthMetricDetail] = {}


class HotspotFileItem(BaseModel):
    file_path: str
    change_count: int
    defect_count: int
    risk_level: str  # high, medium, low


class TopContributorItem(BaseModel):
    name: str
    email: str
    commit_count: int
    ownership_percentage: float
    role: str
    days_since_last_commit: Optional[int] = None


class RepositoryOverviewResponse(BaseModel):
    repository_id: uuid.UUID
    name: str
    owner: str
    full_name: str
    default_branch: str
    indexed_at: Optional[datetime] = None
    file_count: int
    symbol_count: int
    dependency_count: int
    commit_count: int
    pull_request_count: int
    issue_count: int
    adr_count: int
    constraint_count: int
    languages: Dict[str, int]
    health: RepositoryHealthIndicators
    hotspots: List[HotspotFileItem]
    top_contributors: List[TopContributorItem]
    dominant_roles: Dict[str, int]
    container_count: int
    component_count: int
