import { test } from "node:test";
import assert from "node:assert/strict";
import type {
  ArchitectureOverview,
  CodeDependencyItem,
  EvidenceItem,
  InvestigationClaim,
} from "@codeatlas/contracts";
import {
  deriveClaimEvidenceGaps,
  deriveRoleImpacts,
  deriveUnindexedDependencies,
  summarizeClaimConfidence,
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
  assert.equal(summary.modelConfidence, 0);
  assert.equal(summary.citationCoverage, 0);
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
  assert.equal(summary.unsupportedClaims, 1);
  assert.ok(Math.abs(summary.citationCoverage - 2 / 3) < 1e-9);
  assert.equal(summary.groundedness, "LOW");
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
  assert.equal(summary.groundedness, "HIGH");
});

test("groundedness tiers map citation coverage thresholds", () => {
  const ev = [evidence({ id: "e1" })];
  const cited = (n: number, total: number) =>
    Array.from({ length: total }, (_, i) =>
      claim({ id: `c${i}`, evidenceIds: i < n ? ["e1"] : [] })
    );
  assert.equal(summarizeClaimConfidence(cited(9, 10), ev).groundedness, "HIGH");
  assert.equal(summarizeClaimConfidence(cited(7, 10), ev).groundedness, "MODERATE");
  assert.equal(summarizeClaimConfidence(cited(5, 10), ev).groundedness, "LOW");
  assert.equal(summarizeClaimConfidence(cited(0, 4), ev).groundedness, "UNVERIFIED");
});

test("citation resolution supports legacy logical evidence IDs", () => {
  const claims = [claim({ id: "x", evidenceIds: ["ev-code-1"] })];
  const summary = summarizeClaimConfidence(claims, [evidence({ id: "uuid-123" })]);
  assert.equal(summary.citedClaims, 1);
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
