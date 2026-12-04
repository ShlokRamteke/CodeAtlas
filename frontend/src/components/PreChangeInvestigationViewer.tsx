"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  Activity,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Clock,
  Coins,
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
  deriveClaimEvidenceGaps,
  deriveRoleImpacts,
  deriveUnindexedDependencies,
  summarizeClaimConfidence,
} from "@/lib/investigationRisk";
import { highlightCode } from "@/lib/syntaxHighlight";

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

export function PreChangeInvestigationViewer({
  repository,
  initialTargetPath,
  architecture,
  onNavigateTab,
}: PreChangeInvestigationViewerProps) {
  const [investigations, setInvestigations] = useState<InvestigationResponse[]>([]);
  const [selectedInv, setSelectedInv] = useState<InvestigationResponse | null>(null);
  const [loadingList, setLoadingList] = useState(false);

  const [running, setRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Projection and Token Budget state
  const [activeTab, setActiveTab] = useState<"visual" | "markdown" | "json">("visual");
  const [markdownRenderMode, setMarkdownRenderMode] = useState<"rendered" | "raw">("rendered");
  const [tokenBudget, setTokenBudget] = useState<number | null>(null);
  const [projection, setProjection] = useState<InvestigationProjectionResponse | null>(null);
  const [loadingProjection, setLoadingProjection] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [inspectRef, setInspectRef] = useState<ReferenceDetailResponse | null>(null);
  const [loadingRef, setLoadingRef] = useState(false);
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

  // Reset checklist and drawer states when switching investigation
  useEffect(() => {
    setCheckedItems({});
    setShowKameiMathDrawer(false);
    setShowFileOwnershipDrawer(false);
    setShowEvidenceDrawer(false);
    setSourceEvidence(null);
    setRiskAlertsDismissed(false);
    setTargetDependencies([]);
  }, [selectedInv?.id]);

  // Load ownership report for selected investigation
  useEffect(() => {
    if (!selectedInv) {
      setOwnershipReport(null);
      return;
    }

    const ownershipEv = selectedInv.evidence?.find(
      (e) => e.sourceId === "code-ownership" || e.sourceId === "code-ownership-report"
    );
    if (ownershipEv && ownershipEv.metadata) {
      const meta = ownershipEv.metadata as any;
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
      const rep = await fetchInvestigationOwnership(selectedInv!.id);
      if (!cancelled) {
        setOwnershipReport(rep);
        setLoadingOwnership(false);
      }
    }
    loadOwnership();
    return () => {
      cancelled = true;
    };
  }, [selectedInv?.id, selectedInv?.evidence]);

  // Load repository investigations
  useEffect(() => {
    async function load() {
      setLoadingList(true);
      const items = await fetchRepositoryInvestigations(repository.id);
      setInvestigations(items);
      if (items.length > 0) {
        setSelectedInv(items[0]);
      } else {
        setSelectedInv(null);
      }
      setLoadingList(false);
    }
    load();
  }, [repository.id]);

  // Fetch projection on tab / budget / selectedInv change
  useEffect(() => {
    if (!selectedInv) {
      setProjection(null);
      return;
    }
    let cancelled = false;
    async function loadProj() {
      setLoadingProjection(true);
      const fmt = activeTab === "markdown" ? "markdown" : "json";
      const proj = await fetchInvestigationProjection(
        selectedInv!.id,
        fmt,
        tokenBudget !== null ? tokenBudget : undefined
      );
      if (!cancelled) {
        setProjection(proj);
        setLoadingProjection(false);
      }
    }
    loadProj();
    return () => {
      cancelled = true;
    };
  }, [selectedInv?.id, tokenBudget, activeTab]);

  async function handleOpenReference(refId: string) {
    if (!selectedInv) return;
    setLoadingRef(true);
    const detail = await fetchInvestigationReference(selectedInv.id, refId);
    setInspectRef(detail);
    setLoadingRef(false);
  }

  function handleCopyText(text: string, key = "main") {
    navigator.clipboard.writeText(text);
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
    URL.revokeObjectURL(url);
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
    if (!params.query.trim()) return;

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
          checklist.push(`Verify compliance with governing invariant: ${inv.statement}`);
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

  const confidenceSummary = useMemo(
    () => summarizeClaimConfidence(selectedInv?.claims || [], selectedInv?.evidence || []),
    [selectedInv?.claims, selectedInv?.evidence]
  );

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
      ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
      : confidenceSummary.groundedness === "MODERATE"
      ? "bg-amber-500/10 text-amber-400 border-amber-500/30"
      : confidenceSummary.groundedness === "LOW"
      ? "bg-rose-500/10 text-rose-400 border-rose-500/30"
      : "bg-slate-800/80 text-slate-400 border-slate-700";

  const modelConfidencePct = Math.round(confidenceSummary.modelConfidence * 100);
  const citationCoveragePct = Math.round(confidenceSummary.citationCoverage * 100);

  return (
    <div className="space-y-8">
      {/* Header Banner */}
      <div className="p-6 rounded-2xl bg-gradient-to-r from-indigo-950/40 via-purple-950/30 to-slate-900/80 border border-indigo-500/20 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-xs font-semibold text-indigo-400 mb-2">
            <Sparkles className="w-3.5 h-3.5" />
            Phase 6 Interactive Pre-Change Brief &bull; Bounded Investigation Engine
          </div>
          <h2 className="text-xl sm:text-2xl font-bold text-white">
            Pre-Change Investigation Brief
          </h2>
          <p className="text-sm text-slate-400 mt-1 max-w-2xl">
            Select target files, components, or open PRs. Review actionable blast radius, risk tier,
            governing invariants, and guarding tests first — with deep statistical math available on demand.
          </p>
        </div>
      </div>

      {/* Main Grid: Input Form + Brief Viewer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Column: Form & History (5 cols) */}
        <div className="lg:col-span-5 space-y-6">
          <InvestigationEntryFlow
            repository={repository}
            initialTargetPath={initialTargetPath}
            onRunInvestigation={handleRunInvestigation}
            running={running}
            errorMsg={errorMsg}
          />

          {/* Past Investigations List */}
          <div className="p-5 rounded-xl bg-slate-900/60 border border-slate-800 space-y-3">
            <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
              Investigation History ({investigations.length})
            </h3>
            {loadingList ? (
              <p className="text-xs text-slate-500 italic py-2">Loading investigations...</p>
            ) : investigations.length === 0 ? (
              <p className="text-xs text-slate-500 italic py-2">
                No investigations recorded for this repository yet.
              </p>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto pr-1" role="list">
                {investigations.map((inv) => (
                  <button
                    key={inv.id}
                    type="button"
                    onClick={() => setSelectedInv(inv)}
                    aria-current={selectedInv?.id === inv.id ? "true" : undefined}
                    className={`w-full text-left p-3 rounded-lg border transition-all text-xs flex flex-col gap-1.5 focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                      selectedInv?.id === inv.id
                        ? "bg-indigo-500/10 border-indigo-500/40 text-white"
                        : "bg-slate-950/60 border-slate-800 text-slate-400 hover:bg-slate-800/40"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold truncate max-w-[240px] text-slate-200">
                        {inv.query}
                      </span>
                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded font-mono uppercase shrink-0 ${
                          inv.status === "completed"
                            ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                            : "bg-amber-500/10 text-amber-400"
                        }`}
                      >
                        {inv.status}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 text-[10px] text-slate-500">
                      <span>{new Date(inv.createdAt).toLocaleTimeString()}</span>
                      {inv.tokenUsage &&
                        (isFallbackInvestigation(inv) ? (
                          <span className="px-1.5 py-0.5 rounded bg-amber-500/10 border border-amber-500/20 text-amber-400 font-mono">
                            0 tokens (fallback)
                          </span>
                        ) : (
                          <span>{inv.tokenUsage.totalTokens} tokens</span>
                        ))}
                      {inv.latencyMs && <span>{inv.latencyMs}ms</span>}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Pre-Change Brief Results (7 cols) */}
        <div className="lg:col-span-7">
          {selectedInv && synthesizedBrief ? (
            <div className="space-y-6">
              {/* 1. Brief Header & Executive Decision Header (4 High-Signal Summary Tiles) */}
              <div className="p-6 rounded-xl bg-slate-900/90 border border-slate-800 space-y-5 shadow-lg">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wider px-2.5 py-1 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {selectedInv.status}
                    </span>
                    <span className="text-xs text-slate-400">
                      ID:{" "}
                      <span className="font-mono text-slate-300">
                        {selectedInv.id.slice(0, 8)}
                      </span>
                    </span>
                  </div>

                  {/* Telemetry Chips */}
                  <div className="flex items-center gap-2 font-mono text-xs">
                    {selectedInv.tokenUsage &&
                      (isFallbackInvestigation(selectedInv) ? (
                        <div
                          className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-amber-500/10 border border-amber-500/30 text-amber-300 font-sans"
                          title={
                            selectedInv.tokenUsage.fallbackReason ||
                            "Upstream LLM provider timed out or was unreachable; deterministic fallback applied"
                          }
                          role="status"
                        >
                          <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          <span className="font-semibold text-xs">Deterministic Fallback</span>
                          <span className="font-mono text-[11px] text-amber-400/80">
                            (0 tokens)
                          </span>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1 px-2.5 py-1 rounded bg-purple-500/10 border border-purple-500/20 text-purple-300">
                          <Coins className="w-3.5 h-3.5 text-purple-400" />
                          <span>
                            {selectedInv.tokenUsage.totalTokens} tokens (
                            {selectedInv.tokenUsage.promptTokens} in /{" "}
                            {selectedInv.tokenUsage.completionTokens} out)
                          </span>
                        </div>
                      ))}
                    {selectedInv.latencyMs && (
                      <div className="flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 border border-slate-700 text-slate-300">
                        <Clock className="w-3.5 h-3.5 text-slate-400" />
                        <span>{(selectedInv.latencyMs / 1000).toFixed(1)}s</span>
                      </div>
                    )}
                  </div>
                </div>

                <div>
                  <h3 className="text-base sm:text-lg font-bold text-white">
                    {selectedInv.query}
                  </h3>
                  {selectedInv.summary && (
                    <p className="text-sm text-slate-300 mt-2 leading-relaxed bg-slate-950/60 p-3.5 rounded-lg border border-slate-800/80">
                      {selectedInv.summary}
                    </p>
                  )}

                  {/* Target Files Pills */}
                  {synthesizedBrief.targetFiles.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 mt-3">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1 mr-1">
                        <Target className="w-3.5 h-3.5 text-indigo-400" />
                        Target Scope:
                      </span>
                      {synthesizedBrief.targetFiles.map((tf, idx) => {
                        const impact = roleImpacts.find((item) => item.path === tf);
                        return (
                          <span
                            key={idx}
                            className="px-2 py-0.5 rounded bg-indigo-500/10 border border-indigo-500/30 text-indigo-300 font-mono text-xs inline-flex items-center gap-1.5"
                          >
                            <span>{tf}</span>
                            {impact && (
                              <span
                                className={`text-[9px] font-bold uppercase px-1 py-0.5 rounded border ${
                                  impact.highRisk
                                    ? "bg-rose-500/15 text-rose-300 border-rose-500/40"
                                    : "bg-slate-800/80 text-slate-300 border-slate-700"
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
                      className="mt-3 p-3.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs flex items-start gap-3"
                      role="status"
                    >
                      <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <div className="font-semibold text-amber-300 flex items-center gap-2">
                          <span>AI Reasoning Fallback Activated</span>
                          <span className="text-[10px] uppercase font-mono px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                            0 Model Tokens
                          </span>
                        </div>
                        <p className="text-amber-200/80 leading-relaxed font-sans">
                          {selectedInv.tokenUsage?.fallbackReason ||
                            "The upstream AI reasoning provider timed out or was unreachable. This pre-change brief was synthesized using 100% deterministic repository intelligence (Tree-sitter AST, Kamei change risk, reach-ranked guarding tests, and governing invariants)."}
                        </p>
                      </div>
                    </div>
                  )}
                </div>

                {/* Executive Decision Header: 4 High-Signal Summary Tiles */}
                <div
                  className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 pt-2 border-t border-slate-800/80"
                  role="region"
                  aria-label="Executive Decision Summary"
                >
                  {/* Tile 1: Blast Radius Size */}
                  <div className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800/90 flex flex-col justify-between gap-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Blast Radius
                      </span>
                      <Network className="w-4 h-4 text-indigo-400" />
                    </div>
                    <div className="flex items-baseline gap-2">
                      <span className="text-xl font-bold text-white font-mono">
                        {synthesizedBrief.totalAffectedCount}
                      </span>
                      <span className="text-xs text-slate-400">
                        affected file{synthesizedBrief.totalAffectedCount === 1 ? "" : "s"}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400 flex items-center justify-between pt-1 border-t border-slate-800/60 font-mono">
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
                        ? "bg-rose-500/10 border-rose-500/30 text-rose-400"
                        : rl === "MEDIUM"
                        ? "bg-amber-500/10 border-amber-500/30 text-amber-400"
                        : "bg-emerald-500/10 border-emerald-500/30 text-emerald-400";
                    return (
                      <div className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800/90 flex flex-col justify-between gap-2">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                            Risk Tier
                          </span>
                          <Activity
                            className={`w-4 h-4 ${
                              rl === "CRITICAL" || rl === "HIGH"
                                ? "text-rose-400"
                                : rl === "MEDIUM"
                                ? "text-amber-400"
                                : "text-emerald-400"
                            }`}
                          />
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-xs font-bold px-2.5 py-0.5 rounded border uppercase font-mono ${badgeStyle}`}
                          >
                            {rl}
                          </span>
                          <span className="text-sm font-bold text-white font-mono">
                            {(synthesizedBrief.riskScore * 100).toFixed(0)}%
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-400 flex items-center justify-between pt-1 border-t border-slate-800/60 font-mono">
                          <span>
                            Defect Pressure: {Number(synthesizedBrief.defectPressure).toFixed(2)}
                          </span>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Tile 3: Invariants at Risk */}
                  <div className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800/90 flex flex-col justify-between gap-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Invariants
                      </span>
                      <Landmark className="w-4 h-4 text-violet-400" />
                    </div>
                    <div className="flex items-baseline gap-2">
                      <span className="text-xl font-bold text-white font-mono">
                        {synthesizedBrief.governingCount}
                      </span>
                      <span className="text-xs text-slate-400">governing rules</span>
                    </div>
                    <div className="text-[11px] text-slate-400 flex items-center justify-between pt-1 border-t border-slate-800/60 font-mono">
                      <span
                        className={
                          synthesizedBrief.strictMustCount > 0
                            ? "text-rose-400 font-semibold"
                            : "text-slate-400"
                        }
                      >
                        {synthesizedBrief.strictMustCount} RFC MUST
                      </span>
                      {synthesizedBrief.supersededCount > 0 && (
                        <span className="text-amber-400">
                          {synthesizedBrief.supersededCount} superseded
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Tile 4: Guarding Tests Count */}
                  <div className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800/90 flex flex-col justify-between gap-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Guarding Tests
                      </span>
                      {synthesizedBrief.hasCoverageGaps ? (
                        <ShieldAlert className="w-4 h-4 text-amber-400" />
                      ) : (
                        <ShieldCheck className="w-4 h-4 text-emerald-400" />
                      )}
                    </div>
                    <div className="flex items-baseline gap-2">
                      <span className="text-xl font-bold text-white font-mono">
                        {synthesizedBrief.totalGuardingTests}
                      </span>
                      <span className="text-xs text-slate-400">
                        test suite{synthesizedBrief.totalGuardingTests === 1 ? "" : "s"}
                      </span>
                    </div>
                    <div className="text-[11px] flex items-center justify-between pt-1 border-t border-slate-800/60 font-mono">
                      {synthesizedBrief.hasCoverageGaps ? (
                        <span className="text-amber-400 font-semibold">
                          {synthesizedBrief.untestedChanges.length} untested /{" "}
                          {synthesizedBrief.staleTests.length} stale
                        </span>
                      ) : (
                        <span className="text-emerald-400 font-semibold">Fully Guarded</span>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* 2. Accessible 3-Way Projection Switcher & Token Budget Controls */}
              <div className="p-4 rounded-xl bg-slate-900/90 border border-slate-800 space-y-3 shadow-md">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  {/* Accessible Tablist */}
                  <div
                    role="tablist"
                    aria-label="Investigation Brief Projection Format"
                    className="flex items-center gap-1 bg-slate-950 p-1 rounded-lg border border-slate-800/80"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === "visual"}
                      aria-controls="panel-visual"
                      onClick={() => setActiveTab("visual")}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-all focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                        activeTab === "visual"
                          ? "bg-indigo-600 text-white shadow-sm"
                          : "text-slate-400 hover:text-slate-200"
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
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-all focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                        activeTab === "markdown"
                          ? "bg-indigo-600 text-white shadow-sm"
                          : "text-slate-400 hover:text-slate-200"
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
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-all focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                        activeTab === "json"
                          ? "bg-indigo-600 text-white shadow-sm"
                          : "text-slate-400 hover:text-slate-200"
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
                    <span className="text-[11px] text-slate-400 font-medium flex items-center gap-1">
                      <Sliders className="w-3 h-3 text-slate-500" />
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
                        className={`px-2 py-1 text-[11px] rounded font-mono transition-all focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                          tokenBudget === b.val
                            ? "bg-indigo-500/20 text-indigo-300 border border-indigo-500/40 font-semibold"
                            : "bg-slate-950 text-slate-400 border border-slate-800 hover:bg-slate-800/40"
                        }`}
                      >
                        {b.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Telemetry Bar & Export Controls */}
                {projection && (
                  <div className="pt-2 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 font-mono flex-wrap">
                      <span className="text-slate-400">Tokens:</span>
                      <span className="text-white font-bold bg-slate-950 px-2 py-0.5 rounded border border-slate-800">
                        {projection.estimatedTokens} est
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                          projection.isDistilled
                            ? "bg-amber-500/10 text-amber-400 border border-amber-500/20"
                            : "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                        }`}
                      >
                        {projection.isDistilled
                          ? `Distilled (Tier ${projection.shedTier})`
                          : "Full Fidelity"}
                      </span>
                      {projection.omittedCount > 0 && (
                        <span className="text-amber-400 text-[11px]">
                          &bull; {projection.omittedCount} detail(s) shed
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleCopyText(projection.contentText, "projection")}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs transition-colors border border-slate-700 font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      >
                        {copiedKey === "projection" ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                            <span className="text-emerald-400">Copied!</span>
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
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-950 hover:bg-slate-800 text-slate-300 text-xs transition-colors border border-slate-800 font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500"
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
                  <div className="pt-2 border-t border-slate-800/60 flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] text-slate-500 uppercase tracking-wider font-semibold">
                      Recoverable Omissions:
                    </span>
                    {projection.omissions.map((om, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => handleOpenReference(om.refId)}
                        className="px-2 py-0.5 rounded bg-indigo-950/40 hover:bg-indigo-900/50 border border-indigo-800/40 text-indigo-300 font-mono text-[10px] flex items-center gap-1 transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500"
                        title={`Click to inspect shed detail: ${om.title}`}
                      >
                        <span>{om.refId}</span>
                        <span className="text-slate-400 font-sans truncate max-w-[140px]">
                          ({om.title})
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* ===================================================================== */}
              {/* TAB 1: VISUAL ANALYSIS (PROGRESSIVE DISCLOSURE LAYOUT)                */}
              {/* ===================================================================== */}
              {activeTab === "visual" && (
                <div id="panel-visual" role="tabpanel" className="space-y-6">
                  {/* PRIMARY SECTION 0: Unknowns, Risk Alerts & Confidence Meter */}
                  <div className="grid gap-4 lg:grid-cols-3">
                    {!riskAlertsDismissed &&
                      (riskAlerts.length > 0 || knownUnknowns.length > 0) && (
                        <div
                          role="region"
                          aria-label="Unknowns and risk alerts"
                          className="lg:col-span-2 rounded-xl border border-amber-500/40 bg-amber-950/20 p-5 space-y-3 shadow-lg shadow-amber-950/20"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex items-center gap-2">
                              <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
                              <h4 className="text-sm font-bold text-amber-200">
                                Unknowns &amp; Risk Alerts
                                <span className="ml-2 text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300 align-middle">
                                  {riskAlertCount}
                                </span>
                              </h4>
                            </div>
                            <button
                              type="button"
                              onClick={() => setRiskAlertsDismissed(true)}
                              aria-label="Dismiss unknowns and risk alerts"
                              className="p-1 rounded text-amber-300/70 hover:text-amber-100 hover:bg-amber-500/10 transition focus:outline-none focus:ring-2 focus:ring-amber-500"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>

                          <p className="text-[11px] text-amber-200/70 leading-relaxed">
                            Signals below are derived from persisted investigation evidence and
                            indexed metadata. They mark where this brief is incomplete, not
                            confirmed defects.
                          </p>

                          <ul className="space-y-2">
                            {riskAlerts.map((alert) => (
                              <li
                                key={alert.id}
                                className="p-3 rounded-lg bg-slate-950/60 border border-amber-500/20 space-y-1"
                              >
                                <div className="flex items-center gap-2">
                                  <span
                                    className={`text-[9px] font-bold uppercase px-1.5 py-0.5 rounded border ${
                                      alert.severity === "high"
                                        ? "bg-rose-500/15 text-rose-300 border-rose-500/40"
                                        : alert.severity === "medium"
                                        ? "bg-amber-500/15 text-amber-300 border-amber-500/40"
                                        : "bg-slate-800/80 text-slate-300 border-slate-700"
                                    }`}
                                  >
                                    {alert.severity}
                                  </span>
                                  <span className="text-xs font-semibold text-slate-100">
                                    {alert.title}
                                  </span>
                                </div>
                                <p className="text-[11px] text-slate-400 leading-relaxed">
                                  {alert.description}
                                </p>
                                {alert.remediation && (
                                  <p className="text-[10px] text-emerald-300/90 leading-relaxed">
                                    {alert.remediation}
                                  </p>
                                )}
                                {alert.items && alert.items.length > 0 && (
                                  <ul className="space-y-0.5 pt-0.5">
                                    {alert.items.map((item, itemIdx) => (
                                      <li
                                        key={itemIdx}
                                        className="text-[10px] font-mono text-amber-200/80 break-words"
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
                                className="p-3 rounded-lg bg-slate-950/60 border border-amber-500/20"
                              >
                                <div className="flex items-center gap-2 mb-1">
                                  <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded border bg-slate-800/80 text-slate-300 border-slate-700">
                                    unknown
                                  </span>
                                </div>
                                <p className="text-[11px] text-slate-300 leading-relaxed">
                                  {unknown}
                                </p>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                    <div
                      className={`rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-3 ${
                        riskAlertsDismissed || (riskAlerts.length === 0 && knownUnknowns.length === 0)
                          ? "lg:col-span-3"
                          : ""
                      }`}
                      aria-label="Model confidence and groundedness"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Activity className="w-4 h-4 text-cyan-400" />
                          <h4 className="text-sm font-bold text-white">Model Confidence</h4>
                        </div>
                        <span
                          className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded border ${groundednessBadgeClass}`}
                          title="Groundedness is derived from the share of claims backed by cited evidence."
                        >
                          {confidenceSummary.groundedness}
                        </span>
                      </div>

                      <div className="space-y-2.5">
                        <div>
                          <div className="flex items-center justify-between text-[11px] mb-1">
                            <span className="text-slate-400">Model confidence</span>
                            <span className="font-mono font-semibold text-cyan-300">
                              {modelConfidencePct}%
                            </span>
                          </div>
                          <div
                            role="progressbar"
                            aria-label="Model confidence"
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={modelConfidencePct}
                            className="h-2 w-full rounded-full bg-slate-800 overflow-hidden"
                          >
                            <div
                              className="h-full rounded-full bg-cyan-500 transition-all"
                              style={{ width: `${modelConfidencePct}%` }}
                            />
                          </div>
                        </div>

                        <div>
                          <div className="flex items-center justify-between text-[11px] mb-1">
                            <span className="text-slate-400">Citation coverage</span>
                            <span className="font-mono font-semibold text-indigo-300">
                              {citationCoveragePct}%
                            </span>
                          </div>
                          <div
                            role="progressbar"
                            aria-label="Citation coverage"
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={citationCoveragePct}
                            className="h-2 w-full rounded-full bg-slate-800 overflow-hidden"
                          >
                            <div
                              className="h-full rounded-full bg-indigo-500 transition-all"
                              style={{ width: `${citationCoveragePct}%` }}
                            />
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-[10px] font-mono text-slate-500 pt-1 border-t border-slate-800/60">
                        <span>
                          {confidenceSummary.citedClaims}/{confidenceSummary.totalClaims} claims
                          cited
                        </span>
                        <span>
                          {confidenceSummary.unsupportedClaims} unsupported
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* PRIMARY SECTION A: Actionable Blueprint, Checklist & Blast Radius Callers */}
                  <div className="p-6 rounded-xl bg-slate-900/70 border border-slate-800 space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Code2 className="w-4 h-4 text-cyan-400" />
                        <h4 className="text-sm font-bold text-white">
                          Actionable Pre-Change Blueprint &amp; Blast Radius
                        </h4>
                      </div>
                      <span className="text-xs font-mono px-2.5 py-0.5 rounded bg-cyan-500/10 text-cyan-400 border border-cyan-500/30 font-semibold">
                        {synthesizedBrief.codeChanges.length} Planned Modification
                        {synthesizedBrief.codeChanges.length === 1 ? "" : "s"} &bull;{" "}
                        {synthesizedBrief.checklist.length} Action Item
                        {synthesizedBrief.checklist.length === 1 ? "" : "s"}
                      </span>
                    </div>

                    {/* Interactive Pre-Implementation Action Checklist */}
                    {synthesizedBrief.checklist.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider flex items-center justify-between">
                          <span>Pre-Implementation Action Items</span>
                          <span className="text-[11px] font-mono text-slate-500 normal-case">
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
                                className={`w-full text-left p-2.5 rounded-lg border transition-all flex items-start gap-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                                  isChecked
                                    ? "bg-emerald-950/20 border-emerald-500/30 text-slate-400 line-through"
                                    : "bg-slate-950/70 border-slate-800/90 text-slate-200 hover:border-slate-700"
                                }`}
                              >
                                {isChecked ? (
                                  <CheckSquare className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                                ) : (
                                  <Square className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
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
                      <div className="p-4 rounded-lg bg-slate-950/80 border border-slate-800/90 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-indigo-300 flex items-center gap-1.5">
                            <Network className="w-3.5 h-3.5 text-indigo-400" />
                            Blast Radius &amp; Dependency Reachability
                          </span>
                          {synthesizedBrief.affectedComponents.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1">
                              <span className="text-[10px] text-slate-500 uppercase font-semibold mr-1">
                                Affected Subsystems:
                              </span>
                              {synthesizedBrief.affectedComponents.map((comp, ci) => (
                                <span
                                  key={ci}
                                  className="px-2 py-0.5 rounded bg-indigo-500/10 border border-indigo-500/20 text-indigo-300 font-mono text-[10px]"
                                >
                                  {comp}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                          <div className="space-y-1.5">
                            <div className="text-[11px] font-semibold text-slate-400">
                              Inbound Upstream Callers ({synthesizedBrief.upstreamCallers.length})
                            </div>
                            {synthesizedBrief.upstreamCallers.length > 0 ? (
                              <div className="flex flex-wrap gap-1.5">
                                {synthesizedBrief.upstreamCallers.slice(0, 8).map((node, ni) => {
                                  const path = typeof node === "string" ? node : node.path;
                                  const depth = typeof node === "object" ? node.depth : 1;
                                  return (
                                    <span
                                      key={ni}
                                      className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-200 font-mono text-[11px] inline-flex items-center gap-1"
                                    >
                                      <span>{path}</span>
                                      {depth && (
                                        <span className="text-[9px] text-amber-400">
                                          d{depth}
                                        </span>
                                      )}
                                    </span>
                                  );
                                })}
                              </div>
                            ) : (
                              <p className="text-[11px] text-slate-500 italic">
                                No direct upstream callers detected.
                              </p>
                            )}
                          </div>

                          <div className="space-y-1.5">
                            <div className="text-[11px] font-semibold text-slate-400">
                              Outbound Dependencies ({synthesizedBrief.downstreamDeps.length})
                            </div>
                            {synthesizedBrief.downstreamDeps.length > 0 ? (
                              <div className="flex flex-wrap gap-1.5">
                                {synthesizedBrief.downstreamDeps.slice(0, 8).map((node, ni) => {
                                  const path = typeof node === "string" ? node : node.path;
                                  return (
                                    <span
                                      key={ni}
                                      className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-300 font-mono text-[11px]"
                                    >
                                      {path}
                                    </span>
                                  );
                                })}
                              </div>
                            ) : (
                              <p className="text-[11px] text-slate-500 italic">
                                No downstream internal dependencies.
                              </p>
                            )}
                          </div>
                        </div>

                        {/* Cross-tab navigation shortcuts for affected code */}
                        {onNavigateTab && (
                          <div className="pt-3 border-t border-slate-800/70 flex flex-wrap items-center gap-1.5">
                            <span className="text-[10px] text-slate-500 uppercase font-semibold mr-1">
                              Inspect affected code in:
                            </span>
                            <button
                              type="button"
                              onClick={() => onNavigateTab("components", navigationTarget)}
                              className="px-2 py-1 rounded bg-slate-900 border border-slate-800 text-[11px] text-slate-300 hover:text-white hover:border-indigo-500/50 inline-flex items-center gap-1 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                            >
                              <Boxes className="w-3 h-3 text-indigo-400" />
                              Component Explorer
                            </button>
                            <button
                              type="button"
                              onClick={() => onNavigateTab("relationships", navigationTarget)}
                              className="px-2 py-1 rounded bg-slate-900 border border-slate-800 text-[11px] text-slate-300 hover:text-white hover:border-indigo-500/50 inline-flex items-center gap-1 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                            >
                              <Network className="w-3 h-3 text-indigo-400" />
                              Architecture Topology
                            </button>
                            <button
                              type="button"
                              onClick={() => onNavigateTab("timeline", navigationTarget)}
                              className="px-2 py-1 rounded bg-slate-900 border border-slate-800 text-[11px] text-slate-300 hover:text-white hover:border-indigo-500/50 inline-flex items-center gap-1 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                            >
                              <History className="w-3 h-3 text-amber-400" />
                              Evolution Timeline
                            </button>
                          </div>
                        )}

                        {/* Hidden Co-Change Coupling Alerts */}
                        {synthesizedBrief.couplingEvs.length > 0 && (
                          <div className="pt-2 border-t border-slate-800/70 space-y-1.5">
                            <div className="text-[11px] font-semibold text-amber-400 flex items-center gap-1.5">
                              <AlertCircle className="w-3.5 h-3.5" />
                              Historical Co-Change Hidden Coupling Detected
                            </div>
                            {synthesizedBrief.couplingEvs.map((cev, ci) => (
                              <div
                                key={ci}
                                className="p-2 rounded bg-amber-500/10 border border-amber-500/20 text-amber-200 text-xs font-mono"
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
                      <div className="space-y-3">
                        <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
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
                              className="p-4 rounded-lg bg-slate-950/80 border border-slate-800/90 space-y-3"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span
                                    className={`text-[10px] font-bold px-2 py-0.5 rounded border uppercase font-mono ${
                                      action === "add"
                                        ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                                        : action === "delete"
                                        ? "bg-rose-500/10 text-rose-400 border-rose-500/30"
                                        : action === "refactor"
                                        ? "bg-purple-500/10 text-purple-400 border-purple-500/30"
                                        : "bg-cyan-500/10 text-cyan-400 border-cyan-500/30"
                                    }`}
                                  >
                                    {action.toUpperCase()}
                                  </span>
                                  <span className="font-mono text-xs text-white font-medium">
                                    {filePath}
                                  </span>
                                  {symbolName && (
                                    <span className="text-xs text-slate-400 font-mono">
                                      &rarr;{" "}
                                      <span className="text-indigo-300 font-semibold">
                                        {symbolName}
                                      </span>
                                    </span>
                                  )}
                                </div>
                              </div>

                              <p className="text-xs text-slate-200 leading-relaxed font-sans">
                                {description}
                              </p>

                              {snippet && (
                                <div className="space-y-1">
                                  <div className="text-[10px] uppercase font-bold text-slate-400">
                                    Proposed Signature / Snippet:
                                  </div>
                                  <pre className="p-2.5 rounded bg-slate-900 border border-slate-800 text-cyan-200 font-mono text-xs overflow-x-auto">
                                    {snippet}
                                  </pre>
                                </div>
                              )}

                              {callers.length > 0 && (
                                <div className="pt-2 border-t border-slate-800/50 flex flex-wrap items-center gap-1.5 text-xs">
                                  <span className="text-[10px] uppercase font-bold text-amber-400">
                                    Affected Callers:
                                  </span>
                                  {callers.map((c: string, ci: number) => (
                                    <span
                                      key={ci}
                                      className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-300 font-mono text-[11px]"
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
                  <div className="p-6 rounded-xl bg-slate-900/70 border border-slate-800 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <ListChecks className="w-4 h-4 text-cyan-400" />
                        <h4 className="text-sm font-bold text-white">
                          Guarding Tests &amp; Verification Priority
                        </h4>
                      </div>
                      <span
                        className={`text-xs font-bold px-2.5 py-0.5 rounded border uppercase font-mono ${
                          synthesizedBrief.hasCoverageGaps
                            ? "bg-amber-500/10 text-amber-400 border-amber-500/30"
                            : "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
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
                        <div className="text-xs font-semibold text-slate-400 flex items-center justify-between">
                          <span>Reach-Ranked Execution Priority (Run High Reach First):</span>
                          <span className="text-[10px] text-slate-500 font-mono">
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
                                className="p-3 rounded-lg bg-slate-950/80 border border-slate-800/90 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                              >
                                <div className="space-y-1">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span
                                      className={`text-[10px] font-bold px-2 py-0.5 rounded font-mono ${
                                        i === 0
                                          ? "bg-indigo-500/20 text-indigo-300 border border-indigo-500/30"
                                          : "bg-slate-800 text-slate-400"
                                      }`}
                                    >
                                      #{i + 1} {i === 0 ? "PRIORITY" : ""}
                                    </span>
                                    <span className="font-mono text-xs text-white font-medium">
                                      {testFile}
                                    </span>
                                  </div>
                                  {reached.length > 0 && (
                                    <div className="text-[11px] text-slate-400 flex items-center gap-1.5 pl-0.5 flex-wrap">
                                      <span>
                                        Guards {count} changed file{count > 1 ? "s" : ""}:
                                      </span>
                                      <span className="font-mono text-slate-300 text-[10px]">
                                        {reached.join(", ")}
                                      </span>
                                    </div>
                                  )}
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <span className="font-mono text-xs text-cyan-400 bg-cyan-950/40 border border-cyan-800/40 px-2.5 py-1 rounded">
                                    Reach: {count}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleCopyText(testFile, copyId)}
                                    className="p-1.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-400 hover:text-white transition-colors"
                                    title={`Copy test path ${testFile}`}
                                  >
                                    {copiedKey === copyId ? (
                                      <Check className="w-3.5 h-3.5 text-emerald-400" />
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
                      <div className="p-3 rounded-lg bg-slate-950/60 border border-slate-800/80 text-xs text-slate-400">
                        No guarding tests found in repository covering the targeted source files.
                      </div>
                    )}

                    {/* Untested Changes Warning */}
                    {synthesizedBrief.untestedChanges.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        <div className="text-xs font-semibold text-rose-400 flex items-center gap-1.5">
                          <ShieldAlert className="w-3.5 h-3.5 text-rose-400" />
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
                                className="flex items-center gap-2 text-xs text-rose-300/90 bg-rose-500/10 border border-rose-500/20 px-3 py-2 rounded-lg font-mono"
                              >
                                <span className="font-bold">{target}:</span>
                                <span className="font-sans text-rose-200/80">{explanation}</span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Stale Test Candidates */}
                    {synthesizedBrief.staleTests.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        <div className="text-xs font-semibold text-amber-400 flex items-center gap-1.5">
                          <AlertCircle className="w-3.5 h-3.5 text-amber-400" />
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
                                className="flex items-center gap-2 text-xs text-amber-200/90 bg-amber-500/10 border border-amber-500/20 px-3 py-2 rounded-lg font-mono"
                              >
                                <span className="font-bold">{target}:</span>
                                <span className="font-sans text-amber-200/80">{explanation}</span>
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
                    <div className="p-6 rounded-xl bg-slate-900/70 border border-slate-800 space-y-5">
                      {/* Invariants */}
                      {synthesizedBrief.invariants.length > 0 && (
                        <div className="space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <Landmark className="w-4 h-4 text-violet-400" />
                              <h4 className="text-sm font-bold text-white">
                                Governing Invariants &amp; Intent Archaeology
                              </h4>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-bold px-2.5 py-0.5 rounded border uppercase font-mono bg-emerald-500/10 text-emerald-400 border-emerald-500/30">
                                {synthesizedBrief.governingCount} Governing
                              </span>
                              {synthesizedBrief.supersededCount > 0 && (
                                <span className="text-xs font-bold px-2.5 py-0.5 rounded border uppercase font-mono bg-slate-800/80 text-slate-400 border-slate-700/80 line-through">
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
                              const isGoverning = govStatus === "governing";
                              const isSuperseded = govStatus === "superseded";

                              return (
                                <div
                                  key={idx}
                                  className={`p-4 rounded-lg border space-y-2.5 ${
                                    isSuperseded
                                      ? "bg-slate-950/50 border-slate-800/60 opacity-80"
                                      : "bg-slate-950/80 border-slate-800/90"
                                  }`}
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span
                                        className={`text-[10px] font-bold px-2 py-0.5 rounded border uppercase font-mono flex items-center gap-1 ${
                                          isGoverning
                                            ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                                            : isSuperseded
                                            ? "bg-slate-800 text-slate-400 border-slate-700 line-through"
                                            : "bg-indigo-500/10 text-indigo-300 border-indigo-500/30"
                                        }`}
                                      >
                                        {isGoverning ? (
                                          <>
                                            <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                                            Governing
                                          </>
                                        ) : isSuperseded ? (
                                          <>
                                            <AlertCircle className="w-3 h-3 text-slate-400" />
                                            Superseded
                                          </>
                                        ) : (
                                          govStatus
                                        )}
                                      </span>
                                      <span
                                        className={`text-[10px] font-bold px-2 py-0.5 rounded border uppercase font-mono ${
                                          level === "must" || level === "must_not"
                                            ? "bg-rose-500/10 text-rose-400 border-rose-500/30"
                                            : "bg-amber-500/10 text-amber-400 border-amber-500/30"
                                        }`}
                                      >
                                        RFC {level.replace("_", " ").toUpperCase()}
                                      </span>
                                      <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-slate-800/80 text-cyan-300 font-mono">
                                        {category}
                                      </span>
                                    </div>
                                    {docTitle && (
                                      <div className="text-[11px] text-slate-400 flex items-center gap-1">
                                        <BookOpen className="w-3 h-3 text-slate-400" />
                                        <span className="font-medium text-slate-300">
                                          {docTitle}
                                        </span>
                                        {docPath && (
                                          <span className="text-slate-500 font-mono text-[10px]">
                                            ({docPath})
                                          </span>
                                        )}
                                      </div>
                                    )}
                                  </div>

                                  <div className="space-y-1">
                                    {title && (
                                      <div className="text-xs font-semibold text-white">
                                        {title}
                                      </div>
                                    )}
                                    <div className="p-2.5 rounded bg-slate-900/90 border border-slate-800/70 font-mono text-xs text-indigo-200">
                                      {statement}
                                    </div>
                                  </div>

                                  {rationale && (
                                    <div className="text-xs text-slate-300 bg-slate-900/50 p-2.5 rounded border border-slate-800/50">
                                      <span className="text-[10px] uppercase font-bold text-violet-400 mr-1.5">
                                        Rationale:
                                      </span>
                                      <span className="text-[11px] leading-relaxed">
                                        {rationale}
                                      </span>
                                    </div>
                                  )}

                                  {isSuperseded && (
                                    <div className="flex items-center gap-2 p-2 rounded bg-amber-500/10 border border-amber-500/20 text-xs text-amber-300">
                                      <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                      <span>
                                        Caution: Superseded constraint
                                        {supersededBy ? ` by ${supersededBy}` : ""}. Do not
                                        reintroduce obsolete pattern.
                                      </span>
                                    </div>
                                  )}

                                  {(commitHash || prNumber) && (
                                    <div className="flex items-center gap-3 pt-1 text-[11px] text-slate-400">
                                      {commitHash && (
                                        <span className="flex items-center gap-1 font-mono text-slate-300">
                                          <GitCommit className="w-3 h-3 text-slate-400" />
                                          {commitHash.slice(0, 7)}
                                        </span>
                                      )}
                                      {prNumber && (
                                        <span className="flex items-center gap-1 text-slate-300">
                                          <GitPullRequest className="w-3 h-3 text-indigo-400" />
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
                        <div className="space-y-3 pt-2 border-t border-slate-800/80">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <GitPullRequest className="w-4 h-4 text-rose-400" />
                              <h4 className="text-sm font-bold text-white">
                                Concurrent In-Flight PR Collisions (
                                {synthesizedBrief.overlappingPrs.length})
                              </h4>
                            </div>
                            <span className="text-xs font-bold px-2.5 py-0.5 rounded border uppercase font-mono bg-rose-500/10 text-rose-400 border-rose-500/30">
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
                                  className="p-3.5 rounded-lg bg-slate-950/60 border border-slate-800 space-y-2"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex items-center gap-2">
                                      <span className="font-mono text-xs font-bold text-white">
                                        PR #{prNum}
                                      </span>
                                      <span className="text-xs text-slate-300 font-medium truncate max-w-md">
                                        {title}
                                      </span>
                                      {htmlUrl && (
                                        <a
                                          href={htmlUrl}
                                          target="_blank"
                                          rel="noreferrer"
                                          aria-label={`Open PR #${prNum} on GitHub`}
                                          className="text-slate-400 hover:text-indigo-400 inline-flex items-center"
                                        >
                                          <ExternalLink className="w-3 h-3" />
                                        </a>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-2">
                                      {branch && (
                                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                                          {branch}
                                        </span>
                                      )}
                                      <span
                                        className={`text-[10px] font-mono px-2 py-0.5 rounded uppercase font-bold ${
                                          ovType === "direct_target"
                                            ? "bg-rose-500/10 text-rose-400 border border-rose-500/20"
                                            : "bg-amber-500/10 text-amber-400 border border-amber-500/20"
                                        }`}
                                      >
                                        {ovType === "direct_target"
                                          ? "Direct Collision"
                                          : "Blast Radius"}
                                      </span>
                                    </div>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 font-mono">
                                    <span>@{author}</span>
                                    <span>&bull;</span>
                                    {files.map((f: string, fi: number) => (
                                      <span
                                        key={fi}
                                        className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-300 text-[11px]"
                                      >
                                        {f}
                                      </span>
                                    ))}
                                  </div>
                                  {rec && (
                                    <p className="text-xs text-slate-400 italic pt-0.5 border-t border-slate-800/60">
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
                        <div className="p-6 rounded-xl bg-slate-900/70 border border-slate-800 space-y-3 animate-pulse">
                          <div className="flex items-center gap-2">
                            <Users className="w-4 h-4 text-cyan-400" />
                            <h4 className="text-sm font-bold text-white">
                              Code Ownership &amp; Recommended Reviewers
                            </h4>
                            <Loader2 className="w-3.5 h-3.5 text-cyan-400 animate-spin ml-auto" />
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
                      <div className="p-6 rounded-xl bg-slate-900/70 border border-slate-800 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2">
                            <Users className="w-4 h-4 text-cyan-400" />
                            <h4 className="text-sm font-bold text-white">
                              Code Ownership &amp; Domain Reviewers
                            </h4>
                          </div>
                          <div className="flex items-center gap-2">
                            <span
                              className={`text-xs font-bold px-2.5 py-0.5 rounded border uppercase font-mono ${
                                busFactor === 1
                                  ? "bg-rose-500/10 text-rose-400 border-rose-500/30"
                                  : busFactor === 2
                                  ? "bg-amber-500/10 text-amber-400 border-amber-500/30"
                                  : "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                              }`}
                            >
                              Bus Factor: {busFactor}
                            </span>
                            <span className="text-xs font-mono text-slate-400">
                              ({reviewers.length} reviewer{reviewers.length === 1 ? "" : "s"})
                            </span>
                          </div>
                        </div>

                        {warnings.length > 0 && (
                          <div className="space-y-2">
                            {warnings.map((w: string, wi: number) => (
                              <div
                                key={wi}
                                className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-950/20 border border-amber-800/40 text-xs text-amber-300"
                              >
                                <AlertCircle className="w-3.5 h-3.5 text-amber-400 mt-0.5 shrink-0" />
                                <span>{w}</span>
                              </div>
                            ))}
                          </div>
                        )}

                        {reviewers.length > 0 ? (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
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
                                  ? "bg-cyan-500/10 text-cyan-400 border-cyan-500/30"
                                  : role === "BLAST_RADIUS_GUARDIAN"
                                  ? "bg-purple-500/10 text-purple-400 border-purple-500/30"
                                  : "bg-blue-500/10 text-blue-400 border-blue-500/30";

                              return (
                                <div
                                  key={idx}
                                  className="p-3.5 rounded-lg bg-slate-950/60 border border-slate-800/80 space-y-2.5 hover:border-slate-700 transition-colors"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      <div className="w-8 h-8 rounded-full bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-xs font-bold text-indigo-300 shrink-0">
                                        {name.charAt(0).toUpperCase()}
                                      </div>
                                      <div className="min-w-0">
                                        <div className="text-xs font-semibold text-white truncate">
                                          {name}
                                        </div>
                                        {email && (
                                          <div className="flex items-center gap-1.5 text-[11px] font-mono text-slate-400 truncate">
                                            <a
                                              href={`mailto:${email}`}
                                              className="hover:text-indigo-400 inline-flex items-center gap-1 truncate"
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
                                              className="text-slate-500 hover:text-white p-0.5"
                                              title="Copy maintainer email"
                                            >
                                              {copiedKey === copyEmailKey ? (
                                                <Check className="w-3 h-3 text-emerald-400" />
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
                                        className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded border uppercase ${roleBadgeClass}`}
                                      >
                                        {role.replace(/_/g, " ")}
                                      </span>
                                      <span className="text-[10px] font-mono text-slate-400">
                                        Match: {(score * 100).toFixed(0)}%
                                      </span>
                                    </div>
                                  </div>

                                  {rationale && (
                                    <p className="text-xs text-slate-300 italic bg-slate-900/60 p-2 rounded border border-slate-800/50">
                                      &ldquo;{rationale}&rdquo;
                                    </p>
                                  )}

                                  <div className="flex flex-wrap items-center justify-between text-[11px] text-slate-400 gap-1 pt-1 border-t border-slate-800/60">
                                    <span>
                                      {daysAgo !== null && daysAgo !== undefined
                                        ? `Active ${daysAgo}d ago`
                                        : "Active recently"}
                                    </span>
                                    {targetFiles.length > 0 && (
                                      <span className="text-cyan-400/90 font-mono">
                                        {targetFiles.length} target file
                                        {targetFiles.length === 1 ? "" : "s"}
                                      </span>
                                    )}
                                    {blastFiles.length > 0 && (
                                      <span className="text-purple-400/90 font-mono">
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
                          <div className="p-3.5 rounded-lg bg-slate-950/40 border border-slate-800/60 text-xs text-slate-400">
                            No individual reviewer recommendations identified. Authorship is
                            diffused or commit history has not yet been indexed for target files.
                          </div>
                        )}

                        {/* Progressive Disclosure Drawer Toggle for File Authorship Table */}
                        {fileOwnerships.length > 0 && (
                          <div className="pt-2 border-t border-slate-800/70">
                            <button
                              type="button"
                              aria-expanded={showFileOwnershipDrawer}
                              onClick={() =>
                                setShowFileOwnershipDrawer(!showFileOwnershipDrawer)
                              }
                              className="w-full flex items-center justify-between text-xs font-semibold text-slate-400 hover:text-white py-1.5 transition-colors focus:outline-none"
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
                                <table className="w-full text-left text-xs border border-slate-800 rounded-lg overflow-hidden">
                                  <thead className="bg-slate-950/80 text-slate-400 border-b border-slate-800 font-mono text-[11px]">
                                    <tr>
                                      <th className="p-2.5">File Path</th>
                                      <th className="p-2.5">Primary Owner</th>
                                      <th className="p-2.5">Ownership Share</th>
                                      <th className="p-2.5">Level</th>
                                      <th className="p-2.5">Bus Factor</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-800/60 bg-slate-900/40">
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
                                          ? "text-emerald-400"
                                          : level === "MEDIUM"
                                          ? "text-blue-400"
                                          : "text-amber-400";

                                      return (
                                        <tr
                                          key={idx}
                                          className="hover:bg-slate-800/30 transition-colors"
                                        >
                                          <td className="p-2.5 font-mono text-slate-300 truncate max-w-xs">
                                            {fpath}
                                          </td>
                                          <td className="p-2.5 text-white font-medium">
                                            {poName}
                                          </td>
                                          <td className="p-2.5">
                                            <div className="flex items-center gap-2">
                                              <div className="w-16 bg-slate-800 rounded-full h-1.5 overflow-hidden">
                                                <div
                                                  className="bg-cyan-400 h-1.5 rounded-full"
                                                  style={{
                                                    width: `${Math.min(
                                                      100,
                                                      Math.max(0, poPct)
                                                    )}%`,
                                                  }}
                                                />
                                              </div>
                                              <span className="font-mono text-slate-300 text-[11px]">
                                                {poPct.toFixed(0)}%
                                              </span>
                                            </div>
                                          </td>
                                          <td
                                            className={`p-2.5 font-mono text-[11px] font-semibold ${levelColor}`}
                                          >
                                            {level}
                                          </td>
                                          <td className="p-2.5 font-mono text-slate-400 text-[11px]">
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
                  <div className="p-6 rounded-xl bg-slate-900/70 border border-slate-800 space-y-4">
                    <div className="flex items-center justify-between">
                      <h4 className="text-sm font-bold text-white flex items-center gap-2">
                        <Sparkles className="w-4 h-4 text-indigo-400" />
                        Synthesized Findings &amp; Grounded Claims (
                        {selectedInv.claims?.length || 0})
                      </h4>
                      <span className="text-xs text-slate-500">
                        {isFallbackInvestigation(selectedInv)
                          ? "Deterministic Analysis"
                          : "Verified via Bounded Engine"}
                      </span>
                    </div>

                    <div className="space-y-3">
                      {selectedInv.claims && selectedInv.claims.length > 0 ? (
                        selectedInv.claims.map((claim, idx) => {
                          const isFact = claim.classification === "fact";
                          const isInf = claim.classification === "inference";
                          const gap = claimGapById.get(claim.id);
                          const claimConfidencePct =
                            typeof claim.confidence === "number"
                              ? Math.round(Math.min(1, Math.max(0, claim.confidence)) * 100)
                              : null;
                          return (
                            <div
                              key={idx}
                              className="p-3.5 rounded-lg bg-slate-950/80 border border-slate-800/90 space-y-2"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span
                                  className={`text-[11px] font-semibold px-2 py-0.5 rounded uppercase ${
                                    isFact
                                      ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                                      : isInf
                                      ? "bg-blue-500/10 text-blue-400 border border-blue-500/20"
                                      : "bg-amber-500/10 text-amber-400 border border-amber-500/20"
                                  }`}
                                >
                                  {claim.classification}
                                </span>
                                <div className="flex items-center gap-1.5">
                                  {gap && (
                                    <span
                                      className="text-[9px] font-semibold uppercase px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/30"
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
                                    <span className="text-[10px] font-mono text-slate-400">
                                      {claimConfidencePct}% confidence
                                    </span>
                                  )}
                                </div>
                              </div>
                              <p className="text-xs text-slate-200 leading-relaxed font-sans">
                                {claim.statement}
                              </p>
                              {claim.evidenceIds?.length > 0 && (
                                <div
                                  className="flex flex-wrap items-center gap-1 pt-0.5"
                                  aria-label="Provenance trace"
                                >
                                  {claimProvenance(repository, claim, selectedInv.evidence || []).map(
                                    (hop, hopIdx) => (
                                      <React.Fragment key={hop.id}>
                                        {hopIdx > 0 && (
                                          <span aria-hidden="true" className="text-slate-600 text-[10px]">
                                            &rsaquo;
                                          </span>
                                        )}
                                        {hop.url ? (
                                          <a
                                            href={hop.url}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            aria-label={`Open ${hop.label} on GitHub (opens in a new tab)`}
                                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-800/80 border border-slate-700 text-[10px] font-mono text-indigo-300 hover:text-white hover:border-indigo-500/50 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                                          >
                                            {hop.label}
                                            <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                                          </a>
                                        ) : (
                                          <span className="px-1.5 py-0.5 rounded bg-slate-800/80 border border-slate-700 text-[10px] font-mono text-slate-400">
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
                        <p className="text-xs text-slate-500 italic">No claims generated.</p>
                      )}
                    </div>
                  </div>

                  {/* ===================================================================== */}
                  {/* SECONDARY VIEW: EXPANDABLE PROGRESSIVE DISCLOSURE DRAWERS             */}
                  {/* ===================================================================== */}
                  <div
                    className="space-y-3 pt-2"
                    role="region"
                    aria-label="Secondary Statistical Telemetry and Deep Analysis Drawers"
                  >
                    <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 px-1">
                      On-Demand Statistical Telemetry &amp; Deep Inspection
                    </div>

                    {/* Drawer 1: Kamei Mathematical Breakdown & Shannon Churn Entropy */}
                    <div className="rounded-xl bg-slate-900/70 border border-slate-800 overflow-hidden">
                      <button
                        type="button"
                        aria-expanded={showKameiMathDrawer}
                        onClick={() => setShowKameiMathDrawer(!showKameiMathDrawer)}
                        className="w-full p-4 flex items-center justify-between text-left hover:bg-slate-800/40 transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      >
                        <div className="flex items-center gap-2.5">
                          <Activity className="w-4 h-4 text-amber-400" />
                          <div>
                            <div className="text-sm font-bold text-white">
                              Kamei Mathematical Breakdown &amp; Shannon Churn Entropy
                            </div>
                            <div className="text-xs text-slate-400">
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
                          <span className="text-xs font-mono px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-slate-300">
                            {synthesizedBrief.riskLevel} (
                            {(synthesizedBrief.riskScore * 100).toFixed(0)}%)
                          </span>
                          {showKameiMathDrawer ? (
                            <ChevronUp className="w-4 h-4 text-slate-400" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-slate-400" />
                          )}
                        </div>
                      </button>

                      {showKameiMathDrawer && (
                        <div className="p-5 pt-2 border-t border-slate-800/80 space-y-4 bg-slate-950/40">
                          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 text-center font-mono text-xs">
                            <div className="p-2.5 rounded-lg bg-slate-950/90 border border-slate-800/80">
                              <div className="text-slate-400 text-[10px] uppercase">
                                Lines Added (LA)
                              </div>
                              <div className="text-emerald-400 font-bold mt-1 text-sm">
                                +
                                {synthesizedBrief.km.lines_added ??
                                  synthesizedBrief.km.linesAdded ??
                                  0}
                              </div>
                            </div>
                            <div className="p-2.5 rounded-lg bg-slate-950/90 border border-slate-800/80">
                              <div className="text-slate-400 text-[10px] uppercase">
                                Lines Deleted (LD)
                              </div>
                              <div className="text-rose-400 font-bold mt-1 text-sm">
                                -
                                {synthesizedBrief.km.lines_deleted ??
                                  synthesizedBrief.km.linesDeleted ??
                                  0}
                              </div>
                            </div>
                            <div className="p-2.5 rounded-lg bg-slate-950/90 border border-slate-800/80">
                              <div className="text-slate-400 text-[10px] uppercase">
                                Files (NF)
                              </div>
                              <div className="text-white font-bold mt-1 text-sm">
                                {synthesizedBrief.km.files_touched ??
                                  synthesizedBrief.km.filesTouched ??
                                  synthesizedBrief.targetFiles.length}
                              </div>
                            </div>
                            <div className="p-2.5 rounded-lg bg-slate-950/90 border border-slate-800/80">
                              <div className="text-slate-400 text-[10px] uppercase">
                                Subsystems (NS)
                              </div>
                              <div className="text-indigo-300 font-bold mt-1 text-sm">
                                {synthesizedBrief.km.distinct_subsystems ??
                                  synthesizedBrief.km.distinctSubsystems ??
                                  1}
                              </div>
                            </div>
                            <div className="p-2.5 rounded-lg bg-slate-950/90 border border-slate-800/80">
                              <div className="text-slate-400 text-[10px] uppercase">
                                Directories (ND)
                              </div>
                              <div className="text-cyan-300 font-bold mt-1 text-sm">
                                {synthesizedBrief.km.distinct_directories ??
                                  synthesizedBrief.km.distinctDirectories ??
                                  1}
                              </div>
                            </div>
                            <div className="p-2.5 rounded-lg bg-slate-950/90 border border-slate-800/80">
                              <div className="text-slate-400 text-[10px] uppercase">
                                Entropy H(P)
                              </div>
                              <div className="text-purple-300 font-bold mt-1 text-sm">
                                {synthesizedBrief.km.shannon_entropy ??
                                  synthesizedBrief.km.shannonEntropy ??
                                  0}
                              </div>
                            </div>
                            <div className="p-2.5 rounded-lg bg-slate-950/90 border border-slate-800/80">
                              <div className="text-slate-400 text-[10px] uppercase">
                                Defect Pressure
                              </div>
                              <div className="text-amber-300 font-bold mt-1 text-sm">
                                {Number(synthesizedBrief.defectPressure).toFixed(2)}
                              </div>
                              {synthesizedBrief.fixCount > 0 && (
                                <div className="text-[10px] text-slate-500 mt-0.5">
                                  {synthesizedBrief.fixCount} fix
                                  {synthesizedBrief.fixCount > 1 ? "es" : ""}
                                </div>
                              )}
                            </div>
                          </div>

                          {synthesizedBrief.riskFactors.length > 0 && (
                            <div className="space-y-1.5">
                              <div className="text-xs font-semibold text-slate-400">
                                Statistical Risk Drivers:
                              </div>
                              {synthesizedBrief.riskFactors.map((factor: string, i: number) => (
                                <div
                                  key={i}
                                  className="flex items-center gap-2 text-xs text-amber-200/90 bg-amber-500/10 border border-amber-500/20 px-3 py-1.5 rounded-lg"
                                >
                                  <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                  <span>{factor}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Drawer 2: Modular PR Split Decomposition */}
                    <div className="rounded-xl bg-slate-900/70 border border-slate-800 overflow-hidden">
                      <button
                        type="button"
                        aria-expanded={showDecompositionDrawer}
                        onClick={() => setShowDecompositionDrawer(!showDecompositionDrawer)}
                        className="w-full p-4 flex items-center justify-between text-left hover:bg-slate-800/40 transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      >
                        <div className="flex items-center gap-2.5">
                          <Split className="w-4 h-4 text-indigo-400" />
                          <div>
                            <div className="text-sm font-bold text-white">
                              Modular PR Split Decomposition (Weakly-Connected Subgraphs)
                            </div>
                            <div className="text-xs text-slate-400">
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
                            className={`text-xs font-mono px-2 py-0.5 rounded border uppercase font-bold ${
                              synthesizedBrief.isDecomposable
                                ? "bg-indigo-500/10 text-indigo-400 border-indigo-500/30"
                                : "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                            }`}
                          >
                            {synthesizedBrief.isDecomposable ? "Decomposable" : "Cohesive"}
                          </span>
                          {showDecompositionDrawer ? (
                            <ChevronUp className="w-4 h-4 text-slate-400" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-slate-400" />
                          )}
                        </div>
                      </button>

                      {showDecompositionDrawer && (
                        <div className="p-5 pt-2 border-t border-slate-800/80 space-y-3 bg-slate-950/40">
                          {synthesizedBrief.decompSummary && (
                            <p className="text-xs text-slate-300 leading-relaxed">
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
                                    className="p-3.5 rounded-lg bg-slate-950/80 border border-slate-800/90 space-y-2.5"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <div className="flex items-center gap-2">
                                        <span className="px-2 py-0.5 rounded bg-indigo-900/40 border border-indigo-700/50 text-indigo-300 font-mono text-xs font-bold">
                                          PR #{order}
                                        </span>
                                        <span className="text-xs font-semibold text-white">
                                          {name}
                                        </span>
                                      </div>

                                      {branch && (
                                        <button
                                          type="button"
                                          onClick={() => handleCopyText(branch, branchCopyKey)}
                                          className="flex items-center gap-1.5 px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-mono text-slate-300 transition-colors"
                                          title="Copy suggested git branch name"
                                        >
                                          <GitBranch className="w-3 h-3 text-slate-400" />
                                          <span>{branch}</span>
                                          {copiedKey === branchCopyKey ? (
                                            <Check className="w-3 h-3 text-emerald-400" />
                                          ) : (
                                            <Copy className="w-3 h-3 text-slate-400" />
                                          )}
                                        </button>
                                      )}
                                    </div>

                                    {prTitle && (
                                      <div className="text-xs font-mono text-slate-200 bg-slate-900/90 px-3 py-1.5 rounded border border-slate-800">
                                        <strong className="text-slate-400">PR Title:</strong>{" "}
                                        {prTitle}
                                      </div>
                                    )}

                                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-400 font-mono">
                                      <span className="text-slate-500 font-sans">
                                        Files ({files.length}):
                                      </span>
                                      {files.map((f: string, fi: number) => (
                                        <span
                                          key={fi}
                                          className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-300 text-[11px]"
                                        >
                                          {f}
                                        </span>
                                      ))}
                                    </div>

                                    {rationale && (
                                      <p className="text-xs text-slate-400 italic pt-1 border-t border-slate-800/60">
                                        {rationale}
                                      </p>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          ) : (
                            <p className="text-xs text-slate-400 italic">
                              Target files belong to a single connected dependency component and
                              should be shipped together in one pull request.
                            </p>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Drawer 3: Underlying Gathered Evidence Catalog */}
                    <div className="rounded-xl bg-slate-900/70 border border-slate-800 overflow-hidden">
                      <button
                        type="button"
                        aria-expanded={showEvidenceDrawer}
                        onClick={() => setShowEvidenceDrawer(!showEvidenceDrawer)}
                        className="w-full p-4 flex items-center justify-between text-left hover:bg-slate-800/40 transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      >
                        <div className="flex items-center gap-2.5">
                          <FileCode className="w-4 h-4 text-emerald-400" />
                          <div>
                            <div className="text-sm font-bold text-white">
                              Underlying Gathered Evidence Catalog
                            </div>
                            <div className="text-xs text-slate-400">
                              Raw AST symbol definitions, historical commit diffs, ADR excerpts,
                              and provenance snippets
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-mono px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-emerald-400">
                            {selectedInv.evidence?.length || 0} items
                          </span>
                          {showEvidenceDrawer ? (
                            <ChevronUp className="w-4 h-4 text-slate-400" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-slate-400" />
                          )}
                        </div>
                      </button>

                      {showEvidenceDrawer && (
                        <div className="p-5 pt-2 border-t border-slate-800/80 space-y-3 bg-slate-950/40">
                          {selectedInv.evidence && selectedInv.evidence.length > 0 ? (
                            selectedInv.evidence.map((ev, idx) => {
                              const link = evidenceLink(repository, ev);
                              return (
                                <div
                                  key={idx}
                                  className="p-3.5 rounded-lg bg-slate-950 border border-slate-800/80 space-y-2"
                                >
                                  <div className="flex items-center justify-between gap-2 flex-wrap">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <button
                                        type="button"
                                        onClick={() => setSourceEvidence(ev)}
                                        aria-label={`Inspect source evidence: ${ev.title}`}
                                        className="text-xs font-semibold text-indigo-300 flex items-center gap-1.5 hover:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 rounded px-1 -mx-1"
                                      >
                                        {ev.sourceType === "code" ? (
                                          <FileCode className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                                        ) : ev.sourceType === "commit" ? (
                                          <GitCommit className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                        ) : (
                                          <BookOpen className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                                        )}
                                        <span>{ev.title}</span>
                                        <Eye className="w-3 h-3 text-slate-500" aria-hidden="true" />
                                      </button>
                                      {link.url && (
                                        <a
                                          href={link.url}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          aria-label={`Open ${link.label} on GitHub (opens in a new tab)`}
                                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-[10px] font-mono text-indigo-300 hover:text-white hover:border-indigo-500/50 focus:outline-none focus:ring-2 focus:ring-indigo-500"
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
                                    <span className="text-[10px] font-mono text-slate-500 shrink-0">
                                      Confidence: {(ev.confidence * 100).toFixed(0)}%
                                    </span>
                                  </div>
                                  {ev.path && (
                                    <div className="text-[11px] font-mono text-slate-400">
                                      Path: {ev.path}
                                      {ev.lineStart ? ` (L${ev.lineStart}–L${ev.lineEnd})` : ""}
                                    </div>
                                  )}
                                  <pre className="p-2.5 rounded bg-slate-900 text-slate-300 font-mono text-xs overflow-x-auto whitespace-pre-wrap">
                                    {ev.snippet}
                                  </pre>
                                </div>
                              );
                            })
                          ) : (
                            <p className="text-xs text-slate-500 italic">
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
                  className="p-6 rounded-xl bg-slate-900/90 border border-slate-800 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <BookOpen className="w-4 h-4 text-indigo-400" />
                      <h4 className="text-sm font-bold text-white">
                        Projected Pre-Change Investigation Brief (GitHub-Flavored Markdown)
                      </h4>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="flex items-center bg-slate-950 p-0.5 rounded-lg border border-slate-800 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setMarkdownRenderMode("rendered")}
                          className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                            markdownRenderMode === "rendered"
                              ? "bg-indigo-600 text-white"
                              : "text-slate-400 hover:text-slate-200"
                          }`}
                        >
                          Rendered GFM
                        </button>
                        <button
                          type="button"
                          onClick={() => setMarkdownRenderMode("raw")}
                          className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                            markdownRenderMode === "raw"
                              ? "bg-indigo-600 text-white"
                              : "text-slate-400 hover:text-slate-200"
                          }`}
                        >
                          Raw Markdown
                        </button>
                      </div>
                    </div>
                  </div>

                  {loadingProjection ? (
                    <div className="p-12 text-center text-slate-400 text-xs animate-pulse">
                      Distilling Markdown projection under token budget...
                    </div>
                  ) : markdownRenderMode === "rendered" && projection?.contentText ? (
                    <div className="p-5 rounded-xl bg-slate-950/90 border border-slate-800/90">
                      <MarkdownRenderer content={projection.contentText} />
                    </div>
                  ) : (
                    <pre className="p-4 rounded-lg bg-slate-950 border border-slate-800/80 text-slate-200 font-mono text-xs overflow-x-auto whitespace-pre-wrap leading-relaxed">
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
                  className="p-6 rounded-xl bg-slate-900/90 border border-slate-800 space-y-4"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Code2 className="w-4 h-4 text-cyan-400" />
                      <h4 className="text-sm font-bold text-white">
                        Dense Agent-Facing Projection (JSON)
                      </h4>
                    </div>
                    {projection && (
                      <span className="text-xs text-slate-400 font-mono">
                        {projection.estimatedTokens} tokens
                      </span>
                    )}
                  </div>

                  {loadingProjection ? (
                    <div className="p-12 text-center text-slate-400 text-xs animate-pulse">
                      Distilling dense JSON under token budget...
                    </div>
                  ) : (
                    <pre className="p-4 rounded-lg bg-slate-950 border border-slate-800/80 text-cyan-300 font-mono text-xs overflow-x-auto whitespace-pre-wrap leading-relaxed">
                      {projection?.contentText}
                    </pre>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="p-12 rounded-xl bg-slate-900/30 border border-dashed border-slate-800 text-center space-y-3">
              <Sparkles className="w-8 h-8 text-indigo-400/60 mx-auto" />
              <h3 className="text-sm font-semibold text-slate-300">
                No Investigation Selected
              </h3>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                Select an investigation from the history on the left, or input a new proposed
                change to trigger the investigation engine.
              </p>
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
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="bg-slate-900 border border-slate-800 rounded-xl max-w-2xl w-full p-6 space-y-4 shadow-2xl animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-0.5 rounded bg-indigo-500/20 border border-indigo-500/30 text-indigo-300 font-mono text-xs font-bold">
                  {inspectRef.refId}
                </span>
                <span className="text-xs uppercase px-2 py-0.5 rounded bg-slate-800 text-slate-300 font-mono">
                  {inspectRef.markerType}
                </span>
              </div>
              <button
                type="button"
                aria-label="Close reference modal"
                onClick={() => setInspectRef(null)}
                className="text-slate-400 hover:text-white p-1 rounded-md hover:bg-slate-800 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <h4 id="ref-modal-title" className="text-sm font-bold text-white">
                {inspectRef.title}
              </h4>
              <p className="text-xs text-slate-400 mt-1">{inspectRef.summary}</p>
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                Recovered Original Payload:
              </div>
              <pre className="p-3.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 font-mono text-xs max-h-80 overflow-y-auto whitespace-pre-wrap">
                {JSON.stringify(inspectRef.originalPayload, null, 2)}
              </pre>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setInspectRef(null)}
                className="px-4 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-medium transition-colors"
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
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="bg-slate-900 border border-slate-800 rounded-xl max-w-4xl w-full p-6 space-y-4 shadow-2xl animate-in fade-in zoom-in-95">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1.5">
                <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1 text-[11px] text-slate-400">
                  <span>{repository.fullName}</span>
                  {sourceEvidence.path?.split("/").filter(Boolean).map((segment, idx) => (
                    <React.Fragment key={`${segment}-${idx}`}>
                      <span aria-hidden="true" className="text-slate-600">
                        &rsaquo;
                      </span>
                      <span className="font-mono">{segment}</span>
                    </React.Fragment>
                  ))}
                  <span aria-hidden="true" className="text-slate-600">
                    &rsaquo;
                  </span>
                  <span className="text-indigo-300">Evidence</span>
                </nav>
                <h4 id="source-modal-title" className="text-sm font-bold text-white truncate">
                  {sourceEvidence.title}
                </h4>
              </div>
              <button
                ref={sourceCloseRef}
                type="button"
                aria-label="Close source inspector"
                onClick={() => setSourceEvidence(null)}
                className="text-slate-400 hover:text-white p-1 rounded-md hover:bg-slate-800 transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-400">
              <span className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800">
                {sourceEvidence.path || "No path recorded"}
              </span>
              {sourceEvidence.lineStart && (
                <span className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800">
                  L{sourceEvidence.lineStart}
                  {sourceEvidence.lineEnd && sourceEvidence.lineEnd !== sourceEvidence.lineStart
                    ? `–L${sourceEvidence.lineEnd}`
                    : ""}
                </span>
              )}
              <span className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800">
                {(sourceEvidence.confidence * 100).toFixed(0)}% confidence
              </span>
              {evidenceLink(repository, sourceEvidence).url && (
                <a
                  href={evidenceLink(repository, sourceEvidence).url || "#"}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Open this evidence on GitHub (opens in a new tab)"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-500/10 border border-indigo-500/20 text-indigo-300 hover:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  View on GitHub
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </a>
              )}
            </div>

            <div className="rounded-lg bg-slate-950 border border-slate-800 overflow-hidden max-h-[60vh] overflow-y-auto">
              <pre className="p-3 font-mono text-xs leading-6">
                {sourceEvidence.snippet.split("\n").map((line, idx) => (
                  <div key={idx} className="flex">
                    <span
                      aria-hidden="true"
                      className="w-12 shrink-0 pr-3 text-right text-slate-600 select-none"
                    >
                      {(sourceEvidence.lineStart || 1) + idx}
                    </span>
                    <code className="text-slate-200 whitespace-pre-wrap break-words">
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
                className="px-4 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500"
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
