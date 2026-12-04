import type { EvidenceItem, InvestigationClaim, Repository } from "@codeatlas/contracts";

type Metadata = Record<string, unknown>;

function stringValue(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function metaValue(meta: Metadata, keys: string[]): string | null {
  for (const key of keys) {
    const value = stringValue(meta[key]);
    if (value) return value;
  }
  return null;
}

function gitHubBase(repository: Repository): string | null {
  if (!repository.owner || !repository.name) return null;
  return `https://github.com/${repository.owner}/${repository.name}`;
}

function encodePath(path: string): string {
  return path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

/** GitHub blob deep link with an optional single-line or line-range anchor. */
export function githubFileUrl(
  repository: Repository,
  path?: string | null,
  start?: number | null,
  end?: number | null
): string | null {
  const base = gitHubBase(repository);
  if (!base || !path) return null;
  const branch = encodeURIComponent(repository.defaultBranch || "main");
  const anchor =
    start && start > 0
      ? `#L${start}${end && end > start ? `-L${end}` : ""}`
      : "";
  return `${base}/blob/${branch}/${encodePath(path)}${anchor}`;
}

export function githubCommitUrl(repository: Repository, sha?: string | null): string | null {
  const base = gitHubBase(repository);
  if (!base || !sha || !/^[0-9a-f]{7,40}$/i.test(sha)) return null;
  return `${base}/commit/${sha}`;
}

export function githubPullRequestUrl(repository: Repository, number?: string | null): string | null {
  const base = gitHubBase(repository);
  if (!base || !number || !/^\d+$/.test(number)) return null;
  return `${base}/pull/${number}`;
}

export function githubIssueUrl(repository: Repository, number?: string | null): string | null {
  const base = gitHubBase(repository);
  if (!base || !number || !/^\d+$/.test(number)) return null;
  return `${base}/issues/${number}`;
}

export type EvidenceLinkKind = "code" | "commit" | "pull_request" | "issue" | "doc";

export interface EvidenceLink {
  kind: EvidenceLinkKind;
  label: string;
  url: string | null;
}

/** Resolve the most useful GitHub target for a single evidence record. */
export function evidenceLink(repository: Repository, evidence: EvidenceItem): EvidenceLink {
  const meta = (evidence.metadata || {}) as Metadata;

  if (evidence.sourceType === "pull_request") {
    const number = metaValue(meta, ["pr_number", "prNumber", "number", "pull_number"]) ??
      evidence.sourceId;
    return {
      kind: "pull_request",
      label: `PR #${number || evidence.sourceId}`,
      url: githubPullRequestUrl(repository, number),
    };
  }

  if (evidence.sourceType === "issue") {
    const number = metaValue(meta, ["issue_number", "issueNumber", "number"]) ?? evidence.sourceId;
    return {
      kind: "issue",
      label: `Issue #${number || evidence.sourceId}`,
      url: githubIssueUrl(repository, number),
    };
  }

  if (evidence.sourceType === "commit") {
    const sha = metaValue(meta, ["commit_hash", "commitHash", "hash", "sha"]) ?? evidence.sourceId;
    return {
      kind: "commit",
      label: sha ? `Commit ${sha.slice(0, 7)}` : "Commit",
      url: githubCommitUrl(repository, sha),
    };
  }

  const docPath =
    metaValue(meta, ["source_doc_path", "sourceDocPath", "doc_path", "path"]) ?? evidence.path;
  if (evidence.sourceType === "doc" && docPath) {
    return {
      kind: "doc",
      label: docPath,
      url: githubFileUrl(repository, docPath, evidence.lineStart, evidence.lineEnd),
    };
  }

  return {
    kind: "code",
    label: evidence.path || evidence.title,
    url: githubFileUrl(repository, evidence.path, evidence.lineStart, evidence.lineEnd),
  };
}

export interface ProvenanceHop {
  id: string;
  kind: "claim" | "evidence" | "commit" | "pull_request" | "issue" | "doc";
  label: string;
  url: string | null;
}

/**
 * Resolve a claim's cited evidence IDs to persisted evidence records. Supports the
 * legacy logical-ID format (`ev-code-3`) written before PH6-06.
 */
export function resolveClaimEvidence(
  claim: InvestigationClaim,
  evidence: EvidenceItem[]
): EvidenceItem[] {
  const evidenceById = new Map(evidence.map((item) => [item.id, item]));
  return (claim.evidenceIds || [])
    .map((id) => {
      const direct = evidenceById.get(id);
      if (direct) return direct;
      // Legacy investigations persisted logical IDs (ev-code-3) instead of UUIDs.
      const ordinal = /^ev-[\w-]*?(\d+)$/.exec(id);
      return ordinal ? evidence[Number(ordinal[1]) - 1] : undefined;
    })
    .filter((item): item is EvidenceItem => Boolean(item));
}

/**
 * Build a compact claim -> evidence -> commit -> PR -> issue -> ADR trace using only
 * identifiers actually present in the cited evidence. Missing hops are omitted rather
 * than fabricated.
 */
export function claimProvenance(
  repository: Repository,
  claim: InvestigationClaim,
  evidence: EvidenceItem[]
): ProvenanceHop[] {
  const cited = resolveClaimEvidence(claim, evidence);

  const hops: ProvenanceHop[] = [
    { id: "claim", kind: "claim", label: "Claim", url: null },
  ];
  const seen = new Set<string>();

  function addHop(hop: ProvenanceHop) {
    const key = `${hop.kind}:${hop.label}`;
    if (!seen.has(key)) {
      seen.add(key);
      hops.push(hop);
    }
  }

  for (const ev of cited.slice(0, 3)) {
    const link = evidenceLink(repository, ev);
    addHop({ id: `ev:${ev.id}`, kind: "evidence", label: link.label, url: link.url });
  }

  for (const ev of cited) {
    const meta = (ev.metadata || {}) as Metadata;
    const sha = metaValue(meta, ["commit_hash", "commitHash", "hash", "sha"]);
    const commitUrl = githubCommitUrl(repository, sha);
    if (commitUrl && sha) {
      addHop({ id: `commit:${sha}`, kind: "commit", label: `Commit ${sha.slice(0, 7)}`, url: commitUrl });
    }

    const prNumber = metaValue(meta, ["pr_number", "prNumber", "pull_number", "origin_pr_number"]);
    const prUrl = githubPullRequestUrl(repository, prNumber);
    if (prUrl && prNumber) {
      addHop({ id: `pr:${prNumber}`, kind: "pull_request", label: `PR #${prNumber}`, url: prUrl });
    }

    const issueNumber = metaValue(meta, ["issue_number", "issueNumber"]);
    const issueUrl = githubIssueUrl(repository, issueNumber);
    if (issueUrl && issueNumber) {
      addHop({ id: `issue:${issueNumber}`, kind: "issue", label: `Issue #${issueNumber}`, url: issueUrl });
    }

    const docPath = metaValue(meta, ["source_doc_path", "sourceDocPath", "doc_path"]);
    const adrLine = metaValue(meta, ["line_start", "lineStart"]);
    const adrUrl = githubFileUrl(repository, docPath, adrLine ? Number(adrLine) : null);
    if (adrUrl && docPath) {
      addHop({ id: `doc:${docPath}`, kind: "doc", label: `ADR ${docPath.split("/").pop()}`, url: adrUrl });
    }
  }

  return hops.slice(0, 8);
}
