"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  Activity,
  Sparkles,
  Route,
  CheckCircle2,
  AlertCircle,
  FileCode,
  GitCommit,
  BookOpen,
  ShieldAlert,
  ShieldCheck,
  ExternalLink,
  ListChecks,
  Landmark,
  GitPullRequest,
  Code2,
  Copy,
  Check,
  Eye,
  Sliders,
  X,
  Split,
  GitBranch,
  Users,
  Loader2,
  ChevronDown,
  ChevronUp,
  Mail,
  Network,
  Target,
  Download,
  Square,
  CheckSquare,
  Boxes,
  History,
} from "lucide-react";
import type {
  ArchitectureOverview,
  CodeDependencyItem,
  InvestigationResponse,
  Repository,
  InvestigationProjectionResponse,
  ReferenceDetailResponse,
  CodeOwnershipReport,
  EvidenceItem,
} from "@codeatlas/contracts";
import {
  createInvestigation,
  runInvestigation,
  fetchRepositoryInvestigations,
  fetchInvestigationProjection,
  fetchInvestigationReference,
  fetchInvestigationOwnership,
  fetchRepositoryDependencies,
} from "@/lib/api";
import { InvestigationEntryFlow } from "./InvestigationEntryFlow";
import { MarkdownRenderer } from "./MarkdownRenderer";
import { claimProvenance, evidenceLink } from "@/lib/evidenceLinks";
import {
  buildBriefSummary,
  claimSupportStatus,
  deriveClaimEvidenceGaps,
  deriveRoleImpacts,
  deriveUnindexedDependencies,
  extractClaimGroundingReport,
  formatGroundingReason,
  summarizeClaimConfidence,
  summarizeClaimVerification,
} from "@/lib/investigationRisk";
import { highlightCode } from "@/lib/syntaxHighlight";
import { copyText } from "@/lib/clipboard";
import { humanPlainText, humanTitle } from "@/lib/humanText";
import { HumanText } from "./HumanText";

interface PreChangeInvestigationViewerProps {
  repository: Repository;
  initialTargetPath?: string;
  architecture?: ArchitectureOverview | null;
  onNavigateTab?: (tab: string, target?: string) => void;
}

interface RiskAlert {
  id: string;
  severity: "high" | "medium" | "low";
  title: string;
  description: string;
  remediation?: string;
  items?: string[];
}

function isFallbackInvestigation(inv: InvestigationResponse | null): boolean {
  if (!inv) return false;
  const isCompleted = inv.status.toLowerCase() === "completed";
  if (!isCompleted) return false;
  if (inv.tokenUsage?.isFallback) return true;
  if (inv.tokenUsage && inv.tokenUsage.totalTokens === 0) return true;
  if (
    inv.claims &&
    inv.claims.some(
      (c) => c.id.includes("fallback") || c.statement.startsWith("Change targets")
    )
  ) {
    return true;
  }
  return false;
}

const BRIEF_SECTIONS = [
  { id: "brief-signals", label: "Signals" },
  { id: "brief-blueprint", label: "Blueprint & blast radius" },
  { id: "brief-tests", label: "Guarding tests" },
  { id: "brief-invariants", label: "Invariants & overlaps" },
  { id: "brief-ownership", label: "Ownership" },
  { id: "brief-claims", label: "Claims" },
] as const;

export function PreChangeInvestigationViewer({
  repository,
  initialTargetPath,
  architecture,
  onNavigateTab,
}: PreChangeInvestigationViewerProps) {
  const [investigations, setInvestigations] = useState<InvestigationResponse[]>([]);
  const [selectedInv, setSelectedInv] = useState<InvestigationResponse | null>(null);
  const [loadingList, setLoadingList] = useState(false);
  const [editingPlan, setEditingPlan] = useState(false);
  const [activeBriefSection, setActiveBriefSection] = useState<string | null>(
    BRIEF_SECTIONS[0].id
  );
  const briefRef = useRef<HTMLDivElement>(null);

  const [running, setRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Projection and Token Budget state
  const [activeTab, setActiveTab] = useState<"visual" | "markdown" | "json">("visual");
  const [markdownRenderMode, setMarkdownRenderMode] = useState<"rendered" | "raw">("rendered");
  const [tokenBudget, setTokenBudget] = useState<number | null>(null);
  const [projection, setProjection] = useState<InvestigationProjectionResponse | null>(null);
  const [loadingProjection, setLoadingProjection] = useState(false);
  const [projectionError, setProjectionError] = useState<string | null>(null);
  const [projectionReload, setProjectionReload] = useState(0);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [inspectRef, setInspectRef] = useState<ReferenceDetailResponse | null>(null);
  const [loadingRef, setLoadingRef] = useState(false);
  const [refError, setRefError] = useState<string | null>(null);
  const refCloseRef = useRef<HTMLButtonElement | null>(null);
  const [sourceEvidence, setSourceEvidence] = useState<EvidenceItem | null>(null);
  const sourceCloseRef = useRef<HTMLButtonElement | null>(null);
  const [riskAlertsDismissed, setRiskAlertsDismissed] = useState(false);
  const [targetDependencies, setTargetDependencies] = useState<CodeDependencyItem[]>([]);

  // Interactive checklist state
  const [checkedItems, setCheckedItems] = useState<Record<string, boolean>>({});

  // Progressive Disclosure Secondary Drawers State
  const [showKameiMathDrawer, setShowKameiMathDrawer] = useState(false);
  const [showDecompositionDrawer, setShowDecompositionDrawer] = useState(false);
  const [showFileOwnershipDrawer, setShowFileOwnershipDrawer] = useState(false);
  const [showEvidenceDrawer, setShowEvidenceDrawer] = useState(false);

  // Ownership state
  const [ownershipReport, setOwnershipReport] = useState<CodeOwnershipReport | null>(null);
  const [loadingOwnership, setLoadingOwnership] = useState(false);

  // Close either modal on Escape key
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (inspectRef) setInspectRef(null);
      if (sourceEvidence) setSourceEvidence(null);
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [inspectRef, sourceEvidence]);

  // Move focus into the source inspector and restore it on dismiss.
  useEffect(() => {
    if (!sourceEvidence) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    sourceCloseRef.current?.focus();
    return () => previousFocus?.focus?.();
  }, [sourceEvidence]);

  // Move focus into the reference inspector and restore it on dismiss.
  useEffect(() => {
    if (!inspectRef) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    refCloseRef.current?.focus();
    return () => previousFocus?.focus?.();
  }, [inspectRef]);

  // Reset checklist and drawer states when switching investigation
  useEffect(() => {
    setCheckedItems({});
    setShowKameiMathDrawer(false);
    setShowFileOwnershipDrawer(false);
    setShowEvidenceDrawer(false);
    setSourceEvidence(null);
    setInspectRef(null);
    setRefError(null);
    setRiskAlertsDismissed(false);
    setTargetDependencies([]);
  }, [selectedInv?.id]);

  // Load ownership report for selected investigation
  useEffect(() => {
    if (!selectedInv) {
      setOwnershipReport(null);
      setLoadingOwnership(false);
      return;
    }

    const ownershipEv = selectedInv.evidence?.find(
      (e) => e.sourceId === "code-ownership" || e.sourceId === "code-ownership-report"
    );
    if (ownershipEv && ownershipEv.metadata) {
      const meta = ownershipEv.metadata as any;
      setLoadingOwnership(false);
      setOwnershipReport({
        target_files: meta.target_files || meta.targetFiles || [],
        blast_radius_files: meta.blast_radius_files || meta.blastRadiusFiles || [],
        file_ownerships: meta.file_ownerships || meta.fileOwnerships || [],
        recommended_reviewers: meta.recommended_reviewers || meta.recommendedReviewers || [],
        overall_bus_factor: meta.overall_bus_factor ?? meta.overallBusFactor ?? 1,
        knowledge_loss_warnings: meta.knowledge_loss_warnings || meta.knowledgeLossWarnings || [],
        summary: meta.summary || "",
      });
      return;
    }

    let cancelled = false;
    async function loadOwnership() {
      setLoadingOwnership(true);
      try {
        const rep = await fetchInvestigationOwnership(selectedInv!.id);
        if (!cancelled) setOwnershipReport(rep);
      } finally {
        if (!cancelled) setLoadingOwnership(false);
      }
    }
    loadOwnership();
    return () => {
      cancelled = true;
    };
  }, [selectedInv?.id, selectedInv?.evidence]);

  // Load repository investigations
  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoadingList(true);
      try {
        const items = await fetchRepositoryInvestigations(repository.id);
        if (cancelled) return;
        setInvestigations(items);
        if (items.length > 0) {
          setSelectedInv(items[0]);
        } else {
          setSelectedInv(null);
        }
      } finally {
        if (!cancelled) setLoadingList(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [repository.id]);

  // Fetch projection on tab / budget / selectedInv change
  useEffect(() => {
    if (!selectedInv) {
      setProjection(null);
      setProjectionError(null);
      setLoadingProjection(false);
      return;
    }
    let cancelled = false;
    async function loadProj() {
      setLoadingProjection(true);
      setProjectionError(null);
      const fmt = activeTab === "markdown" ? "markdown" : "json";
      try {
        const proj = await fetchInvestigationProjection(
          selectedInv!.id,
          fmt,
          tokenBudget !== null ? tokenBudget : undefined
        );
        if (cancelled) return;
        setProjection(proj);
        if (!proj) setProjectionError("Could not load the projected brief.");
      } catch {
        if (!cancelled) setProjectionError("Could not load the projected brief.");
      } finally {
        if (!cancelled) setLoadingProjection(false);
      }
    }
    loadProj();
    return () => {
      cancelled = true;
    };
  }, [selectedInv?.id, tokenBudget, activeTab, projectionReload]);

  async function handleOpenReference(refId: string) {
    if (!selectedInv) return;
    setLoadingRef(true);
    setRefError(null);
    try {
      const detail = await fetchInvestigationReference(selectedInv.id, refId);
      if (detail) {
        setInspectRef(detail);
      } else {
        setRefError("Could not load that omitted reference.");
      }
    } catch {
      setRefError("Could not load that omitted reference.");
    } finally {
      setLoadingRef(false);
    }
  }

  async function handleCopyText(text: string, key = "main") {
    if (!(await copyText(text))) return;
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
  }

  function handleDownloadProjection() {
    if (!projection || !selectedInv) return;
    const ext = activeTab === "markdown" ? "md" : "json";
    const mime = activeTab === "markdown" ? "text/markdown" : "application/json";
    const blob = new Blob([projection.contentText], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `pre-change-brief-${selectedInv.id.slice(0, 8)}.${ext}`;
    a.click();
    // Revoke after the click tick so Safari has time to start the download.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  function toggleChecklistItem(key: string) {
    setCheckedItems((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  async function handleRunInvestigation(params: {
    query: string;
    targetPath?: string;
    targetSymbol?: string;
    targetFiles?: string[];
    diff?: string;
  }) {
    if (running || !params.query.trim()) return;

    setRunning(true);
    setErrorMsg(null);

    try {
      const created = await createInvestigation({
        repositoryId: repository.id,
        query: params.query.trim(),
        type: "before_change",
        targetPath: params.targetPath?.trim() || undefined,
        targetSymbol: params.targetSymbol?.trim() || undefined,
        diff: params.diff?.trim() || undefined,
      });

      if (!created) {
        throw new Error("Failed to initialize investigation");
      }

      const executed = await runInvestigation(
        created.id,
        params.targetPath?.trim() || undefined,
        params.targetSymbol?.trim() || undefined,
        params.diff?.trim() || undefined
      );

      if (!executed) {
        throw new Error("Investigation engine run failed");
      }

      setInvestigations((prev) => [executed, ...prev]);
      setSelectedInv(executed);
      setEditingPlan(false);
      // Refresh from the server so the history can never lag behind a completed run.
      const refreshed = await fetchRepositoryInvestigations(repository.id);
      if (refreshed.length > 0) {
        setInvestigations(refreshed);
        setSelectedInv(
          refreshed.find((item) => item.id === executed.id) ?? refreshed[0]
        );
      }
    } catch (err: any) {
      setErrorMsg(err.message || "Investigation failed to execute");
    } finally {
      setRunning(false);
    }
  }

  // Synthesize structured signals from evidence & projection for the selected investigation
  const synthesizedBrief = useMemo(() => {
    if (!selectedInv) return null;

    const evList = selectedInv.evidence || [];
    const projJson = (projection?.contentJson || {}) as any;

    // 1. Blast Radius
    const blastEv = evList.find(
      (e) =>
        e.sourceId === "blast-radius-analysis" || e.sourceId === "blast-radius-upstream"
    );
    const blastMeta = (blastEv?.metadata || {}) as any;
    const upstreamCallers: any[] =
      blastMeta.upstream_callers ||
      blastMeta.upstreamCallers ||
      (projJson.blast_radius?.callers || []).map((p: string) => ({ path: p, depth: 1 }));
    const downstreamDeps: any[] =
      blastMeta.downstream_dependencies || blastMeta.downstreamDependencies || [];
    const affectedComponents: string[] =
      blastMeta.affected_components ||
      blastMeta.affectedComponents ||
      projJson.blast_radius?.affected_components ||
      [];
    const targetFiles: string[] =
      blastMeta.target_files ||
      blastMeta.targetFiles ||
      projJson.targets?.files ||
      evList
        .filter((e) => e.sourceType === "code" && e.path)
        .map((e) => e.path as string)
        .filter((v, i, a) => a.indexOf(v) === i);
    const totalAffectedCount: number =
      blastMeta.total_affected_count ??
      blastMeta.totalAffectedCount ??
      blastMeta.affected_count ??
      upstreamCallers.length + downstreamDeps.length;

    // 2. Quantitative Change Risk (Kamei)
    const riskEv = evList.find((e) => e.sourceId === "kamei-change-risk");
    const riskMeta = (riskEv?.metadata || {}) as any;
    const riskLevel: string = (
      riskMeta.risk_level ||
      riskMeta.riskLevel ||
      projJson.risk?.level ||
      "LOW"
    ).toUpperCase();
    const riskScore: number =
      riskMeta.risk_score ?? riskMeta.riskScore ?? projJson.risk?.score ?? 0;
    const km = riskMeta.kamei_metrics || riskMeta.kameiMetrics || {};
    const defectPressure: number =
      riskMeta.defect_pressure ??
      riskMeta.defectPressure ??
      projJson.risk?.defect_pressure ??
      0;
    const fixCount: number = riskMeta.fix_commit_count ?? riskMeta.fixCommitCount ?? 0;
    const riskFactors: string[] =
      riskMeta.explanatory_factors || riskMeta.explanatoryFactors || [];

    // 3. Invariants
    const invEv = evList.find((e) => e.sourceId === "synthesized-invariants");
    const invMeta = (invEv?.metadata || {}) as any;
    const rawInvs: any[] = invMeta.invariants || [];
    const singleInvs = evList
      .filter((e) => e.sourceId?.startsWith("docs/adr") || e.id?.startsWith("ev-inv-"))
      .map((e) => (e.metadata || {}) as any)
      .filter((m) => m.statement);
    const invariants: any[] =
      rawInvs.length > 0
        ? rawInvs
        : singleInvs.length > 0
        ? singleInvs
        : projJson.constraints || [];
    const governingCount: number =
      invMeta.governing_count ??
      invariants.filter(
        (i) => (i.governing_status || i.governingStatus || "governing") === "governing"
      ).length;
    const supersededCount: number =
      invMeta.superseded_count ??
      invariants.filter(
        (i) => (i.governing_status || i.governingStatus) === "superseded"
      ).length;
    const strictMustCount: number = invariants.filter((i) => {
      const gov = (i.governing_status || i.governingStatus || "governing").toLowerCase();
      const lvl = (i.level || "must").toLowerCase();
      return gov === "governing" && (lvl === "must" || lvl === "must_not");
    }).length;

    // 4. Guarding Tests
    const testsEv = evList.find(
      (e) => e.sourceId === "guarding-tests" || e.sourceId === "guarding-tests-report"
    );
    const testsMeta = (testsEv?.metadata || {}) as any;
    const rankedTests: any[] = testsMeta.ranked_tests || testsMeta.rankedTests || [];
    const untestedChanges: any[] =
      testsMeta.untested_changes || testsMeta.untestedChanges || [];
    const staleTests: any[] =
      testsMeta.stale_test_candidates || testsMeta.staleTestCandidates || [];
    const totalGuardingTests: number =
      testsMeta.total_guarding_tests ?? testsMeta.totalGuardingTests ?? rankedTests.length;
    const hasCoverageGaps: boolean =
      testsMeta.has_coverage_gaps ??
      testsMeta.hasCoverageGaps ??
      (untestedChanges.length > 0 || staleTests.length > 0);

    // 5. Implementation Blueprint & Code Changes
    const codeEv = evList.find((e) => e.sourceId === "proposed-code-changes");
    const codeMeta = (codeEv?.metadata || {}) as any;
    const codeChanges: any[] = codeMeta.code_changes || projJson.code_changes || [];

    // 6. Concurrent Overlaps
    const overlapEv = evList.find(
      (e) =>
        e.sourceId === "concurrent-branch-overlap" ||
        e.sourceId === "concurrent-branch-overlap-report"
    );
    const overlapMeta = (overlapEv?.metadata || {}) as any;
    const overlappingPrs: any[] =
      overlapMeta.overlapping_prs || overlapMeta.overlappingPrs || [];
    const totalOpenPrs: number =
      overlapMeta.total_open_prs ?? overlapMeta.totalOpenPrs ?? 0;
    const hasDirectConflicts: boolean =
      overlapMeta.has_direct_conflicts ?? overlapMeta.hasDirectConflicts ?? false;
    const hasBlastConflicts: boolean =
      overlapMeta.has_blast_conflicts ?? overlapMeta.hasBlastConflicts ?? false;
    const highestOverlapRisk: string =
      overlapMeta.highest_risk_level || overlapMeta.highestRiskLevel || "NONE";
    const overlapSummary: string = overlapMeta.summary || "";

    // 7. Change Decomposition
    const decompEv = evList.find(
      (e) =>
        e.sourceId === "change-decomposition" ||
        e.sourceId === "change-decomposition-report"
    );
    const decompMeta = (decompEv?.metadata || {}) as any;
    const decompClusters: any[] = decompMeta.clusters || [];
    const isDecomposable: boolean =
      decompMeta.is_decomposable ?? decompMeta.isDecomposable ?? false;
    const decompComponentCount: number =
      decompMeta.component_count ?? decompMeta.componentCount ?? decompClusters.length;
    const modularityScore: number =
      decompMeta.modularity_score ?? decompMeta.modularityScore ?? 0.0;
    const decompSummary: string = decompMeta.summary || "";

    // 8. Hidden Co-Change Coupling
    const couplingEvs = evList.filter(
      (e) =>
        e.id?.startsWith("ev-coupling-") ||
        (e.metadata && "co_change_count" in (e.metadata as any))
    );

    // 9. Actionable Checklist (synthesized from signals + projection)
    const checklist: string[] = [];
    if (Array.isArray(projJson.checks) && projJson.checks.length > 0) {
      checklist.push(...projJson.checks);
    } else {
      if (rankedTests.length > 0) {
        const topTest = rankedTests[0].test_file || rankedTests[0].testFile;
        const reach =
          rankedTests[0].reached_target_count ?? rankedTests[0].reachedTargetCount ?? 1;
        checklist.push(
          `Execute high-reach guarding test suite '${topTest}' first (guards ${reach} target file${
            reach === 1 ? "" : "s"
          }).`
        );
      }
      if (untestedChanges.length > 0) {
        const uf = untestedChanges
          .map((u: any) => u.target_file || u.targetFile)
          .slice(0, 2)
          .join(", ");
        checklist.push(`Author guarding test coverage for untested modified files (${uf}).`);
      }
      if (upstreamCallers.length > 0) {
        checklist.push(
          `Verify ${upstreamCallers.length} upstream caller(s) across ${
            affectedComponents.length || 1
          } affected component(s) before altering signatures.`
        );
      }
      for (const inv of invariants.slice(0, 2)) {
        const gov = (inv.governing_status || inv.governingStatus || "governing").toLowerCase();
        const lvl = (inv.level || "must").toLowerCase();
        if (gov === "governing" && (lvl === "must" || lvl === "must_not")) {
          checklist.push(
            `Verify compliance with governing invariant: ${humanPlainText(inv.statement)}`
          );
        }
      }
      if (hasDirectConflicts && overlappingPrs.length > 0) {
        const topPr = overlappingPrs[0];
        checklist.push(
          topPr.recommendation ||
            `Coordinate with @${topPr.pr_author || topPr.prAuthor} on in-flight PR #${
              topPr.pr_number || topPr.prNumber
            } to avoid merge conflicts.`
        );
      }
      if (checklist.length === 0) {
        checklist.push(
          "Verify all inbound callers before modifying interface signatures.",
          "Run guarding test suite covering modified symbols."
        );
      }
    }

    return {
      targetFiles,
      upstreamCallers,
      downstreamDeps,
      affectedComponents,
      totalAffectedCount,
      riskLevel,
      riskScore,
      km,
      defectPressure,
      fixCount,
      riskFactors,
      invariants,
      governingCount,
      supersededCount,
      strictMustCount,
      rankedTests,
      untestedChanges,
      staleTests,
      totalGuardingTests,
      hasCoverageGaps,
      codeChanges,
      overlappingPrs,
      totalOpenPrs,
      hasDirectConflicts,
      hasBlastConflicts,
      highestOverlapRisk,
      overlapSummary,
      decompClusters,
      isDecomposable,
      decompComponentCount,
      modularityScore,
      decompSummary,
      couplingEvs,
      checklist,
    };
  }, [selectedInv, projection]);

  const navigationTarget = useMemo(() => {
    const targetPath = synthesizedBrief?.targetFiles?.[0];
    const firstCaller = synthesizedBrief?.upstreamCallers?.[0];
    const callerPath = typeof firstCaller === "string" ? firstCaller : firstCaller?.path;
    return targetPath || callerPath || synthesizedBrief?.affectedComponents?.[0] || undefined;
  }, [synthesizedBrief]);

  const targetFileKey = synthesizedBrief?.targetFiles?.join("\u0000") || "";

  // Fetch dependency records for target files so unindexed external packages can be
  // surfaced without pretending they are part of the local blast-radius graph.
  useEffect(() => {
    if (!selectedInv || !targetFileKey) {
      setTargetDependencies([]);
      return;
    }
    let cancelled = false;
    const targets = targetFileKey.split("\u0000").filter(Boolean).slice(0, 8);
    Promise.all(
      targets.map((path) => fetchRepositoryDependencies(repository.id, path))
    ).then((results) => {
      if (!cancelled) setTargetDependencies(results.flat());
    });
    return () => {
      cancelled = true;
    };
  }, [repository.id, selectedInv?.id, targetFileKey]);

  const groundingReport = useMemo(
    () => extractClaimGroundingReport(selectedInv?.evidence),
    [selectedInv?.evidence]
  );

  const confidenceSummary = useMemo(
    () =>
      summarizeClaimConfidence(
        selectedInv?.claims || [],
        selectedInv?.evidence || [],
        groundingReport
      ),
    [selectedInv?.claims, selectedInv?.evidence, groundingReport]
  );

  const claimVerification = useMemo(
    () =>
      summarizeClaimVerification(
        selectedInv?.claims || [],
        selectedInv?.evidence || []
      ),
    [selectedInv?.claims, selectedInv?.evidence]
  );

  const unresolvedCitedReasons = useMemo(() => {
    const counts = new Map<string, number>();
    for (const claim of selectedInv?.claims || []) {
      if (claim.classification !== "fact") continue;
      if (claimSupportStatus(claim) !== "not_checked") continue;
      if (!claim.evidenceIds || claim.evidenceIds.length === 0) continue;
      const reason = (claim.supportReason || "Semantic judge returned no verdict.").trim();
      counts.set(reason, (counts.get(reason) || 0) + 1);
    }
    const entries = Array.from(counts.entries()).map(([reason, count]) => ({ reason, count }));
    const total = entries.reduce((sum, entry) => sum + entry.count, 0);
    return { entries, total };
  }, [selectedInv?.claims]);

  const claimEvidenceGaps = useMemo(
    () => deriveClaimEvidenceGaps(selectedInv?.claims || [], selectedInv?.evidence || []),
    [selectedInv?.claims, selectedInv?.evidence]
  );

  const claimGapById = useMemo(
    () => new Map(claimEvidenceGaps.map((gap) => [gap.claimId, gap])),
    [claimEvidenceGaps]
  );

  const roleImpacts = useMemo(
    () => deriveRoleImpacts(synthesizedBrief?.targetFiles || [], architecture),
    [synthesizedBrief?.targetFiles, architecture]
  );

  const unindexedDependencies = useMemo(
    () => deriveUnindexedDependencies(targetDependencies, synthesizedBrief?.targetFiles || []),
    [targetDependencies, synthesizedBrief?.targetFiles]
  );

  const knownUnknowns = useMemo(() => {
    const raw = ((projection?.contentJson || {}) as any).unknowns;
    if (!Array.isArray(raw)) return [] as string[];
    return raw
      .filter(
        (value: unknown): value is string =>
          typeof value === "string" && value.trim().length > 0
      )
      // The coverage-gaps alert renders untested targets with file-level detail.
      .filter((value: string) => !value.startsWith("Untested targets:"));
  }, [projection?.contentJson]);

  const riskAlerts = useMemo<RiskAlert[]>(() => {
    if (!selectedInv || !synthesizedBrief) return [];
    const alerts: RiskAlert[] = [];

    if (synthesizedBrief.targetFiles.length === 0) {
      alerts.push({
        id: "ambiguous-target",
        severity: "high",
        title: "Target resolution incomplete",
        description:
          "No concrete target files were resolved from this query. The investigation may be ambiguous — refine the query or choose an AST file/symbol before relying on the brief.",
        remediation:
          "Remediation: re-run with an explicit target file or symbol from the indexed AST selector; avoid free-form queries.",
      });
    }

    const highRiskRoles = roleImpacts.filter((impact) => impact.highRisk);
    if (highRiskRoles.length > 0) {
      alerts.push({
        id: "role-impact",
        severity: "high",
        title: "High-risk architectural role in change scope",
        description:
          "Target files belong to Entity or Middleware components, where contract, ordering, or persistence changes can ripple across consumers.",
        items: highRiskRoles.map(
          (impact) =>
            `${impact.path} → ${impact.role} component (${impact.componentPath})`
        ),
        remediation:
          "Remediation: verify all inbound callers and persisted data contracts, preserve backwards compatibility, and run the full guarding suite for this component.",
      });
    }

    if (unindexedDependencies.length > 0) {
      alerts.push({
        id: "unindexed-dependencies",
        severity: "medium",
        title: "External dependencies outside the indexed graph",
        description: `${unindexedDependencies.length} external package${
          unindexedDependencies.length === 1 ? "" : "s"
        } imported by target files cannot be resolved by local blast-radius analysis.`,
        items: unindexedDependencies.map((dep) => dep.packageName),
        remediation:
          "Remediation: manually verify upstream API contracts of these packages and check their changelogs; external changes are invisible to this repository's blast-radius graph.",
      });
    }

    if (synthesizedBrief.hasCoverageGaps) {
      const untested = synthesizedBrief.untestedChanges
        .map((item: any) => item.target_file || item.targetFile)
        .filter((value: unknown): value is string => typeof value === "string" && value.length > 0);
      const stale = synthesizedBrief.staleTests
        .map((item: any) => item.target_file || item.targetFile)
        .filter((value: unknown): value is string => typeof value === "string" && value.length > 0);
      alerts.push({
        id: "coverage-gaps",
        severity: untested.length > 0 ? "high" : "medium",
        title: "Missing guarding test coverage",
        description:
          untested.length > 0
            ? `${untested.length} target file${untested.length === 1 ? "" : "s"} have no linked guarding tests.`
            : `${stale.length} guarding test file${stale.length === 1 ? "" : "s"} appear stale for the proposed change.`,
        items: Array.from(new Set([...untested, ...stale])).slice(0, 8),
        remediation: untested.length > 0
          ? "Remediation: author guarding tests for the listed files and run them before deployment."
          : "Remediation: update the stale guarding tests to assert modified behavior for this change.",
      });
    }

    if (synthesizedBrief.hasDirectConflicts) {
      alerts.push({
        id: "direct-pr-conflict",
        severity: "high",
        title: "Concurrent PR collision",
        description:
          "Another in-flight pull request modifies a target file directly. Rebase or coordinate before implementation.",
        remediation:
          "Remediation: sync with the listed PR author, rebase on their branch or wait for merge, then re-run this investigation.",
        items: synthesizedBrief.overlappingPrs
          .slice(0, 5)
          .map((pr: any) => `PR #${pr.pr_number ?? pr.prNumber}: ${pr.pr_title ?? pr.prTitle ?? ""}`),
      });
    }

    if (claimEvidenceGaps.length > 0) {
      alerts.push({
        id: "missing-evidence",
        severity: "medium",
        title: "Claims with incomplete evidence backing",
        description: `${claimEvidenceGaps.length} synthesised claim${
          claimEvidenceGaps.length === 1 ? "" : "s"
        } lack AST or historical commit/PR/issue support. Treat them as hypotheses, not verified facts.`,
        remediation:
          "Remediation: manually verify these assertions against the source tree or history; cite supporting evidence before acting on them.",
        items: claimEvidenceGaps.slice(0, 6).map((gap) => {
          const missing = [
            gap.uncited ? "uncited" : null,
            gap.missingAst ? "no AST" : null,
            gap.missingHistory ? "no history" : null,
          ]
            .filter(Boolean)
            .join(", ");
          return `${gap.claimId} — ${missing}`;
        }),
      });
    }

    return alerts;
  }, [selectedInv, synthesizedBrief, roleImpacts, unindexedDependencies, claimEvidenceGaps]);

  const riskAlertCount = riskAlerts.length + knownUnknowns.length;

  const groundednessBadgeClass =
    confidenceSummary.groundedness === "HIGH"
      ? "bg-verd/10 text-verd border-verd/30"
      : confidenceSummary.groundedness === "PARTIAL"
      ? "bg-panel text-warn border-warn/30"
      : confidenceSummary.groundedness === "LOW_COVERAGE"
      ? "bg-panel text-iron border-iron/30"
      : "bg-panel-2 text-ink-dim border-rule";
  const groundednessTierLabel = confidenceSummary.groundedness.replace("_", " ");
  const showGroundednessFraction =
    confidenceSummary.verificationMode === "semantic" &&
    confidenceSummary.groundedness !== "UNVERIFIED" &&
    confidenceSummary.factClaims > 0;
  const verificationSummary =
    confidenceSummary.verificationMode === "semantic"
      ? groundingReport
        ? `${groundingReport.model} · ${groundingReport.checkedCount}/${confidenceSummary.factClaims} facts checked`
        : "semantic judge"
      : "citation only";
  const unverifiedReasonText = unresolvedCitedReasons.entries
    .map(({ reason, count }) => {
      const formatted = formatGroundingReason(reason);
      return formatted ? `${count > 1 ? `${count}× ` : ""}${formatted}` : "";
    })
    .filter(Boolean)
    .join("; ");
  const formatJudgeLatency = (ms: number): string =>
    ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`;

  // Show one brief section at a time; the Contents rail switches it.
  useEffect(() => {
    if (!selectedInv || editingPlan || activeTab !== "visual") return;
    const root = briefRef.current;
    if (!root) return;
    root.querySelectorAll<HTMLElement>("[data-brief-section]").forEach((section) => {
      section.style.display =
        section.dataset.briefSection === activeBriefSection ? "" : "none";
    });
  }, [
    selectedInv?.id,
    selectedInv?.evidence,
    editingPlan,
    activeBriefSection,
    activeTab,
    projection,
    loadingOwnership,
    ownershipReport,
  ]);

  const modelConfidencePct = Math.round(confidenceSummary.modelConfidence * 100);
  const citationCoveragePct = Math.round(confidenceSummary.citationCoverage * 100);
  const showPlan = !selectedInv || editingPlan;

  return (
    <div className="space-y-5">
      {/* One compact bar: recent investigations + mobile plan/brief switch */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rule pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <label
            htmlFor="recent-investigations"
            className="text-xs text-ink-dim"
          >
            Recent investigations
          </label>
          <select
            id="recent-investigations"
            value={selectedInv?.id ?? ""}
            onChange={(e) => {
              const found = investigations.find((inv) => inv.id === e.target.value);
              if (found) {
                setSelectedInv(found);
                setEditingPlan(false);
              }
            }}
            disabled={loadingList || investigations.length === 0}
            className="min-w-[200px] max-w-[340px] border border-rule bg-well px-2.5 py-1.5 text-xs text-ink focus:outline-none focus:ring-2 focus:ring-ochre/50 disabled:text-ink-faint"
          >
            <option value="">
              {loadingList
                ? "Loading…"
                : investigations.length === 0
                  ? "None yet"
                  : "Choose one…"}
            </option>
            {investigations.map((inv) => (
              <option key={inv.id} value={inv.id}>
                {inv.query.length > 64
                  ? `${inv.query.slice(0, 64)}…`
                  : inv.query}{" "}
                — {inv.status}
              </option>
            ))}
          </select>
          {investigations.length > 0 && (
            <span className="text-2xs text-ink-faint">
              {investigations.length} recorded
            </span>
          )}
        </div>

        <div className="flex items-center gap-3">
          {selectedInv && !editingPlan && (
            <button
              type="button"
              onClick={() => {
                setSelectedInv(null);
                setEditingPlan(true);
              }}
              className="text-2xs font-medium text-ochre underline decoration-ochre/40 underline-offset-2 hover:decoration-ochre"
            >
              New investigation
            </button>
          )}
          {selectedInv && (
            <div
              role="tablist"
              aria-label="Plan or brief"
              className="flex border border-rule lg:hidden"
            >
              <button
                type="button"
                role="tab"
                aria-selected={showPlan}
                onClick={() => setEditingPlan(true)}
                className={`min-h-[40px] px-3 py-2 text-xs transition-colors ${
                  showPlan
                    ? "bg-ochre/10 font-semibold text-ochre"
                    : "text-ink-dim hover:bg-panel-2 hover:text-ink"
                }`}
              >
                Plan
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={!showPlan}
                onClick={() => setEditingPlan(false)}
                className={`min-h-[40px] px-3 py-2 text-xs transition-colors ${
                  !showPlan
                    ? "bg-ochre/10 font-semibold text-ochre"
                    : "text-ink-dim hover:bg-panel-2 hover:text-ink"
                }`}
              >
                Brief
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Main Grid: Input Form + Brief Viewer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {selectedInv && !editingPlan && (
          <aside className="hidden lg:col-span-3 lg:block">
            <div className="sticky top-[84px] border border-rule bg-panel">
              <section className="p-3">
                <p className="log-label">Mission</p>
                <p
                  className="mt-1 text-xs font-medium leading-snug text-ink"
                  title={selectedInv.query}
                >
                  {selectedInv.query}
                </p>
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-2xs">
                  <div>
                    <dt className="text-ink-faint">Status</dt>
                    <dd className="font-mono text-ink">
                      {selectedInv.status}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-faint">Risk</dt>
                    <dd className="font-mono text-ink">
                      {synthesizedBrief?.riskLevel ?? "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-faint">Affected</dt>
                    <dd className="font-mono tabular-nums text-ink">
                      {synthesizedBrief?.totalAffectedCount ?? 0}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-faint">Tests</dt>
                    <dd className="font-mono tabular-nums text-ink">
                      {synthesizedBrief?.totalGuardingTests ?? 0}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-faint">Open PRs</dt>
                    <dd className="font-mono tabular-nums text-ink">
                      {synthesizedBrief?.overlappingPrs?.length ?? 0}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-faint">Confidence</dt>
                    <dd className="font-mono tabular-nums text-ink">
                      {Math.round(confidenceSummary.modelConfidence * 100)}%
                    </dd>
                  </div>
                </dl>
                <p
                  className="mt-2 truncate border-t border-rule-soft pt-2 font-mono text-3xs text-ink-faint"
                  title={(synthesizedBrief?.targetFiles ?? []).join("\n")}
                >
                  Target: {synthesizedBrief?.targetFiles?.[0] ?? "—"}
                </p>
              </section>

              <nav
                aria-label="Brief contents"
                className="border-t border-rule p-3"
              >
                <p className="log-label mb-2">Contents</p>
              <ul className="space-y-0.5">
                {BRIEF_SECTIONS.map((section) => {
                  const active = activeBriefSection === section.id;
                  return (
                    <li key={section.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveBriefSection(section.id);
                          briefRef.current?.scrollIntoView({
                            behavior: "smooth",
                            block: "start",
                          });
                        }}
                        aria-current={active ? "true" : undefined}
                        className={`block w-full px-1 py-1.5 text-left text-xs transition-colors ${
                          active
                            ? "font-semibold text-ochre underline decoration-ochre decoration-2 underline-offset-4"
                            : "text-ink-dim hover:text-ink"
                        }`}
                      >
                        {section.label}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </nav>
            </div>
          </aside>
        )}
        <div className={`lg:col-span-5 ${showPlan ? "" : "hidden"}`}>
          <InvestigationEntryFlow
            repository={repository}
            initialTargetPath={initialTargetPath}
            onRunInvestigation={handleRunInvestigation}
            running={running}
            errorMsg={errorMsg}
          />
        </div>

        {/* Right Column: Pre-Change Brief Results (7 cols) */}
        <div
          className={`${
            selectedInv && !showPlan ? "" : "hidden lg:block"
          } ${
            selectedInv && !editingPlan ? "lg:col-span-9" : "lg:col-span-7"
          }`}
        >
          {selectedInv && synthesizedBrief && !editingPlan && activeTab === "visual" && (
            <nav
              aria-label="Brief sections"
              className="mb-3 border border-rule bg-panel p-3 lg:hidden"
            >
              <p className="log-label mb-2">Contents</p>
              <ul className="flex gap-1.5 overflow-x-auto pb-1">
                {BRIEF_SECTIONS.map((section) => {
                  const active = activeBriefSection === section.id;
                  return (
                    <li key={section.id} className="shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveBriefSection(section.id);
                          briefRef.current?.scrollIntoView({
                            behavior: "smooth",
                            block: "start",
                          });
                        }}
                        aria-current={active ? "true" : undefined}
                        className={`px-2 py-1.5 text-xs transition-colors focus:outline-none focus:ring-2 focus:ring-ochre ${
                          active
                            ? "font-semibold text-ochre underline decoration-ochre decoration-2 underline-offset-4"
                            : "text-ink-dim hover:text-ink"
                        }`}
                      >
                        {section.label}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </nav>
          )}
          {selectedInv && synthesizedBrief ? (
            <div
              ref={briefRef}
              className="brief-doc scroll-mt-[188px] space-y-0 border border-rule bg-panel p-5 sm:p-6 lg:scroll-mt-24"
            >
              {/* 1. Brief Header & Executive Decision Header (4 High-Signal Summary Tiles) */}
              <div className="p-6 rounded-none bg-panel border border-rule space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wider px-2.5 py-1 rounded-sm bg-verd/10 text-verd border border-verd/20 flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {selectedInv.status}
                    </span>
                  </div>

                  {/* Decision-relevant status only: fallback warning + export */}
                  <div className="flex flex-wrap items-center gap-2">
                    {selectedInv.tokenUsage &&
                      isFallbackInvestigation(selectedInv) && (
                        <div
                          className="flex items-center gap-1.5 px-2.5 py-1 rounded-sm bg-panel border border-warn/30 text-warn font-sans"
                          title={
                            selectedInv.tokenUsage.fallbackReason ||
                            "Upstream LLM provider timed out or was unreachable; deterministic fallback applied"
                          }
                          role="status"
                        >
                          <AlertCircle className="w-3.5 h-3.5 text-warn shrink-0" />
                          <span className="font-semibold text-xs">
                            Deterministic fallback
                          </span>
                        </div>
                      )}
                    <button
                      type="button"
                      onClick={handleDownloadProjection}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-sm bg-ground hover:bg-panel-2 text-ink-dim text-xs transition-colors border border-rule font-medium focus:outline-none focus:ring-2 focus:ring-ochre"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Export</span>
                    </button>
                  </div>
                </div>

                <div>
                  <h3 className="text-base sm:text-lg font-bold text-ink">
                    {selectedInv.query}
                  </h3>
                  {selectedInv.summary && (
                    <p
                      className="text-sm text-ink-dim mt-2 leading-relaxed bg-well p-3.5 rounded-sm border border-rule"
                      data-testid="brief-summary"
                    >
                      {buildBriefSummary(
                        selectedInv.query,
                        claimVerification,
                        selectedInv.evidence?.length || 0
                      )}
                    </p>
                  )}

                  {/* Target Files Pills */}
                  {synthesizedBrief.targetFiles.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 mt-3">
                      <span className="text-2xs font-semibold uppercase tracking-wider text-ink-dim flex items-center gap-1 mr-1">
                        <Target className="w-3.5 h-3.5 text-ochre" />
                        Target Scope:
                      </span>
                      {synthesizedBrief.targetFiles.map((tf, idx) => {
                        const impact = roleImpacts.find((item) => item.path === tf);
                        return (
                          <span
                            key={idx}
                            className="px-2 py-0.5 rounded-sm bg-ochre/10 border border-ochre/30 text-ochre font-mono text-xs inline-flex items-center gap-1.5"
                          >
                            <span>{tf}</span>
                            {impact && (
                              <span
                                className={`text-3xs font-bold uppercase px-1 py-0.5 rounded-sm border ${
                                  impact.highRisk
                                    ? "bg-panel text-iron border-iron/40"
                                    : "bg-panel-2 text-ink-dim border-rule"
                                }`}
                                title={`${impact.role} component: ${impact.componentPath}`}
                              >
                                {impact.role}
                                {impact.highRisk ? " !" : ""}
                              </span>
                            )}
                          </span>
                        );
                      })}
                    </div>
                  )}

                  {isFallbackInvestigation(selectedInv) && (
                    <div
                      className="mt-3 p-3.5 rounded-sm bg-panel border border-warn/30 text-warn text-xs flex items-start gap-3"
                      role="status"
                    >
                      <AlertCircle className="w-4 h-4 text-warn shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <div className="font-semibold text-warn flex items-center gap-2">
                          <span>AI Reasoning Fallback Activated</span>
                          <span className="text-3xs uppercase font-mono px-1.5 py-0.5 rounded-sm bg-panel text-warn border border-warn/30">
                            0 Model Tokens
                          </span>
                        </div>
                        <p className="text-warn leading-relaxed font-sans">
                          {selectedInv.tokenUsage?.fallbackReason ||
                            "The upstream AI reasoning provider timed out or was unreachable. This pre-change brief was synthesized using 100% deterministic repository intelligence (Tree-sitter AST, Kamei change risk, reach-ranked guarding tests, and governing invariants)."}
                        </p>
                      </div>
                    </div>
                  )}
                </div>

                {/* Executive Decision Header: 4 High-Signal Summary Tiles */}
                <div
                  className="grid grid-cols-1 divide-x divide-y divide-rule-soft border border-rule bg-panel sm:grid-cols-2 xl:grid-cols-4 xl:divide-y-0"
                  role="region"
                  aria-label="Executive Decision Summary"
                >
                  {/* Tile 1: Blast Radius Size */}
                  <div className="p-3.5 flex flex-col justify-between gap-2">
                    <div className="flex items-center justify-between">
                      <span className="text-2xs font-semibold uppercase tracking-wider text-ink-dim">
                        Blast Radius
                      </span>
                      <Network className="w-4 h-4 text-ochre" />
                    </div>
                    <div className="flex items-baseline gap-2">
                      <span className="text-xl font-bold text-ink font-mono">
                        {synthesizedBrief.totalAffectedCount}
                      </span>
                      <span className="text-xs text-ink-dim">
                        affected file{synthesizedBrief.totalAffectedCount === 1 ? "" : "s"}
                      </span>
                    </div>
                    <div className="text-2xs text-ink-dim flex items-center justify-between pt-1 border-t border-rule-soft font-mono">
                      <span>{synthesizedBrief.upstreamCallers.length} callers</span>
                      <span>&bull;</span>
                      <span>
                        {synthesizedBrief.affectedComponents.length || 1} component
                        {synthesizedBrief.affectedComponents.length === 1 ? "" : "s"}
                      </span>
                    </div>
                  </div>

                  {/* Tile 2: Quantitative Risk Tier */}
                  {(() => {
                    const rl = synthesizedBrief.riskLevel;
                    const badgeStyle =
                      rl === "CRITICAL" || rl === "HIGH"
                        ? "bg-panel border-iron/30 text-iron"
                        : rl === "MEDIUM"
                        ? "bg-panel border-warn/30 text-warn"
                        : "bg-verd/10 border-verd/30 text-verd";
                    return (
                      <div className="p-3.5 flex flex-col justify-between gap-2">
                        <div className="flex items-center justify-between">
                          <span className="text-2xs font-semibold uppercase tracking-wider text-ink-dim">
                            Risk Tier
                          </span>
                          <Activity
                            className={`w-4 h-4 ${
                              rl === "CRITICAL" || rl === "HIGH"
                                ? "text-iron"
                                : rl === "MEDIUM"
                                ? "text-warn"
                                : "text-verd"
                            }`}
                          />
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-xs font-bold px-2.5 py-0.5 rounded-sm border uppercase font-mono ${badgeStyle}`}
                          >
                            {rl}
                          </span>
                          <span className="text-sm font-bold text-ink font-mono">
                            {(synthesizedBrief.riskScore * 100).toFixed(0)}%
                          </span>
                        </div>
                        <div className="text-2xs text-ink-dim flex items-center justify-between pt-1 border-t border-rule-soft font-mono">
                          <span>
                            Defect Pressure: {Number(synthesizedBrief.defectPressure).toFixed(2)}
                          </span>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Tile 3: Invariants at Risk */}
                  <div className="p-3.5 flex flex-col justify-between gap-2">
                    <div className="flex items-center justify-between">
                      <span className="text-2xs font-semibold uppercase tracking-wider text-ink-dim">
                        Invariants
                      </span>
                      <Landmark className="w-4 h-4 text-silt" />
                    </div>
                    <div className="flex items-baseline gap-2">
                      <span className="text-xl font-bold text-ink font-mono">
                        {synthesizedBrief.governingCount}
                      </span>
                      <span className="text-xs text-ink-dim">governing rules</span>
                    </div>
                    <div className="text-2xs text-ink-dim flex items-center justify-between pt-1 border-t border-rule-soft font-mono">
                      <span
                        className={
                          synthesizedBrief.strictMustCount > 0
                            ? "text-iron font-semibold"
                            : "text-ink-dim"
                        }
                      >
                        {synthesizedBrief.strictMustCount} RFC MUST
                      </span>
                      {synthesizedBrief.supersededCount > 0 && (
                        <span className="text-warn">
                          {synthesizedBrief.supersededCount} superseded
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Tile 4: Guarding Tests Count */}
                  <div className="p-3.5 flex flex-col justify-between gap-2">
                    <div className="flex items-center justify-between">
                      <span className="text-2xs font-semibold uppercase tracking-wider text-ink-dim">
                        Guarding Tests
                      </span>
                      {synthesizedBrief.hasCoverageGaps ? (
                        <ShieldAlert className="w-4 h-4 text-warn" />
                      ) : (
                        <ShieldCheck className="w-4 h-4 text-verd" />
                      )}
                    </div>
                    <div className="flex items-baseline gap-2">
                      <span className="text-xl font-bold text-ink font-mono">
                        {synthesizedBrief.totalGuardingTests}
                      </span>
                      <span className="text-xs text-ink-dim">
                        test suite{synthesizedBrief.totalGuardingTests === 1 ? "" : "s"}
                      </span>
                    </div>
                    <div className="text-2xs flex items-center justify-between pt-1 border-t border-rule-soft font-mono">
                      {synthesizedBrief.hasCoverageGaps ? (
                        <span className="text-warn font-semibold">
                          {synthesizedBrief.untestedChanges.length} untested /{" "}
                          {synthesizedBrief.staleTests.length} stale
                        </span>
                      ) : (
                        <span className="text-verd font-semibold">Fully Guarded</span>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Projection/export controls live in the header; keep hidden here. */}
              <div className="hidden p-4 rounded-none bg-panel border border-rule space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  {/* Accessible Tablist */}
                  <div
                    role="tablist"
                    aria-label="Investigation Brief Projection Format"
                    className="flex items-center gap-1 bg-well p-1 rounded-sm border border-rule"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === "visual"}
                      aria-controls="panel-visual"
                      onClick={() => setActiveTab("visual")}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-sm text-xs font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-ochre ${
                        activeTab === "visual"
                          ? "bg-ochre/10 text-ochre font-semibold"
                          : "text-ink-dim hover:text-ink"
                      }`}
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Visual Analysis
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === "markdown"}
                      aria-controls="panel-markdown"
                      onClick={() => setActiveTab("markdown")}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-sm text-xs font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-ochre ${
                        activeTab === "markdown"
                          ? "bg-ochre/10 text-ochre font-semibold"
                          : "text-ink-dim hover:text-ink"
                      }`}
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      Human Markdown GFM
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === "json"}
                      aria-controls="panel-json"
                      onClick={() => setActiveTab("json")}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-sm text-xs font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-ochre ${
                        activeTab === "json"
                          ? "bg-ochre/10 text-ochre font-semibold"
                          : "text-ink-dim hover:text-ink"
                      }`}
                    >
                      <Code2 className="w-3.5 h-3.5" />
                      Dense Agent JSON
                    </button>
                  </div>

                  {/* Token Budget Presets */}
                  <div
                    role="group"
                    aria-label="Token Budget Ceiling Presets"
                    className="flex items-center gap-1.5 flex-wrap"
                  >
                    <span className="text-2xs text-ink-dim font-medium flex items-center gap-1">
                      <Sliders className="w-3 h-3 text-ink-faint" />
                      Budget:
                    </span>
                    {[
                      { label: "Uncapped", val: null },
                      { label: "4k", val: 4000 },
                      { label: "2k", val: 2000 },
                      { label: "1k", val: 1000 },
                      { label: "500", val: 500 },
                    ].map((b, idx) => (
                      <button
                        key={idx}
                        type="button"
                        aria-pressed={tokenBudget === b.val}
                        onClick={() => setTokenBudget(b.val)}
                        className={`px-2 py-1 text-2xs rounded-sm font-mono transition-colors focus:outline-none focus:ring-2 focus:ring-ochre ${
                          tokenBudget === b.val
                            ? "bg-ochre/10 text-ochre border border-ochre/40 font-semibold"
                            : "bg-ground text-ink-dim border border-rule hover:bg-panel-2/40"
                        }`}
                      >
                        {b.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Telemetry Bar & Export Controls */}
                {projection && (
                  <div className="pt-2 border-t border-rule flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 font-mono flex-wrap">
                      <span className="text-ink-dim">Tokens:</span>
                      <span className="text-ink font-bold bg-ground px-2 py-0.5 rounded-sm border border-rule">
                        {projection.estimatedTokens} est
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-sm text-3xs font-bold uppercase tracking-wider ${
                          projection.isDistilled
                            ? "bg-panel text-warn border border-warn/20"
                            : "bg-verd/10 text-verd border border-verd/20"
                        }`}
                      >
                        {projection.isDistilled
                          ? `Distilled (Tier ${projection.shedTier})`
                          : "Full Fidelity"}
                      </span>
                      {projection.omittedCount > 0 && (
                        <span className="text-warn text-2xs">
                          &bull; {projection.omittedCount} detail(s) shed
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleCopyText(projection.contentText, "projection")}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-sm bg-panel-2 hover:bg-rule text-ink text-xs transition-colors border border-rule font-medium focus:outline-none focus:ring-2 focus:ring-ochre"
                      >
                        {copiedKey === "projection" ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-verd" />
                            <span className="text-verd">Copied!</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>
                              Copy{" "}
                              {activeTab === "markdown"
                                ? "Markdown"
                                : activeTab === "json"
                                ? "JSON"
                                : "Brief"}
                            </span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={handleDownloadProjection}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-sm bg-ground hover:bg-panel-2 text-ink-dim text-xs transition-colors border border-rule font-medium focus:outline-none focus:ring-2 focus:ring-ochre"
                        title="Download projection file"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Export</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Recoverable Omission Reference Chips */}
                {projection && projection.omissions && projection.omissions.length > 0 && (
                  <div className="pt-2 border-t border-rule-soft flex flex-wrap items-center gap-1.5">
                    <span className="text-2xs text-ink-dim uppercase tracking-wider font-semibold">
                      Recoverable Omissions:
                    </span>
                    {projection.omissions.map((om, idx) => (
                      <button
                        key={idx}
                        type="button"
                        disabled={loadingRef}
                        onClick={() => handleOpenReference(om.refId)}
                        className="px-2 py-0.5 rounded-sm bg-ochre/10 hover:bg-ochre/10 border border-ochre/40 text-ochre font-mono text-3xs flex items-center gap-1 transition-colors focus:outline-none focus:ring-2 focus:ring-ochre disabled:opacity-60"
                        title={`Click to inspect shed detail: ${om.title}`}
                      >
                        <span>{om.refId}</span>
                        <span className="text-ink-dim font-sans truncate max-w-[140px]">
                          ({om.title})
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                {refError && (
                  <div
                    role="alert"
                    className="mt-2 flex items-center justify-between gap-2 border border-iron/30 bg-panel px-3 py-2 text-2xs text-iron"
                  >
                    <span className="flex items-center gap-2">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      {refError}
                    </span>
                    <button
                      type="button"
                      onClick={() => setRefError(null)}
                      className="font-medium underline underline-offset-2 hover:text-ink"
                    >
                      Dismiss
                    </button>
                  </div>
                )}
              </div>

              {/* ===================================================================== */}
              {/* TAB 1: VISUAL ANALYSIS (PROGRESSIVE DISCLOSURE LAYOUT)                */}
              {/* ===================================================================== */}
              {activeTab === "visual" && (
                <div id="panel-visual" role="tabpanel" className="brief-doc space-y-0">
                  {/* PRIMARY SECTION 0: Unknowns, Risk Alerts & Confidence Meter */}
                  <div
                    data-brief-section="brief-signals"
                    className="grid divide-y divide-rule border border-rule xl:grid-cols-3 xl:divide-x xl:divide-y-0"
                  >
                    {!riskAlertsDismissed &&
                      (riskAlerts.length > 0 || knownUnknowns.length > 0) && (
                        <div
                          role="region"
                          aria-label="Unknowns and risk alerts"
                          className="xl:col-span-2 bg-warn/10 p-5 space-y-3"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex items-center gap-2">
                              <ShieldAlert className="w-4 h-4 text-warn shrink-0" />
                              <h4
                                id="brief-signals"
                                className="text-sm font-bold text-ink"
                              >
                                Unknowns &amp; Risk Alerts
                                <span className="ml-2 text-3xs font-mono px-1.5 py-0.5 rounded-sm bg-panel border border-warn/30 text-warn align-middle">
                                  {riskAlertCount}
                                </span>
                              </h4>
                            </div>
                            <button
                              type="button"
                              onClick={() => setRiskAlertsDismissed(true)}
                              aria-label="Dismiss unknowns and risk alerts"
                              className="p-1 rounded-sm text-warn/70 hover:text-warn hover:bg-panel transition focus:outline-none focus:ring-2 focus:ring-warn"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>

                          <p className="text-2xs text-warn leading-relaxed">
                            Signals below are derived from persisted investigation evidence and
                            indexed metadata. They mark where this brief is incomplete, not
                            confirmed defects.
                          </p>

                          <ul className="space-y-2">
                            {riskAlerts.map((alert) => (
                              <li
                                key={alert.id}
                                className="p-3 rounded-sm bg-well border border-warn/20 space-y-1"
                              >
                                <div className="flex items-center gap-2">
                                  <span
                                    className={`text-3xs font-bold uppercase px-1.5 py-0.5 rounded-sm border ${
                                      alert.severity === "high"
                                        ? "bg-panel text-iron border-iron/40"
                                        : alert.severity === "medium"
                                        ? "bg-panel text-warn border-warn/40"
                                        : "bg-panel-2 text-ink-dim border-rule"
                                    }`}
                                  >
                                    {alert.severity}
                                  </span>
                                  <span className="text-xs font-semibold text-ink">
                                    {alert.title}
                                  </span>
                                </div>
                                <p className="text-2xs text-ink-dim leading-relaxed">
                                  {alert.description}
                                </p>
                                {alert.remediation && (
                                  <p className="text-2xs text-verd leading-relaxed">
                                    {alert.remediation}
                                  </p>
                                )}
                                {alert.items && alert.items.length > 0 && (
                                  <ul className="space-y-0.5 pt-0.5">
                                    {alert.items
                                      .filter(
                                        (item) =>
                                          !String(item).startsWith("claim-")
                                      )
                                      .slice(0, 3)
                                      .map((item, itemIdx) => (
                                        <li
                                          key={itemIdx}
                                          className="text-2xs font-mono text-warn break-words"
                                        >
                                          {item}
                                        </li>
                                      ))}
                                  </ul>
                                )}
                              </li>
                            ))}
                            {knownUnknowns.map((unknown, idx) => (
                              <li
                                key={`unknown-${idx}`}
                                className="p-3 rounded-sm bg-well border border-warn/20"
                              >
                                <div className="flex items-center gap-2 mb-1">
                                  <span className="text-3xs font-bold uppercase px-1.5 py-0.5 rounded-sm border bg-panel-2 text-ink-dim border-rule">
                                    unknown
                                  </span>
                                </div>
                                <p className="text-2xs text-ink-dim leading-relaxed">
                                  {unknown}
                                </p>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                    <div
                      className={`p-5 space-y-4 ${
                        riskAlertsDismissed || (riskAlerts.length === 0 && knownUnknowns.length === 0)
                          ? "xl:col-span-3"
                          : ""
                      }`}
                      aria-label="Model confidence and groundedness"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Activity className="h-4 w-4 text-silt" aria-hidden="true" />
                          <h4 className="text-sm font-bold text-ink">Model Confidence</h4>
                        </div>
                        <span
                          className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-sm border px-2 py-0.5 text-3xs font-semibold uppercase tracking-wider ${groundednessBadgeClass}`}
                          title={
                            confidenceSummary.verificationMode === "semantic"
                              ? "Groundedness combines semantic claim support with citation coverage."
                              : "Citation-only verification: no semantic judge verdict was recorded for these claims."
                          }
                        >
                          <span>{groundednessTierLabel}</span>
                          {showGroundednessFraction && (
                            <span className="font-mono font-medium tabular-nums opacity-80">
                              {confidenceSummary.semanticSupportedClaims}/
                              {confidenceSummary.factClaims}
                            </span>
                          )}
                        </span>
                      </div>

                      <div className="space-y-2.5">
                        <div>
                          <div className="mb-1 flex items-baseline justify-between gap-2">
                            <span className="log-label">Model confidence</span>
                            <span className="font-mono text-xs font-semibold tabular-nums text-silt">
                              {modelConfidencePct}%
                            </span>
                          </div>
                          <div
                            role="progressbar"
                            aria-label="Model confidence"
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={modelConfidencePct}
                            className="h-1.5 w-full overflow-hidden rounded-sm border border-rule bg-well"
                          >
                            <div
                              className="h-full bg-silt"
                              style={{ width: `${modelConfidencePct}%` }}
                            />
                          </div>
                        </div>

                        <div>
                          <div className="mb-1 flex items-baseline justify-between gap-2">
                            <span className="log-label">Citation coverage</span>
                            <span className="font-mono text-xs font-semibold tabular-nums text-ochre">
                              {citationCoveragePct}%
                            </span>
                          </div>
                          <div
                            role="progressbar"
                            aria-label="Citation coverage"
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={citationCoveragePct}
                            className="h-1.5 w-full overflow-hidden rounded-sm border border-rule bg-well"
                          >
                            <div
                              className="h-full bg-ochre"
                              style={{ width: `${citationCoveragePct}%` }}
                            />
                          </div>
                        </div>
                      </div>

                      <dl
                        className={`grid ${
                          confidenceSummary.verificationMode === "semantic"
                            ? "grid-cols-3"
                            : "grid-cols-2"
                        } divide-x divide-rule-soft border-y border-rule-soft`}
                      >
                        <div className="py-2 pr-3">
                          <dt className="log-label">Cited</dt>
                          <dd className="mt-1 font-mono text-sm font-semibold tabular-nums text-ink">
                            {confidenceSummary.citedClaims}/{confidenceSummary.totalClaims}
                          </dd>
                          <dd className="mt-0.5 text-2xs text-ink-dim">
                            {confidenceSummary.uncitedClaims} uncited
                          </dd>
                        </div>
                        <div className="px-3 py-2" title="Fact claims with semantic support">
                          <dt className="log-label">Supported</dt>
                          <dd
                            className={`mt-1 font-mono text-sm font-semibold tabular-nums ${
                              confidenceSummary.verificationMode === "semantic" &&
                              confidenceSummary.semanticSupportedClaims > 0
                                ? "text-verd"
                                : "text-ink-dim"
                            }`}
                          >
                            {confidenceSummary.verificationMode === "semantic"
                              ? confidenceSummary.factClaims > 0
                                ? `${confidenceSummary.semanticSupportedClaims}/${confidenceSummary.factClaims}`
                                : "—"
                              : "—"}
                          </dd>
                          <dd className="mt-0.5 text-2xs text-ink-dim">
                            {confidenceSummary.verificationMode === "semantic"
                              ? confidenceSummary.factClaims > 0
                                ? `${confidenceSummary.semanticUnsupportedClaims} unsupported`
                                : "no fact claims"
                              : "citation only"}
                          </dd>
                        </div>
                        {confidenceSummary.verificationMode === "semantic" && (
                          <div
                            className="py-2 pl-3"
                            title="Cited fact claims without an accepted semantic verdict"
                          >
                            <dt className="log-label">Unverified</dt>
                            <dd
                              className={`mt-1 font-mono text-sm font-semibold tabular-nums ${
                                unresolvedCitedReasons.total > 0 ? "text-warn" : "text-ink-dim"
                              }`}
                              title={unverifiedReasonText || undefined}
                            >
                              {unresolvedCitedReasons.total}
                            </dd>
                            <dd className="mt-0.5 text-2xs text-ink-dim">
                              cited {unresolvedCitedReasons.total === 1 ? "fact" : "facts"}
                            </dd>
                          </div>
                        )}
                      </dl>

                      <div className="flex items-center justify-between gap-3 border-t border-rule-soft pt-2">
                        <span className="log-label shrink-0">Decision model</span>
                        <span
                          className="truncate text-right font-mono text-3xs text-ink-dim"
                          title={verificationSummary}
                        >
                          {verificationSummary}
                        </span>
                      </div>

                      <details className="group border-t border-rule-soft pt-2">
                        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-2xs font-medium text-ink-dim hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-ochre">
                          <span>Model details</span>
                          <ChevronDown
                            className="h-3.5 w-3.5 shrink-0 transition-transform group-open:rotate-180"
                            aria-hidden="true"
                          />
                        </summary>
                        <div className="mt-2 space-y-2">
                          {groundingReport && groundingReport.judges.length > 0 && (
                            <ul className="space-y-2">
                              {groundingReport.judges.map((judge, judgeIdx) => {
                                const stageLabel =
                                  judge.stage === "system_one"
                                    ? "Fast judge"
                                    : judge.stage === "llm_fallback"
                                      ? "Fallback"
                                      : judge.stage;
                                const totalTokens = judge.promptTokens + judge.completionTokens;
                                const acceptedLabel =
                                  judge.submittedCount > 0
                                    ? `${judge.checkedCount}/${judge.submittedCount} accepted`
                                    : `${judge.checkedCount} accepted`;
                                return (
                                  <li key={`${judge.stage}-${judgeIdx}`} className="space-y-0.5">
                                    <div className="flex items-baseline justify-between gap-2">
                                      <span className="min-w-0 text-2xs text-ink">
                                        <span className="font-semibold">{stageLabel}</span>
                                        <span className="text-ink-dim"> · </span>
                                        <span className="break-all font-mono text-3xs text-ink-dim">
                                          {judge.model}
                                        </span>
                                        <span className="text-ink-faint"> ({judge.provider})</span>
                                      </span>
                                      <span
                                        className="shrink-0 font-mono text-3xs tabular-nums text-ink-dim"
                                        title={`${totalTokens} tokens`}
                                      >
                                        {acceptedLabel} · {formatJudgeLatency(judge.latencyMs)}
                                      </span>
                                    </div>
                                    {judge.degradedReason && unresolvedCitedReasons.total > 0 && (
                                      <p className="break-words text-2xs leading-snug text-ink-dim">
                                        {formatGroundingReason(judge.degradedReason)}
                                      </p>
                                    )}
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                          {groundingReport?.degradationReason &&
                            groundingReport.judges.length === 0 && (
                              <p className="break-words text-2xs leading-snug text-ink-dim">
                                {formatGroundingReason(groundingReport.degradationReason)}
                              </p>
                            )}
                          {!groundingReport &&
                            confidenceSummary.verificationMode === "citation_only" && (
                              <p className="text-2xs leading-snug text-ink-dim">
                                No semantic judge verdict was recorded; claims are citation-checked
                                only.
                              </p>
                            )}
                        </div>
                      </details>
                    </div>
                  </div>

                  {/* PRIMARY SECTION A: Actionable Blueprint, Checklist & Blast Radius Callers */}
                  <div
                    data-brief-section="brief-blueprint"
                    className="p-6 rounded-none bg-panel border border-rule space-y-5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Code2 className="w-4 h-4 text-silt" />
                        <h4
                          id="brief-blueprint"
                          className="text-sm font-bold text-ink"
                        >
                          Actionable Pre-Change Blueprint &amp; Blast Radius
                        </h4>
                      </div>
                      <span className="text-xs font-mono px-2.5 py-0.5 rounded-sm bg-silt/10 text-silt border border-silt/30 font-semibold">
                        {synthesizedBrief.codeChanges.length} Planned Modification
                        {synthesizedBrief.codeChanges.length === 1 ? "" : "s"} &bull;{" "}
                        {synthesizedBrief.checklist.length} Action Item
                        {synthesizedBrief.checklist.length === 1 ? "" : "s"}
                      </span>
                    </div>

                    {/* Interactive Pre-Implementation Action Checklist */}
                    {synthesizedBrief.checklist.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-xs font-semibold text-ink-dim uppercase tracking-wider flex items-center justify-between">
                          <span>Pre-Implementation Action Items</span>
                          <span className="text-2xs font-mono text-ink-faint normal-case">
                            {
                              synthesizedBrief.checklist.filter(
                                (_, i) => checkedItems[`check-${i}`]
                              ).length
                            }{" "}
                            / {synthesizedBrief.checklist.length} completed
                          </span>
                        </div>
                        <div className="space-y-1.5">
                          {synthesizedBrief.checklist.map((item, idx) => {
                            const key = `check-${idx}`;
                            const isChecked = !!checkedItems[key];
                            return (
                              <button
                                key={key}
                                type="button"
                                onClick={() => toggleChecklistItem(key)}
                                className={`w-full text-left p-2.5 rounded-sm border transition-all flex items-start gap-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-ochre ${
                                  isChecked
                                    ? "bg-verd/20 border-verd/30 text-ink-dim line-through"
                                    : "bg-well border-rule text-ink hover:border-rule"
                                }`}
                              >
                                {isChecked ? (
                                  <CheckSquare className="w-4 h-4 text-verd shrink-0 mt-0.5" />
                                ) : (
                                  <Square className="w-4 h-4 text-ink-faint shrink-0 mt-0.5" />
                                )}
                                <span className="leading-relaxed">{item}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Blast Radius Callers & Affected Components Summary */}
                    {(synthesizedBrief.upstreamCallers.length > 0 ||
                      synthesizedBrief.downstreamDeps.length > 0 ||
                      synthesizedBrief.affectedComponents.length > 0) && (
                      <div className="border-t border-rule pt-3 space-y-3">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <span className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                            <Network className="h-3.5 w-3.5 text-ink-faint" />
                            Blast radius &amp; dependency reachability
                          </span>
                          <span className="font-mono text-2xs tabular-nums text-ink-faint">
                            {synthesizedBrief.upstreamCallers.length} callers ·{" "}
                            {synthesizedBrief.downstreamDeps.length} dependencies
                          </span>
                        </div>

                        {synthesizedBrief.affectedComponents.length > 0 && (
                          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-2xs">
                            <span className="text-ink-faint">
                              Affected subsystems
                            </span>
                            <span className="font-mono text-ink-dim break-words">
                              {synthesizedBrief.affectedComponents.join(" · ")}
                            </span>
                          </div>
                        )}

                        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                          <div>
                            <div className="text-2xs text-ink-faint">
                              Upstream callers
                            </div>
                            {synthesizedBrief.upstreamCallers.length > 0 ? (
                              <div className="mt-1 flex flex-col gap-1">
                                {synthesizedBrief.upstreamCallers
                                  .slice(0, 8)
                                  .map((node, ni) => {
                                    const path =
                                      typeof node === "string" ? node : node.path;
                                    const depth =
                                      typeof node === "object" ? node.depth : 1;
                                    return (
                                      <span
                                        key={ni}
                                        className="flex min-w-0 items-start gap-1.5 font-mono text-2xs text-ink-dim"
                                      >
                                        <span className="shrink-0 text-ink-faint">
                                          ←
                                        </span>
                                        <span className="min-w-0 break-words" title={path}>
                                          {path}
                                        </span>
                                        {depth && (
                                          <span className="shrink-0 text-3xs text-warn">
                                            d{depth}
                                          </span>
                                        )}
                                      </span>
                                    );
                                  })}
                              </div>
                            ) : (
                              <p className="mt-1 text-xs text-ink-faint">
                                None detected.
                              </p>
                            )}
                          </div>

                          <div>
                            <div className="text-2xs text-ink-faint">
                              Outbound dependencies
                            </div>
                            {synthesizedBrief.downstreamDeps.length > 0 ? (
                              <>
                                <div className="mt-1 grid grid-cols-1 gap-y-1">
                                  {synthesizedBrief.downstreamDeps
                                    .slice(0, 10)
                                    .map((node, ni) => {
                                      const path =
                                        typeof node === "string"
                                          ? node
                                          : node.path;
                                      return (
                                        <span
                                          key={ni}
                                          className="flex min-w-0 items-start gap-1.5 font-mono text-2xs text-ink-dim"
                                        >
                                          <span className="shrink-0 text-ink-faint">
                                            →
                                          </span>
                                          <span
                                            className="min-w-0 break-words"
                                            title={path}
                                          >
                                            {path}
                                          </span>
                                        </span>
                                      );
                                    })}
                                </div>
                                {synthesizedBrief.downstreamDeps.length > 10 && (
                                  <p className="mt-1 text-2xs text-ink-faint">
                                    +{synthesizedBrief.downstreamDeps.length - 10}{" "}
                                    more
                                  </p>
                                )}
                              </>
                            ) : (
                              <p className="mt-1 text-xs text-ink-faint">
                                None detected.
                              </p>
                            )}
                          </div>
                        </div>

                        {/* Cross-tab navigation shortcuts for affected code */}
                        {onNavigateTab && (
                          <div className="pt-3 border-t border-rule flex flex-wrap items-center gap-1.5">
                            <span className="mr-1 text-2xs text-ink-faint">
                              Inspect affected code
                            </span>
                            <button
                              type="button"
                              onClick={() => onNavigateTab("components", navigationTarget)}
                              className="px-2 py-1 rounded-sm bg-panel border border-rule text-2xs text-ink-dim hover:text-ink hover:border-ochre/50 inline-flex items-center gap-1 focus:outline-none focus:ring-2 focus:ring-ochre"
                            >
                              <Boxes className="w-3 h-3 text-ochre" />
                              Component Explorer
                            </button>
                            <button
                              type="button"
                              onClick={() => onNavigateTab("relationships", navigationTarget)}
                              className="px-2 py-1 rounded-sm bg-panel border border-rule text-2xs text-ink-dim hover:text-ink hover:border-ochre/50 inline-flex items-center gap-1 focus:outline-none focus:ring-2 focus:ring-ochre"
                            >
                              <Network className="w-3 h-3 text-ochre" />
                              Architecture Topology
                            </button>
                            <button
                              type="button"
                              onClick={() => onNavigateTab("timeline", navigationTarget)}
                              className="px-2 py-1 rounded-sm bg-panel border border-rule text-2xs text-ink-dim hover:text-ink hover:border-ochre/50 inline-flex items-center gap-1 focus:outline-none focus:ring-2 focus:ring-ochre"
                            >
                              <History className="w-3 h-3 text-warn" />
                              Evolution Timeline
                            </button>
                          </div>
                        )}

                        {/* Hidden Co-Change Coupling Alerts */}
                        {synthesizedBrief.couplingEvs.length > 0 && (
                          <div className="pt-2 border-t border-rule space-y-1.5">
                            <div className="text-2xs font-semibold text-warn flex items-center gap-1.5">
                              <AlertCircle className="w-3.5 h-3.5" />
                              Historical Co-Change Hidden Coupling Detected
                            </div>
                            {synthesizedBrief.couplingEvs.map((cev, ci) => (
                              <div
                                key={ci}
                                className="p-2 rounded-sm bg-panel border border-warn/20 text-warn text-xs font-mono"
                              >
                                {cev.snippet}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Planned Code Modifications Cards */}
                    {synthesizedBrief.codeChanges.length > 0 && (
                      <div className="hidden space-y-3">
                        <div className="text-xs font-semibold text-ink-dim uppercase tracking-wider">
                          Concrete Code Change Specifications
                        </div>
                        {synthesizedBrief.codeChanges.map((change: any, idx: number) => {
                          const action = (change.action || "modify").toLowerCase();
                          const filePath = change.file_path || change.filePath || "unknown";
                          const symbolName = change.symbol_name || change.symbolName;
                          const description = change.description;
                          const snippet =
                            change.signature_or_snippet || change.signatureOrSnippet;
                          const callers: string[] =
                            change.affected_callers || change.affectedCallers || [];

                          return (
                            <div
                              key={idx}
                              className="p-4 rounded-sm bg-well border border-rule space-y-3"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span
                                    className={`text-3xs font-bold px-2 py-0.5 rounded-sm border uppercase font-mono ${
                                      action === "add"
                                        ? "bg-verd/10 text-verd border-verd/30"
                                        : action === "delete"
                                        ? "bg-panel text-iron border-iron/30"
                                        : action === "refactor"
                                        ? "bg-silt/10 text-silt border-silt/30"
                                        : "bg-silt/10 text-silt border-silt/30"
                                    }`}
                                  >
                                    {action.toUpperCase()}
                                  </span>
                                  <span className="font-mono text-xs text-ink font-medium">
                                    {filePath}
                                  </span>
                                  {symbolName && (
                                    <span className="text-xs text-ink-dim font-mono">
                                      &rarr;{" "}
                                      <span className="text-ochre font-semibold">
                                        {symbolName}
                                      </span>
                                    </span>
                                  )}
                                </div>
                              </div>

                              <p className="text-xs text-ink leading-relaxed font-sans">
                                {description}
                              </p>

                              {snippet && (
                                <div className="space-y-1">
                                  <div className="text-3xs uppercase font-bold text-ink-dim">
                                    Proposed Signature / Snippet:
                                  </div>
                                  <pre className="p-2.5 rounded-sm bg-panel border border-rule text-silt font-mono text-xs overflow-x-auto">
                                    {snippet}
                                  </pre>
                                </div>
                              )}

                              {callers.length > 0 && (
                                <div className="pt-2 border-t border-rule-soft flex flex-wrap items-center gap-1.5 text-xs">
                                  <span className="text-3xs uppercase font-bold text-warn">
                                    Affected Callers:
                                  </span>
                                  {callers.map((c: string, ci: number) => (
                                    <span
                                      key={ci}
                                      className="px-2 py-0.5 rounded-sm bg-panel border border-rule text-ink-dim font-mono text-2xs"
                                    >
                                      {c}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* PRIMARY SECTION B: Guarding Tests & Verification Gaps */}
                  <div
                    data-brief-section="brief-tests"
                    className="p-6 rounded-none bg-panel border border-rule space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <ListChecks className="w-4 h-4 text-silt" />
                        <h4
                          id="brief-tests"
                          className="text-sm font-bold text-ink"
                        >
                          Guarding Tests &amp; Verification Priority
                        </h4>
                      </div>
                      <span
                        className={`text-xs font-bold px-2.5 py-0.5 rounded-sm border uppercase font-mono ${
                          synthesizedBrief.hasCoverageGaps
                            ? "bg-panel text-warn border-warn/30"
                            : "bg-verd/10 text-verd border-verd/30"
                        }`}
                      >
                        {synthesizedBrief.hasCoverageGaps
                          ? "Coverage Gaps Detected"
                          : "Fully Guarded"}{" "}
                        ({synthesizedBrief.totalGuardingTests} suite
                        {synthesizedBrief.totalGuardingTests !== 1 ? "s" : ""})
                      </span>
                    </div>

                    {synthesizedBrief.rankedTests.length > 0 ? (
                      <div className="space-y-2">
                        <div className="text-xs font-semibold text-ink-dim flex items-center justify-between">
                          <span>Reach-Ranked Execution Priority (Run High Reach First):</span>
                          <span className="text-2xs text-ink-dim font-mono">
                            {synthesizedBrief.rankedTests.length} test suite
                            {synthesizedBrief.rankedTests.length > 1 ? "s" : ""}
                          </span>
                        </div>
                        <div className="space-y-2">
                          {synthesizedBrief.rankedTests.map((t: any, i: number) => {
                            const testFile = t.test_file || t.testFile;
                            const count = t.reached_target_count ?? t.reachedTargetCount ?? 0;
                            const reached = t.reached_targets || t.reachedTargets || [];
                            const copyId = `test-${i}`;
                            return (
                              <div
                                key={i}
                                className="p-3 rounded-sm bg-well border border-rule flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                              >
                                <div className="space-y-1">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span
                                      className={`text-3xs font-bold px-2 py-0.5 rounded-sm font-mono ${
                                        i === 0
                                          ? "bg-ochre/10 text-ochre border border-ochre/30"
                                          : "bg-panel-2 text-ink-dim"
                                      }`}
                                    >
                                      #{i + 1} {i === 0 ? "PRIORITY" : ""}
                                    </span>
                                    <span className="font-mono text-xs text-ink font-medium">
                                      {testFile}
                                    </span>
                                  </div>
                                  {reached.length > 0 && (
                                    <div className="text-2xs text-ink-dim flex items-center gap-1.5 pl-0.5 flex-wrap">
                                      <span>
                                        Guards {count} changed file{count > 1 ? "s" : ""}:
                                      </span>
                                      <span className="font-mono text-ink-dim text-3xs">
                                        {reached.join(", ")}
                                      </span>
                                    </div>
                                  )}
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <span className="font-mono text-xs text-silt bg-silt/10 border border-silt/30 px-2.5 py-1 rounded-sm">
                                    Reach: {count}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleCopyText(testFile, copyId)}
                                    className="p-1.5 rounded-sm bg-panel hover:bg-panel-2 border border-rule text-ink-dim hover:text-ink transition-colors"
                                    title={`Copy test path ${testFile}`}
                                  >
                                    {copiedKey === copyId ? (
                                      <Check className="w-3.5 h-3.5 text-verd" />
                                    ) : (
                                      <Copy className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ) : (
                      <div className="p-3 rounded-sm bg-well border border-rule text-xs text-ink-dim">
                        No guarding tests found in repository covering the targeted source files.
                      </div>
                    )}

                    {/* Untested Changes Warning */}
                    {synthesizedBrief.untestedChanges.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        <div className="text-xs font-semibold text-iron flex items-center gap-1.5">
                          <ShieldAlert className="w-3.5 h-3.5 text-iron" />
                          <span>
                            Untested Modified Files ({synthesizedBrief.untestedChanges.length}):
                          </span>
                        </div>
                        <div className="space-y-1.5">
                          {synthesizedBrief.untestedChanges.map((w: any, i: number) => {
                            const target = w.target_file || w.targetFile;
                            const explanation = w.explanation;
                            return (
                              <div
                                key={i}
                                className="flex items-center gap-2 text-xs text-iron/90 bg-panel border border-iron/20 px-3 py-2 rounded-sm font-mono"
                              >
                                <span className="font-bold">{target}:</span>
                                <span className="font-sans text-iron/80">{explanation}</span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Stale Test Candidates */}
                    {synthesizedBrief.staleTests.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        <div className="text-xs font-semibold text-warn flex items-center gap-1.5">
                          <AlertCircle className="w-3.5 h-3.5 text-warn" />
                          <span>
                            Stale Test Candidates ({synthesizedBrief.staleTests.length}):
                          </span>
                        </div>
                        <div className="space-y-1.5">
                          {synthesizedBrief.staleTests.map((s: any, i: number) => {
                            const target = s.target_file || s.targetFile;
                            const explanation = s.explanation;
                            return (
                              <div
                                key={i}
                                className="flex items-center gap-2 text-xs text-warn bg-panel border border-warn/20 px-3 py-2 rounded-sm font-mono"
                              >
                                <span className="font-bold">{target}:</span>
                                <span className="font-sans text-warn/80">{explanation}</span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* PRIMARY SECTION C: Governing Invariants & Concurrent PR Overlaps */}
                  {(synthesizedBrief.invariants.length > 0 ||
                    synthesizedBrief.overlappingPrs.length > 0) && (
                    <div
                      data-brief-section="brief-invariants"
                      className="p-6 rounded-none bg-panel border border-rule space-y-5"
                    >
                      {/* Invariants */}
                      {synthesizedBrief.invariants.length > 0 && (
                        <div className="space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <Landmark className="w-4 h-4 text-silt" />
                              <h4 className="text-sm font-bold text-ink">
                                Governing Invariants &amp; Intent Archaeology
                              </h4>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-bold px-2.5 py-0.5 rounded-sm border uppercase font-mono bg-verd/10 text-verd border-verd/30">
                                {synthesizedBrief.governingCount} Governing
                              </span>
                              {synthesizedBrief.supersededCount > 0 && (
                                <span className="text-xs font-bold px-2.5 py-0.5 rounded-sm border uppercase font-mono bg-panel-2 text-ink-dim border-rule line-through">
                                  {synthesizedBrief.supersededCount} Superseded
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="space-y-2.5">
                            {synthesizedBrief.invariants.map((inv: any, idx: number) => {
                              const govStatus = (
                                inv.governing_status ||
                                inv.governingStatus ||
                                "governing"
                              ).toLowerCase();
                              const level = (inv.level || "must").toLowerCase();
                              const category = (inv.category || "architecture").toUpperCase();
                              const title = inv.title;
                              const statement = inv.statement;
                              const rationale = inv.rationale;
                              const supersededBy = inv.superseded_by || inv.supersededBy;
                              const commitHash = inv.origin_commit_hash || inv.originCommitHash;
                              const prNumber = inv.origin_pr_number || inv.originPrNumber;
                              const docTitle = inv.source_doc_title || inv.sourceDocTitle;
                              const docPath = inv.source_doc_path || inv.sourceDocPath;
                              const source = inv.source || inv.extra_metadata?.source || "rfc2119";
                              const confidenceValue =
                                typeof inv.confidence === "number"
                                  ? inv.confidence
                                  : null;
                              const isGoverning = govStatus === "governing";
                              const isSuperseded = govStatus === "superseded";

                              return (
                                <div
                                  key={idx}
                                  className={`p-4 rounded-sm border space-y-2.5 ${
                                    isSuperseded
                                      ? "bg-well border-rule-soft opacity-80"
                                      : "bg-well border-rule"
                                  }`}
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span
                                        className={`text-3xs font-bold px-2 py-0.5 rounded-sm border uppercase font-mono flex items-center gap-1 ${
                                          isGoverning
                                            ? "bg-verd/10 text-verd border-verd/30"
                                            : isSuperseded
                                            ? "bg-panel-2 text-ink-dim border-rule line-through"
                                            : "bg-ochre/10 text-ochre border-ochre/30"
                                        }`}
                                      >
                                        {isGoverning ? (
                                          <>
                                            <CheckCircle2 className="w-3 h-3 text-verd" />
                                            Governing
                                          </>
                                        ) : isSuperseded ? (
                                          <>
                                            <AlertCircle className="w-3 h-3 text-ink-dim" />
                                            Superseded
                                          </>
                                        ) : (
                                          govStatus
                                        )}
                                      </span>
                                      <span
                                        className={`text-3xs font-bold px-2 py-0.5 rounded-sm border uppercase font-mono ${
                                          level === "must" || level === "must_not"
                                            ? "bg-panel text-iron border-iron/30"
                                            : "bg-panel text-warn border-warn/30"
                                        }`}
                                      >
                                        RFC {level.replace("_", " ").toUpperCase()}
                                      </span>
                                      <span className="text-3xs font-medium px-2 py-0.5 rounded-sm bg-panel-2 text-silt font-mono">
                                        {category}
                                      </span>
                                      <span
                                        className="text-3xs font-medium px-2 py-0.5 rounded-sm bg-panel border border-rule text-ink-dim font-mono"
                                        title="Constraint extraction source and confidence"
                                      >
                                        {source}
                                        {confidenceValue !== null
                                          ? ` · ${Math.round(confidenceValue * 100)}%`
                                          : ""}
                                      </span>
                                    </div>
                                    {docTitle && (
                                      <div className="text-2xs text-ink-dim flex items-center gap-1">
                                        <BookOpen className="w-3 h-3 text-ink-dim" />
                                        <span className="font-medium text-ink-dim">
                                          {humanTitle(docTitle)}
                                        </span>
                                        {docPath && (
                                          <span className="text-ink-dim font-mono text-2xs">
                                            ({docPath})
                                          </span>
                                        )}
                                      </div>
                                    )}
                                  </div>

                                  <div className="space-y-1">
                                    {title && (
                                      <div className="text-xs font-semibold text-ink">
                                        {humanTitle(title, statement)}
                                      </div>
                                    )}
                                    <div className="p-2.5 rounded-sm bg-panel border border-rule font-mono text-xs text-ochre">
                                      <HumanText text={statement} />
                                    </div>
                                  </div>

                                  {rationale && (
                                    <div className="text-xs text-ink-dim bg-panel p-2.5 rounded-sm border border-rule-soft">
                                      <span className="text-3xs uppercase font-bold text-silt mr-1.5">
                                        Rationale:
                                      </span>
                                      <span className="text-2xs leading-relaxed">
                                        <HumanText text={rationale} />
                                      </span>
                                    </div>
                                  )}

                                  {isSuperseded && (
                                    <div className="flex items-center gap-2 p-2 rounded-sm bg-panel border border-warn/20 text-xs text-warn">
                                      <AlertCircle className="w-3.5 h-3.5 text-warn shrink-0" />
                                      <span>
                                        Caution: Superseded constraint
                                        {supersededBy ? ` by ${supersededBy}` : ""}. Do not
                                        reintroduce obsolete pattern.
                                      </span>
                                    </div>
                                  )}

                                  {(commitHash || prNumber) && (
                                    <div className="flex items-center gap-3 pt-1 text-2xs text-ink-dim">
                                      {commitHash && (
                                        <span className="flex items-center gap-1 font-mono text-ink-dim">
                                          <GitCommit className="w-3 h-3 text-ink-dim" />
                                          {commitHash.slice(0, 7)}
                                        </span>
                                      )}
                                      {prNumber && (
                                        <span className="flex items-center gap-1 text-ink-dim">
                                          <GitPullRequest className="w-3 h-3 text-ochre" />
                                          PR #{prNumber}
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Concurrent In-Flight PR Collisions */}
                      {synthesizedBrief.overlappingPrs.length > 0 && (
                        <div className="space-y-3 pt-2 border-t border-rule">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <GitPullRequest className="w-4 h-4 text-iron" />
                              <h4 className="text-sm font-bold text-ink">
                                Concurrent In-Flight PR Collisions (
                                {synthesizedBrief.overlappingPrs.length})
                              </h4>
                            </div>
                            <span className="text-xs font-bold px-2.5 py-0.5 rounded-sm border uppercase font-mono bg-panel text-iron border-iron/30">
                              {synthesizedBrief.highestOverlapRisk} Collision Risk
                            </span>
                          </div>

                          <div className="space-y-2">
                            {synthesizedBrief.overlappingPrs.map((pr: any, idx: number) => {
                              const prNum = pr.pr_number ?? pr.prNumber;
                              const title = pr.pr_title ?? pr.prTitle;
                              const author = pr.pr_author ?? pr.prAuthor;
                              const ovType = pr.overlap_type ?? pr.overlapType;
                              const branch = pr.head_branch ?? pr.headBranch;
                              const files =
                                pr.overlapping_files ?? pr.overlappingFiles ?? [];
                              const rec = pr.recommendation ?? "";
                              const htmlUrl = pr.pr_html_url ?? pr.prHtmlUrl;

                              return (
                                <div
                                  key={idx}
                                  className="p-3.5 rounded-sm bg-well border border-rule space-y-2"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex items-center gap-2">
                                      <span className="font-mono text-xs font-bold text-ink">
                                        PR #{prNum}
                                      </span>
                                      <span className="text-xs text-ink-dim font-medium truncate max-w-md">
                                        {title}
                                      </span>
                                      {htmlUrl && (
                                        <a
                                          href={htmlUrl}
                                          target="_blank"
                                          rel="noreferrer"
                                          aria-label={`Open PR #${prNum} on GitHub`}
                                          className="text-ink-dim hover:text-ochre-bright inline-flex items-center"
                                        >
                                          <ExternalLink className="w-3 h-3" />
                                        </a>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-2">
                                      {branch && (
                                        <span className="text-3xs font-mono px-2 py-0.5 rounded-sm bg-panel-2 text-ink-dim border border-rule">
                                          {branch}
                                        </span>
                                      )}
                                      <span
                                        className={`text-3xs font-mono px-2 py-0.5 rounded-sm uppercase font-bold ${
                                          ovType === "direct_target"
                                            ? "bg-panel text-iron border border-iron/20"
                                            : "bg-panel text-warn border border-warn/20"
                                        }`}
                                      >
                                        {ovType === "direct_target"
                                          ? "Direct Collision"
                                          : "Blast Radius"}
                                      </span>
                                    </div>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2 text-xs text-ink-dim font-mono">
                                    <span>@{author}</span>
                                    <span>&bull;</span>
                                    {files.map((f: string, fi: number) => (
                                      <span
                                        key={fi}
                                        className="px-1.5 py-0.5 rounded-sm bg-panel border border-rule text-ink-dim text-2xs"
                                      >
                                        {f}
                                      </span>
                                    ))}
                                  </div>
                                  {rec && (
                                    <p className="text-xs text-ink-dim italic pt-0.5 border-t border-rule-soft">
                                      {rec}
                                    </p>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* PRIMARY SECTION D: Ownership & Reviewer Cards with Contact Metadata */}
                  {(() => {
                    if (loadingOwnership && !ownershipReport) {
                      return (
                        <div
                          data-brief-section="brief-ownership"
                          className="p-6 rounded-none bg-panel border border-rule space-y-3 animate-pulse"
                        >
                          <div className="flex items-center gap-2">
                            <Users className="w-4 h-4 text-silt" />
                            <h4 className="text-sm font-bold text-ink">
                              Code Ownership &amp; Recommended Reviewers
                            </h4>
                            <Loader2 className="w-3.5 h-3.5 text-silt animate-spin ml-auto" />
                          </div>
                        </div>
                      );
                    }

                    const ownershipEv = selectedInv.evidence?.find(
                      (e) =>
                        e.sourceId === "code-ownership" ||
                        e.sourceId === "code-ownership-report"
                    );
                    const ownershipMeta = (ownershipReport ||
                      ownershipEv?.metadata ||
                      {}) as any;
                    const reviewers =
                      ownershipMeta.recommended_reviewers ||
                      ownershipMeta.recommendedReviewers ||
                      [];
                    const fileOwnerships =
                      ownershipMeta.file_ownerships || ownershipMeta.fileOwnerships || [];
                    const busFactor =
                      ownershipMeta.overall_bus_factor ??
                      ownershipMeta.overallBusFactor ??
                      1;
                    const warnings =
                      ownershipMeta.knowledge_loss_warnings ||
                      ownershipMeta.knowledgeLossWarnings ||
                      [];

                    return (
                      <div
                        data-brief-section="brief-ownership"
                        className="p-6 rounded-none bg-panel border border-rule space-y-4"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2">
                            <Users className="w-4 h-4 text-silt" />
                            <h4
                              id="brief-ownership"
                              className="text-sm font-bold text-ink"
                            >
                              Code Ownership &amp; Domain Reviewers
                            </h4>
                          </div>
                          <div className="flex items-center gap-2">
                            <span
                              className={`text-xs font-bold px-2.5 py-0.5 rounded-sm border uppercase font-mono ${
                                busFactor === 1
                                  ? "bg-panel text-iron border-iron/30"
                                  : busFactor === 2
                                  ? "bg-panel text-warn border-warn/30"
                                  : "bg-verd/10 text-verd border-verd/30"
                              }`}
                            >
                              Bus Factor: {busFactor}
                            </span>
                            <span className="text-xs font-mono text-ink-dim">
                              ({reviewers.length} reviewer{reviewers.length === 1 ? "" : "s"})
                            </span>
                          </div>
                        </div>

                        {warnings.length > 0 && (
                          <div className="space-y-2">
                            {warnings.map((w: string, wi: number) => (
                              <div
                                key={wi}
                                className="flex items-start gap-2 p-2.5 rounded-sm bg-panel border border-warn/40 text-xs text-warn"
                              >
                                <AlertCircle className="w-3.5 h-3.5 text-warn mt-0.5 shrink-0" />
                                <span>{w}</span>
                              </div>
                            ))}
                          </div>
                        )}

                        {reviewers.length > 0 ? (
                          <div className="grid grid-cols-[repeat(auto-fit,minmax(300px,1fr))] gap-3">
                            {reviewers.map((r: any, idx: number) => {
                              const name = r.author_name ?? r.authorName ?? "Unknown";
                              const email = r.author_email ?? r.authorEmail ?? "";
                              const role = r.role ?? "COMPONENT_EXPERT";
                              const score = r.score ?? 0.0;
                              const rationale = r.rationale ?? "";
                              const daysAgo =
                                r.days_since_last_commit ?? r.daysSinceLastCommit;
                              const targetFiles =
                                r.target_files_owned ?? r.targetFilesOwned ?? [];
                              const blastFiles =
                                r.blast_radius_files_owned ?? r.blastRadiusFilesOwned ?? [];
                              const copyEmailKey = `email-${idx}`;

                              const roleBadgeClass =
                                role === "PRIMARY_OWNER"
                                  ? "bg-silt/10 text-silt border-silt/30"
                                  : role === "BLAST_RADIUS_GUARDIAN"
                                  ? "bg-silt/10 text-silt border-silt/30"
                                  : "bg-silt/10 text-silt border-silt/30";

                              return (
                                <div
                                  key={idx}
                                  className="p-3.5 rounded-sm bg-well border border-rule space-y-2.5 hover:border-rule transition-colors"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      <div className="w-8 h-8 rounded-sm bg-ochre/15 border border-ochre/30 flex items-center justify-center text-xs font-bold text-ochre shrink-0">
                                        {name.charAt(0).toUpperCase()}
                                      </div>
                                      <div className="min-w-0">
                                        <div className="text-xs font-semibold text-ink truncate">
                                          {name}
                                        </div>
                                        {email && (
                                          <div className="flex items-center gap-1.5 text-2xs font-mono text-ink-dim truncate">
                                            <a
                                              href={`mailto:${email}`}
                                              className="hover:text-ochre-bright inline-flex items-center gap-1 truncate"
                                              title={`Email ${name} (${email})`}
                                            >
                                              <Mail className="w-3 h-3 shrink-0" />
                                              <span className="truncate">{email}</span>
                                            </a>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                handleCopyText(email, copyEmailKey)
                                              }
                                              className="text-ink-faint hover:text-ink p-0.5"
                                              title="Copy maintainer email"
                                            >
                                              {copiedKey === copyEmailKey ? (
                                                <Check className="w-3 h-3 text-verd" />
                                              ) : (
                                                <Copy className="w-3 h-3" />
                                              )}
                                            </button>
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                    <div className="flex flex-col items-end gap-1 shrink-0">
                                      <span
                                        className={`text-3xs font-mono font-bold px-2 py-0.5 rounded-sm border uppercase ${roleBadgeClass}`}
                                      >
                                        {role.replace(/_/g, " ")}
                                      </span>
                                      <span className="text-3xs font-mono text-ink-dim">
                                        Match: {(score * 100).toFixed(0)}%
                                      </span>
                                    </div>
                                  </div>

                                  {rationale && (
                                    <p className="text-xs text-ink-dim italic bg-panel p-2 rounded-sm border border-rule-soft">
                                      &ldquo;{rationale}&rdquo;
                                    </p>
                                  )}

                                  <div className="flex flex-wrap items-center justify-between text-2xs text-ink-dim gap-1 pt-1 border-t border-rule-soft">
                                    <span>
                                      {daysAgo !== null && daysAgo !== undefined
                                        ? `Active ${daysAgo}d ago`
                                        : "Active recently"}
                                    </span>
                                    {targetFiles.length > 0 && (
                                      <span className="text-silt/90 font-mono">
                                        {targetFiles.length} target file
                                        {targetFiles.length === 1 ? "" : "s"}
                                      </span>
                                    )}
                                    {blastFiles.length > 0 && (
                                      <span className="text-silt/90 font-mono">
                                        {blastFiles.length} caller
                                        {blastFiles.length === 1 ? "" : "s"}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="p-3.5 rounded-sm bg-well border border-rule-soft text-xs text-ink-dim">
                            No individual reviewer recommendations identified. Authorship is
                            diffused or commit history has not yet been indexed for target files.
                          </div>
                        )}

                        {/* Progressive Disclosure Drawer Toggle for File Authorship Table */}
                        {fileOwnerships.length > 0 && (
                          <div className="pt-2 border-t border-rule">
                            <button
                              type="button"
                              aria-expanded={showFileOwnershipDrawer}
                              onClick={() =>
                                setShowFileOwnershipDrawer(!showFileOwnershipDrawer)
                              }
                              className="hidden w-full flex items-center justify-between text-xs font-semibold text-ink-dim hover:text-ink py-1.5 transition-colors focus:outline-none"
                            >
                              <span>
                                File Authorship Blame Breakdown ({fileOwnerships.length} file
                                {fileOwnerships.length === 1 ? "" : "s"})
                              </span>
                              {showFileOwnershipDrawer ? (
                                <ChevronUp className="w-4 h-4" />
                              ) : (
                                <ChevronDown className="w-4 h-4" />
                              )}
                            </button>

                            {showFileOwnershipDrawer && (
                              <div className="overflow-x-auto mt-2">
                                <table className="w-full text-left text-xs border border-rule rounded-sm overflow-hidden">
                                  <thead className="bg-well text-ink-dim border-b border-rule font-mono text-2xs">
                                    <tr>
                                      <th className="p-2.5">File Path</th>
                                      <th className="p-2.5">Primary Owner</th>
                                      <th className="p-2.5">Ownership Share</th>
                                      <th className="p-2.5">Level</th>
                                      <th className="p-2.5">Bus Factor</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-rule/60 bg-panel">
                                    {fileOwnerships.map((fo: any, idx: number) => {
                                      const fpath = fo.file_path ?? fo.filePath ?? "";
                                      const po = fo.primary_owner ?? fo.primaryOwner;
                                      const poName = po
                                        ? po.author_name ?? po.authorName ?? "Unknown"
                                        : "None";
                                      const poPct = po
                                        ? po.ownership_percentage ??
                                          po.ownershipPercentage ??
                                          0.0
                                        : 0;
                                      const level =
                                        fo.ownership_level ?? fo.ownershipLevel ?? "DIFFUSED";
                                      const fBus = fo.bus_factor ?? fo.busFactor ?? 1;
                                      const levelColor =
                                        level === "HIGH"
                                          ? "text-verd"
                                          : level === "MEDIUM"
                                          ? "text-silt"
                                          : "text-warn";

                                      return (
                                        <tr
                                          key={idx}
                                          className="hover:bg-panel-2/30 transition-colors"
                                        >
                                          <td className="p-2.5 font-mono text-ink-dim truncate max-w-xs">
                                            {fpath}
                                          </td>
                                          <td className="p-2.5 text-ink font-medium">
                                            {poName}
                                          </td>
                                          <td className="p-2.5">
                                            <div className="flex items-center gap-2">
                                              <div className="w-16 bg-panel-2 rounded-sm h-1.5 overflow-hidden">
                                                <div
                                                  className="bg-silt h-1.5 rounded-sm"
                                                  style={{
                                                    width: `${Math.min(
                                                      100,
                                                      Math.max(0, poPct)
                                                    )}%`,
                                                  }}
                                                />
                                              </div>
                                              <span className="font-mono text-ink-dim text-2xs">
                                                {poPct.toFixed(0)}%
                                              </span>
                                            </div>
                                          </td>
                                          <td
                                            className={`p-2.5 font-mono text-2xs font-semibold ${levelColor}`}
                                          >
                                            {level}
                                          </td>
                                          <td className="p-2.5 font-mono text-ink-dim text-2xs">
                                            {fBus}
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* PRIMARY SECTION E: Synthesized Claims */}
                  <div
                    data-brief-section="brief-claims"
                    className="p-6 rounded-none bg-panel border border-rule space-y-4"
                  >
                    <div className="flex items-center justify-between">
                      <h4
                        id="brief-claims"
                        className="text-sm font-bold text-ink flex items-center gap-2"
                      >
                        <Sparkles className="w-4 h-4 text-ochre" />
                        Synthesized Findings &amp; Grounded Claims (
                        {selectedInv.claims?.length || 0})
                      </h4>
                      <span className="text-xs text-ink-faint">
                        {isFallbackInvestigation(selectedInv)
                          ? "Deterministic Analysis"
                          : confidenceSummary.verificationMode === "semantic"
                          ? "Semantically checked"
                          : "Citation check only"}
                      </span>
                    </div>

                    <div className="space-y-3">
                      {selectedInv.claims && selectedInv.claims.length > 0 ? (
                        selectedInv.claims.map((claim, idx) => {
                          const isFact = claim.classification === "fact";
                          const isInf = claim.classification === "inference";
                          const gap = claimGapById.get(claim.id);
                          const supportStatus = claimSupportStatus(claim);
                          const supportLabel =
                            supportStatus === "supported"
                              ? "Supported"
                              : supportStatus === "unsupported"
                              ? "Not supported"
                              : isFact
                              ? "Not checked"
                              : "Not scored";
                          const supportBadgeClass =
                            supportStatus === "supported"
                              ? "bg-verd/10 text-verd border-verd/20"
                              : supportStatus === "unsupported"
                              ? "bg-panel text-iron border-iron/30"
                              : "bg-panel-2 text-ink-dim border-rule";
                          const claimConfidencePct =
                            typeof claim.confidence === "number"
                              ? Math.round(Math.min(1, Math.max(0, claim.confidence)) * 100)
                              : null;
                          return (
                            <div
                              key={idx}
                              className="p-3.5 rounded-sm bg-well border border-rule space-y-2"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span
                                  className={`text-2xs font-semibold px-2 py-0.5 rounded-sm uppercase ${
                                    isFact
                                      ? "bg-verd/10 text-verd border border-verd/20"
                                      : isInf
                                      ? "bg-silt/10 text-silt border border-silt/20"
                                      : "bg-panel text-warn border border-warn/20"
                                  }`}
                                >
                                  {claim.classification}
                                </span>
                                <span
                                  className={`text-3xs font-semibold px-1.5 py-0.5 rounded-sm border ${supportBadgeClass}`}
                                  title={
                                    (claim.supportReason
                                      ? formatGroundingReason(claim.supportReason)
                                      : "") ||
                                    (supportStatus === "not_checked"
                                      ? isFact
                                        ? "No semantic judge verdict was recorded for this fact claim."
                                        : "Semantic scoring applies to fact claims."
                                      : undefined)
                                  }
                                >
                                  {supportLabel}
                                </span>
                                <div className="ml-auto flex items-center gap-1.5">
                                  {gap && (
                                    <span
                                      className="text-3xs font-semibold uppercase px-1.5 py-0.5 rounded-sm bg-panel text-warn border border-warn/30"
                                      title={[
                                        gap.uncited ? "no cited evidence" : null,
                                        gap.missingAst ? "no AST/code evidence" : null,
                                        gap.missingHistory ? "no commit/PR/issue history" : null,
                                      ]
                                        .filter(Boolean)
                                        .join("; ")}
                                    >
                                      Missing evidence
                                    </span>
                                  )}
                                  {claimConfidencePct !== null && (
                                    <span className="text-3xs font-mono text-ink-dim">
                                      {claimConfidencePct}% confidence
                                    </span>
                                  )}
                                </div>
                              </div>
                              <p className="text-xs text-ink leading-relaxed font-sans">
                                {claim.statement}
                              </p>
                              {supportStatus !== "supported" &&
                                claim.supportReason &&
                                (supportStatus === "unsupported" ||
                                  (isFact && (claim.evidenceIds?.length || 0) > 0)) && (
                                  <p className="break-words text-3xs leading-snug text-ink-dim">
                                    {formatGroundingReason(claim.supportReason)}
                                  </p>
                                )}
                              {claim.evidenceIds?.length > 0 && (
                                <div
                                  className="flex flex-wrap items-center gap-1 pt-0.5"
                                  aria-label="Provenance trace"
                                >
                                  {claimProvenance(repository, claim, selectedInv.evidence || []).map(
                                    (hop, hopIdx) => (
                                      <React.Fragment key={hop.id}>
                                        {hopIdx > 0 && (
                                          <span aria-hidden="true" className="text-ink-dim text-2xs">
                                            &rsaquo;
                                          </span>
                                        )}
                                        {hop.url ? (
                                          <a
                                            href={hop.url}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            aria-label={`Open ${hop.label} on GitHub (opens in a new tab)`}
                                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm bg-panel-2 border border-rule text-3xs font-mono text-ochre hover:text-ink hover:border-ochre/50 focus:outline-none focus:ring-2 focus:ring-ochre"
                                          >
                                            {hop.label}
                                            <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                                          </a>
                                        ) : (
                                          <span className="px-1.5 py-0.5 rounded-sm bg-panel-2 border border-rule text-3xs font-mono text-ink-dim">
                                            {hop.label}
                                          </span>
                                        )}
                                      </React.Fragment>
                                    )
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })
                      ) : (
                        <p className="text-xs text-ink-faint italic">No claims generated.</p>
                      )}
                    </div>
                  </div>

                  {/* ===================================================================== */}
                  {/* SECONDARY VIEW: EXPANDABLE PROGRESSIVE DISCLOSURE DRAWERS             */}
                  {/* ===================================================================== */}
                  <div
                    className="hidden space-y-3 pt-2"
                    role="region"
                    aria-label="Secondary Statistical Telemetry and Deep Analysis Drawers"
                  >
                    <div
                      id="brief-telemetry"
                      className="text-xs font-semibold uppercase tracking-wider text-ink-dim px-1"
                    >
                      On-Demand Statistical Telemetry &amp; Deep Inspection
                    </div>

                    {/* Drawer 1: Kamei Mathematical Breakdown & Shannon Churn Entropy */}
                    <div className="rounded-none bg-panel border border-rule overflow-hidden">
                      <button
                        type="button"
                        aria-expanded={showKameiMathDrawer}
                        onClick={() => setShowKameiMathDrawer(!showKameiMathDrawer)}
                        className="w-full p-4 flex items-center justify-between text-left hover:bg-panel-2/40 transition-colors focus:outline-none focus:ring-2 focus:ring-ochre"
                      >
                        <div className="flex items-center gap-2.5">
                          <Activity className="w-4 h-4 text-warn" />
                          <div>
                            <div className="text-sm font-bold text-ink">
                              Kamei Mathematical Breakdown &amp; Shannon Churn Entropy
                            </div>
                            <div className="text-xs text-ink-dim">
                              Just-in-Time defect metrics ($LA, LD, NF, ND, NS$), dispersion entropy{" "}
                              $H(P) ={" "}
                              {synthesizedBrief.km.shannon_entropy ??
                                synthesizedBrief.km.shannonEntropy ??
                                0}
                              $, and recency-decayed defect pressure
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-mono px-2 py-0.5 rounded-sm bg-well border border-rule text-ink-dim">
                            {synthesizedBrief.riskLevel} (
                            {(synthesizedBrief.riskScore * 100).toFixed(0)}%)
                          </span>
                          {showKameiMathDrawer ? (
                            <ChevronUp className="w-4 h-4 text-ink-dim" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-ink-dim" />
                          )}
                        </div>
                      </button>

                      {showKameiMathDrawer && (
                        <div className="p-5 pt-2 border-t border-rule space-y-4 bg-well">
                          <div className="grid grid-cols-2 divide-x divide-y divide-rule-soft border border-rule bg-panel text-center font-mono text-xs sm:grid-cols-4 lg:grid-cols-7 lg:divide-y-0">
                            <div className="p-2.5">
                              <div className="text-ink-dim text-3xs uppercase">
                                Lines Added (LA)
                              </div>
                              <div className="text-verd font-bold mt-1 text-sm">
                                +
                                {synthesizedBrief.km.lines_added ??
                                  synthesizedBrief.km.linesAdded ??
                                  0}
                              </div>
                            </div>
                            <div className="p-2.5">
                              <div className="text-ink-dim text-3xs uppercase">
                                Lines Deleted (LD)
                              </div>
                              <div className="text-iron font-bold mt-1 text-sm">
                                -
                                {synthesizedBrief.km.lines_deleted ??
                                  synthesizedBrief.km.linesDeleted ??
                                  0}
                              </div>
                            </div>
                            <div className="p-2.5">
                              <div className="text-ink-dim text-3xs uppercase">
                                Files (NF)
                              </div>
                              <div className="text-ink font-bold mt-1 text-sm">
                                {synthesizedBrief.km.files_touched ??
                                  synthesizedBrief.km.filesTouched ??
                                  synthesizedBrief.targetFiles.length}
                              </div>
                            </div>
                            <div className="p-2.5">
                              <div className="text-ink-dim text-3xs uppercase">
                                Subsystems (NS)
                              </div>
                              <div className="text-ochre font-bold mt-1 text-sm">
                                {synthesizedBrief.km.distinct_subsystems ??
                                  synthesizedBrief.km.distinctSubsystems ??
                                  1}
                              </div>
                            </div>
                            <div className="p-2.5">
                              <div className="text-ink-dim text-3xs uppercase">
                                Directories (ND)
                              </div>
                              <div className="text-silt font-bold mt-1 text-sm">
                                {synthesizedBrief.km.distinct_directories ??
                                  synthesizedBrief.km.distinctDirectories ??
                                  1}
                              </div>
                            </div>
                            <div className="p-2.5">
                              <div className="text-ink-dim text-3xs uppercase">
                                Entropy H(P)
                              </div>
                              <div className="text-silt font-bold mt-1 text-sm">
                                {synthesizedBrief.km.shannon_entropy ??
                                  synthesizedBrief.km.shannonEntropy ??
                                  0}
                              </div>
                            </div>
                            <div className="p-2.5">
                              <div className="text-ink-dim text-3xs uppercase">
                                Defect Pressure
                              </div>
                              <div className="text-warn font-bold mt-1 text-sm">
                                {Number(synthesizedBrief.defectPressure).toFixed(2)}
                              </div>
                              {synthesizedBrief.fixCount > 0 && (
                                <div className="text-2xs text-ink-dim mt-0.5">
                                  {synthesizedBrief.fixCount} fix
                                  {synthesizedBrief.fixCount > 1 ? "es" : ""}
                                </div>
                              )}
                            </div>
                          </div>

                          {synthesizedBrief.riskFactors.length > 0 && (
                            <div className="space-y-1.5">
                              <div className="text-xs font-semibold text-ink-dim">
                                Statistical Risk Drivers:
                              </div>
                              {synthesizedBrief.riskFactors.map((factor: string, i: number) => (
                                <div
                                  key={i}
                                  className="flex items-center gap-2 text-xs text-warn bg-panel border border-warn/20 px-3 py-1.5 rounded-sm"
                                >
                                  <AlertCircle className="w-3.5 h-3.5 text-warn shrink-0" />
                                  <span>{factor}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Drawer 2: Modular PR Split Decomposition */}
                    <div className="rounded-none bg-panel border border-rule overflow-hidden">
                      <button
                        type="button"
                        aria-expanded={showDecompositionDrawer}
                        onClick={() => setShowDecompositionDrawer(!showDecompositionDrawer)}
                        className="w-full p-4 flex items-center justify-between text-left hover:bg-panel-2/40 transition-colors focus:outline-none focus:ring-2 focus:ring-ochre"
                      >
                        <div className="flex items-center gap-2.5">
                          <Split className="w-4 h-4 text-ochre" />
                          <div>
                            <div className="text-sm font-bold text-ink">
                              Modular PR Split Decomposition (Weakly-Connected Subgraphs)
                            </div>
                            <div className="text-xs text-ink-dim">
                              {synthesizedBrief.isDecomposable
                                ? `Decomposable into ${
                                    synthesizedBrief.decompComponentCount
                                  } independent PR clusters (${Math.round(
                                    synthesizedBrief.modularityScore * 100
                                  )}% modularity)`
                                : "Single cohesive change subgraph — no PR split needed"}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-xs font-mono px-2 py-0.5 rounded-sm border uppercase font-bold ${
                              synthesizedBrief.isDecomposable
                                ? "bg-ochre/10 text-ochre border-ochre/30"
                                : "bg-verd/10 text-verd border-verd/30"
                            }`}
                          >
                            {synthesizedBrief.isDecomposable ? "Decomposable" : "Cohesive"}
                          </span>
                          {showDecompositionDrawer ? (
                            <ChevronUp className="w-4 h-4 text-ink-dim" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-ink-dim" />
                          )}
                        </div>
                      </button>

                      {showDecompositionDrawer && (
                        <div className="p-5 pt-2 border-t border-rule space-y-3 bg-well">
                          {synthesizedBrief.decompSummary && (
                            <p className="text-xs text-ink-dim leading-relaxed">
                              {synthesizedBrief.decompSummary}
                            </p>
                          )}
                          {synthesizedBrief.decompClusters.length > 0 ? (
                            <div className="grid grid-cols-1 gap-3">
                              {synthesizedBrief.decompClusters.map((c: any, idx: number) => {
                                const order =
                                  c.recommended_order ?? c.recommendedOrder ?? idx + 1;
                                const name = c.name || `Cluster #${order}`;
                                const prTitle =
                                  c.suggested_pr_title ?? c.suggestedPrTitle ?? "";
                                const branch =
                                  c.suggested_branch_name ?? c.suggestedBranchName ?? "";
                                const files = c.files || [];
                                const rationale = c.rationale || "";
                                const branchCopyKey = `branch-${idx}`;

                                return (
                                  <div
                                    key={c.cluster_id || idx}
                                    className="p-3.5 rounded-sm bg-well border border-rule space-y-2.5"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <div className="flex items-center gap-2">
                                        <span className="px-2 py-0.5 rounded-sm bg-ochre/10 border border-ochre/30 text-ochre font-mono text-xs font-bold">
                                          PR #{order}
                                        </span>
                                        <span className="text-xs font-semibold text-ink">
                                          {name}
                                        </span>
                                      </div>

                                      {branch && (
                                        <button
                                          type="button"
                                          onClick={() => handleCopyText(branch, branchCopyKey)}
                                          className="flex items-center gap-1.5 px-2 py-0.5 rounded-sm bg-panel-2 hover:bg-rule border border-rule text-xs font-mono text-ink-dim transition-colors"
                                          title="Copy suggested git branch name"
                                        >
                                          <GitBranch className="w-3 h-3 text-ink-dim" />
                                          <span>{branch}</span>
                                          {copiedKey === branchCopyKey ? (
                                            <Check className="w-3 h-3 text-verd" />
                                          ) : (
                                            <Copy className="w-3 h-3 text-ink-dim" />
                                          )}
                                        </button>
                                      )}
                                    </div>

                                    {prTitle && (
                                      <div className="text-xs font-mono text-ink bg-panel px-3 py-1.5 rounded-sm border border-rule">
                                        <strong className="text-ink-dim">PR Title:</strong>{" "}
                                        {prTitle}
                                      </div>
                                    )}

                                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-dim font-mono">
                                      <span className="text-ink-faint font-sans">
                                        Files ({files.length}):
                                      </span>
                                      {files.map((f: string, fi: number) => (
                                        <span
                                          key={fi}
                                          className="px-1.5 py-0.5 rounded-sm bg-panel border border-rule text-ink-dim text-2xs"
                                        >
                                          {f}
                                        </span>
                                      ))}
                                    </div>

                                    {rationale && (
                                      <p className="text-xs text-ink-dim italic pt-1 border-t border-rule-soft">
                                        {rationale}
                                      </p>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          ) : (
                            <p className="text-xs text-ink-dim italic">
                              Target files belong to a single connected dependency component and
                              should be shipped together in one pull request.
                            </p>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Drawer 3: Underlying Gathered Evidence Catalog */}
                    <div className="rounded-none bg-panel border border-rule overflow-hidden">
                      <button
                        type="button"
                        aria-expanded={showEvidenceDrawer}
                        onClick={() => setShowEvidenceDrawer(!showEvidenceDrawer)}
                        className="w-full p-4 flex items-center justify-between text-left hover:bg-panel-2/40 transition-colors focus:outline-none focus:ring-2 focus:ring-ochre"
                      >
                        <div className="flex items-center gap-2.5">
                          <FileCode className="w-4 h-4 text-verd" />
                          <div>
                            <div className="text-sm font-bold text-ink">
                              Underlying Gathered Evidence Catalog
                            </div>
                            <div className="text-xs text-ink-dim">
                              Raw AST symbol definitions, historical commit diffs, ADR excerpts,
                              and provenance snippets
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-mono px-2 py-0.5 rounded-sm bg-well border border-rule text-verd">
                            {selectedInv.evidence?.length || 0} items
                          </span>
                          {showEvidenceDrawer ? (
                            <ChevronUp className="w-4 h-4 text-ink-dim" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-ink-dim" />
                          )}
                        </div>
                      </button>

                      {showEvidenceDrawer && (
                        <div className="p-5 pt-2 border-t border-rule space-y-3 bg-well">
                          {selectedInv.evidence && selectedInv.evidence.length > 0 ? (
                            selectedInv.evidence.map((ev, idx) => {
                              const link = evidenceLink(repository, ev);
                              return (
                                <div
                                  key={idx}
                                  className="p-3.5 rounded-sm bg-well border border-rule space-y-2"
                                >
                                  <div className="flex items-center justify-between gap-2 flex-wrap">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <button
                                        type="button"
                                        onClick={() => setSourceEvidence(ev)}
                                        aria-label={`Inspect source evidence: ${ev.title}`}
                                        className="text-xs font-semibold text-ochre flex items-center gap-1.5 hover:text-ink focus:outline-none focus:ring-2 focus:ring-ochre rounded-sm px-1 -mx-1"
                                      >
                                        {ev.sourceType === "code" ? (
                                          <FileCode className="w-3.5 h-3.5 text-ochre shrink-0" />
                                        ) : ev.sourceType === "commit" ? (
                                          <GitCommit className="w-3.5 h-3.5 text-warn shrink-0" />
                                        ) : (
                                          <BookOpen className="w-3.5 h-3.5 text-silt shrink-0" />
                                        )}
                                        <span>{ev.title}</span>
                                        <Eye className="w-3 h-3 text-ink-faint" aria-hidden="true" />
                                      </button>
                                      {link.url && (
                                        <a
                                          href={link.url}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          aria-label={`Open ${link.label} on GitHub (opens in a new tab)`}
                                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm bg-panel border border-rule text-3xs font-mono text-ochre hover:text-ink hover:border-ochre/50 focus:outline-none focus:ring-2 focus:ring-ochre"
                                        >
                                          {link.kind === "commit"
                                            ? "Commit"
                                            : link.kind === "pull_request"
                                            ? "PR"
                                            : link.kind === "issue"
                                            ? "Issue"
                                            : "GitHub"}
                                          <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                                        </a>
                                      )}
                                    </div>
                                    <span className="text-2xs font-mono text-ink-dim shrink-0">
                                      Confidence: {(ev.confidence * 100).toFixed(0)}%
                                    </span>
                                  </div>
                                  {ev.path && (
                                    <div className="text-2xs font-mono text-ink-dim">
                                      Path: {ev.path}
                                      {ev.lineStart ? ` (L${ev.lineStart}–L${ev.lineEnd})` : ""}
                                    </div>
                                  )}
                                  <pre className="p-2.5 rounded-sm bg-panel text-ink-dim font-mono text-xs overflow-x-auto whitespace-pre-wrap">
                                    {ev.snippet}
                                  </pre>
                                </div>
                              );
                            })
                          ) : (
                            <p className="text-xs text-ink-faint italic">
                              No evidence items recorded.
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* ===================================================================== */}
              {/* TAB 2: HUMAN MARKDOWN GFM                                             */}
              {/* ===================================================================== */}
              {activeTab === "markdown" && (
                <div
                  id="panel-markdown"
                  role="tabpanel"
                  className="p-6 rounded-none bg-panel border border-rule space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <BookOpen className="w-4 h-4 text-ochre" />
                      <h4 className="text-sm font-bold text-ink">
                        Projected Pre-Change Investigation Brief (GitHub-Flavored Markdown)
                      </h4>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="flex items-center bg-well p-0.5 rounded-sm border border-rule text-2xs">
                        <button
                          type="button"
                          onClick={() => setMarkdownRenderMode("rendered")}
                          className={`px-2.5 py-1 rounded-sm font-medium transition-colors ${
                            markdownRenderMode === "rendered"
                              ? "bg-ochre/10 text-ochre font-semibold"
                              : "text-ink-dim hover:text-ink"
                          }`}
                        >
                          Rendered GFM
                        </button>
                        <button
                          type="button"
                          onClick={() => setMarkdownRenderMode("raw")}
                          className={`px-2.5 py-1 rounded-sm font-medium transition-colors ${
                            markdownRenderMode === "raw"
                              ? "bg-ochre/10 text-ochre font-semibold"
                              : "text-ink-dim hover:text-ink"
                          }`}
                        >
                          Raw Markdown
                        </button>
                      </div>
                    </div>
                  </div>

                  {loadingProjection ? (
                    <div className="p-12 text-center text-ink-dim text-xs animate-pulse">
                      Distilling Markdown projection under token budget…
                    </div>
                  ) : projectionError ? (
                    <div
                      role="alert"
                      className="flex flex-wrap items-center justify-between gap-2 border border-iron/30 bg-panel px-3 py-2 text-xs text-iron"
                    >
                      <span className="flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        {projectionError}
                      </span>
                      <button
                        type="button"
                        onClick={() => setProjectionReload((n) => n + 1)}
                        className="font-medium underline underline-offset-2 hover:text-ink"
                      >
                        Try again
                      </button>
                    </div>
                  ) : markdownRenderMode === "rendered" && projection?.contentText ? (
                    <div className="p-5 bg-well border border-rule">
                      <MarkdownRenderer content={projection.contentText} />
                    </div>
                  ) : (
                    <pre className="p-4 rounded-sm bg-well border border-rule text-ink font-mono text-xs overflow-x-auto whitespace-pre-wrap leading-relaxed">
                      {projection?.contentText}
                    </pre>
                  )}
                </div>
              )}

              {/* ===================================================================== */}
              {/* TAB 3: DENSE AGENT JSON                                               */}
              {/* ===================================================================== */}
              {activeTab === "json" && (
                <div
                  id="panel-json"
                  role="tabpanel"
                  className="p-6 rounded-none bg-panel border border-rule space-y-4"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Code2 className="w-4 h-4 text-silt" />
                      <h4 className="text-sm font-bold text-ink">
                        Dense Agent-Facing Projection (JSON)
                      </h4>
                    </div>
                    {projection && (
                      <span className="text-xs text-ink-dim font-mono">
                        {projection.estimatedTokens} tokens
                      </span>
                    )}
                  </div>

                  {loadingProjection ? (
                    <div className="p-12 text-center text-ink-dim text-xs animate-pulse">
                      Distilling dense JSON under token budget…
                    </div>
                  ) : projectionError ? (
                    <div
                      role="alert"
                      className="flex flex-wrap items-center justify-between gap-2 border border-iron/30 bg-panel px-3 py-2 text-xs text-iron"
                    >
                      <span className="flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        {projectionError}
                      </span>
                      <button
                        type="button"
                        onClick={() => setProjectionReload((n) => n + 1)}
                        className="font-medium underline underline-offset-2 hover:text-ink"
                      >
                        Try again
                      </button>
                    </div>
                  ) : (
                    <pre className="p-4 rounded-sm bg-well border border-rule text-silt font-mono text-xs overflow-x-auto whitespace-pre-wrap leading-relaxed">
                      {projection?.contentText}
                    </pre>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="border border-rule p-10 text-center space-y-3">
              <Route className="w-8 h-8 text-ochre/60 mx-auto" />
              <h3 className="text-sm font-semibold text-ink">
                No investigation selected
              </h3>
              <p className="text-xs text-ink-faint max-w-sm mx-auto">
                Choose a target on the left, describe the change, then run it.
                The brief will show:
              </p>
              <ul className="mx-auto flex max-w-sm flex-wrap justify-center gap-x-4 gap-y-1 text-2xs text-ink-dim">
                <li>Blast radius</li>
                <li>Guarding tests</li>
                <li>Change risk</li>
                <li>Evidence</li>
              </ul>
            </div>
          )}
        </div>
      </div>

      {/* Recoverable Omission Reference Inspector Modal */}
      {inspectRef && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="ref-modal-title"
          className="fixed inset-0 z-50 bg-well backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="bg-panel border border-rule rounded-none max-w-2xl w-full max-h-[85vh] overflow-y-auto p-6 space-y-4 shadow-lift animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-sm bg-ochre/10 border border-ochre/30 text-ochre font-mono text-xs font-bold">
                  {inspectRef.refId}
                </span>
                <span className="text-xs uppercase px-2 py-0.5 rounded-sm bg-panel-2 text-ink-dim font-mono">
                  {inspectRef.markerType}
                </span>
              </div>
              <button
                ref={refCloseRef}
                type="button"
                aria-label="Close reference modal"
                onClick={() => setInspectRef(null)}
                className="text-ink-dim hover:text-ink p-1 rounded-sm hover:bg-panel-2 transition-colors focus:outline-none focus:ring-2 focus:ring-ochre"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <h4 id="ref-modal-title" className="break-words text-sm font-bold text-ink">
                {inspectRef.title}
              </h4>
              <p className="break-words text-xs text-ink-dim mt-1">{inspectRef.summary}</p>
            </div>

            <div className="space-y-1.5">
              <div className="text-2xs font-semibold text-ink-dim uppercase tracking-wider">
                Recovered Original Payload:
              </div>
              <pre className="max-h-[45vh] overflow-y-auto break-words p-3.5 rounded-sm bg-well border border-rule text-ink font-mono text-xs whitespace-pre-wrap">
                {JSON.stringify(inspectRef.originalPayload, null, 2)}
              </pre>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setInspectRef(null)}
                className="px-4 py-1.5 rounded-sm bg-panel-2 hover:bg-rule text-ink text-xs font-medium transition-colors"
              >
                Close (Esc)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Accessible Source Inspector Modal (indexed evidence snippet) */}
      {sourceEvidence && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="source-modal-title"
          className="fixed inset-0 z-50 bg-well backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="bg-panel border border-rule rounded-none max-w-4xl w-full p-6 space-y-4 shadow-lift animate-in fade-in zoom-in-95">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1.5">
                <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1 text-2xs text-ink-dim">
                  <span>{repository.fullName}</span>
                  {sourceEvidence.path?.split("/").filter(Boolean).map((segment, idx) => (
                    <React.Fragment key={`${segment}-${idx}`}>
                      <span aria-hidden="true" className="text-ink-faint">
                        &rsaquo;
                      </span>
                      <span className="font-mono">{segment}</span>
                    </React.Fragment>
                  ))}
                  <span aria-hidden="true" className="text-ink-faint">
                    &rsaquo;
                  </span>
                  <span className="text-ochre">Evidence</span>
                </nav>
                <h4 id="source-modal-title" className="break-words text-sm font-bold text-ink">
                  {sourceEvidence.title}
                </h4>
              </div>
              <button
                ref={sourceCloseRef}
                type="button"
                aria-label="Close source inspector"
                onClick={() => setSourceEvidence(null)}
                className="text-ink-dim hover:text-ink p-1 rounded-sm hover:bg-panel-2 transition-colors focus:outline-none focus:ring-2 focus:ring-ochre"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-2xs font-mono text-ink-dim">
              <span className="px-2 py-0.5 rounded-sm bg-well border border-rule">
                {sourceEvidence.path || "No path recorded"}
              </span>
              {sourceEvidence.lineStart && (
                <span className="px-2 py-0.5 rounded-sm bg-well border border-rule">
                  L{sourceEvidence.lineStart}
                  {sourceEvidence.lineEnd && sourceEvidence.lineEnd !== sourceEvidence.lineStart
                    ? `–L${sourceEvidence.lineEnd}`
                    : ""}
                </span>
              )}
              <span className="px-2 py-0.5 rounded-sm bg-well border border-rule">
                {(sourceEvidence.confidence * 100).toFixed(0)}% confidence
              </span>
              {evidenceLink(repository, sourceEvidence).url && (
                <a
                  href={evidenceLink(repository, sourceEvidence).url || "#"}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Open this evidence on GitHub (opens in a new tab)"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm bg-ochre/10 border border-ochre/20 text-ochre hover:text-ink focus:outline-none focus:ring-2 focus:ring-ochre"
                >
                  View on GitHub
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </a>
              )}
            </div>

            <div className="rounded-sm bg-well border border-rule overflow-hidden max-h-[60vh] overflow-y-auto overscroll-contain">
              <pre className="p-3 font-mono text-xs leading-6">
                {sourceEvidence.snippet.split("\n").map((line, idx) => (
                  <div key={idx} className="flex">
                    <span
                      aria-hidden="true"
                      className="w-12 shrink-0 pr-3 text-right text-ink-faint select-none"
                    >
                      {(sourceEvidence.lineStart || 1) + idx}
                    </span>
                    <code className="text-ink whitespace-pre-wrap break-words">
                      {highlightCode(line)}
                    </code>
                  </div>
                ))}
              </pre>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setSourceEvidence(null)}
                className="px-4 py-1.5 rounded-sm bg-panel-2 hover:bg-rule text-ink text-xs font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-ochre"
              >
                Close (Esc)
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
