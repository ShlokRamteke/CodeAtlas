import type {
  HealthResponse,
  Repository,
  InvestigationResponse,
  InvestigationRequest,
  ArchitectureOverview,
  SymbolItem,
  CodeDependencyItem,
  ContextBriefResponse,
  ProjectContext,
  CommitItem,
  FileHistoryResponse,
  ComponentHistoryResponse,
  PullRequestItem,
  IssueItem,
  HistoricalTraceResponse,
  HistoricalEvidenceRecord,
  HistoricalSearchQuery,
  HistoricalSearchResponse,
  HistoricalRetrievalRequest,
  HistoricalRetrievalResponse,
  SymbolHistoryResponse,
  EngineeringDocumentItem,
  EngineeringDocumentDetailItem,
  DesignConstraintItem,
  ADRItem,
  EngineeringSearchResponse,
  EngineeringContextOverviewResponse,
  ComponentMilestoneEvent,
  ComponentTimelineResponse,
  C4ArchitectureExport,
  InvestigationProjectionResponse,
  ReferenceDetailResponse,
  ConcurrentOverlapReport,
  ConcurrentPROverlap,
  ChangeCluster,
  ChangeDecompositionReport,
  CodeOwnershipReport,
  FileOwnership,
  ReviewerRecommendation,
  AuthorCommitStat,
  RepositoryOverviewResponse,
  ComponentDetailResponse,
  TimelineStats,
  RepositoryTimelineResponse,
  RepositoryFileItem,
  PreFlightImpactRequest,
  PreFlightImpactResponse,
  GitHubSessionResponse,
  GitHubInstallation,
  IndexingJob,
  UsageSummary,
} from "@codeatlas/contracts";








const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

async function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  return fetch(input, { credentials: "include", ...init });
}

export async function fetchHealth(): Promise<HealthResponse> {
  try {
    const res = await apiFetch(`${API_BASE}/api/v1/health`, { cache: "no-store" });
    if (!res.ok) {
      return {
        status: "error",
        version: "unknown",
        database: "disconnected",
        timestamp: new Date().toISOString(),
      };
    }
    return await res.json();
  } catch (error) {
    return {
      status: "error",
      version: "offline",
      database: "disconnected",
      timestamp: new Date().toISOString(),
    };
  }
}

function mapRepository(data: any): Repository {
  return {
    id: data.id,
    owner: data.owner,
    name: data.name,
    fullName: data.full_name || data.fullName || `${data.owner}/${data.name}`,
    defaultBranch: data.default_branch || data.defaultBranch || "main",
    status: data.status || "ready",
    indexedAt: data.indexed_at || data.indexedAt,
    fileCount: data.file_count ?? data.fileCount ?? 0,
    symbolCount: data.symbol_count ?? data.symbolCount ?? 0,
    commitCount: data.commit_count ?? data.commitCount ?? 0,
    createdAt: data.created_at || data.createdAt || new Date().toISOString(),
    updatedAt: data.updated_at || data.updatedAt || new Date().toISOString(),
  };
}

export type RepositoriesLoadError = "unauthorized" | "request_failed";

export interface RepositoriesLoadResult {
  repositories: Repository[];
  error: RepositoriesLoadError | null;
  message: string | null;
}

export async function fetchRepositoriesWithStatus(): Promise<RepositoriesLoadResult> {
  try {
    const res = await apiFetch(`${API_BASE}/api/v1/repositories/`, { cache: "no-store" });
    if (res.status === 401 || res.status === 403) {
      return {
        repositories: [],
        error: "unauthorized",
        message: "Your session may have expired. Sign in with GitHub, then retry.",
      };
    }
    if (!res.ok) {
      return {
        repositories: [],
        error: "request_failed",
        message: await readApiError(res, "Could not load repositories."),
      };
    }
    const data = await res.json();
    return {
      repositories: Array.isArray(data) ? data.map(mapRepository) : [],
      error: null,
      message: null,
    };
  } catch (error: any) {
    return {
      repositories: [],
      error: "request_failed",
      message: error?.message || "Could not reach the API.",
    };
  }
}

export async function fetchRepositories(): Promise<Repository[]> {
  return (await fetchRepositoriesWithStatus()).repositories;
}

export async function connectGitHubRepository(
  urlOrSlug: string
): Promise<{ repository: Repository; architecture: ArchitectureOverview } | null> {
  try {
    const res = await apiFetch(`${API_BASE}/api/v1/repositories/connect-github`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url_or_slug: urlOrSlug,
      }),
    });
    if (!res.ok) {
      throw new Error(await readApiError(res, "Failed to connect repository"));
    }
    const data = await res.json();
    return {
      repository: mapRepository(data.repository),

      architecture: {
        repositoryId: data.architecture.repository_id,
        fileCount: data.architecture.file_count,
        symbolCount: data.architecture.symbol_count,
        dependencyCount: data.architecture.dependency_count,
        languages: data.architecture.languages,
        majorComponents: data.architecture.major_components.map((c: any) => ({
          name: c.name,
          path: c.path,
          symbolCount: c.symbol_count,
          dependencies: c.dependencies,
          testedBy: c.tested_by,
        })),
        relationships: data.architecture.relationships.map((r: any) => ({
          sourceName: r.source_name,
          sourcePath: r.source_path,
          targetName: r.target_name,
          targetPath: r.target_path,
          type: r.type,
        })),
      },
    };
  } catch (error: any) {
    console.error("connectGitHubRepository error:", error);
    throw error;
  }
}

function mapIndexingJob(raw: any): IndexingJob {
  return {
    id: raw.id,
    repositoryId: raw.repository_id ?? raw.repositoryId,
    kind: raw.kind ?? "reindex",
    status: raw.status,
    stage: raw.stage,
    progress: raw.progress ?? 0,
    attempts: raw.attempts ?? 0,
    maxAttempts: raw.max_attempts ?? raw.maxAttempts ?? 3,
    error: raw.error ?? undefined,
    createdAt: raw.created_at ?? raw.createdAt,
    startedAt: raw.started_at ?? raw.startedAt ?? undefined,
    completedAt: raw.completed_at ?? raw.completedAt ?? undefined,
  };
}

export function formatApiErrorDetail(value: unknown, fallback: string): string {
  if (typeof value === "string" && value.trim()) return value;
  if (Array.isArray(value)) {
    const messages = value
      .map((item) => formatApiErrorDetail(item, ""))
      .filter(Boolean);
    return messages.length ? messages.join("; ") : fallback;
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if ("detail" in record) return formatApiErrorDetail(record.detail, fallback);
    if ("message" in record) return formatApiErrorDetail(record.message, fallback);
    if ("msg" in record) return formatApiErrorDetail(record.msg, fallback);
    try {
      return JSON.stringify(value);
    } catch {
      return fallback;
    }
  }
  return fallback;
}

async function readApiError(res: Response, fallback: string): Promise<string> {
  try {
    const text = await res.text();
    if (!text) return fallback;
    try {
      const data = JSON.parse(text);
      return formatApiErrorDetail(
        data?.detail ?? data?.message ?? data,
        fallback
      );
    } catch {
      return text;
    }
  } catch {
    return fallback;
  }
}


export async function reindexRepository(repositoryId: string): Promise<IndexingJob | null> {
  try {
    const res = await apiFetch(`${API_BASE}/api/v1/repositories/${repositoryId}/reindex`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });

    if (!res.ok) {
      throw new Error(await readApiError(res, "Failed to queue re-index"));
    }
    return mapIndexingJob(await res.json());
  } catch (error: any) {
    console.error("reindexRepository error:", error);
    throw error;
  }
}

export async function fetchIndexingStatus(repositoryId: string): Promise<IndexingJob | null> {
  try {
    const res = await apiFetch(`${API_BASE}/api/v1/repositories/${repositoryId}/indexing-status`, {
      cache: "no-store",
    });
    if (!res.ok) return null;
    return mapIndexingJob(await res.json());
  } catch {
    return null;
  }
}

export async function waitForIndexingJob(
  repositoryId: string,
  onUpdate?: (job: IndexingJob) => void,
  timeoutMs = 10 * 60 * 1000,
  signal?: AbortSignal,
  pollMs = 1500
): Promise<IndexingJob | null> {
  const deadline = Date.now() + timeoutMs;
  let job = await fetchIndexingStatus(repositoryId);
  while (Date.now() < deadline && !signal?.aborted) {
    if (job) {
      onUpdate?.(job);
      if (job.status === "complete" || job.status === "failed") {
        return job;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
    if (signal?.aborted) return job;
    // A transient network failure returns null; keep polling instead of
    // treating one dropped poll as a failed job.
    const latest = await fetchIndexingStatus(repositoryId);
    if (latest) job = latest;
  }
  return signal?.aborted ? null : job;
}

export async function ingestRepositoryFiles(
  repositoryId: string,
  files: Record<string, string>
): Promise<ArchitectureOverview | null> {
  try {
    const res = await apiFetch(`${API_BASE}/api/v1/repositories/${repositoryId}/ingest`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ files }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return {
      repositoryId: data.repository_id,
      fileCount: data.file_count,
      symbolCount: data.symbol_count,
      dependencyCount: data.dependency_count,
      languages: data.languages,
      majorComponents: data.major_components.map((c: any) => ({
        name: c.name,
        path: c.path,
        symbolCount: c.symbol_count,
        dependencies: c.dependencies,
        testedBy: c.tested_by,
      })),
      relationships: data.relationships.map((r: any) => ({
        sourceName: r.source_name,
        sourcePath: r.source_path,
        targetName: r.target_name,
        targetPath: r.target_path,
        type: r.type,
      })),
    };
  } catch (error) {
    return null;
  }
}

export async function fetchProjectContext(
  repositoryId: string,
  component?: string
): Promise<ProjectContext | null> {
  try {
    const url = new URL(`${API_BASE}/api/v1/repositories/${repositoryId}/context`);
    if (component) url.searchParams.set("component", component);
    const res = await apiFetch(url.toString(), { cache: "no-store" });
    if (!res.ok) return null;
    const data = await res.json();
    return {
      targetType: data.target_type,
      targetId: data.target_id,
      targetName: data.target_name,
      summary: data.summary,
      confidence: data.confidence,
      provenance: data.provenance,
      entities: (data.entities || []).map((e: any) => ({
        id: e.id,
        name: e.name,
        kind: e.kind,
        path: e.path,
        language: e.language,
        signature: e.signature,
        lineStart: e.line_start,
        lineEnd: e.line_end,
        introducingCommit: e.introducing_commit,
        introducingDate: e.introducing_date,
        lastModifiedCommit: e.last_modified_commit,
        lastModifiedDate: e.last_modified_date,
        changeCount: e.change_count,
        activeAuthors: e.active_authors,
        relatedAdrs: e.related_adrs,
      })),
      relationships: (data.relationships || []).map((r: any) => ({
        sourceName: r.source_name,
        sourcePath: r.source_path,
        targetName: r.target_name,
        targetPath: r.target_path,
        type: r.type,
        confidence: r.confidence,
        resolutionMethod: r.resolution_method,
      })),
      evidence: (data.evidence || []).map((ev: any) => ({
        id: ev.id,
        sourcePath: ev.source_path,
        kind: ev.kind,
        content: ev.content,
        confidence: ev.confidence,
        provenance: ev.provenance,
      })),
      unknowns: (data.unknowns || []).map((u: any) => ({
        kind: u.kind,
        target: u.target,
        description: u.description,
        severity: u.severity,
      })),
      historicalChanges: (data.historical_changes || []).map((c: any) => ({
        commitHash: c.commit_hash,
        message: c.message,
        author: c.author,
        committedAt: c.committed_at,
        changeType: c.change_type,
        filesChanged: c.files_changed,
        isIntroducing: c.is_introducing,
        prNumber: c.pr_number,
      })),
      relatedPrs: (data.related_prs || []).map((p: any) => ({
        prNumber: p.pr_number,
        title: p.title,
        state: p.state,
        author: p.author,
        mergedAt: p.merged_at,
        url: p.url,
        linkedIssueNumbers: p.linked_issue_numbers,
      })),
      relatedIssues: (data.related_issues || []).map((i: any) => ({
        issueNumber: i.issue_number,
        title: i.title,
        state: i.state,
        author: i.author,
        closedAt: i.closed_at,
        labels: i.labels,
        url: i.url,
      })),
      documents: (data.documents || []).map((d: any) => ({
        id: d.id,
        path: d.path,
        title: d.title,
        docType: d.doc_type,
        status: d.status,
        deciders: d.deciders,
        summary: d.summary,
      })),
      designConstraints: (data.design_constraints || []).map((dc: any) => ({
        id: dc.id,
        domain: dc.domain,
        constraintText: dc.constraint_text,
        sourceDocPath: dc.source_doc_path,
        priority: dc.priority,
        confidence: dc.confidence,
        source: dc.source,
      })),
      humanMarkdown: data.human_markdown,
      llmPromptContext: data.llm_prompt_context,
    };
  } catch (error) {
    return null;
  }
}

export async function fetchRepositoryContextBrief(
  repositoryId: string,
  component?: string
): Promise<ContextBriefResponse | null> {
  try {
    const url = new URL(`${API_BASE}/api/v1/repositories/${repositoryId}/context-brief`);
    if (component) url.searchParams.set("component", component);
    const res = await apiFetch(url.toString(), { cache: "no-store" });
    if (!res.ok) return null;
    const data = await res.json();
    return {
      repositoryId: data.repository_id,
      fullName: data.full_name,
      fileCount: data.file_count,
      symbolCount: data.symbol_count,
      dependencyCount: data.dependency_count,
      languages: data.languages,
      components: data.components.map((c: any) => ({
        name: c.name,
        path: c.path,
        language: c.language,
        symbolCount: c.symbol_count,
        symbols: c.symbols,
        dependencies: c.dependencies,
        callers: c.callers,
        tests: c.tests,
        humanSummary: c.human_summary,
        llmContext: c.llm_context,
      })),
      humanSummary: data.human_summary,
      llmContext: data.llm_context,
    };
  } catch (error) {
    return null;
  }
}


export async function fetchRepositoryArchitecture(
  repositoryId: string
): Promise<ArchitectureOverview | null> {

  try {
    const res = await apiFetch(`${API_BASE}/api/v1/repositories/${repositoryId}/architecture`, {
      cache: "no-store",
    });
    if (!res.ok) return null;
    const data = await res.json();
    return {
      repositoryId: data.repository_id,
      fileCount: data.file_count,
      symbolCount: data.symbol_count,
      dependencyCount: data.dependency_count,
      languages: data.languages,
      majorComponents: data.major_components.map((c: any) => ({
        name: c.name,
        path: c.path,
        symbolCount: c.symbol_count,
        fileCount: c.file_count,
        dependencies: c.dependencies || [],
        testedBy: c.tested_by,
        dominantRole: c.dominant_role,
        symbolRoles: c.symbol_roles || {},
        inboundCallers: c.inbound_callers || [],
        files: c.files || [],
        testCoverageStatus: c.test_coverage_status || "untested",
      })),
      relationships: data.relationships.map((r: any) => ({
        sourceName: r.source_name,
        sourcePath: r.source_path,
        targetName: r.target_name,
        targetPath: r.target_path,
        type: r.type,
      })),
    };
  } catch (error) {
    return null;
  }
}

export async function fetchComponentDetail(
  repositoryId: string,
  componentPath: string
): Promise<ComponentDetailResponse | null> {
  try {
    const encodedPath = encodeURIComponent(componentPath).replace(/%2F/g, "/");
    const res = await apiFetch(
      `${API_BASE}/api/v1/repositories/${repositoryId}/components/${encodedPath}/overview`,
      {
        cache: "no-store",
      }
    );
    if (!res.ok) return null;
    const data = await res.json();
    return {
      repositoryId: data.repository_id,
      name: data.name,
      path: data.path,
      dominantRole: data.dominant_role,
      symbolRoles: data.symbol_roles || {},
      symbolCount: data.symbol_count,
      fileCount: data.file_count,
      files: data.files || [],
      symbols: (data.symbols || []).map((s: any) => ({
        id: s.id,
        fileId: s.file_id,
        filePath: s.file_path,
        name: s.name,
        kind: s.kind,
        lineStart: s.line_start,
        lineEnd: s.line_end,
        signature: s.signature,
        docstring: s.docstring,
        architecturalRole: s.architectural_role,
      })),
      dependencies: data.dependencies || [],
      inboundCallers: data.inbound_callers || [],
      testedBy: data.tested_by,
      testCoverageStatus: data.test_coverage_status || "untested",
      originCommit: data.origin_commit,
    };
  } catch (error) {
    return null;
  }
}

export async function fetchRepositoryOverview(
  repositoryId: string
): Promise<RepositoryOverviewResponse | null> {
  try {
    const res = await apiFetch(`${API_BASE}/api/v1/repositories/${repositoryId}/overview`, {
      cache: "no-store",
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (error) {
    return null;
  }
}

export async function fetchRepositoryFiles(
  repositoryId: string,
  search?: string,
  language?: string
): Promise<RepositoryFileItem[]> {
  try {
    const params = new URLSearchParams();
    if (search) params.append("search", search);
    if (language) params.append("language", language);
    const res = await apiFetch(
      `${API_BASE}/api/v1/repositories/${repositoryId}/files?${params.toString()}`,
      { cache: "no-store" }
    );
    if (!res.ok) return [];
    const data = await res.json();
    return data.map((f: any) => ({
      id: f.id,
      repositoryId: f.repository_id,
      path: f.path,
      language: f.language,
      sizeBytes: f.size_bytes,
      symbolCount: f.symbol_count ?? 0,
    }));
  } catch (error) {
    return [];
  }
}

export async function fetchRepositorySymbols(
  repositoryId: string,
  name?: string,
  kind?: string,
  role?: string
): Promise<SymbolItem[]> {
  try {
    const params = new URLSearchParams();
    if (name) params.append("name", name);
    if (kind) params.append("kind", kind);
    if (role) params.append("role", role);
    const res = await apiFetch(
      `${API_BASE}/api/v1/repositories/${repositoryId}/symbols?${params.toString()}`,
      { cache: "no-store" }
    );
    if (!res.ok) return [];
    const data = await res.json();
    return data.map((s: any) => ({
      id: s.id,
      fileId: s.file_id,
      repositoryId: s.repository_id,
      name: s.name,
      kind: s.kind,
      lineStart: s.line_start,
      lineEnd: s.line_end,
      signature: s.signature,
      docstring: s.docstring,
      architecturalRole: s.architectural_role,
      filePath: s.file_path || s.filePath || null,
      createdAt: s.created_at,
    }));
  } catch (error) {
    return [];
  }
}


export async function fetchRepositoryDependencies(
  repositoryId: string,
  sourcePath?: string
): Promise<CodeDependencyItem[]> {
  try {
    const params = new URLSearchParams();
    if (sourcePath) params.append("source_path", sourcePath);
    const res = await apiFetch(
      `${API_BASE}/api/v1/repositories/${repositoryId}/dependencies?${params.toString()}`,
      { cache: "no-store" }
    );
    if (!res.ok) return [];
    const data = await res.json();
    return data.map((d: any) => ({
      id: d.id,
      sourceFileId: d.source_file_id,
      sourcePath: d.source_path,
      targetPath: d.target_path,
      importedSymbol: d.imported_symbol,
      kind: d.kind,
    }));
  } catch (error) {
    return [];
  }
}

function mapInvestigation(data: any): InvestigationResponse {
  return {
    id: data.id,
    repositoryId: data.repository_id,
    query: data.query,
    type: data.type,
    status: data.status,
    summary: data.summary || "",
    answer: data.answer || "",
    evidence: (data.evidence || []).map((e: any) => ({
      id: e.id,
      sourceType: e.source_type,
      sourceId: e.source_id,
      title: e.title,
      snippet: e.snippet,
      path: e.path,
      lineStart: e.line_start,
      lineEnd: e.line_end,
      confidence: e.confidence ?? 1.0,
      metadata: e.extra_metadata,
    })),
    claims: (data.claims || []).map((c: any) => ({
      id: c.id,
      classification: c.classification,
      statement: c.statement,
      evidenceIds: c.evidence_ids || [],
      confidence: typeof c.confidence === "number" ? c.confidence : undefined,
      supportStatus:
        c.support_status === "supported" ||
        c.support_status === "unsupported" ||
        c.support_status === "not_checked"
          ? c.support_status
          : c.supportStatus === "supported" ||
              c.supportStatus === "unsupported" ||
              c.supportStatus === "not_checked"
            ? c.supportStatus
            : "not_checked",
      supportReason: c.support_reason ?? c.supportReason ?? null,
    })),
    tokenUsage: data.token_usage ? {
      promptTokens: data.token_usage.prompt_tokens || 0,
      completionTokens: data.token_usage.completion_tokens || 0,
      totalTokens: data.token_usage.total_tokens || 0,
      isFallback: Boolean(
        data.token_usage.is_fallback ||
        (data.token_usage.total_tokens === 0 && data.status === "completed") ||
        (data.claims && data.claims.some((c: any) => c.id && String(c.id).includes("fallback")))
      ),
      fallbackReason: data.token_usage.fallback_reason || (
        data.token_usage.total_tokens === 0 && data.status === "completed"
          ? "AI model reasoning timed out or was unavailable; pre-change brief synthesized using deterministic code analysis"
          : undefined
      ),
    } : undefined,
    latencyMs: data.latency_ms,
    createdAt: data.created_at,
  };
}

export async function createInvestigation(
  data: InvestigationRequest
): Promise<InvestigationResponse | null> {
  try {
    const res = await apiFetch(`${API_BASE}/api/v1/investigations/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        repository_id: data.repositoryId,
        query: data.query,
        type: data.type || "before_change",
        target_path: data.targetPath,
        target_symbol: data.targetSymbol,
        diff: data.diff,
      }),
    });
    if (!res.ok) return null;
    const raw = await res.json();
    return mapInvestigation(raw);
  } catch (error) {
    return null;
  }
}

export async function runInvestigation(
  investigationId: string,
  targetPath?: string,
  targetSymbol?: string,
  diff?: string
): Promise<InvestigationResponse | null> {
  try {
    const res = await apiFetch(`${API_BASE}/api/v1/investigations/${investigationId}/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        target_path: targetPath,
        target_symbol: targetSymbol,
        diff: diff,
      }),
    });
    if (!res.ok) return null;
    const raw = await res.json();
    return mapInvestigation(raw);
  } catch (error) {
    return null;
  }
}

export async function fetchRepositoryInvestigations(
  repositoryId: string
): Promise<InvestigationResponse[]> {
  try {
    const res = await apiFetch(`${API_BASE}/api/v1/investigations/repository/${repositoryId}`, {
      cache: "no-store",
    });
    if (!res.ok) return [];
    const list = await res.json();
    return list.map(mapInvestigation);
  } catch (error) {
    return [];
  }
}

export async function previewInvestigationIntent(
  query: string,
  targetPath?: string,
  targetSymbol?: string
): Promise<any | null> {
  try {
    const url = new URL(`${API_BASE}/api/v1/investigations/preview-intent`);
    url.searchParams.set("query", query);
    if (targetPath) url.searchParams.set("target_path", targetPath);
    if (targetSymbol) url.searchParams.set("target_symbol", targetSymbol);
    const res = await apiFetch(url.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (error) {
    return null;
  }
}

export async function previewInvestigationImpact(
  payload: PreFlightImpactRequest
): Promise<PreFlightImpactResponse | null> {
  try {
    const res = await apiFetch(`${API_BASE}/api/v1/investigations/preview-impact`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        repository_id: payload.repositoryId,
        query: payload.query,
        target_path: payload.targetPath,
        target_symbol: payload.targetSymbol,
        target_files: payload.targetFiles || [],
        diff: payload.diff,
      }),
    });
    if (!res.ok) return null;
    const raw = await res.json();
    return {
      normalizedIntent: {
        rawQuery: raw.normalized_intent?.raw_query || "",
        actionVerbs: raw.normalized_intent?.action_verbs || [],
        targetFiles: raw.normalized_intent?.target_files || [],
        targetSymbols: raw.normalized_intent?.target_symbols || [],
        targetComponents: raw.normalized_intent?.target_components || [],
        intentSummary: raw.normalized_intent?.intent_summary || "",
        isAmbiguous: !!raw.normalized_intent?.is_ambiguous,
      },
      targetFiles: raw.target_files || [],
      targetSymbols: raw.target_symbols || [],
      blastRadius: raw.blast_radius || {},
      guardingTests: raw.guarding_tests || {},
      changeRisk: raw.change_risk || {},
      concurrentOverlaps: raw.concurrent_overlaps || {},
      governingConstraintsCount: raw.governing_constraints_count ?? 0,
      estimatedModelCalls: raw.estimated_model_calls ?? 1,
    };
  } catch (error) {
    return null;
  }
}


export async function fetchInvestigationProjection(
  investigationId: string,
  format: "json" | "markdown" = "json",
  tokenBudget?: number
): Promise<InvestigationProjectionResponse | null> {
  try {
    const url = new URL(`${API_BASE}/api/v1/investigations/${investigationId}/projection`);
    url.searchParams.set("format", format);
    if (tokenBudget !== undefined && tokenBudget !== null) {
      url.searchParams.set("token_budget", tokenBudget.toString());
    }
    const res = await apiFetch(url.toString(), { cache: "no-store" });
    if (!res.ok) return null;
    const raw = await res.json();
    return {
      investigationId: raw.investigation_id,
      format: raw.format,
      tokenBudget: raw.token_budget,
      estimatedTokens: raw.estimated_tokens,
      isDistilled: raw.is_distilled,
      shedTier: raw.shed_tier,
      omittedCount: raw.omitted_count,
      omissions: (raw.omissions || []).map((o: any) => ({
        refId: o.ref_id,
        markerType: o.marker_type,
        title: o.title,
        summary: o.summary,
      })),
      contentText: raw.content_text,
      contentJson: raw.content_json,
    };
  } catch (error) {
    return null;
  }
}

export async function fetchInvestigationReference(
  investigationId: string,
  refId: string
): Promise<ReferenceDetailResponse | null> {
  try {
    const url = `${API_BASE}/api/v1/investigations/${investigationId}/references/${encodeURIComponent(refId)}`;
    const res = await apiFetch(url, { cache: "no-store" });
    if (!res.ok) return null;
    const raw = await res.json();
    return {
      refId: raw.ref_id,
      markerType: raw.marker_type,
      title: raw.title,
      summary: raw.summary,
      originalPayload: raw.original_payload || {},
    };
  } catch (error) {
    return null;
  }
}

export async function fetchInvestigationConcurrentOverlap(
  investigationId: string
): Promise<ConcurrentOverlapReport | null> {
  try {
    const url = `${API_BASE}/api/v1/investigations/${investigationId}/concurrent-overlap`;
    const res = await apiFetch(url, { cache: "no-store" });
    if (!res.ok) return null;
    const raw = await res.json();
    return {
      totalOpenPrs: raw.total_open_prs,
      overlappingPrCount: raw.overlapping_pr_count,
      hasDirectConflicts: raw.has_direct_conflicts,
      hasBlastConflicts: raw.has_blast_conflicts,
      highestRiskLevel: raw.highest_risk_level,
      overlappingPrs: (raw.overlapping_prs || []).map((p: any) => ({
        prNumber: p.pr_number,
        prTitle: p.pr_title,
        prAuthor: p.pr_author,
        prHtmlUrl: p.pr_html_url,
        headBranch: p.head_branch,
        baseBranch: p.base_branch,
        overlapType: p.overlap_type,
        directOverlappingFiles: p.direct_overlapping_files || [],
        blastOverlappingFiles: p.blast_overlapping_files || [],
        overlappingFiles: p.overlapping_files || [],
        riskLevel: p.risk_level,
        recommendation: p.recommendation,
      })),
      targetFilesAnalyzed: raw.target_files_analyzed || [],
      blastRadiusFilesAnalyzed: raw.blast_radius_files_analyzed || [],
      summary: raw.summary || "",
    };
  } catch (error) {
    return null;
  }
}

export async function fetchInvestigationDecomposition(
  investigationId: string
): Promise<ChangeDecompositionReport | null> {
  try {
    const url = `${API_BASE}/api/v1/investigations/${investigationId}/decomposition`;
    const res = await apiFetch(url, { cache: "no-store" });
    if (!res.ok) return null;
    const raw = await res.json();
    return {
      targetFiles: raw.target_files || [],
      totalFiles: raw.total_files || 0,
      componentCount: raw.component_count || 0,
      isDecomposable: Boolean(raw.is_decomposable),
      modularityScore: raw.modularity_score || 0.0,
      clusters: (raw.clusters || []).map((c: any) => ({
        clusterId: c.cluster_id,
        name: c.name,
        dominantComponent: c.dominant_component,
        files: c.files || [],
        internalEdgeCount: c.internal_edge_count || 0,
        externalDependencies: c.external_dependencies || [],
        suggestedPrTitle: c.suggested_pr_title || "",
        suggestedBranchName: c.suggested_branch_name || "",
        rationale: c.rationale || "",
        recommendedOrder: c.recommended_order || 1,
      })),
      summary: raw.summary || "",
    };
  } catch (error) {
    return null;
  }
}

export async function fetchInvestigationOwnership(
  investigationId: string
): Promise<CodeOwnershipReport | null> {
  try {
    const url = `${API_BASE}/api/v1/investigations/${investigationId}/ownership`;
    const res = await apiFetch(url, { cache: "no-store" });
    if (!res.ok) return null;
    const raw = await res.json();
    return {
      target_files: raw.target_files || [],
      blast_radius_files: raw.blast_radius_files || [],
      file_ownerships: (raw.file_ownerships || []).map((fo: any) => ({
        file_path: fo.file_path,
        total_commits: fo.total_commits || 0,
        primary_owner: fo.primary_owner || null,
        co_owners: fo.co_owners || [],
        all_contributors: fo.all_contributors || [],
        ownership_level: fo.ownership_level || "DIFFUSED",
        bus_factor: fo.bus_factor || 1,
      })),
      recommended_reviewers: (raw.recommended_reviewers || []).map((r: any) => ({
        author_name: r.author_name,
        author_email: r.author_email,
        score: r.score || 0.0,
        role: r.role || "COMPONENT_EXPERT",
        rationale: r.rationale || "",
        target_files_owned: r.target_files_owned || [],
        blast_radius_files_owned: r.blast_radius_files_owned || [],
        commits_count: r.commits_count || 0,
        days_since_last_commit: r.days_since_last_commit,
      })),
      overall_bus_factor: raw.overall_bus_factor || 1,
      knowledge_loss_warnings: raw.knowledge_loss_warnings || [],
      summary: raw.summary || "",
    };
  } catch (error) {
    return null;
  }
}


export async function fetchRepositoryCommits(
  repositoryId: string,
  filePath?: string,
  author?: string
): Promise<CommitItem[]> {
  try {
    const url = new URL(`${API_BASE}/api/v1/repositories/${repositoryId}/commits`);
    if (filePath) url.searchParams.set("file_path", filePath);
    if (author) url.searchParams.set("author", author);
    const res = await apiFetch(url.toString(), { cache: "no-store" });
    if (!res.ok) return [];
    const data = await res.json();
    return data.map((c: any) => ({
      id: c.id,
      repositoryId: c.repository_id,
      commitHash: c.commit_hash,
      authorName: c.author_name,
      authorEmail: c.author_email,
      committedAt: c.committed_at,
      message: c.message,
      filesChangedCount: c.files_changed_count,
      insertions: c.insertions,
      deletions: c.deletions,
      commitIntent: c.commit_intent,
      isDefectFix: c.is_defect_fix,
      fileChanges: (c.file_changes || []).map((fc: any) => ({
        id: fc.id,
        commitId: fc.commit_id,
        filePath: fc.file_path,
        changeType: fc.change_type,
        insertions: fc.insertions,
        deletions: fc.deletions,
        oldPath: fc.old_path,
      })),
      linkedPullRequests: (c.linked_pull_requests || []).map((pl: any) => ({
        prNumber: pl.pr_number,
        linkType: pl.link_type,
        rawReference: pl.raw_reference,
        confidence: pl.confidence,
        title: pl.title,
        state: pl.state,
        author: pl.author,
        mergedAt: pl.merged_at,
        labels: pl.labels || [],
        htmlUrl: pl.html_url,
      })),
      linkedIssues: (c.linked_issues || []).map((il: any) => ({
        issueNumber: il.issue_number,
        linkType: il.link_type,
        rawReference: il.raw_reference,
        confidence: il.confidence,
        title: il.title,
        state: il.state,
        author: il.author,
        closedAt: il.closed_at,
        labels: il.labels || [],
        htmlUrl: il.html_url,
      })),
    }));
  } catch (error) {
    return [];
  }
}

export async function fetchRepositoryPullRequests(
  repositoryId: string,
  state?: string
): Promise<PullRequestItem[]> {
  try {
    const url = new URL(`${API_BASE}/api/v1/repositories/${repositoryId}/pull-requests`);
    if (state) url.searchParams.set("state", state);
    const res = await apiFetch(url.toString(), { cache: "no-store" });
    if (!res.ok) return [];
    const data = await res.json();
    return data.map((p: any) => ({
      id: p.id,
      repositoryId: p.repository_id,
      number: p.number,
      title: p.title,
      body: p.body,
      state: p.state,
      author: p.author,
      mergedAt: p.merged_at,
      closedAt: p.closed_at,
      labels: p.labels || [],
      htmlUrl: p.html_url,
      createdAt: p.created_at,
      linkedIssues: (p.linked_issues || []).map((il: any) => ({
        issueNumber: il.issue_number,
        linkType: il.link_type,
        rawReference: il.raw_reference,
        confidence: il.confidence,
        title: il.title,
        state: il.state,
        author: il.author,
        closedAt: il.closed_at,
        labels: il.labels || [],
        htmlUrl: il.html_url,
      })),
      linkedCommits: p.linked_commits || [],
    }));
  } catch (error) {
    return [];
  }
}

export async function fetchRepositoryIssues(
  repositoryId: string,
  state?: string
): Promise<IssueItem[]> {
  try {
    const url = new URL(`${API_BASE}/api/v1/repositories/${repositoryId}/issues`);
    if (state) url.searchParams.set("state", state);
    const res = await apiFetch(url.toString(), { cache: "no-store" });
    if (!res.ok) return [];
    const data = await res.json();
    return data.map((i: any) => ({
      id: i.id,
      repositoryId: i.repository_id,
      number: i.number,
      title: i.title,
      body: i.body,
      state: i.state,
      author: i.author,
      closedAt: i.closed_at,
      labels: i.labels || [],
      htmlUrl: i.html_url,
      createdAt: i.created_at,
      linkedPullRequests: (i.linked_pull_requests || []).map((pl: any) => ({
        prNumber: pl.pr_number,
        linkType: pl.link_type,
        rawReference: pl.raw_reference,
        confidence: pl.confidence,
        title: pl.title,
        state: pl.state,
        author: pl.author,
        mergedAt: pl.merged_at,
        labels: pl.labels || [],
        htmlUrl: pl.html_url,
      })),
      linkedCommits: i.linked_commits || [],
    }));
  } catch (error) {
    return [];
  }
}

export async function fetchHistoricalTrace(
  repositoryId: string,
  filePath: string
): Promise<HistoricalTraceResponse | null> {
  try {
    const res = await apiFetch(
      `${API_BASE}/api/v1/repositories/${repositoryId}/trace/${encodeURIComponent(filePath)}`,
      { cache: "no-store" }
    );
    if (!res.ok) return null;
    const data = await res.json();
    return {
      filePath: data.file_path,
      totalCommits: data.total_commits,
      totalPullRequests: data.total_pull_requests,
      totalIssues: data.total_issues,
      traceChain: (data.trace_chain || []).map((tc: any) => ({
        commitHash: tc.commit_hash,
        authorName: tc.author_name,
        committedAt: tc.committed_at,
        message: tc.message,
        changeType: tc.change_type,
        insertions: tc.insertions,
        deletions: tc.deletions,
        linkedPullRequests: tc.linked_pull_requests || [],
        linkedIssues: tc.linked_issues || [],
      })),
      allPullRequests: data.all_pull_requests || [],
      allIssues: data.all_issues || [],
    };
  } catch (error) {
    return null;
  }
}

export async function fetchFileHistory(
  repositoryId: string,
  filePath: string
): Promise<FileHistoryResponse | null> {
  try {
    const res = await apiFetch(
      `${API_BASE}/api/v1/repositories/${repositoryId}/files/${encodeURIComponent(filePath)}/history`,
      { cache: "no-store" }
    );
    if (!res.ok) return null;
    return await res.json();
  } catch (error) {
    return null;
  }
}

export async function fetchComponentHistory(
  repositoryId: string,
  componentPath: string
): Promise<ComponentHistoryResponse | null> {
  try {
    const res = await apiFetch(
      `${API_BASE}/api/v1/repositories/${repositoryId}/components/${encodeURIComponent(componentPath)}/history`,
      { cache: "no-store" }
    );
    if (!res.ok) return null;
    return await res.json();
  } catch (error) {
    return null;
  }
}

function mapMilestoneEvent(m: any): ComponentMilestoneEvent {
  return {
    id: m.id,
    eventType: m.event_type || m.eventType,
    title: m.title,
    summary: m.summary,
    timestamp: m.timestamp,
    author: m.author,
    commitHash: m.commit_hash || m.commitHash,
    commitIntent: m.commit_intent || m.commitIntent,
    isDefectFix: m.is_defect_fix !== undefined ? m.is_defect_fix : m.isDefectFix,
    insertions: m.insertions,
    deletions: m.deletions,
    filesChanged: m.files_changed || m.filesChanged,
    touchedFiles: m.touched_files || m.touchedFiles || [],
    linkedPullRequests: m.linked_pull_requests || m.linkedPullRequests || [],
    linkedIssues: m.linked_issues || m.linkedIssues || [],
    linkedAdrs: m.linked_adrs || m.linkedAdrs || [],
    citations: m.citations || [],
  };
}

function mapTimelineStats(s: any): TimelineStats | null {
  if (!s) return null;
  return {
    totalMilestones: s.total_milestones ?? s.totalMilestones ?? 0,
    totalCommits: s.total_commits ?? s.totalCommits ?? 0,
    totalInsertions: s.total_insertions ?? s.totalInsertions ?? 0,
    totalDeletions: s.total_deletions ?? s.totalDeletions ?? 0,
    netChurn: s.net_churn ?? s.netChurn ?? 0,
    defectFixesCount: s.defect_fixes_count ?? s.defectFixesCount ?? 0,
    adrsCount: s.adrs_count ?? s.adrsCount ?? 0,
    activeAuthorsCount: s.active_authors_count ?? s.activeAuthorsCount ?? 0,
    milestoneBreakdown: s.milestone_breakdown ?? s.milestoneBreakdown ?? {},
    dateRange: {
      start: s.date_range?.start ?? s.dateRange?.start ?? null,
      end: s.date_range?.end ?? s.dateRange?.end ?? null,
    },
    velocity: (s.velocity || []).map((v: any) => ({
      month: v.month,
      totalEvents: v.total_events ?? v.totalEvents ?? 0,
      features: v.features ?? 0,
      bugFixes: v.bug_fixes ?? v.bugFixes ?? 0,
      refactors: v.refactors ?? 0,
      adrs: v.adrs ?? 0,
      insertions: v.insertions ?? 0,
      deletions: v.deletions ?? 0,
    })),
  };
}

export async function fetchComponentTimeline(
  repositoryId: string,
  componentPath: string
): Promise<ComponentTimelineResponse | null> {
  try {
    const res = await apiFetch(
      `${API_BASE}/api/v1/repositories/${repositoryId}/components/${encodeURIComponent(componentPath)}/timeline`,
      { cache: "no-store" }
    );
    if (!res.ok) return null;
    const data = await res.json();
    return {
      repositoryId: data.repository_id || data.repositoryId,
      componentPath: data.component_path || data.componentPath,
      totalEvents: data.total_events || data.totalEvents || 0,
      introducingEvent: data.introducing_event ? mapMilestoneEvent(data.introducing_event) : null,
      milestones: (data.milestones || []).map(mapMilestoneEvent),
      summary: data.summary || "",
      topAuthors: (data.top_authors || data.topAuthors || []).map((a: any) => ({
        name: a.name,
        commits: a.commits,
      })),
      stats: mapTimelineStats(data.stats),
    };
  } catch (error) {
    return null;
  }
}

export async function fetchRepositoryTimeline(
  repositoryId: string,
  componentPath?: string
): Promise<RepositoryTimelineResponse | null> {
  try {
    const url = new URL(`${API_BASE}/api/v1/repositories/${repositoryId}/timeline`);
    if (componentPath && componentPath !== "all") {
      url.searchParams.set("component_path", componentPath);
    }
    const res = await apiFetch(url.toString(), { cache: "no-store" });
    if (!res.ok) return null;
    const data = await res.json();
    return {
      repositoryId: data.repository_id || data.repositoryId,
      componentPath: data.component_path || data.componentPath || "all",
      totalEvents: data.total_events || data.totalEvents || 0,
      introducingEvent: data.introducing_event ? mapMilestoneEvent(data.introducing_event) : null,
      milestones: (data.milestones || []).map(mapMilestoneEvent),
      summary: data.summary || "",
      topAuthors: (data.top_authors || data.topAuthors || []).map((a: any) => ({
        name: a.name,
        commits: a.commits,
      })),
      stats: mapTimelineStats(data.stats),
    };
  } catch (error) {
    return null;
  }
}

export async function ingestRepositoryCommits(
  repositoryId: string,
  commits: any[]
): Promise<boolean> {
  try {
    const res = await apiFetch(`${API_BASE}/api/v1/repositories/${repositoryId}/commits/ingest`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ commits }),
    });
    return res.ok;
  } catch (error) {
    return false;
  }
}

export async function ingestRepositoryPullRequests(
  repositoryId: string,
  pullRequests: any[]
): Promise<boolean> {
  try {
    const res = await apiFetch(`${API_BASE}/api/v1/repositories/${repositoryId}/pull-requests/ingest`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pull_requests: pullRequests }),
    });
    return res.ok;
  } catch (error) {
    return false;
  }
}

export async function ingestRepositoryIssues(
  repositoryId: string,
  issues: any[]
): Promise<boolean> {
  try {
    const res = await apiFetch(`${API_BASE}/api/v1/repositories/${repositoryId}/issues/ingest`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ issues }),
    });
    return res.ok;
  } catch (error) {
    return false;
  }
}

export async function searchHistory(
  repositoryId: string,
  params: HistoricalSearchQuery = {}
): Promise<HistoricalSearchResponse | null> {
  try {
    const url = new URL(`${API_BASE}/api/v1/repositories/${repositoryId}/history/search`);
    if (params.query) url.searchParams.set("query", params.query);
    if (params.author) url.searchParams.set("author", params.author);
    if (params.filePath) url.searchParams.set("file_path", params.filePath);
    if (params.state) url.searchParams.set("state", params.state);
    if (params.label) url.searchParams.set("label", params.label);
    if (params.since) url.searchParams.set("since", params.since);
    if (params.until) url.searchParams.set("until", params.until);
    if (params.limit) url.searchParams.set("limit", params.limit.toString());

    const res = await apiFetch(url.toString(), { cache: "no-store" });
    if (!res.ok) return null;
    const data = await res.json();

    return {
      repositoryId: data.repository_id,
      query: data.query,
      totalCommits: data.total_commits,
      totalPullRequests: data.total_pull_requests,
      totalIssues: data.total_issues,
      commits: (data.commits || []).map((c: any) => ({
        id: c.id,
        repositoryId: c.repository_id,
        commitHash: c.commit_hash,
        authorName: c.author_name,
        authorEmail: c.author_email,
        committedAt: c.committed_at,
        message: c.message,
        filesChangedCount: c.files_changed_count,
        insertions: c.insertions,
        deletions: c.deletions,
        fileChanges: (c.file_changes || []).map((fc: any) => ({
          id: fc.id,
          commitId: fc.commit_id,
          filePath: fc.file_path,
          changeType: fc.change_type,
          insertions: fc.insertions,
          deletions: fc.deletions,
          oldPath: fc.old_path,
        })),
        linkedPullRequests: (c.linked_pull_requests || []).map((pr: any) => ({
          prNumber: pr.pr_number,
          linkType: pr.link_type,
          rawReference: pr.raw_reference,
          confidence: pr.confidence,
          title: pr.title,
          state: pr.state,
          author: pr.author,
          mergedAt: pr.merged_at,
          labels: pr.labels || [],
          htmlUrl: pr.html_url,
        })),
        linkedIssues: (c.linked_issues || []).map((iss: any) => ({
          issueNumber: iss.issue_number,
          linkType: iss.link_type,
          rawReference: iss.raw_reference,
          confidence: iss.confidence,
          title: iss.title,
          state: iss.state,
          author: iss.author,
          closedAt: iss.closed_at,
          labels: iss.labels || [],
          htmlUrl: iss.html_url,
        })),
      })),
      pullRequests: (data.pull_requests || []).map((pr: any) => ({
        id: pr.id,
        repositoryId: pr.repository_id,
        number: pr.number,
        title: pr.title,
        body: pr.body,
        state: pr.state,
        author: pr.author,
        mergedAt: pr.merged_at,
        closedAt: pr.closed_at,
        labels: pr.labels || [],
        htmlUrl: pr.html_url,
        createdAt: pr.created_at,
        linkedIssues: (pr.linked_issues || []).map((iss: any) => ({
          issueNumber: iss.issue_number,
          linkType: iss.link_type,
          rawReference: iss.raw_reference,
          confidence: iss.confidence,
          title: iss.title,
          state: iss.state,
          author: iss.author,
          closedAt: iss.closed_at,
          labels: iss.labels || [],
          htmlUrl: iss.html_url,
        })),
        linkedCommits: pr.linked_commits || [],
      })),
      issues: (data.issues || []).map((iss: any) => ({
        id: iss.id,
        repositoryId: iss.repository_id,
        number: iss.number,
        title: iss.title,
        body: iss.body,
        state: iss.state,
        author: iss.author,
        closedAt: iss.closed_at,
        labels: iss.labels || [],
        htmlUrl: iss.html_url,
        createdAt: iss.created_at,
        linkedPullRequests: (iss.linked_pull_requests || []).map((pr: any) => ({
          prNumber: pr.pr_number,
          linkType: pr.link_type,
          rawReference: pr.raw_reference,
          confidence: pr.confidence,
          title: pr.title,
          state: pr.state,
          author: pr.author,
          mergedAt: pr.merged_at,
          labels: pr.labels || [],
          htmlUrl: pr.html_url,
        })),
        linkedCommits: iss.linked_commits || [],
      })),
    };
  } catch (error) {
    return null;
  }
}

export async function retrieveHistoricalEvidence(
  repositoryId: string,
  payload: HistoricalRetrievalRequest
): Promise<HistoricalRetrievalResponse | null> {
  try {
    const res = await apiFetch(`${API_BASE}/api/v1/repositories/${repositoryId}/history/retrieve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: payload.query,
        component_path: payload.componentPath,
        file_path: payload.filePath,
        symbol_name: payload.symbolName,
        author: payload.author,
        since: payload.since,
        until: payload.until,
        source_types: payload.sourceTypes,
        limit: payload.limit || 25,
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return {
      repositoryId: data.repository_id,
      query: data.query,
      scope: data.scope || {},
      totalEvidenceCount: data.total_evidence_count,
      evidence: (data.evidence || []).map((e: any) => ({
        id: e.id,
        sourceType: e.source_type,
        sourceId: e.source_id,
        title: e.title,
        snippet: e.snippet,
        author: e.author,
        timestamp: e.timestamp,
        confidence: e.confidence,
        score: e.score,
        metadata: e.metadata || {},
        citations: e.citations || [],
      })),
      summary: data.summary,
    };
  } catch (error) {
    return null;
  }
}

export async function getSymbolHistory(
  repositoryId: string,
  symbolName: string,
  filePath?: string
): Promise<SymbolHistoryResponse | null> {
  try {
    const url = new URL(
      `${API_BASE}/api/v1/repositories/${repositoryId}/symbols/${encodeURIComponent(symbolName)}/history`
    );
    if (filePath) url.searchParams.set("file_path", filePath);

    const res = await apiFetch(url.toString(), { cache: "no-store" });
    if (!res.ok) return null;
    const data = await res.json();
    return {
      symbolName: data.symbol_name,
      filePath: data.file_path,
      lineStart: data.line_start,
      lineEnd: data.line_end,
      introducingCommit: data.introducing_commit,
      totalCommits: data.total_commits,
      commits: data.commits || [],
      linkedPullRequests: data.linked_pull_requests || [],
      linkedIssues: data.linked_issues || [],
      evolutionTimeline: data.evolution_timeline || [],
    };
  } catch (error) {
    return null;
  }
}

export async function fetchEngineeringOverview(
  repositoryId: string
): Promise<EngineeringContextOverviewResponse | null> {
  try {
    const res = await apiFetch(
      `${API_BASE}/api/v1/repositories/${repositoryId}/engineering/overview`,
      { cache: "no-store" }
    );
    if (!res.ok) return null;
    const data = await res.json();
    return {
      repositoryId: data.repository_id,
      totalDocs: data.total_docs,
      totalAdrs: data.total_adrs,
      totalConstraints: data.total_constraints,
      docsByType: data.docs_by_type || {},
      constraintsByCategory: data.constraints_by_category || {},
      adrs: (data.adrs || []).map((a: any) => ({
        id: a.id,
        repositoryId: a.repository_id,
        path: a.path,
        title: a.title,
        status: a.status,
        deciders: a.deciders,
        summary: a.summary,
        createdAt: a.created_at,
        updatedAt: a.updated_at,
      })),
      topConstraints: (data.top_constraints || []).map((c: any) => ({
        id: c.id,
        repositoryId: c.repository_id,
        documentId: c.document_id,
        category: c.category,
        level: c.level,
        title: c.title,
        statement: c.statement,
        sourcePath: c.source_path,
        lineStart: c.line_start,
        lineEnd: c.line_end,
        confidence: c.confidence,
        extraMetadata: c.extra_metadata || {},
        createdAt: c.created_at,
      })),
    };
  } catch (error) {
    return null;
  }
}

export async function fetchEngineeringDocs(
  repositoryId: string,
  docType?: string
): Promise<EngineeringDocumentItem[]> {
  try {
    const url = new URL(`${API_BASE}/api/v1/repositories/${repositoryId}/engineering/docs`);
    if (docType) url.searchParams.set("doc_type", docType);
    const res = await apiFetch(url.toString(), { cache: "no-store" });
    if (!res.ok) return [];
    const data = await res.json();
    return data.map((d: any) => ({
      id: d.id,
      repositoryId: d.repository_id,
      path: d.path,
      docType: d.doc_type,
      title: d.title,
      format: d.format,
      contentHash: d.content_hash,
      status: d.status,
      deciders: d.deciders,
      summary: d.summary,
      extraMetadata: d.extra_metadata || {},
      createdAt: d.created_at,
      updatedAt: d.updated_at,
    }));
  } catch (error) {
    return [];
  }
}

export async function fetchEngineeringDocDetail(
  repositoryId: string,
  docId: string
): Promise<EngineeringDocumentDetailItem | null> {
  try {
    const res = await apiFetch(
      `${API_BASE}/api/v1/repositories/${repositoryId}/engineering/docs/${docId}`,
      { cache: "no-store" }
    );
    if (!res.ok) return null;
    const d = await res.json();
    return {
      id: d.id,
      repositoryId: d.repository_id,
      path: d.path,
      docType: d.doc_type,
      title: d.title,
      format: d.format,
      contentHash: d.content_hash,
      status: d.status,
      deciders: d.deciders,
      summary: d.summary,
      rawContent: d.raw_content,
      extraMetadata: d.extra_metadata || {},
      createdAt: d.created_at,
      updatedAt: d.updated_at,
      constraints: (d.constraints || []).map((c: any) => ({
        id: c.id,
        repositoryId: c.repository_id,
        documentId: c.document_id,
        category: c.category,
        level: c.level,
        title: c.title,
        statement: c.statement,
        sourcePath: c.source_path,
        lineStart: c.line_start,
        lineEnd: c.line_end,
        confidence: c.confidence,
        extraMetadata: c.extra_metadata || {},
        createdAt: c.created_at,
      })),
    };
  } catch (error) {
    return null;
  }
}

export async function fetchADRs(
  repositoryId: string,
  status?: string
): Promise<ADRItem[]> {
  try {
    const url = new URL(`${API_BASE}/api/v1/repositories/${repositoryId}/engineering/adrs`);
    if (status) url.searchParams.set("adr_status", status);
    const res = await apiFetch(url.toString(), { cache: "no-store" });
    if (!res.ok) return [];
    const data = await res.json();
    return data.map((a: any) => ({
      id: a.id,
      repositoryId: a.repository_id,
      path: a.path,
      title: a.title,
      status: a.status,
      deciders: a.deciders,
      summary: a.summary,
      createdAt: a.created_at,
      updatedAt: a.updated_at,
    }));
  } catch (error) {
    return [];
  }
}

export async function fetchDesignConstraints(
  repositoryId: string,
  category?: string,
  level?: string,
  sourcePath?: string
): Promise<DesignConstraintItem[]> {
  try {
    const url = new URL(`${API_BASE}/api/v1/repositories/${repositoryId}/engineering/constraints`);
    if (category) url.searchParams.set("category", category);
    if (level) url.searchParams.set("level", level);
    if (sourcePath) url.searchParams.set("source_path", sourcePath);
    const res = await apiFetch(url.toString(), { cache: "no-store" });
    if (!res.ok) return [];
    const data = await res.json();
    return data.map((c: any) => ({
      id: c.id,
      repositoryId: c.repository_id,
      documentId: c.document_id,
      category: c.category,
      level: c.level,
      title: c.title,
      statement: c.statement,
      sourcePath: c.source_path,
      lineStart: c.line_start,
      lineEnd: c.line_end,
      confidence: c.confidence,
      extraMetadata: c.extra_metadata || {},
      createdAt: c.created_at,
    }));
  } catch (error) {
    return [];
  }
}

export async function searchEngineeringContext(
  repositoryId: string,
  query: string
): Promise<EngineeringSearchResponse | null> {
  try {
    const url = new URL(`${API_BASE}/api/v1/repositories/${repositoryId}/engineering/search`);
    url.searchParams.set("q", query);
    const res = await apiFetch(url.toString(), { cache: "no-store" });
    if (!res.ok) return null;
    const data = await res.json();
    return {
      repositoryId: data.repository_id,
      query: data.query,
      totalMatches: data.total_matches,
      docs: data.docs || [],
      constraints: data.constraints || [],
    };
  } catch (error) {
    return null;
  }
}

export async function ingestEngineeringDocs(
  repositoryId: string,
  files: Record<string, string>
): Promise<{ success: boolean; message: string; docCount: number; constraintCount: number }> {
  try {
    const res = await apiFetch(`${API_BASE}/api/v1/repositories/${repositoryId}/engineering/ingest`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ files }),
    });
    if (!res.ok) {
      return { success: false, message: `Failed with status ${res.status}`, docCount: 0, constraintCount: 0 };
    }
    const data = await res.json();
    return {
      success: true,
      message: data.message,
      docCount: data.indexed_doc_count,
      constraintCount: data.total_constraints_count,
    };
  } catch (error: any) {
    return { success: false, message: error.message || "Network error", docCount: 0, constraintCount: 0 };
  }
}

export async function fetchRepositoryC4Architecture(
  repositoryId: string,
  component?: string
): Promise<C4ArchitectureExport | null> {
  try {
    const params = new URLSearchParams();
    if (component) params.append("component", component);
    const url = `${API_BASE}/api/v1/repositories/${repositoryId}/architecture/c4${
      params.toString() ? `?${params.toString()}` : ""
    }`;
    const res = await apiFetch(url, { cache: "no-store" });
    if (!res.ok) return null;
    return await res.json();
  } catch (error) {
    return null;
  }
}

export function exportRepositoryArchitectureUrl(
  repositoryId: string,
  format: "markdown" | "mermaid" | "json" | "c4" = "markdown",
  component?: string
): string {
  const params = new URLSearchParams({ format });
  if (component) params.append("component", component);
  return `${API_BASE}/api/v1/repositories/${repositoryId}/architecture/export?${params.toString()}`;
}

// ---------------------------------------------------------------------------
// GitHub App integration (read-only)
// ---------------------------------------------------------------------------

function mapGitHubInstallation(raw: any): GitHubInstallation {
  return {
    installationId: raw.installation_id ?? raw.installationId,
    accountLogin: raw.account_login ?? raw.accountLogin,
    accountType: raw.account_type ?? raw.accountType ?? "User",
    repositorySelection: raw.repository_selection ?? raw.repositorySelection ?? "selected",
    readOnly: raw.read_only ?? raw.readOnly ?? true,
    suspended: raw.suspended ?? false,
    repositoriesCount: raw.repositories_count ?? raw.repositoriesCount ?? 0,
  };
}

export async function fetchGitHubSession(): Promise<GitHubSessionResponse | null> {
  try {
    const res = await apiFetch(`${API_BASE}/api/v1/github/session`, {
      cache: "no-store",
      credentials: "include",
    });
    if (!res.ok) return null;
    const data = await res.json();
    return {
      authenticated: Boolean(data.authenticated),
      user: data.user
        ? {
            id: data.user.id,
            login: data.user.login,
            avatarUrl: data.user.avatar_url || data.user.avatarUrl,
            htmlUrl: data.user.html_url || data.user.htmlUrl,
          }
        : undefined,
      installations: Array.isArray(data.installations)
        ? data.installations.map(mapGitHubInstallation)
        : [],
      appConfigured: Boolean(data.app_configured ?? data.appConfigured),
      oauthConfigured: Boolean(data.oauth_configured ?? data.oauthConfigured),
    };
  } catch {
    return null;
  }
}

export function githubOAuthStartUrl(nextPath = "/"): string {
  return `${API_BASE}/api/v1/github/oauth/start?next=${encodeURIComponent(nextPath)}`;
}

export function githubInstallStartUrl(nextPath = "/"): string {
  return `${API_BASE}/api/v1/github/install/start?next=${encodeURIComponent(nextPath)}`;
}

export interface InstallationRepository {
  fullName: string;
  repositoryId: string | null;
  status: string | null;
  syncStatus: string;
  indexedAt: string | null;
  fileCount: number;
  symbolCount: number;
}

export async function fetchInstallationRepositories(
  installationId: number
): Promise<InstallationRepository[]> {
  try {
    const res = await apiFetch(
      `${API_BASE}/api/v1/github/installations/${installationId}/repositories`,
      { method: "GET" }
    );
    if (!res.ok) return [];
    const data = await res.json();
    return (data || []).map((raw: any) => ({
      fullName: raw.full_name,
      repositoryId: raw.repository_id ?? null,
      status: raw.status ?? null,
      syncStatus: raw.sync_status ?? "pending",
      indexedAt: raw.indexed_at ?? null,
      fileCount: raw.file_count ?? 0,
      symbolCount: raw.symbol_count ?? 0,
    }));
  } catch (error) {
    console.error("fetchInstallationRepositories error:", error);
    return [];
  }
}

export async function logoutGitHub(): Promise<void> {
  await apiFetch(`${API_BASE}/api/v1/github/logout`, {
    method: "POST",
    credentials: "include",
  });
}

// ---------------------------------------------------------------------------
// LLM usage & cost controls
// ---------------------------------------------------------------------------

export async function fetchUsageSummary(): Promise<UsageSummary | null> {
  try {
    const res = await apiFetch(`${API_BASE}/api/v1/usage/summary`, { cache: "no-store" });
    if (!res.ok) return null;
    const data = await res.json();
    return {
      tenantId: data.tenant_id ?? data.tenantId,
      periodStart: data.period_start ?? data.periodStart,
      periodEnd: data.period_end ?? data.periodEnd,
      promptTokens: data.prompt_tokens ?? data.promptTokens ?? 0,
      completionTokens: data.completion_tokens ?? data.completionTokens ?? 0,
      totalTokens: data.total_tokens ?? data.totalTokens ?? 0,
      modelCalls: data.model_calls ?? data.modelCalls ?? 0,
      costUsd: data.cost_usd ?? data.costUsd ?? 0,
      investigationCount: data.investigation_count ?? data.investigationCount ?? 0,
      monthlyTokenBudget: data.monthly_token_budget ?? data.monthlyTokenBudget ?? 0,
      monthlyCostBudgetUsd: data.monthly_cost_budget_usd ?? data.monthlyCostBudgetUsd ?? 0,
      tokenBudgetUsedPercent:
        data.token_budget_used_percent ?? data.tokenBudgetUsedPercent ?? 0,
      costBudgetUsedPercent:
        data.cost_budget_used_percent ?? data.costBudgetUsedPercent ?? 0,
      byModel: Array.isArray(data.by_model)
        ? data.by_model.map((m: any) => ({
            provider: m.provider,
            model: m.model,
            totalTokens: m.total_tokens ?? m.totalTokens ?? 0,
            modelCalls: m.model_calls ?? m.modelCalls ?? 0,
            costUsd: m.cost_usd ?? m.costUsd ?? 0,
          }))
        : [],
    };
  } catch {
    return null;
  }
}
