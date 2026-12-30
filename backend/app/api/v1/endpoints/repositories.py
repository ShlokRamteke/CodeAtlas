from __future__ import annotations

import os
import uuid
from dataclasses import asdict
from typing import Any, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import JSONResponse, Response
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.architecture.c4_exporter import C4ArchitectureExporter
from app.context_builder.builder import CurrentSystemContextBuilder
from app.core.audit import record_audit
from app.core.auth import (
    Principal,
    authorize_tenant_path,
    get_current_principal,
    require_write_principal,
)
from app.core.cache import cached_repository_response, invalidate_repository_cache
from app.core.db import get_db
from app.ingestion.engine import IngestionEngine
from app.ingestion.github_fetcher import GitHubRepoFetcher
from app.investigation.concurrent_overlap import ConcurrentOverlapDetector
from app.models.commit import Commit
from app.models.commit_file_change import ChangeType, CommitFileChange
from app.models.dependency import CodeDependency
from app.models.design_constraint import DesignConstraint
from app.models.engineering_doc import EngineeringDocument
from app.models.indexing_job import IndexingJob, IndexingJobStatus
from app.models.issue import Issue
from app.models.pull_request import PullRequest
from app.models.repository import Repository
from app.models.source_file import SourceFile
from app.models.symbol import ArchitecturalRole, Symbol, SymbolKind
from app.overview.service import RepositoryOverviewService
from app.parser.ast_parser import ExtractedDependency, ExtractedSymbol, ParsedFileResult
from app.parser.relationship_analyzer import RelationshipAnalyzer
from app.schemas.c4 import (
    C4ArchitectureExportResponse,
    C4ComponentSchema,
    C4ContainerSchema,
    C4DiagramsSchema,
    C4PersonSchema,
    C4RelationshipSchema,
    C4SystemSchema,
)
from app.schemas.indexing import IndexingJobRead
from app.schemas.investigation import ConcurrentOverlapReportSchema
from app.schemas.repository import (
    ArchitectureOverviewResponse,
    CodeDependencyRead,
    ComponentBriefSchema,
    ComponentDetailResponse,
    ComponentOverview,
    ComponentRelationshipSchema,
    ComponentSymbolItem,
    ConnectGitHubRequest,
    ConnectGitHubResponse,
    ContextBriefResponse,
    IngestFilesRequest,
    ProjectContextRead,
    RepositoryCreate,
    RepositoryFileItem,
    RepositoryOverviewResponse,
    RepositoryRead,
    SymbolRead,
)
from app.workers.queue import create_indexing_job

router = APIRouter(dependencies=[Depends(authorize_tenant_path)])


def _to_component_overview(c: Any) -> ComponentOverview:
    return ComponentOverview(
        name=c.name,
        path=c.path,
        symbol_count=c.symbol_count,
        file_count=c.file_count,
        dependencies=c.dependencies,
        tested_by=c.tested_by,
        dominant_role=getattr(c, "dominant_role", None),
        symbol_roles=getattr(c, "symbol_roles", {}),
        inbound_callers=getattr(c, "inbound_callers", []),
        files=getattr(c, "files", []),
        test_coverage_status=getattr(c, "test_coverage_status", "untested"),
    )


@router.post("/connect-github", response_model=ConnectGitHubResponse)
async def connect_and_ingest_github_repo(
    payload: ConnectGitHubRequest,
    db: AsyncSession = Depends(get_db),
    principal: Principal = Depends(require_write_principal),
) -> ConnectGitHubResponse:
    fetcher = GitHubRepoFetcher()
    try:
        owner, name = fetcher.parse_repo_url(payload.url_or_slug)
        full_name = f"{owner}/{name}"

        server_token = os.getenv("GITHUB_TOKEN")

        # 1. Fetch files from GitHub
        files, default_branch = await fetcher.fetch_public_repo_files(
            owner=owner,
            repo=name,
            github_token=server_token,
        )

        if not files:
            raise ValueError(f"No supported code files found in repository '{full_name}'.")

        # 2. Get or create Repository
        stmt = select(Repository).where(Repository.full_name == full_name)
        repo = (await db.execute(stmt)).scalar_one_or_none()
        if repo and repo.tenant_id != principal.tenant_id:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Repository is already connected to another workspace.",
            )
        if not repo:
            repo = Repository(
                owner=owner,
                name=name,
                full_name=full_name,
                default_branch=default_branch,
                tenant_id=principal.tenant_id,
            )
            db.add(repo)
            await db.commit()
            await db.refresh(repo)

        # 3. Ingest files with Tree-sitter
        engine = IngestionEngine(db)
        arch = await engine.ingest_files(repo.id, files)

        # 3b. Ingest Git History, PRs, and Issues (GraphQL / REST)
        try:
            from app.history.git_indexer import GitHistoryIndexer
            from app.history.historical_linker import HistoricalLinker

            linker = HistoricalLinker()
            indexer = GitHistoryIndexer()
            existing_commit_hashes = set(
                (
                    await db.execute(
                        select(Commit.commit_hash).where(
                            Commit.repository_id == repo.id,
                            Commit.files_changed_count > 0,
                        )
                    )
                )
                .scalars()
                .all()
            )

            # Attempt single-pass batched GraphQL query first
            bundle = await fetcher.fetch_repo_bundle_graphql(
                owner=owner,
                repo=name,
                github_token=server_token,
                known_commit_hashes=existing_commit_hashes,
            )

            if bundle:
                commits, prs, issues = bundle
                if prs:
                    await linker.index_pull_requests(repo.id, prs, db)
                if issues:
                    await linker.index_issues(repo.id, issues, db)
                if commits:
                    await indexer.index_commits(repo.id, commits, db)
            else:
                # Fallback to individual endpoints
                prs = await fetcher.fetch_public_repo_pull_requests(
                    owner=owner,
                    repo=name,
                    github_token=server_token,
                )
                if prs:
                    await linker.index_pull_requests(repo.id, prs, db)

                issues = await fetcher.fetch_public_repo_issues(
                    owner=owner,
                    repo=name,
                    github_token=server_token,
                )
                if issues:
                    await linker.index_issues(repo.id, issues, db)

                commits = await fetcher.fetch_public_repo_commits(
                    owner=owner,
                    repo=name,
                    github_token=server_token,
                    known_commit_hashes=existing_commit_hashes,
                )
                if commits:
                    await indexer.index_commits(repo.id, commits, db)
        except Exception:
            pass

        # 4. Refresh repo
        await db.refresh(repo)

        return ConnectGitHubResponse(
            repository=RepositoryRead.model_validate(repo),
            architecture=ArchitectureOverviewResponse(
                repository_id=repo.id,
                file_count=arch.file_count,
                symbol_count=arch.symbol_count,
                dependency_count=arch.dependency_count,
                languages=arch.languages,
                major_components=[_to_component_overview(c) for c in arch.major_components],
                relationships=[
                    ComponentRelationshipSchema(
                        source_name=r.source_name,
                        source_path=r.source_path,
                        target_name=r.target_name,
                        target_path=r.target_path,
                        type=r.type,
                    )
                    for r in arch.relationships
                ],
            ),
        )
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e),
        ) from e


@router.post(
    "/{repository_id}/reindex",
    response_model=IndexingJobRead,
    status_code=status.HTTP_202_ACCEPTED,
)
async def reindex_repository(
    repository_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    _principal: Principal = Depends(require_write_principal),
) -> IndexingJob:
    """Queue a durable re-index job for this repository."""
    repository = await db.get(Repository, repository_id)
    if not repository:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Repository {repository_id} not found.",
        )

    active = (
        await db.execute(
            select(IndexingJob)
            .where(
                IndexingJob.repository_id == repository_id,
                IndexingJob.status.in_([IndexingJobStatus.QUEUED, IndexingJobStatus.RUNNING]),
            )
            .order_by(IndexingJob.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    if active is not None:
        return active

    try:
        return await create_indexing_job(
            db,
            repository_id=repository.id,
            tenant_id=repository.tenant_id,
            kind="reindex",
        )
    except Exception as exc:  # noqa: BLE001 - queue availability is a service dependency
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Unable to queue indexing job: {exc}",
        ) from exc


@router.get("/{repository_id}/indexing-status", response_model=IndexingJobRead)
async def get_indexing_status(
    repository_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
) -> IndexingJob:
    """Return the latest indexing job for this repository."""
    job = (
        await db.execute(
            select(IndexingJob)
            .where(IndexingJob.repository_id == repository_id)
            .order_by(IndexingJob.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    if job is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No indexing job found for this repository.",
        )
    return job


@router.get("", response_model=List[RepositoryRead])
@router.get("/", response_model=List[RepositoryRead], include_in_schema=False)
async def list_repositories(
    db: AsyncSession = Depends(get_db),
    principal: Principal = Depends(get_current_principal),
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=100),
) -> List[Repository]:
    stmt = (
        select(Repository)
        .where(Repository.tenant_id == principal.tenant_id)
        .offset(skip)
        .limit(limit)
        .order_by(Repository.created_at.desc())
    )
    result = await db.execute(stmt)
    return list(result.scalars().all())


@router.post("", response_model=RepositoryRead, status_code=status.HTTP_201_CREATED)
@router.post(
    "/", response_model=RepositoryRead, status_code=status.HTTP_201_CREATED, include_in_schema=False
)
async def create_repository(
    payload: RepositoryCreate,
    db: AsyncSession = Depends(get_db),
    principal: Principal = Depends(require_write_principal),
) -> Repository:

    stmt = select(Repository).where(Repository.full_name == payload.full_name)
    existing = (await db.execute(stmt)).scalar_one_or_none()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Repository '{payload.full_name}' already exists.",
        )

    repo = Repository(
        owner=payload.owner,
        name=payload.name,
        full_name=payload.full_name,
        default_branch=payload.default_branch,
        tenant_id=principal.tenant_id,
    )
    db.add(repo)
    await db.commit()
    await db.refresh(repo)
    return repo


@router.get("/{repository_id}", response_model=RepositoryRead)
async def get_repository(
    repository_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
) -> Repository:
    stmt = select(Repository).where(Repository.id == repository_id)
    repo = (await db.execute(stmt)).scalar_one_or_none()
    if not repo:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Repository {repository_id} not found.",
        )
    return repo


@router.get("/{repository_id}/overview", response_model=RepositoryOverviewResponse)
@cached_repository_response("overview")
async def get_repository_overview(
    repository_id: uuid.UUID,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> RepositoryOverviewResponse:
    """
    Get unified repository overview and multi-dimensional health indicators:
    test protection, ownership/bus factor, defect pressure, architectural modularity,
    governance, concurrent in-flight activity, and defect hotspots.
    """
    repo = await db.get(Repository, repository_id)
    if not repo:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Repository {repository_id} not found.",
        )
    return await RepositoryOverviewService.compute_overview(db, repo)


@router.post("/{repository_id}/ingest", response_model=ArchitectureOverviewResponse)
async def ingest_repository_files(
    repository_id: uuid.UUID,
    payload: IngestFilesRequest,
    db: AsyncSession = Depends(get_db),
    _principal: Principal = Depends(require_write_principal),
) -> ArchitectureOverviewResponse:
    engine = IngestionEngine(db)
    try:
        arch = await engine.ingest_files(repository_id, payload.files)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e)) from e

    await invalidate_repository_cache(repository_id)
    await record_audit(
        db,
        action="repository.ingest",
        resource_type="repository",
        resource_id=str(repository_id),
        tenant_id=_principal.tenant_id,
        user_id=_principal.user_id,
        metadata={"file_count": len(payload.files), "secret_scan": True},
    )

    return ArchitectureOverviewResponse(
        repository_id=repository_id,
        file_count=arch.file_count,
        symbol_count=arch.symbol_count,
        dependency_count=arch.dependency_count,
        languages=arch.languages,
        major_components=[_to_component_overview(c) for c in arch.major_components],
        relationships=[
            ComponentRelationshipSchema(
                source_name=r.source_name,
                source_path=r.source_path,
                target_name=r.target_name,
                target_path=r.target_path,
                type=r.type,
            )
            for r in arch.relationships
        ],
    )


@router.get("/{repository_id}/files", response_model=List[RepositoryFileItem])
async def list_repository_files(
    repository_id: uuid.UUID,
    search: Optional[str] = Query(None, description="Search file path"),
    language: Optional[str] = Query(None, description="Filter by language"),
    db: AsyncSession = Depends(get_db),
    skip: int = Query(0, ge=0),
    limit: int = Query(250, ge=1, le=1000),
) -> List[RepositoryFileItem]:
    """List source code files in repository with symbol counts for target selection."""
    repo = await db.get(Repository, repository_id)
    if not repo:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Repository not found",
        )

    stmt = select(SourceFile).where(SourceFile.repository_id == repository_id)
    if search:
        stmt = stmt.where(SourceFile.path.ilike(f"%{search}%"))
    if language:
        stmt = stmt.where(SourceFile.language == language.lower())
    stmt = stmt.order_by(SourceFile.path.asc()).offset(skip).limit(limit)
    files = list((await db.execute(stmt)).scalars().all())

    counts_map = {}
    if files:
        file_ids = [f.id for f in files]
        sym_counts_stmt = (
            select(Symbol.file_id, func.count(Symbol.id))
            .where(Symbol.file_id.in_(file_ids))
            .group_by(Symbol.file_id)
        )
        counts_res = await db.execute(sym_counts_stmt)
        counts_map = dict(counts_res.all())

    return [
        RepositoryFileItem(
            id=f.id,
            repository_id=f.repository_id,
            path=f.path,
            language=f.language,
            size_bytes=f.size_bytes,
            symbol_count=counts_map.get(f.id, 0),
        )
        for f in files
    ]


@router.get("/{repository_id}/symbols", response_model=List[SymbolRead])
async def list_repository_symbols(
    repository_id: uuid.UUID,
    name: Optional[str] = Query(None, description="Search symbol by name"),
    kind: Optional[SymbolKind] = Query(None, description="Filter by symbol kind"),
    role: Optional[ArchitecturalRole] = Query(None, description="Filter by architectural role"),
    db: AsyncSession = Depends(get_db),
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
) -> List[SymbolRead]:
    stmt = (
        select(Symbol, SourceFile.path.label("file_path"))
        .join(SourceFile, Symbol.file_id == SourceFile.id)
        .where(Symbol.repository_id == repository_id)
    )
    if name:
        stmt = stmt.where(Symbol.name.ilike(f"%{name}%"))
    if kind:
        stmt = stmt.where(Symbol.kind == kind)
    if role:
        stmt = stmt.where(Symbol.architectural_role == role)
    stmt = stmt.offset(skip).limit(limit).order_by(Symbol.name.asc())
    result = await db.execute(stmt)
    rows = result.all()

    symbols: List[SymbolRead] = []
    for sym, fpath in rows:
        symbols.append(
            SymbolRead(
                id=sym.id,
                file_id=sym.file_id,
                repository_id=sym.repository_id,
                name=sym.name,
                kind=sym.kind,
                line_start=sym.line_start,
                line_end=sym.line_end,
                signature=sym.signature,
                docstring=sym.docstring,
                architectural_role=sym.architectural_role,
                file_path=fpath,
            )
        )
    return symbols


@router.get("/{repository_id}/dependencies", response_model=List[CodeDependencyRead])
async def list_repository_dependencies(
    repository_id: uuid.UUID,
    source_path: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_db),
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
) -> List[CodeDependency]:
    stmt = select(CodeDependency).where(CodeDependency.repository_id == repository_id)
    if source_path:
        stmt = stmt.where(CodeDependency.source_path == source_path)
    stmt = stmt.offset(skip).limit(limit).order_by(CodeDependency.created_at.asc())
    result = await db.execute(stmt)
    return list(result.scalars().all())


@router.get("/{repository_id}/architecture", response_model=ArchitectureOverviewResponse)
@cached_repository_response("architecture")
async def get_repository_architecture(
    repository_id: uuid.UUID,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> ArchitectureOverviewResponse:
    # 1. Fetch files and symbols
    files_stmt = select(SourceFile).where(SourceFile.repository_id == repository_id)
    files = list((await db.execute(files_stmt)).scalars().all())

    if not files:
        # Return empty architecture response
        return ArchitectureOverviewResponse(
            repository_id=repository_id,
            file_count=0,
            symbol_count=0,
            dependency_count=0,
            languages={},
            major_components=[],
            relationships=[],
        )

    # 2. Fetch all symbols and dependencies
    symbols_stmt = select(Symbol).where(Symbol.repository_id == repository_id)
    all_symbols = list((await db.execute(symbols_stmt)).scalars().all())

    deps_stmt = select(CodeDependency).where(CodeDependency.repository_id == repository_id)
    all_deps = list((await db.execute(deps_stmt)).scalars().all())

    # Group by file_id
    file_symbols: dict[uuid.UUID, list[Symbol]] = {f.id: [] for f in files}
    for s in all_symbols:
        if s.file_id in file_symbols:
            file_symbols[s.file_id].append(s)

    file_deps: dict[uuid.UUID, list[CodeDependency]] = {f.id: [] for f in files}
    for d in all_deps:
        if d.source_file_id in file_deps:
            file_deps[d.source_file_id].append(d)

    # Convert to ParsedFileResults for analyzer
    parsed_files = [
        ParsedFileResult(
            path=f.path,
            language=f.language,
            symbols=[
                ExtractedSymbol(
                    name=s.name,
                    kind=s.kind.value,
                    line_start=s.line_start,
                    line_end=s.line_end,
                    signature=s.signature,
                    docstring=s.docstring,
                    architectural_role=s.architectural_role.value if s.architectural_role else None,
                )
                for s in file_symbols.get(f.id, [])
            ],
            dependencies=[
                ExtractedDependency(
                    target_path=d.target_path,
                    imported_symbol=d.imported_symbol,
                    kind=d.kind.value,
                )
                for d in file_deps.get(f.id, [])
            ],
        )
        for f in files
    ]

    analyzer = RelationshipAnalyzer()
    arch = analyzer.analyze_repository(parsed_files)

    return ArchitectureOverviewResponse(
        repository_id=repository_id,
        file_count=arch.file_count,
        symbol_count=arch.symbol_count,
        dependency_count=arch.dependency_count,
        languages=arch.languages,
        major_components=[_to_component_overview(c) for c in arch.major_components],
        relationships=[
            ComponentRelationshipSchema(
                source_name=r.source_name,
                source_path=r.source_path,
                target_name=r.target_name,
                target_path=r.target_path,
                type=r.type,
                confidence=r.confidence,
                resolution_method=r.resolution_method,
            )
            for r in arch.relationships
        ],
    )


@router.get(
    "/{repository_id}/components/{component_path:path}/overview",
    response_model=ComponentDetailResponse,
)
@cached_repository_response("component-overview")
async def get_component_detail(
    repository_id: uuid.UUID,
    component_path: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> ComponentDetailResponse:
    """Retrieve structured details for an architectural component."""
    repo = await db.get(Repository, repository_id)
    if not repo:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Repository not found",
        )

    # 1. Fetch files and symbols
    files_stmt = select(SourceFile).where(SourceFile.repository_id == repository_id)
    files = list((await db.execute(files_stmt)).scalars().all())

    symbols_stmt = select(Symbol).where(Symbol.repository_id == repository_id)
    all_symbols = list((await db.execute(symbols_stmt)).scalars().all())

    deps_stmt = select(CodeDependency).where(CodeDependency.repository_id == repository_id)
    all_deps = list((await db.execute(deps_stmt)).scalars().all())

    file_symbols: dict[uuid.UUID, list[Symbol]] = {f.id: [] for f in files}
    for s in all_symbols:
        if s.file_id in file_symbols:
            file_symbols[s.file_id].append(s)

    file_deps: dict[uuid.UUID, list[CodeDependency]] = {f.id: [] for f in files}
    for d in all_deps:
        if d.source_file_id in file_deps:
            file_deps[d.source_file_id].append(d)

    parsed_files = [
        ParsedFileResult(
            path=f.path,
            language=f.language,
            symbols=[
                ExtractedSymbol(
                    name=s.name,
                    kind=s.kind.value,
                    line_start=s.line_start,
                    line_end=s.line_end,
                    signature=s.signature,
                    docstring=s.docstring,
                    architectural_role=s.architectural_role.value if s.architectural_role else None,
                )
                for s in file_symbols.get(f.id, [])
            ],
            dependencies=[
                ExtractedDependency(
                    target_path=d.target_path,
                    imported_symbol=d.imported_symbol,
                    kind=d.kind.value,
                )
                for d in file_deps.get(f.id, [])
            ],
        )
        for f in files
    ]

    analyzer = RelationshipAnalyzer()
    arch = analyzer.analyze_repository(parsed_files)

    target_comp = None
    for c in arch.major_components:
        if c.path == component_path or c.path.lower() == component_path.lower():
            target_comp = c
            break

    if not target_comp:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Component '{component_path}' not found",
        )

    comp_files_set = set(target_comp.files)
    file_id_to_path = {f.id: f.path for f in files}

    comp_symbols: list[ComponentSymbolItem] = []
    for s in all_symbols:
        f_p = file_id_to_path.get(s.file_id)
        if f_p and (f_p in comp_files_set or f_p.startswith(target_comp.path)):
            comp_symbols.append(
                ComponentSymbolItem(
                    id=s.id,
                    file_id=s.file_id,
                    file_path=f_p,
                    name=s.name,
                    kind=s.kind,
                    line_start=s.line_start,
                    line_end=s.line_end,
                    signature=s.signature,
                    docstring=s.docstring,
                    architectural_role=s.architectural_role,
                )
            )

    origin_commit = None
    try:
        from app.history.git_indexer import GitHistoryIndexer

        indexer = GitHistoryIndexer()
        hist = await indexer.get_component_history(repository_id, target_comp.path, db)
        introducing = hist.get("introducing_commit")
        if isinstance(introducing, dict):
            origin_commit = introducing.get("commit_hash")
        elif isinstance(introducing, str):
            origin_commit = introducing
    except Exception:
        pass

    return ComponentDetailResponse(
        repository_id=repository_id,
        name=target_comp.name,
        path=target_comp.path,
        dominant_role=target_comp.dominant_role,
        symbol_roles=target_comp.symbol_roles,
        symbol_count=target_comp.symbol_count,
        file_count=target_comp.file_count,
        files=target_comp.files,
        symbols=comp_symbols,
        dependencies=target_comp.dependencies,
        inbound_callers=target_comp.inbound_callers,
        tested_by=target_comp.tested_by,
        test_coverage_status=target_comp.test_coverage_status,
        origin_commit=origin_commit,
    )


@router.get("/{repository_id}/context-brief", response_model=ContextBriefResponse)
async def get_repository_context_brief(
    repository_id: uuid.UUID,
    component: Optional[str] = Query(None, description="Optional component or file path filter"),
    db: AsyncSession = Depends(get_db),
) -> ContextBriefResponse:
    repo = await db.get(Repository, repository_id)
    if not repo:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Repository not found",
        )

    files_stmt = select(SourceFile).where(SourceFile.repository_id == repository_id)
    files = list((await db.execute(files_stmt)).scalars().all())

    symbols_stmt = select(Symbol).where(Symbol.repository_id == repository_id)
    symbols = list((await db.execute(symbols_stmt)).scalars().all())

    deps_stmt = select(CodeDependency).where(CodeDependency.repository_id == repository_id)
    deps = list((await db.execute(deps_stmt)).scalars().all())

    # Build relationship graph
    file_symbols: dict[uuid.UUID, list[Symbol]] = {f.id: [] for f in files}
    for s in symbols:
        if s.file_id in file_symbols:
            file_symbols[s.file_id].append(s)

    file_deps: dict[uuid.UUID, list[CodeDependency]] = {f.id: [] for f in files}
    for d in deps:
        if d.source_file_id in file_deps:
            file_deps[d.source_file_id].append(d)

    parsed_files = [
        ParsedFileResult(
            path=f.path,
            language=f.language,
            symbols=[
                ExtractedSymbol(
                    name=s.name,
                    kind=s.kind.value,
                    line_start=s.line_start,
                    line_end=s.line_end,
                    signature=s.signature,
                    docstring=s.docstring,
                )
                for s in file_symbols.get(f.id, [])
            ],
            dependencies=[
                ExtractedDependency(
                    target_path=d.target_path,
                    imported_symbol=d.imported_symbol,
                    kind=d.kind.value,
                )
                for d in file_deps.get(f.id, [])
            ],
        )
        for f in files
    ]

    analyzer = RelationshipAnalyzer()
    arch = analyzer.analyze_repository(parsed_files)

    builder = CurrentSystemContextBuilder()
    files_dict = [{"id": f.id, "path": f.path, "language": f.language} for f in files]
    symbols_dict = [
        {
            "id": s.id,
            "file_id": s.file_id,
            "name": s.name,
            "kind": s.kind.value,
            "line_start": s.line_start,
            "line_end": s.line_end,
            "signature": s.signature,
        }
        for s in symbols
    ]
    deps_dict = [
        {
            "source_file_id": d.source_file_id,
            "target_path": d.target_path,
            "imported_symbol": d.imported_symbol,
            "kind": d.kind.value,
        }
        for d in deps
    ]
    rels_dict = [
        {
            "source_name": r.source_name,
            "source_path": r.source_path,
            "target_name": r.target_name,
            "target_path": r.target_path,
            "type": r.type,
        }
        for r in arch.relationships
    ]

    # Fetch Historical & Engineering Enrichments
    (
        hist_changes,
        rel_prs,
        rel_issues,
        eng_docs,
        design_constraints,
    ) = await _fetch_context_enrichments(db, repository_id, component)

    # Construct Canonical ProjectContext
    target_type = "component" if component else "repository"
    target_name = component if component else repo.full_name
    proj_ctx = builder.build_project_context(
        target_id=str(repo.id),
        target_name=target_name,
        target_type=target_type,
        files=files_dict,
        symbols=symbols_dict,
        dependencies=deps_dict,
        relationships=rels_dict,
        component_filter=component,
        historical_changes=hist_changes,
        related_prs=rel_prs,
        related_issues=rel_issues,
        documents=eng_docs,
        design_constraints=design_constraints,
    )

    project_context_read = ProjectContextRead.model_validate(proj_ctx.to_dict())

    # Build component list
    components_list = [
        ComponentBriefSchema(
            name=c.name,
            path=c.path,
            language="typescript",
            symbol_count=c.symbol_count,
            symbols=[],
            dependencies=[
                {"target": d, "kind": "internal", "confidence": "1.0"} for d in c.dependencies
            ],
            callers=[],
            tests=[c.tested_by] if c.tested_by else [],
            human_summary=f"Component `{c.name}` with {c.symbol_count} symbols.",
            llm_context=f"COMPONENT: {c.name} | SYMBOLS: {c.symbol_count}",
        )
        for c in arch.major_components
    ]

    return ContextBriefResponse(
        repository_id=repo.id,
        full_name=repo.full_name,
        file_count=len(files),
        symbol_count=len(symbols),
        dependency_count=len(deps),
        languages=arch.languages,
        components=components_list,
        human_summary=proj_ctx.to_human_markdown(),
        llm_context=proj_ctx.to_llm_prompt(),
        project_context=project_context_read,
    )


async def _fetch_context_enrichments(
    db: AsyncSession,
    repository_id: uuid.UUID,
    component: Optional[str] = None,
) -> tuple[List[dict], List[dict], List[dict], List[dict], List[dict]]:
    """Helper to query historical commits, PRs, issues, docs, and constraints for context builder."""
    # Commits & File Changes
    commits_stmt = (
        select(Commit)
        .where(Commit.repository_id == repository_id)
        .order_by(Commit.committed_at.desc())
        .limit(100)
    )
    db_commits = list((await db.execute(commits_stmt)).scalars().all())
    commit_ids = [c.id for c in db_commits]

    db_file_changes: List[CommitFileChange] = []
    if commit_ids:
        file_changes_stmt = select(CommitFileChange).where(
            CommitFileChange.commit_id.in_(commit_ids)
        )
        db_file_changes = list((await db.execute(file_changes_stmt)).scalars().all())

    changes_by_commit: dict[uuid.UUID, List[CommitFileChange]] = {}
    for fc in db_file_changes:
        changes_by_commit.setdefault(fc.commit_id, []).append(fc)

    historical_changes = []
    for c in db_commits:
        fcs = changes_by_commit.get(c.id, [])
        files_changed = [fc.file_path for fc in fcs]
        if component and files_changed:
            if not any(f.startswith(component) for f in files_changed):
                continue
        is_intro = any(fc.change_type == ChangeType.ADDED for fc in fcs)
        historical_changes.append(
            {
                "commit_hash": c.commit_hash,
                "message": c.message,
                "author": c.author_name,
                "committed_at": c.committed_at.isoformat() if c.committed_at else "",
                "change_type": "added" if is_intro else "modified",
                "files_changed": files_changed,
                "is_introducing": is_intro,
            }
        )

    # PRs
    prs_stmt = (
        select(PullRequest)
        .where(PullRequest.repository_id == repository_id)
        .order_by(PullRequest.number.desc())
        .limit(50)
    )
    db_prs = list((await db.execute(prs_stmt)).scalars().all())
    prs = [
        {
            "pr_number": p.number,
            "title": p.title,
            "state": p.state.value if hasattr(p.state, "value") else str(p.state),
            "author": p.author,
            "merged_at": p.merged_at.isoformat() if p.merged_at else None,
            "url": getattr(p, "html_url", None),
            "linked_issue_numbers": [],
        }
        for p in db_prs
    ]

    # Issues
    issues_stmt = (
        select(Issue)
        .where(Issue.repository_id == repository_id)
        .order_by(Issue.number.desc())
        .limit(50)
    )
    db_issues = list((await db.execute(issues_stmt)).scalars().all())
    issues = [
        {
            "issue_number": i.number,
            "title": i.title,
            "state": i.state.value if hasattr(i.state, "value") else str(i.state),
            "author": i.author,
            "closed_at": i.closed_at.isoformat() if i.closed_at else None,
            "labels": i.labels or [],
            "url": getattr(i, "html_url", None),
        }
        for i in db_issues
    ]

    # Documents
    docs_stmt = (
        select(EngineeringDocument)
        .where(EngineeringDocument.repository_id == repository_id)
        .order_by(EngineeringDocument.title)
    )
    db_docs = list((await db.execute(docs_stmt)).scalars().all())
    docs = [
        {
            "id": str(d.id),
            "path": d.path,
            "title": d.title,
            "doc_type": d.doc_type.value if hasattr(d.doc_type, "value") else str(d.doc_type),
            "status": (
                d.status.value
                if (d.status and hasattr(d.status, "value"))
                else (str(d.status) if d.status else None)
            ),
            "deciders": d.deciders,
            "summary": d.summary,
        }
        for d in db_docs
    ]

    # Constraints
    constraints_stmt = (
        select(DesignConstraint)
        .where(DesignConstraint.repository_id == repository_id)
        .order_by(DesignConstraint.created_at.desc())
    )
    db_constraints = list((await db.execute(constraints_stmt)).scalars().all())
    constraints = [
        {
            "id": str(dc.id),
            "domain": (dc.category.value if hasattr(dc.category, "value") else str(dc.category)),
            "constraint_text": dc.statement,
            "source_doc_path": dc.source_path,
            "priority": dc.level.value if hasattr(dc.level, "value") else str(dc.level),
            "confidence": dc.confidence,
            "source": str((dc.extra_metadata or {}).get("source", "rfc2119")),
        }
        for dc in db_constraints
    ]

    return historical_changes, prs, issues, docs, constraints


async def _build_repo_project_context(
    db: AsyncSession,
    repo: Repository,
    component: Optional[str] = None,
):
    repository_id = repo.id
    files_stmt = select(SourceFile).where(SourceFile.repository_id == repository_id)
    files = list((await db.execute(files_stmt)).scalars().all())

    symbols_stmt = select(Symbol).where(Symbol.repository_id == repository_id)
    symbols = list((await db.execute(symbols_stmt)).scalars().all())

    deps_stmt = select(CodeDependency).where(CodeDependency.repository_id == repository_id)
    deps = list((await db.execute(deps_stmt)).scalars().all())

    # Build relationship graph
    file_symbols: dict[uuid.UUID, list[Symbol]] = {f.id: [] for f in files}
    for s in symbols:
        if s.file_id in file_symbols:
            file_symbols[s.file_id].append(s)

    file_deps: dict[uuid.UUID, list[CodeDependency]] = {f.id: [] for f in files}
    for d in deps:
        if d.source_file_id in file_deps:
            file_deps[d.source_file_id].append(d)

    parsed_files = [
        ParsedFileResult(
            path=f.path,
            language=f.language,
            symbols=[
                ExtractedSymbol(
                    name=s.name,
                    kind=s.kind.value,
                    line_start=s.line_start,
                    line_end=s.line_end,
                    signature=s.signature,
                    docstring=s.docstring,
                )
                for s in file_symbols.get(f.id, [])
            ],
            dependencies=[
                ExtractedDependency(
                    target_path=d.target_path,
                    imported_symbol=d.imported_symbol,
                    kind=d.kind.value,
                )
                for d in file_deps.get(f.id, [])
            ],
        )
        for f in files
    ]

    analyzer = RelationshipAnalyzer()
    arch = analyzer.analyze_repository(parsed_files)

    builder = CurrentSystemContextBuilder()
    files_dict = [{"id": f.id, "path": f.path, "language": f.language} for f in files]
    symbols_dict = [
        {
            "id": s.id,
            "file_id": s.file_id,
            "name": s.name,
            "kind": s.kind.value,
            "path": next((f.path for f in files if f.id == s.file_id), ""),
            "line_start": s.line_start,
            "line_end": s.line_end,
            "signature": s.signature,
        }
        for s in symbols
    ]
    deps_dict = [
        {
            "source_file_id": d.source_file_id,
            "source_path": d.source_path,
            "target_path": d.target_path,
            "imported_symbol": d.imported_symbol,
            "kind": d.kind.value,
            "confidence": 1.0,
        }
        for d in deps
    ]
    rels_dict = [
        {
            "source_name": r.source_name,
            "source_path": r.source_path,
            "target_name": r.target_name,
            "target_path": r.target_path,
            "type": r.type,
            "confidence": r.confidence,
            "resolution_method": r.resolution_method,
        }
        for r in arch.relationships
    ]

    # Fetch Historical & Engineering Context
    (
        hist_changes,
        rel_prs,
        rel_issues,
        eng_docs,
        design_constraints,
    ) = await _fetch_context_enrichments(db, repository_id, component)

    target_type = "component" if component else "repository"
    target_name = component if component else repo.full_name
    return builder.build_project_context(
        target_id=str(repo.id),
        target_name=target_name,
        target_type=target_type,
        files=files_dict,
        symbols=symbols_dict,
        dependencies=deps_dict,
        relationships=rels_dict,
        component_filter=component,
        historical_changes=hist_changes,
        related_prs=rel_prs,
        related_issues=rel_issues,
        documents=eng_docs,
        design_constraints=design_constraints,
    )


@router.get("/{repository_id}/context", response_model=ProjectContextRead)
async def get_repository_context(
    repository_id: uuid.UUID,
    component: Optional[str] = Query(None, description="Optional component or file path filter"),
    db: AsyncSession = Depends(get_db),
) -> ProjectContextRead:
    """
    Returns the canonical Unified ProjectContext for a repository or component.
    Single source of truth consumed by Human UI and AI/Agent prompt pipelines.
    Enriched with AST entities/relationships, Git history, PRs, Issues, ADRs, and Design Constraints.
    """
    repo = await db.get(Repository, repository_id)
    if not repo:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Repository not found",
        )

    proj_ctx = await _build_repo_project_context(db, repo, component)
    return ProjectContextRead.model_validate(proj_ctx.to_dict())


@router.get(
    "/{repository_id}/architecture/c4",
    response_model=C4ArchitectureExportResponse,
)
@cached_repository_response("c4")
async def get_repository_c4_architecture(
    repository_id: uuid.UUID,
    request: Request,
    component: Optional[str] = Query(None, description="Optional component or file path filter"),
    db: AsyncSession = Depends(get_db),
) -> C4ArchitectureExportResponse:
    """
    Generate clean C4 Container/Component models, Mermaid diagram definitions,
    and portable architecture documentation from canonical ProjectContext.
    """
    repo = await db.get(Repository, repository_id)
    if not repo:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Repository not found",
        )

    proj_ctx = await _build_repo_project_context(db, repo, component)
    model = await C4ArchitectureExporter.export_from_project_context_async(
        proj_ctx,
        repo_name=repo.name,
        repo_description=f"Architecture specification for {repo.full_name}",
    )

    return C4ArchitectureExportResponse(
        repository_id=repository_id,
        system_name=model.system_name,
        system_description=model.system_description,
        persons=[C4PersonSchema(**asdict(p)) for p in model.persons],
        systems=[C4SystemSchema(**asdict(s)) for s in model.systems],
        containers=[
            C4ContainerSchema(
                id=c.id,
                name=c.name,
                technology=c.technology,
                description=c.description,
                container_type=c.container_type,
                path=c.path,
                components=[C4ComponentSchema(**asdict(comp)) for comp in c.components],
            )
            for c in model.containers
        ],
        components=[C4ComponentSchema(**asdict(comp)) for comp in model.components],
        relationships=[C4RelationshipSchema(**asdict(r)) for r in model.relationships],
        constraints=model.constraints,
        diagrams=C4DiagramsSchema(
            context_mermaid=model.to_mermaid_context(),
            container_mermaid=model.to_mermaid_container(),
            component_mermaid=model.to_mermaid_component(),
            flowchart_mermaid=model.to_mermaid_flowchart("TB"),
        ),
        markdown_export=model.to_markdown_document(),
    )


@router.get(
    "/{repository_id}/architecture/export",
)
async def export_repository_architecture(
    repository_id: uuid.UUID,
    format: str = Query("markdown", description="Export format: markdown, mermaid, json, or c4"),
    component: Optional[str] = Query(None, description="Optional component or file path filter"),
    db: AsyncSession = Depends(get_db),
):
    """
    Export portable architectural specification for engineering documentation.
    Supported formats: markdown (GFM document with Mermaid), mermaid (diagram definition), json (C4 model).
    """
    repo = await db.get(Repository, repository_id)
    if not repo:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Repository not found",
        )

    proj_ctx = await _build_repo_project_context(db, repo, component)
    model = await C4ArchitectureExporter.export_from_project_context_async(
        proj_ctx,
        repo_name=repo.name,
        repo_description=f"Architecture specification for {repo.full_name}",
    )

    fmt = format.lower()
    if fmt == "markdown":
        return Response(
            content=model.to_markdown_document(),
            media_type="text/markdown",
            headers={"Content-Disposition": f'attachment; filename="{repo.name}_architecture.md"'},
        )
    elif fmt == "mermaid":
        return Response(
            content=model.to_mermaid_flowchart("TB"),
            media_type="text/vnd.mermaid",
            headers={"Content-Disposition": f'attachment; filename="{repo.name}_architecture.mmd"'},
        )
    elif fmt in ["json", "c4"]:
        return JSONResponse(content=model.to_dict())
    else:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported format '{format}'. Supported formats: markdown, mermaid, json, c4",
        )


@router.get(
    "/{repository_id}/concurrent-overlap",
    response_model=ConcurrentOverlapReportSchema,
)
async def check_repository_concurrent_overlap(
    repository_id: uuid.UUID,
    target_files: List[str] = Query(
        default_factory=list, description="Target file paths to evaluate"
    ),
    db: AsyncSession = Depends(get_db),
) -> ConcurrentOverlapReportSchema:
    """Evaluate concurrent branch overlap against open pull requests for specified target files."""
    repo = await db.get(Repository, repository_id)
    if not repo:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Repository not found",
        )

    clean_targets = []
    for tf in target_files:
        for p in tf.split(","):
            if p.strip():
                clean_targets.append(p.strip())

    detector = ConcurrentOverlapDetector()
    report = await detector.detect_overlaps(
        db=db,
        repository_id=repository_id,
        target_files=clean_targets,
    )
    return ConcurrentOverlapReportSchema(**report.to_dict())
