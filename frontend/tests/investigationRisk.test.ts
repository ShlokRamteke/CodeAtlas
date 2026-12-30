import { test } from "node:test";
import assert from "node:assert/strict";
import type {
  ArchitectureOverview,
  CodeDependencyItem,
  EvidenceItem,
  InvestigationClaim,
} from "@codeatlas/contracts";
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
} from "../src/lib/investigationRisk";

function evidence(partial: Partial<EvidenceItem> & { id: string }): EvidenceItem {
  return {
    sourceType: "code",
    sourceId: partial.id,
    title: partial.title ?? partial.id,
    snippet: "",
    confidence: 1,
    ...partial,
  };
}

function claim(partial: Partial<InvestigationClaim> & { id: string }): InvestigationClaim {
  return {
    classification: "fact",
    statement: `statement ${partial.id}`,
    evidenceIds: [],
    ...partial,
  };
}

// ---------------- summarizeClaimConfidence ----------------

test("summarizeClaimConfidence returns UNVERIFIED for zero claims", () => {
  const summary = summarizeClaimConfidence([], []);
  assert.equal(summary.totalClaims, 0);
  assert.equal(summary.groundedness, "UNVERIFIED");
  assert.equal(summary.verificationMode, "citation_only");
  assert.equal(summary.modelConfidence, 0);
  assert.equal(summary.citationCoverage, 0);
  assert.equal(summary.uncitedClaims, 0);
});

test("summarizeClaimConfidence averages claim confidence and clamps to [0,1]", () => {
  const claims = [
    claim({ id: "a", confidence: 0.5, evidenceIds: ["e1"] }),
    claim({ id: "b", confidence: 1.5, evidenceIds: ["e1"] }), // clamped to 1
    claim({ id: "c", confidence: -1, evidenceIds: [] }), // clamped to 0
  ];
  const summary = summarizeClaimConfidence(claims, [evidence({ id: "e1" })]);
  assert.equal(summary.modelConfidence, 0.5);
  assert.equal(summary.totalClaims, 3);
  assert.equal(summary.citedClaims, 2);
  assert.equal(summary.uncitedClaims, 1);
  assert.ok(Math.abs(summary.citationCoverage - 2 / 3) < 1e-9);
  // Without semantic support fields, the summary is honestly citation-only.
  assert.equal(summary.verificationMode, "citation_only");
  assert.equal(summary.groundedness, "CITATION_ONLY");
});

test("summarizeClaimConfidence applies conservative fallbacks when confidence is absent", () => {
  const claims = [
    claim({ id: "f", classification: "fact", evidenceIds: ["e1"] }),
    claim({ id: "i", classification: "inference", evidenceIds: ["e1"] }),
    claim({ id: "u", classification: "unknown", evidenceIds: ["e1"] }),
  ];
  const summary = summarizeClaimConfidence(claims, [evidence({ id: "e1" })]);
  // fact=0.9, inference=0.7, unknown=0.4 -> mean 2/3
  assert.ok(Math.abs(summary.modelConfidence - 2 / 3) < 1e-9);
  assert.equal(summary.verificationMode, "citation_only");
  assert.equal(summary.groundedness, "CITATION_ONLY");
});

test("citation-only checks are never labelled as semantic groundedness", () => {
  const ev = [evidence({ id: "e1" })];
  const claims = [
    claim({ id: "c1", evidenceIds: ["e1"] }),
    claim({ id: "c2", evidenceIds: ["e1"] }),
  ];
  const summary = summarizeClaimConfidence(claims, ev);
  assert.equal(summary.citationCoverage, 1);
  assert.equal(summary.verificationMode, "citation_only");
  assert.equal(summary.groundedness, "CITATION_ONLY");
});

test("semantic groundedness tiers combine semantic support with citation coverage", () => {
  const ev = [evidence({ id: "e1" })];
  const withStatuses = (
    supported: number,
    unsupported: number,
    notChecked = 0,
    cited: boolean[] = []
  ) => {
    const statuses = [
      ...Array(supported).fill("supported"),
      ...Array(unsupported).fill("unsupported"),
      ...Array(notChecked).fill("not_checked"),
    ];
    return statuses.map((status, i) =>
      claim({
        id: `c${i}`,
        evidenceIds: cited[i] === false ? [] : ["e1"],
        supportStatus: status,
      })
    );
  };

  const high = summarizeClaimConfidence(withStatuses(9, 1), ev);
  assert.equal(high.verificationMode, "semantic");
  assert.equal(high.groundedness, "HIGH");
  assert.equal(high.semanticSupportedClaims, 9);
  assert.equal(high.semanticUnsupportedClaims, 1);

  const moderate = summarizeClaimConfidence(withStatuses(7, 3), ev);
  assert.equal(moderate.groundedness, "PARTIAL");

  const low = summarizeClaimConfidence(withStatuses(5, 5), ev);
  assert.equal(low.groundedness, "LOW_COVERAGE");

  const unverified = summarizeClaimConfidence(withStatuses(0, 4), ev);
  assert.equal(unverified.groundedness, "UNVERIFIED");

  // Uncited claims reduce effective groundedness even when other claims are supported.
  const mixedCitation = summarizeClaimConfidence(
    withStatuses(2, 0, 0, [true, true]).concat(withStatuses(0, 0, 2, [false, false])),
    ev
  );
  assert.equal(mixedCitation.citationCoverage, 0.5);
  assert.equal(mixedCitation.semanticSupportCoverage, 0.5);
  assert.equal(mixedCitation.groundedness, "LOW_COVERAGE");
});

test("grounding report mode is honored and missing support fields count as not checked", () => {
  const ev = [evidence({ id: "e1" })];
  const claims = [
    claim({ id: "a", evidenceIds: ["e1"], supportStatus: "supported" }),
    claim({ id: "b", evidenceIds: ["e1"] }),
  ];
  const semantic = summarizeClaimConfidence(claims, ev, { mode: "semantic" });
  assert.equal(semantic.verificationMode, "semantic");
  assert.equal(semantic.semanticSupportedClaims, 1);
  assert.equal(semantic.semanticNotCheckedClaims, 1);
  assert.equal(semantic.groundedness, "LOW_COVERAGE");

  const citationOnly = summarizeClaimConfidence(claims, ev, { mode: "citation_only" });
  assert.equal(citationOnly.verificationMode, "citation_only");
  assert.equal(citationOnly.groundedness, "CITATION_ONLY");
});

test("claimSupportStatus requires cited evidence and preserves semantic verdicts", () => {
  assert.equal(claimSupportStatus(claim({ id: "a", evidenceIds: [] })), "not_checked");
  assert.equal(
    claimSupportStatus(
      claim({ id: "a", evidenceIds: [], supportStatus: "supported" })
    ),
    "not_checked"
  );
  assert.equal(
    claimSupportStatus(
      claim({ id: "a", evidenceIds: ["e1"], supportStatus: "supported" })
    ),
    "supported"
  );
  assert.equal(
    claimSupportStatus(
      claim({ id: "a", evidenceIds: ["e1"], supportStatus: "unsupported" })
    ),
    "unsupported"
  );
});

test("citation resolution supports legacy logical evidence IDs", () => {
  const claims = [claim({ id: "x", evidenceIds: ["ev-code-1"] })];
  const summary = summarizeClaimConfidence(claims, [evidence({ id: "uuid-123" })]);
  assert.equal(summary.citedClaims, 1);
  assert.equal(summary.uncitedClaims, 0);
  assert.equal(summary.verificationMode, "citation_only");
});

// ---------------- deriveClaimEvidenceGaps ----------------

test("deriveClaimEvidenceGaps flags uncited claims", () => {
  const gaps = deriveClaimEvidenceGaps([claim({ id: "a", evidenceIds: [] })], []);
  assert.equal(gaps.length, 1);
  assert.equal(gaps[0].claimId, "a");
  assert.equal(gaps[0].uncited, true);
  assert.equal(gaps[0].missingAst, true);
  assert.equal(gaps[0].missingHistory, true);
});

test("deriveClaimEvidenceGaps flags claims missing AST backing", () => {
  const ev = [evidence({ id: "c1", sourceType: "commit" })];
  const gaps = deriveClaimEvidenceGaps([claim({ id: "a", evidenceIds: ["c1"] })], ev);
  assert.equal(gaps.length, 1);
  assert.equal(gaps[0].uncited, false);
  assert.equal(gaps[0].missingAst, true);
  assert.equal(gaps[0].missingHistory, false);
});

test("deriveClaimEvidenceGaps flags claims missing historical backing", () => {
  const ev = [evidence({ id: "e1", sourceType: "code", path: "src/a.ts" })];
  const gaps = deriveClaimEvidenceGaps([claim({ id: "a", evidenceIds: ["e1"] })], ev);
  assert.equal(gaps.length, 1);
  assert.equal(gaps[0].missingAst, false);
  assert.equal(gaps[0].missingHistory, true);
});

test("deriveClaimEvidenceGaps clears claims with AST + history backing", () => {
  const ev = [
    evidence({ id: "e1", sourceType: "code", path: "src/a.ts" }),
    evidence({ id: "c1", sourceType: "pull_request" }),
  ];
  const gaps = deriveClaimEvidenceGaps([claim({ id: "a", evidenceIds: ["e1", "c1"] })], ev);
  assert.equal(gaps.length, 0);
});

test("code evidence without a path does not count as AST backing", () => {
  const ev = [evidence({ id: "e1", sourceType: "code", path: null })];
  const gaps = deriveClaimEvidenceGaps([claim({ id: "a", evidenceIds: ["e1"] })], ev);
  assert.equal(gaps[0].missingAst, true);
});

// ---------------- deriveRoleImpacts ----------------

const architecture: ArchitectureOverview = {
  repositoryId: "r",
  fileCount: 1,
  symbolCount: 1,
  dependencyCount: 0,
  languages: {},
  relationships: [],
  majorComponents: [
    {
      name: "models",
      path: "backend/app/models",
      symbolCount: 3,
      dependencies: [],
      dominantRole: "entity",
      files: ["backend/app/models/user.py"],
    },
    {
      name: "middleware",
      path: "backend/app/middleware",
      symbolCount: 2,
      dependencies: [],
      dominantRole: "middleware",
      files: ["backend/app/middleware/auth.py"],
    },
    {
      name: "api",
      path: "backend/app/api",
      symbolCount: 5,
      dependencies: [],
      dominantRole: "controller",
      files: ["backend/app/api/routes.py"],
    },
  ],
};

test("deriveRoleImpacts marks entity and middleware components high-risk", () => {
  const impacts = deriveRoleImpacts(
    ["backend/app/models/user.py", "backend/app/middleware/auth.py", "backend/app/api/routes.py"],
    architecture
  );
  const byPath = new Map(impacts.map((i) => [i.path, i]));
  assert.equal(byPath.get("backend/app/models/user.py")?.highRisk, true);
  assert.equal(byPath.get("backend/app/models/user.py")?.role, "entity");
  assert.equal(byPath.get("backend/app/middleware/auth.py")?.highRisk, true);
  assert.equal(byPath.get("backend/app/middleware/auth.py")?.role, "middleware");
  assert.equal(byPath.get("backend/app/api/routes.py")?.highRisk, false);
  assert.equal(byPath.get("backend/app/api/routes.py")?.role, "controller");
});

test("deriveRoleImpacts resolves roles by longest-prefix component ownership", () => {
  const arch: ArchitectureOverview = {
    ...architecture,
    majorComponents: [
      { name: "app", path: "backend/app", symbolCount: 1, dependencies: [], dominantRole: "service", files: [] },
      { name: "models", path: "backend/app/models", symbolCount: 1, dependencies: [], dominantRole: "entity", files: [] },
    ],
  };
  const impacts = deriveRoleImpacts(["backend/app/models/user.py"], arch);
  assert.equal(impacts.length, 1);
  assert.equal(impacts[0].componentPath, "backend/app/models");
  assert.equal(impacts[0].highRisk, true);
});

test("deriveRoleImpacts produces no impact without indexed architecture", () => {
  assert.deepEqual(deriveRoleImpacts(["a.py"], null), []);
  assert.deepEqual(deriveRoleImpacts(["a.py"], undefined), []);
  assert.deepEqual(deriveRoleImpacts(["unindexed/file.py"], architecture), []);
});

test("deriveRoleImpacts falls back to symbolRoles when dominantRole is absent", () => {
  const arch: ArchitectureOverview = {
    ...architecture,
    majorComponents: [
      {
        name: "models",
        path: "src/models",
        symbolCount: 2,
        dependencies: [],
        dominantRole: null,
        symbolRoles: { entity: 2, utility: 1 },
        files: ["src/models/a.py"],
      },
    ],
  };
  const impacts = deriveRoleImpacts(["src/models/a.py"], arch);
  assert.equal(impacts[0].role, "entity");
  assert.equal(impacts[0].highRisk, true);
});

// ---------------- deriveUnindexedDependencies ----------------

function dep(partial: Partial<CodeDependencyItem> & { id: string }): CodeDependencyItem {
  return {
    sourceFileId: "f",
    sourcePath: "src/a.ts",
    targetPath: "lodash",
    kind: "external",
    ...partial,
  };
}

test("deriveUnindexedDependencies keeps only external packages on target files", () => {
  const deps = [
    dep({ id: "1", kind: "external", targetPath: "lodash", sourcePath: "src/a.ts" }),
    dep({ id: "2", kind: "internal", targetPath: "src/b.ts", sourcePath: "src/a.ts" }),
    dep({ id: "3", kind: "relative", targetPath: "./c", sourcePath: "src/a.ts" }),
    dep({ id: "4", kind: "external", targetPath: "react", sourcePath: "src/other.ts" }),
  ];
  const result = deriveUnindexedDependencies(deps, ["src/a.ts"]);
  assert.deepEqual(result, [{ packageName: "lodash", sourcePaths: ["src/a.ts"] }]);
});

test("deriveUnindexedDependencies normalizes package names", () => {
  const deps = [
    dep({ id: "1", targetPath: "@scope/pkg/subpath" }),
    dep({ id: "2", targetPath: "@scope/pkg" }),
    dep({ id: "3", targetPath: "pkg/subpath" }),
    dep({ id: "4", targetPath: "pkg" }),
    dep({ id: "5", targetPath: "@/local-alias" }),
    dep({ id: "6", targetPath: "./relative" }),
    dep({ id: "7", targetPath: "/absolute/path" }),
  ];
  const result = deriveUnindexedDependencies(deps, []);
  const names = result.map((r) => r.packageName);
  assert.ok(names.includes("@scope/pkg"));
  assert.ok(names.includes("pkg"));
  assert.ok(!names.includes("@/local-alias"));
  assert.ok(!names.some((n) => n.startsWith("./")));
  assert.ok(!names.some((n) => n.startsWith("/")));
  // scoped duplicate collapses into a single entry with merged sources
  assert.equal(names.filter((n) => n === "@scope/pkg").length, 1);
});

// ---------------- extractClaimGroundingReport ----------------

test("extractClaimGroundingReport returns null when no grounding report exists", () => {
  assert.equal(extractClaimGroundingReport(undefined), null);
  assert.equal(extractClaimGroundingReport([evidence({ id: "e1" })]), null);
});

test("extractClaimGroundingReport normalizes judges, counts, and claim reasons", () => {
  const reportEv = evidence({
    id: "ground-1",
    sourceId: "claim-grounding-report",
    sourceType: "doc",
    metadata: {
      mode: "semantic",
      provider: "cloudflare",
      model: "clef-flash",
      checked_count: 4,
      supported_count: 4,
      unsupported_count: 0,
      not_checked_count: 3,
      flagged_unsupported: [],
      latency_ms: 27467,
      prompt_tokens: 1746,
      completion_tokens: 1497,
      degradation_reason: "1 cited claim(s) not semantically verified",
      judges: [
        {
          stage: "system_one",
          provider: "cloudflare",
          model: "clef-flash",
          latency_ms: 165,
          prompt_tokens: 1087,
          completion_tokens: 0,
          submitted_count: 5,
          checked_count: 4,
          degraded_reason: "confidence_0.634_below_threshold_0.850",
        },
        {
          stage: "llm_fallback",
          provider: "openrouter",
          model: "fallback-judge",
          latency_ms: 27302,
          prompt_tokens: 659,
          completion_tokens: 1497,
          submitted_count: 1,
          checked_count: 0,
          degraded_reason: "LLM fallback confidence 0.62 below threshold 0.85",
        },
      ],
      claims: {
        "claim-1": { support_status: "supported", support_reason: "ok" },
        "claim-5": { support_status: "not_checked", support_reason: "low confidence" },
      },
    },
  });

  const report = extractClaimGroundingReport([reportEv]);
  assert.ok(report);
  assert.equal(report!.mode, "semantic");
  assert.equal(report!.provider, "cloudflare");
  assert.equal(report!.model, "clef-flash");
  assert.equal(report!.checkedCount, 4);
  assert.equal(report!.supportedCount, 4);
  assert.equal(report!.unsupportedCount, 0);
  assert.equal(report!.notCheckedCount, 3);
  assert.equal(report!.latencyMs, 27467);
  assert.equal(report!.promptTokens, 1746);
  assert.equal(report!.completionTokens, 1497);
  assert.equal(report!.judges.length, 2);
  assert.equal(report!.judges[0].submittedCount, 5);
  assert.equal(report!.judges[0].checkedCount, 4);
  assert.equal(report!.judges[1].stage, "llm_fallback");
  assert.equal(report!.judges[1].degradedReason, "LLM fallback confidence 0.62 below threshold 0.85");
  assert.equal(report!.claimReasons["claim-1"].supportStatus, "supported");
  assert.equal(report!.claimReasons["claim-5"].supportStatus, "not_checked");
  assert.equal(report!.claimReasons["claim-5"].supportReason, "low confidence");
});

test("formatGroundingReason turns internal reason codes into concise copy", () => {
  assert.equal(
    formatGroundingReason("confidence_0.634_below_threshold_0.850"),
    "low judge confidence (63% < 85%)"
  );
  assert.equal(
    formatGroundingReason("No cited evidence to verify."),
    ""
  );
  assert.equal(
    formatGroundingReason(
      "confidence_0.600_below_threshold_0.850; LLM fallback confidence 0.62 below threshold 0.85: cited evidence is ambiguous"
    ),
    "low judge confidence (60% < 85%) · fallback judge not confident enough (62% < 85%) — cited evidence is ambiguous"
  );
  assert.equal(formatGroundingReason("client_disabled"), "judge disabled");
  assert.equal(formatGroundingReason(null), "");
});

test("semantic support counts fact claims only and ignores inference/unknown", () => {
  const ev = [evidence({ id: "e1" })];
  const claims = [
    claim({ id: "f1", classification: "fact", evidenceIds: ["e1"], supportStatus: "supported" }),
    claim({ id: "f2", classification: "fact", evidenceIds: ["e1"], supportStatus: "supported" }),
    claim({ id: "f3", classification: "fact", evidenceIds: ["e1"], supportStatus: "supported" }),
    claim({ id: "f4", classification: "fact", evidenceIds: ["e1"], supportStatus: "supported" }),
    claim({
      id: "i1",
      classification: "inference",
      evidenceIds: ["e1"],
      supportStatus: "not_checked",
    }),
    claim({
      id: "u1",
      classification: "unknown",
      evidenceIds: ["e1"],
      supportStatus: "not_checked",
    }),
    claim({
      id: "u2",
      classification: "unknown",
      evidenceIds: ["e1"],
      supportStatus: "not_checked",
    }),
  ];
  const summary = summarizeClaimConfidence(claims, ev, { mode: "semantic" });

  assert.equal(summary.totalClaims, 7);
  assert.equal(summary.factClaims, 4);
  assert.equal(summary.semanticSupportedClaims, 4);
  assert.equal(summary.semanticUnsupportedClaims, 0);
  assert.equal(summary.semanticNotCheckedClaims, 0);
  assert.equal(summary.semanticSupportCoverage, 1);
  assert.equal(summary.citationCoverage, 1);
  assert.equal(summary.groundedness, "HIGH");
});

test("inference-only claims do not pull down the fact support ratio", () => {
  const ev = [evidence({ id: "e1" })];
  const claims = [
    ...Array.from({ length: 4 }, (_, i) =>
      claim({
        id: `f${i}`,
        classification: "fact",
        evidenceIds: ["e1"],
        supportStatus: "supported",
      })
    ),
    claim({
      id: "i1",
      classification: "inference",
      evidenceIds: ["e1"],
      supportStatus: "not_checked",
    }),
    claim({ id: "u1", classification: "unknown", evidenceIds: [] }),
    claim({ id: "u2", classification: "unknown", evidenceIds: [] }),
  ];
  const summary = summarizeClaimConfidence(claims, ev, { mode: "semantic" });

  assert.equal(summary.factClaims, 4);
  assert.equal(summary.semanticSupportCoverage, 1);
  assert.equal(summary.citationCoverage, 5 / 7);
  // Groundedness is min(citation coverage, fact support) => 5/7 = PARTIAL.
  assert.equal(summary.groundedness, "PARTIAL");
});

// ---------------- summarizeClaimVerification / buildBriefSummary ----------------

test("brief header summary matches per-claim support badges", () => {
  const ev = [evidence({ id: "e1" }), evidence({ id: "e2" })];
  const claims = [
    claim({
      id: "s1",
      evidenceIds: ["e1"],
      supportStatus: "supported",
    }),
    claim({
      id: "u1",
      evidenceIds: ["e2"],
      supportStatus: "unsupported",
    }),
    claim({
      id: "i1",
      classification: "inference",
      evidenceIds: ["e1"],
      supportStatus: "not_checked",
    }),
    claim({
      id: "i2",
      classification: "inference",
      evidenceIds: [],
    }),
  ];
  const counts = summarizeClaimVerification(claims, ev);
  const supportedBadges = claims.filter(
    (c) => claimSupportStatus(c) === "supported"
  ).length;

  assert.deepEqual(counts, {
    totalClaims: 4,
    citedClaims: 3,
    supportedClaims: 1,
    unverifiedClaims: 3,
  });
  assert.equal(counts.supportedClaims, supportedBadges);
  assert.equal(
    counts.unverifiedClaims,
    claims.length - supportedBadges
  );
  assert.equal(
    buildBriefSummary("Refactor auth", counts, ev.length),
    "Investigation of 'Refactor auth' completed with 4 claims (3 cited, 1 supported, 3 unverified) across 2 evidence items."
  );
});

test("brief header reports all claims unverified when no semantic support exists", () => {
  const ev = Array.from({ length: 5 }, (_, i) => evidence({ id: `e${i + 1}` }));
  const claims = [
    ...Array.from({ length: 7 }, (_, i) =>
      claim({ id: `c${i + 1}`, evidenceIds: [`e${(i % 5) + 1}`] })
    ),
    ...Array.from({ length: 5 }, (_, i) =>
      claim({
        id: `n${i + 1}`,
        classification: "inference",
        evidenceIds: [],
      })
    ),
  ];
  const counts = summarizeClaimVerification(claims, ev);
  const summary = buildBriefSummary("Move to openai based llms", counts, ev.length);

  assert.equal(counts.citedClaims, 7);
  assert.equal(counts.supportedClaims, 0);
  assert.equal(counts.unverifiedClaims, 12);
  assert.equal(
    summary,
    "Investigation of 'Move to openai based llms' completed with 12 claims (7 cited, 12 unverified) across 5 evidence items."
  );
  assert.equal(summary.includes("verified claims"), false);
});
