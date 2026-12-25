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
  | "MODERATE"
  | "LOW"
  | "UNVERIFIED"
  | "CITATION_ONLY";

export interface ClaimConfidenceSummary {
  modelConfidence: number;
  citationCoverage: number;
  groundedness: GroundednessRating;
  totalClaims: number;
  citedClaims: number;
  uncitedClaims: number;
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
  if (coverage >= 0.7) return "MODERATE";
  return "LOW";
}

export function claimSupportStatus(claim: InvestigationClaim): ClaimSupportStatus {
  if (!claim.evidenceIds || claim.evidenceIds.length === 0) return "not_checked";
  if (claim.supportStatus === "supported" || claim.supportStatus === "unsupported") {
    return claim.supportStatus;
  }
  return "not_checked";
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

  let semanticSupportedClaims = 0;
  let semanticUnsupportedClaims = 0;
  for (const claim of claims) {
    const status = claimSupportStatus(claim);
    if (status === "supported") semanticSupportedClaims += 1;
    else if (status === "unsupported") semanticUnsupportedClaims += 1;
  }
  const semanticNotCheckedClaims =
    totalClaims - semanticSupportedClaims - semanticUnsupportedClaims;
  const semanticSupportCoverage = semanticSupportedClaims / totalClaims;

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
