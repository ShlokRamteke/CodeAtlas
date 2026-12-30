"use client";

import React, { useEffect, useRef, useState } from "react";
import type {
  ArchitectureOverview,
  CommitItem,
  Repository,
  RepositoryOverviewResponse,
} from "@codeatlas/contracts";
import { fetchRepositoryCommits, fetchRepositoryOverview } from "@/lib/api";
import {
  Activity,
  AlertCircle,
  ArrowRight,
  Boxes,
  FileCode,
  Flame,
  History,
  Layers,
  RefreshCw,
  Target,
  Users,
} from "lucide-react";
import { CoreColumn } from "./CoreColumn";
import {
  Badge,
  Button,
  EmptyState,
  Label,
  Lamp,
  Meter,
  Panel,
  PanelHeader,
  Stat,
  cn,
  toneForState,
} from "./ui/primitives";

interface RepositoryOverviewViewerProps {
  repository: Repository;
  architecture?: ArchitectureOverview | null;
  onNavigateTab: (tab: string, targetFile?: string) => void;
}

const dimensionTone = (score: number) =>
  score >= 75 ? "verd" : score >= 50 ? "warn" : "iron";

export function RepositoryOverviewViewer({
  repository,
  architecture,
  onNavigateTab,
}: RepositoryOverviewViewerProps) {
  const [data, setData] = useState<RepositoryOverviewResponse | null>(null);
  const [commits, setCommits] = useState<CommitItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestSeq = useRef(0);

  async function loadOverview() {
    const seq = ++requestSeq.current;
    setLoading(true);
    setError(null);
    try {
      const [res, commitRows] = await Promise.all([
        fetchRepositoryOverview(repository.id),
        fetchRepositoryCommits(repository.id),
      ]);
      if (seq !== requestSeq.current) return;
      if (res) {
        setData(res);
      } else {
        setError("Failed to load repository overview.");
      }
      setCommits(Array.isArray(commitRows) ? commitRows : []);
    } catch (err: any) {
      if (seq !== requestSeq.current) return;
      setError(err?.message || "Error fetching repository overview.");
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }

  useEffect(() => {
    loadOverview();
  }, [repository.id]);

  if (loading) {
    return (
      <Panel className="p-10">
        <div className="mx-auto flex max-w-md flex-col items-start gap-3">
          <Lamp tone="ochre" pulse label="Charting repository" />
          <p className="text-sm text-ink-dim">
            Computing repository health and reading the core sample.
          </p>
          <div className="h-px w-full animate-trace bg-ochre/50" />
          <p className="text-2xs text-ink-faint">
            Synthesizing test reachability, bus factor, defect pressure, and
            architectural coupling.
          </p>
        </div>
      </Panel>
    );
  }

  if (error || !data) {
    return (
      <Panel className="p-8">
        <EmptyState
          title="The chart could not be read"
          body={error || "No overview data is available for this repository."}
          action={
            <Button variant="quiet" onClick={loadOverview}>
              <RefreshCw className="h-3.5 w-3.5" />
              Try again
            </Button>
          }
        />
      </Panel>
    );
  }

  const { health } = data;
  const compositeScore = Math.round(health.composite_score ?? 0);
  const statusTone = toneForState(health.status);
  const metrics = Object.entries(health.metrics);

  const vitalStats = [
    { label: "Source files", value: data.file_count, unit: "files" },
    { label: "AST symbols", value: data.symbol_count, unit: "symbols" },
    { label: "Dependencies", value: data.dependency_count, unit: "edges" },
    { label: "Commits", value: data.commit_count, unit: "commits" },
    {
      label: "Engineering record",
      value: `${data.adr_count}/${data.constraint_count}`,
      unit: "ADR/constraint",
    },
  ];

  return (
    <div className="space-y-5">
      {/* ---------------------------------------------------- identity + action */}
      <div className="flex flex-col gap-5 xl:flex-row xl:items-start xl:justify-between">
        <div className="min-w-0 max-w-2xl space-y-2.5">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="min-w-0 break-words text-2xl font-semibold tracking-tight text-ink">
              {data.full_name}
            </h2>
            <Badge tone={statusTone}>
              {health.status === "healthy"
                ? "Healthy"
                : health.status === "stable"
                  ? "Stable"
                  : "Attention needed"}
            </Badge>
          </div>
          <p className="text-sm leading-relaxed text-ink-dim">{health.summary}</p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button
            id="primary-investigate"
            variant="primary"
            onClick={() => onNavigateTab("investigation")}
          >
            <Target className="h-3.5 w-3.5" />
            Investigate a change
            <ArrowRight className="h-3 w-3" />
          </Button>
          <Button variant="quiet" onClick={() => onNavigateTab("timeline")}>
            <History className="h-3.5 w-3.5" />
            Evolution timeline
          </Button>
          <Button variant="ghost" onClick={() => onNavigateTab("c4_export")}>
            <Layers className="h-3.5 w-3.5" />
            C4 architecture
          </Button>
        </div>
      </div>

      {/* -------------------------------------------------------- vitals ledger */}
      <div className="flex flex-col gap-5">
        <Panel className="order-2 lg:order-1">
          <div className="grid grid-cols-2 divide-x divide-y divide-rule-soft sm:grid-cols-3 xl:grid-cols-5 xl:divide-y-0">
            {vitalStats.map((s) => (
              <Stat
                key={s.label}
                label={s.label}
                value={
                  typeof s.value === "number"
                    ? s.value.toLocaleString()
                    : s.value
                }
                unit={s.unit}
              />
            ))}
          </div>
        </Panel>

        {/* -------------------------------------------------------- core column */}
        <div className="order-1 lg:order-2">
          <CoreColumn
            commits={commits}
            components={(architecture?.majorComponents ?? []).map((c) => ({
              name: c.name,
              path: c.path,
            }))}
            onOpenHistory={() => onNavigateTab("git_history")}
          />
        </div>
      </div>

      {/* ------------------------------------------------- hotspots and health */}
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Panel className="min-w-0">
          <PanelHeader
            title={
              <span className="flex items-center gap-2">
                <Flame className="h-3.5 w-3.5 text-iron" />
                Defect &amp; churn hotspots
              </span>
            }
            count={`${data.hotspots.length} files`}
            hint="Top frequently modified and bug-fixed files"
          />
          {data.hotspots.length === 0 ? (
            <div className="px-4 py-10 text-center">
              <EmptyState
                title="No defect hotspots identified"
                body="Churn is evenly distributed across the indexed files."
                className="border-0 py-0"
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full table-fixed text-left text-xs">
                <thead>
                  <tr className="border-b border-rule text-ink-faint">
                    <th className="w-[52%] px-3 py-2 text-3xs font-semibold uppercase tracking-label">
                      File path
                    </th>
                    <th className="w-[12%] px-3 py-2 text-3xs font-semibold uppercase tracking-label">
                      Changes
                    </th>
                    <th className="hidden w-[12%] px-3 py-2 text-3xs font-semibold uppercase tracking-label sm:table-cell">
                      Repairs
                    </th>
                    <th className="w-[16%] px-3 py-2 text-3xs font-semibold uppercase tracking-label">
                      Risk
                    </th>
                    <th className="hidden w-[8%] px-3 py-2 text-right text-3xs font-semibold uppercase tracking-label sm:table-cell">
                      <span className="sr-only">Action</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-rule-soft font-mono">
                  {data.hotspots.map((h) => {
                    const tone =
                      h.risk_level === "high"
                        ? "iron"
                        : h.risk_level === "medium"
                          ? "warn"
                          : "neutral";
                    return (
                      <tr
                        key={h.file_path}
                        className="group transition-colors hover:bg-panel-2/70"
                      >
                        <td className="px-3 py-2.5">
                          <div className="flex min-w-0 items-center gap-2">
                            <FileCode className="h-3.5 w-3.5 shrink-0 text-ink-faint" />
                            <button
                              type="button"
                              onClick={() =>
                                onNavigateTab("investigation", h.file_path)
                              }
                              className="min-w-0 truncate text-left text-ink underline-offset-2 hover:underline"
                              title={`${h.file_path} — investigate a proposed change`}
                            >
                              {h.file_path}
                            </button>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 tabular-nums text-ink-dim">
                          {h.change_count}
                        </td>
                        <td className="hidden px-3 py-2.5 tabular-nums sm:table-cell">
                          {h.defect_count > 0 ? (
                            <span className="text-iron">{h.defect_count}</span>
                          ) : (
                            <span className="text-ink-faint">0</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          <Badge tone={tone}>
                            {h.risk_level === "high"
                              ? "High churn"
                              : h.risk_level === "medium"
                                ? "Moderate"
                                : "Low"}
                          </Badge>
                        </td>
                        <td className="hidden px-3 py-2.5 text-right sm:table-cell">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              onNavigateTab("investigation", h.file_path)
                            }
                            title={`Investigate a change in ${h.file_path}`}
                            aria-label={`Investigate a change in ${h.file_path}`}
                            className="px-1.5"
                          >
                            <Target className="h-3.5 w-3.5" />
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <Panel className="min-w-0">
          <PanelHeader
            title={
              <span className="flex items-center gap-2">
                <Activity className="h-3.5 w-3.5 text-silt" />
                Health dimensions
              </span>
            }
            count={`${metrics.length} deterministic indicators`}
            action={
              <span className="flex items-baseline gap-1 font-mono tabular-nums">
                <span
                  className={cn(
                    "text-lg font-semibold leading-none",
                    compositeScore >= 75
                      ? "text-verd"
                      : compositeScore >= 50
                        ? "text-warn"
                        : "text-iron"
                  )}
                >
                  {compositeScore}
                </span>
                <span className="text-2xs text-ink-faint">/100</span>
              </span>
            }
          />
          <ul className="divide-y divide-rule-soft">
            {metrics.map(([key, metric]) => {
              const score = Math.round(metric.score);
              return (
                <li key={key} className="px-4 py-2.5">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-xs font-medium text-ink">
                      {metric.name}
                    </span>
                    <span
                      className={cn(
                        "font-mono text-2xs tabular-nums",
                        score >= 75
                          ? "text-verd"
                          : score >= 50
                            ? "text-warn"
                            : "text-iron"
                      )}
                    >
                      {score}%
                    </span>
                  </div>
                  <Meter
                    value={score}
                    tone={dimensionTone(score)}
                    className="mt-1.5"
                    label={`${metric.name} score`}
                  />
                  <p className="mt-1.5 text-2xs leading-relaxed text-ink-dim">
                    {metric.summary}
                  </p>
                  <p className="mt-1 flex flex-wrap gap-x-2 font-mono text-2xs tabular-nums text-ink-dim">
                    {metric.category === "testing" && metric.details && (
                      <>
                        <span>{metric.details.covered_source_files} tested</span>
                        <span>{metric.details.untested_source_files} untested</span>
                      </>
                    )}
                    {metric.category === "ownership" && metric.details && (
                      <>
                        <span>bus factor {metric.details.bus_factor}</span>
                        <span>{metric.details.contributor_count} authors</span>
                      </>
                    )}
                    {metric.category === "stability" && metric.details && (
                      <>
                        <span>{metric.details.defect_commits} defect fixes</span>
                        <span>
                          {Math.round((metric.details.defect_ratio || 0) * 100)}%
                          churn
                        </span>
                      </>
                    )}
                    {metric.category === "architecture" && metric.details && (
                      <span>{metric.details.coupling_density} deps/file</span>
                    )}
                    {metric.category === "governance" && metric.details && (
                      <>
                        <span>{metric.details.adr_count} ADRs</span>
                        <span>{metric.details.constraint_count} constraints</span>
                      </>
                    )}
                    {metric.category === "concurrency" && metric.details && (
                      <span>{metric.details.open_pr_count} open PRs</span>
                    )}
                  </p>
                </li>
              );
            })}
          </ul>
        </Panel>
      </div>

      {/* -------------------------------------------- authors and composition */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Panel>
          <PanelHeader
            title={
              <span className="flex items-center gap-2">
                <Users className="h-3.5 w-3.5 text-ochre" />
                Key maintainers &amp; authorship blame
              </span>
            }
            count={`${data.top_contributors.length} top authors`}
          />
          {data.top_contributors.length === 0 ? (
            <p className="px-4 py-6 text-xs text-ink-faint">
              No contributor records indexed yet.
            </p>
          ) : (
            <ul className="divide-y divide-rule-soft">
              {data.top_contributors.map((c) => (
                <li
                  key={c.name}
                  className="flex items-center justify-between gap-4 px-4 py-2.5"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-xs font-medium text-ink">
                        {c.name}
                      </span>
                      <Badge tone="neutral">{c.role}</Badge>
                    </div>
                    {c.email && (
                      <p className="truncate font-mono text-3xs text-ink-dim">
                        {c.email}
                      </p>
                    )}
                  </div>
                  <div className="shrink-0 text-right">
                    <span className="font-mono text-xs font-semibold tabular-nums text-ink">
                      {c.ownership_percentage}%
                    </span>
                    <p className="font-mono text-2xs tabular-nums text-ink-dim">
                      {c.commit_count} commits
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel>
          <PanelHeader
            title={
              <span className="flex items-center gap-2">
                <Boxes className="h-3.5 w-3.5 text-silt" />
                Architectural symbol composition
              </span>
            }
            count={`${Object.keys(data.dominant_roles).length} roles`}
          />
          {Object.keys(data.dominant_roles).length === 0 ? (
            <p className="px-4 py-6 text-xs text-ink-faint">
              No symbols classified into architectural roles yet.
            </p>
          ) : (
            <ul className="divide-y divide-rule-soft">
              {Object.entries(data.dominant_roles)
                .sort((a, b) => b[1] - a[1])
                .map(([role, count]) => {
                  const max = Math.max(
                    ...Object.values(data.dominant_roles)
                  );
                  return (
                    <li
                      key={role}
                      className="grid grid-cols-[minmax(0,1fr)_90px_48px] items-center gap-3 px-4 py-2"
                    >
                      <span className="truncate text-xs capitalize text-ink-dim">
                        {role}
                      </span>
                      <Meter value={(count / max) * 100} tone="silt" label={`${role} symbols`} />
                      <span className="text-right font-mono text-2xs tabular-nums text-ink">
                        {count}
                      </span>
                    </li>
                  );
                })}
            </ul>
          )}
          <div className="flex items-center justify-between border-t border-rule px-4 py-2.5 text-xs">
            <Label>
              Containers / modules ·{" "}
              <span className="font-mono tabular-nums text-ink-dim">
                {data.container_count}
              </span>
            </Label>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onNavigateTab("components")}
            >
              Explore components
              <ArrowRight className="h-3 w-3" />
            </Button>
          </div>
        </Panel>
      </div>
    </div>
  );
}
