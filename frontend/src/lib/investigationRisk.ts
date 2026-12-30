import type {
  ArchitectureOverview,
  ClaimSupportStatus,
  ClaimVerificationMode,
  CodeDependencyItem,
  ComponentOverviewItem,
  EvidenceItem,
  InvestigationClaim,
} from "@codeatlas/contracts";
import { resolveClaimEvidence } from "./evidenceLinks";

export type GroundednessRating =
  | "HIGH"
  | "PARTIAL"
  | "LOW_COVERAGE"
  | "UNVERIFIED"
  | "CITATION_ONLY";

export interface ClaimConfidenceSummary {
  modelConfidence: number;
  citationCoverage: number;
  groundedness: GroundednessRating;
  totalClaims: number;
  citedClaims: number;
  uncitedClaims: number;
  factClaims: number;
  semanticSupportedClaims: number;
  semanticUnsupportedClaims: number;
  semanticNotCheckedClaims: number;
  semanticSupportCoverage: number;
  verificationMode: ClaimVerificationMode;
}

export interface GroundingSignalLike {
  mode?: string;
  provider?: string;
  model?: string;
  checked_count?: number;
  supported_count?: number;
  unsupported_count?: number;
  not_checked_count?: number;
  degradation_reason?: string | null;
}

export interface ClaimGroundingJudge {
  stage: string;
  provider: string;
  model: string;
  latencyMs: number;
  promptTokens: number;
  completionTokens: number;
  submittedCount: number;
  checkedCount: number;
  degradedReason?: string | null;
}

export interface ClaimGroundingReportData {
  mode: ClaimVerificationMode;
  provider: string;
  model: string;
  checkedCount: number;
  supportedCount: number;
  unsupportedCount: number;
  notCheckedCount: number;
  flaggedUnsupported: string[];
  latencyMs: number;
  promptTokens: number;
  completionTokens: number;
  degradationReason?: string | null;
  judges: ClaimGroundingJudge[];
  claimReasons: Record<
    string,
    { supportStatus: ClaimSupportStatus; supportReason?: string | null }
  >;
}

function asNumber(value: unknown, fallback = 0): number {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

/** Normalize the persisted `claim-grounding-report` evidence metadata for the UI. */
export function extractClaimGroundingReport(
  evidence: EvidenceItem[] | undefined
): ClaimGroundingReportData | null {
  const groundingEv = (evidence || []).find(
    (item) => item.sourceId === "claim-grounding-report"
  );
  const meta = (groundingEv?.metadata || {}) as Record<string, any>;
  const modeRaw = meta.mode;
  if (modeRaw !== "semantic" && modeRaw !== "citation_only") return null;

  const rawJudges = Array.isArray(meta.judges) ? meta.judges : [];
  const judges: ClaimGroundingJudge[] = rawJudges.map((judge: any) => ({
    stage: asString(judge?.stage, "unknown"),
    provider: asString(judge?.provider, "unknown"),
    model: asString(judge?.model, "unknown"),
    latencyMs: asNumber(judge?.latency_ms ?? judge?.latencyMs),
    promptTokens: asNumber(judge?.prompt_tokens ?? judge?.promptTokens),
    completionTokens: asNumber(judge?.completion_tokens ?? judge?.completionTokens),
    submittedCount: asNumber(judge?.submitted_count ?? judge?.submittedCount),
    checkedCount: asNumber(judge?.checked_count ?? judge?.checkedCount),
    degradedReason: judge?.degraded_reason ?? judge?.degradedReason ?? null,
  }));

  const rawClaims =
    meta.claims && typeof meta.claims === "object"
      ? (meta.claims as Record<string, any>)
      : {};
  const claimReasons: ClaimGroundingReportData["claimReasons"] = {};
  for (const [claimId, raw] of Object.entries(rawClaims)) {
    const statusRaw = raw?.support_status ?? raw?.supportStatus;
    const supportStatus: ClaimSupportStatus =
      statusRaw === "supported" || statusRaw === "unsupported"
        ? statusRaw
        : "not_checked";
    claimReasons[claimId] = {
      supportStatus,
      supportReason: raw?.support_reason ?? raw?.supportReason ?? null,
    };
  }

  return {
    mode: modeRaw,
    provider: asString(meta.provider, "none"),
    model: asString(meta.model, "none"),
    checkedCount: asNumber(meta.checked_count ?? meta.checkedCount),
    supportedCount: asNumber(meta.supported_count ?? meta.supportedCount),
    unsupportedCount: asNumber(meta.unsupported_count ?? meta.unsupportedCount),
    notCheckedCount: asNumber(meta.not_checked_count ?? meta.notCheckedCount),
    flaggedUnsupported: Array.isArray(meta.flagged_unsupported)
      ? meta.flagged_unsupported.map(String)
      : [],
    latencyMs: asNumber(meta.latency_ms ?? meta.latencyMs),
    promptTokens: asNumber(meta.prompt_tokens ?? meta.promptTokens),
    completionTokens: asNumber(meta.completion_tokens ?? meta.completionTokens),
    degradationReason:
      typeof meta.degradation_reason === "string"
        ? meta.degradation_reason
        : typeof meta.degradationReason === "string"
          ? meta.degradationReason
          : null,
    judges,
    claimReasons,
  };
}

export interface ClaimEvidenceGap {
  claimId: string;
  statement: string;
  uncited: boolean;
  missingAst: boolean;
  missingHistory: boolean;
}

export interface RoleImpact {
  path: string;
  componentName: string;
  componentPath: string;
  role: string;
  highRisk: boolean;
}

export interface UnindexedDependency {
  packageName: string;
  sourcePaths: string[];
}

const HIGH_RISK_ROLES = new Set(["entity", "middleware"]);
const LOCAL_ALIAS_PREFIXES = ["@/", "~/", "#/", "$lib/"];

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function claimConfidence(claim: InvestigationClaim): number {
  if (typeof claim.confidence === "number" && Number.isFinite(claim.confidence)) {
    return clamp01(claim.confidence);
  }
  // Older persisted claims may omit confidence; derive a conservative fallback from
  // the claim classification rather than treating every assertion as fully certain.
  if (claim.classification === "fact") return 0.9;
  if (claim.classification === "inference") return 0.7;
  return 0.4;
}

function groundednessForCoverage(coverage: number): GroundednessRating {
  if (coverage <= 0) return "UNVERIFIED";
  if (coverage >= 0.9) return "HIGH";
  if (coverage >= 0.7) return "PARTIAL";
  return "LOW_COVERAGE";
}

/** Convert persisted grounding reason codes into concise human-readable copy. */
export function formatGroundingReason(reason?: string | null): string {
  if (!reason) return "";
  const parts = reason
    .split(";")
    .map((raw) => raw.trim())
    .filter(Boolean)
    .map((part) => {
      const judgeLow = part.match(/^confidence_([0-9.]+)_below_threshold_([0-9.]+)$/);
      if (judgeLow) {
        const confidence = Math.round(Number(judgeLow[1]) * 100);
        const threshold = Math.round(Number(judgeLow[2]) * 100);
        return `low judge confidence (${confidence}% < ${threshold}%)`;
      }
      const fallbackLow = part.match(
        /^LLM fallback confidence ([0-9.]+) below threshold ([0-9.]+)(?::\s*(.*))?$/
      );
      if (fallbackLow) {
        const confidence = Math.round(Number(fallbackLow[1]) * 100);
        const threshold = Math.round(Number(fallbackLow[2]) * 100);
        const detail = fallbackLow[3] ? ` — ${fallbackLow[3]}` : "";
        return `fallback judge not confident enough (${confidence}% < ${threshold}%)${detail}`;
      }
      if (part === "No cited evidence to verify.") return "";
      if (part.startsWith("LLM fallback returned no verdict")) {
        return "fallback judge returned no verdict";
      }
      if (part === "client_disabled") return "judge disabled";
      if (part === "cloudflare_credentials_missing") return "judge credentials missing";
      if (part === "llm_judge_skipped_model_budget_exhausted") return "judge skipped (call budget)";
      if (part.startsWith("llm_judge_failed")) return "fallback judge failed";
      if (part.startsWith("llm_judge_")) return "fallback judge unavailable";
      return part.replace(/_/g, " ");
    });
  return Array.from(new Set(parts)).join(" · ");
}

export function claimSupportStatus(claim: InvestigationClaim): ClaimSupportStatus {
  if (!claim.evidenceIds || claim.evidenceIds.length === 0) return "not_checked";
  if (claim.supportStatus === "supported" || claim.supportStatus === "unsupported") {
    return claim.supportStatus;
  }
  return "not_checked";
}

export interface ClaimVerificationCounts {
  totalClaims: number;
  citedClaims: number;
  supportedClaims: number;
  unverifiedClaims: number;
}

/** Counts shown in the Brief header must match the per-claim badges in the Claims table. */
export function summarizeClaimVerification(
  claims: InvestigationClaim[],
  evidence: EvidenceItem[]
): ClaimVerificationCounts {
  let citedClaims = 0;
  let supportedClaims = 0;
  for (const claim of claims) {
    if (resolveClaimEvidence(claim, evidence).length > 0) citedClaims += 1;
    if (claimSupportStatus(claim) === "supported") supportedClaims += 1;
  }
  return {
    totalClaims: claims.length,
    citedClaims,
    supportedClaims,
    unverifiedClaims: claims.length - supportedClaims,
  };
}

export function buildBriefSummary(
  query: string,
  counts: ClaimVerificationCounts,
  evidenceCount: number
): string {
  const parts = [`${counts.citedClaims} cited`];
  if (counts.supportedClaims > 0) parts.push(`${counts.supportedClaims} supported`);
  parts.push(`${counts.unverifiedClaims} unverified`);
  const itemLabel = evidenceCount === 1 ? "item" : "items";
  return (
    `Investigation of '${query}' completed with ${counts.totalClaims} claims ` +
    `(${parts.join(", ")}) across ${evidenceCount} evidence ${itemLabel}.`
  );
}

function componentRole(component: ComponentOverviewItem): string | null {
  if (component.dominantRole) return String(component.dominantRole).toLowerCase();

  const roleCounts = component.symbolRoles || {};
  let bestRole: string | null = null;
  let bestCount = 0;
  for (const [role, count] of Object.entries(roleCounts)) {
    if (count > bestCount) {
      bestRole = role;
      bestCount = count;
    }
  }
  return bestRole ? bestRole.toLowerCase() : null;
}

function dependencyPackageName(targetPath: string): string | null {
  const target = targetPath.trim();
  if (!target) return null;
  if (LOCAL_ALIAS_PREFIXES.some((prefix) => target.startsWith(prefix))) return null;
  if (target.startsWith(".") || target.startsWith("/")) return null;
  if (target.startsWith("@")) {
    const parts = target.split("/");
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : target;
  }
  return target.split("/")[0];
}

/** Aggregate claim confidence, citation coverage, and semantic support for the confidence meter. */
export function summarizeClaimConfidence(
  claims: InvestigationClaim[],
  evidence: EvidenceItem[],
  grounding?: GroundingSignalLike | null
): ClaimConfidenceSummary {
  const totalClaims = claims.length;
  if (totalClaims === 0) {
    return {
      modelConfidence: 0,
      citationCoverage: 0,
      groundedness: "UNVERIFIED",
      totalClaims: 0,
      citedClaims: 0,
      uncitedClaims: 0,
      factClaims: 0,
      semanticSupportedClaims: 0,
      semanticUnsupportedClaims: 0,
      semanticNotCheckedClaims: 0,
      semanticSupportCoverage: 0,
      verificationMode: "citation_only",
    };
  }

  const modelConfidence =
    claims.reduce((sum, claim) => sum + claimConfidence(claim), 0) / totalClaims;
  const citedClaims = claims.filter(
    (claim) => resolveClaimEvidence(claim, evidence).length > 0
  ).length;
  const citationCoverage = citedClaims / totalClaims;

  const factClaims = claims.filter((claim) => claim.classification === "fact").length;
  let semanticSupportedClaims = 0;
  let semanticUnsupportedClaims = 0;
  for (const claim of claims) {
    if (claim.classification !== "fact") continue;
    const status = claimSupportStatus(claim);
    if (status === "supported") semanticSupportedClaims += 1;
    else if (status === "unsupported") semanticUnsupportedClaims += 1;
  }
  const semanticNotCheckedClaims =
    factClaims - semanticSupportedClaims - semanticUnsupportedClaims;
  const semanticSupportCoverage = factClaims > 0 ? semanticSupportedClaims / factClaims : 0;

  const hasSemanticVerdicts =
    semanticSupportedClaims + semanticUnsupportedClaims > 0;
  const verificationMode: ClaimVerificationMode =
    grounding?.mode === "citation_only"
      ? "citation_only"
      : grounding?.mode === "semantic" || hasSemanticVerdicts
        ? "semantic"
        : "citation_only";

  let groundedness: GroundednessRating;
  if (verificationMode === "semantic") {
    // Semantic groundedness requires both valid citations and positive support;
    // unsupported / not-checked claims pull the rating down.
    groundedness = groundednessForCoverage(
      Math.min(citationCoverage, semanticSupportCoverage)
    );
  } else {
    groundedness = "CITATION_ONLY";
  }

  return {
    modelConfidence: clamp01(modelConfidence),
    citationCoverage,
    groundedness,
    totalClaims,
    citedClaims,
    uncitedClaims: totalClaims - citedClaims,
    factClaims,
    semanticSupportedClaims,
    semanticUnsupportedClaims,
    semanticNotCheckedClaims,
    semanticSupportCoverage,
    verificationMode,
  };
}

/** Identify claims whose assertions lack AST or historical evidence backing. */
export function deriveClaimEvidenceGaps(
  claims: InvestigationClaim[],
  evidence: EvidenceItem[]
): ClaimEvidenceGap[] {
  return claims.flatMap((claim) => {
    const cited = resolveClaimEvidence(claim, evidence);
    const uncited = cited.length === 0;
    const hasAst = cited.some(
      (item) => item.sourceType === "code" && Boolean(item.path)
    );
    const hasHistory = cited.some(
      (item) =>
        item.sourceType === "commit" ||
        item.sourceType === "pull_request" ||
        item.sourceType === "issue"
    );

    if (!uncited && hasAst && hasHistory) return [];

    return [
      {
        claimId: claim.id,
        statement: claim.statement,
        uncited,
        missingAst: !hasAst,
        missingHistory: !hasHistory,
      },
    ];
  });
}

/**
 * Resolve architectural roles for changed target files using only indexed component
 * metadata. Files outside indexed components produce no role impact.
 */
export function deriveRoleImpacts(
  targetFiles: string[],
  architecture: ArchitectureOverview | null | undefined
): RoleImpact[] {
  if (!architecture) return [];

  const impacts: RoleImpact[] = [];
  const seen = new Set<string>();

  for (const path of targetFiles) {
    let best: ComponentOverviewItem | null = null;
    for (const component of architecture.majorComponents || []) {
      const ownsFile = (component.files || []).includes(path);
      const ownsPrefix =
        path === component.path || path.startsWith(`${component.path}/`);
      if (!ownsFile && !ownsPrefix) continue;
      if (!best || component.path.length > best.path.length) best = component;
    }

    const role = best ? componentRole(best) : null;
    if (!best || !role) continue;

    const key = `${best.path}:${role}`;
    if (seen.has(key)) continue;
    seen.add(key);
    impacts.push({
      path,
      componentName: best.name,
      componentPath: best.path,
      role,
      highRisk: HIGH_RISK_ROLES.has(role),
    });
  }

  return impacts;
}

/**
 * External packages imported by target files sit outside the indexed source graph.
 * They are surfaced as transparency warnings, not as confirmed defects.
 */
export function deriveUnindexedDependencies(
  dependencies: CodeDependencyItem[],
  targetFiles: string[]
): UnindexedDependency[] {
  const targetSet = new Set(targetFiles);
  const packages = new Map<string, Set<string>>();

  for (const dependency of dependencies) {
    if (dependency.kind !== "external") continue;
    if (targetSet.size > 0 && !targetSet.has(dependency.sourcePath)) continue;
    const packageName = dependencyPackageName(dependency.targetPath);
    if (!packageName) continue;
    const paths = packages.get(packageName) || new Set<string>();
    paths.add(dependency.sourcePath);
    packages.set(packageName, paths);
  }

  return Array.from(packages.entries())
    .map(([packageName, sourcePaths]) => ({
      packageName,
      sourcePaths: Array.from(sourcePaths).sort(),
    }))
    .sort((a, b) => a.packageName.localeCompare(b.packageName));
}
