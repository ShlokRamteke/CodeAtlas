"use client";

import React, { useMemo, useState } from "react";
import type { CommitItem } from "@codeatlas/contracts";
import { cn, Label } from "./ui/primitives";

/* ------------------------------------------------------------- build bands */

type Band = {
  key: string;
  label: string;
  commits: CommitItem[];
  count: number;
  defectCount: number;
  churn: number;
  authors: string[];
  start: number;
  end: number;
};

type ComponentRef = { name: string; path: string };

function safeTime(value: string): number {
  const t = Date.parse(value);
  return Number.isNaN(t) ? 0 : t;
}

function quarterOf(d: Date) {
  return Math.floor(d.getMonth() / 3) + 1;
}

function buildBands(commits: CommitItem[]): Band[] {
  const valid = commits
    .filter((c) => safeTime(c.committedAt) > 0)
    .sort((a, b) => safeTime(a.committedAt) - safeTime(b.committedAt));
  if (valid.length === 0) return [];

  const byQuarter = new Map<string, CommitItem[]>();
  for (const c of valid) {
    const d = new Date(safeTime(c.committedAt));
    const key = `${d.getFullYear()}-Q${quarterOf(d)}`;
    const bucket = byQuarter.get(key);
    if (bucket) bucket.push(c);
    else byQuarter.set(key, [c]);
  }

  let entries = Array.from(byQuarter.entries());
  if (entries.length > 12) {
    const byYear = new Map<string, CommitItem[]>();
    for (const c of valid) {
      const y = String(new Date(safeTime(c.committedAt)).getFullYear());
      const bucket = byYear.get(y);
      if (bucket) bucket.push(c);
      else byYear.set(y, [c]);
    }
    entries = Array.from(byYear.entries());
  }

  return entries.map(([key, list]) => {
    const times = list.map((c) => safeTime(c.committedAt)).sort((a, b) => a - b);
    const authors = Array.from(
      new Set(list.map((c) => c.authorName).filter(Boolean))
    );
    const churn = list.reduce(
      (sum, c) => sum + (c.insertions ?? 0) + (c.deletions ?? 0),
      0
    );
    return {
      key,
      label: key,
      commits: list,
      count: list.length,
      defectCount: list.filter((c) => c.isDefectFix).length,
      churn,
      authors,
      start: times[0],
      end: times[times.length - 1],
    };
  });
}

/* ------------------------------------------------------------------ helpers */

function fmtDate(ts: number) {
  if (!ts) return "—";
  return new Date(ts).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function fmtNum(n: number) {
  return n.toLocaleString("en-US");
}

/* -------------------------------------------------------------- component */

export function CoreColumn({
  commits,
  components = [],
  onOpenHistory,
  maxHeight = 320,
}: {
  commits: CommitItem[];
  components?: ComponentRef[];
  onOpenHistory?: () => void;
  maxHeight?: number;
}) {
  const bands = useMemo(() => buildBands(commits), [commits]);
  const horizons = useMemo(() => {
    const map = new Map<string, string[]>();
    if (!components.length || !bands.length) return map;
    const asc = [...commits]
      .filter((c) => safeTime(c.committedAt) > 0)
      .sort((a, b) => safeTime(a.committedAt) - safeTime(b.committedAt));
    for (const comp of components.slice(0, 10)) {
      const first = asc.find((c) =>
        (c.fileChanges || []).some(
          (fc) =>
            fc.filePath === comp.path ||
            fc.filePath?.startsWith(`${comp.path}/`)
        )
      );
      if (!first) continue;
      const t = safeTime(first.committedAt);
      const band = bands.find((b) => t >= b.start && t <= b.end);
      if (!band) continue;
      const list = map.get(band.key) ?? [];
      list.push(comp.name);
      map.set(band.key, list);
    }
    return map;
  }, [bands, commits, components]);

  const [selected, setSelected] = useState<string | null>(null);

  const total = bands.reduce((n, b) => n + b.count, 0);
  const maxCount = Math.max(1, ...bands.map((b) => b.count));
  const maxChurn = Math.max(1, ...bands.map((b) => b.churn));
  const totalDefect = bands.reduce((n, b) => n + b.defectCount, 0);
  const active = bands.find((b) => b.key === selected) ?? null;
  const activeHorizons = active ? horizons.get(active.key) ?? [] : [];
  const trackHeight = Math.min(Math.max(maxHeight, 180), 240);
  const routeY = Math.round(trackHeight * 0.52);
  const labelEvery = Math.ceil(bands.length / 8);
  const single = bands.length === 1;

  if (bands.length === 0) {
    return (
      <div className="border border-rule border-t-2 border-t-ink bg-panel">
        <div className="flex items-center justify-between border-b border-rule px-4 py-2.5">
          <h3 className="text-xs font-semibold tracking-wide text-ink">
            Route profile
          </h3>
          <Label>no samples</Label>
        </div>
        <div className="flex h-44 items-center justify-center border-b border-rule-soft bg-well">
          <p className="max-w-sm px-6 text-center text-xs leading-relaxed text-ink-faint">
            No commit history is indexed yet. Once the repository is charted, its
            quarters appear here as waypoints on the route.
          </p>
        </div>
        <div className="px-4 py-2 text-2xs text-ink-faint">
          Time runs left to right. Select a waypoint to read its evidence.
        </div>
      </div>
    );
  }

  return (
    <div
      id="core-column"
      className="border border-rule border-t-2 border-t-ink bg-panel"
    >
      {/* header */}
      <div className="flex flex-wrap items-end justify-between gap-x-5 gap-y-2 border-b border-rule px-4 py-3">
        <div className="flex items-baseline gap-3">
          <h3 className="text-sm font-semibold tracking-tight text-ink">
            Route profile
          </h3>
          <span className="font-mono text-2xs tabular-nums text-ink-faint">
            {bands[0].key} → {bands[bands.length - 1].key}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <div className="flex items-center gap-1.5">
            <span
              aria-hidden
              className="h-2.5 w-5 border border-ochre/40"
              style={{ background: "hsl(var(--ochre) / 0.22)" }}
            />
            <Label>route volume</Label>
          </div>
          <div className="flex items-center gap-1.5">
            <span
              aria-hidden
              className="chart-hatch h-2.5 w-5 border border-iron/40"
            />
            <Label>restricted airspace</Label>
          </div>
          <span className="font-mono text-2xs tabular-nums text-ink-faint">
            {fmtNum(total)} commits · {fmtNum(totalDefect)} fixes
          </span>
        </div>
      </div>

      {/* route profile */}
      <div className="overflow-x-auto">
        <div className={cn("px-4 pb-2 pt-4", bands.length > 4 ? "min-w-[720px]" : "min-w-0")}>
          <div className="grid grid-cols-[62px_minmax(0,1fr)] gap-0">
            <div className="flex flex-col justify-between border-r border-rule-soft py-1 pr-2">
              <span className="log-label text-3xs">volume</span>
              <span className="font-mono text-2xs text-ink-dim">
                {bands.length} wp
              </span>
              <span className="log-label text-3xs">risk</span>
            </div>

            <div
              className="relative"
              style={{ height: trackHeight }}
              role="group"
              aria-label="Commit history as a route profile"
            >
              {/* route line */}
              <div
                aria-hidden
                className="absolute inset-x-0 h-[2px] bg-ink/70"
                style={{ top: routeY }}
              />
              <div
                aria-hidden
                className="absolute inset-x-0 h-px bg-rule-soft"
                style={{ top: routeY + 5 }}
              />

              {bands.map((b, i) => {
                const before = bands
                  .slice(0, i)
                  .reduce((s, x) => s + x.count, 0);
                const left = single ? 34 : (before / total) * 100;
                const width = single ? 32 : Math.max((b.count / total) * 100, 1.2);
                const density = b.count / maxCount;
                const defectShare = b.count ? b.defectCount / b.count : 0;
                const isActive = b.key === selected;
                const isPeakChurn = b.churn === maxChurn && b.churn > 0;
                const bandHorizons = horizons.get(b.key) ?? [];
                return (
                  <button
                    key={b.key}
                    type="button"
                    onMouseEnter={() => setSelected(b.key)}
                    onFocus={() => setSelected(b.key)}
                    onClick={() => setSelected(b.key)}
                    aria-label={`${b.key} waypoint: ${b.count} commits, ${
                      b.defectCount
                    } defect repairs${
                      bandHorizons.length
                        ? `, first appearance of ${bandHorizons.join(", ")}`
                        : ""
                    }`}
                    aria-pressed={isActive}
                    title={`${b.key} · ${b.count} commits · ${
                      (defectShare * 100) | 0
                    }% repairs`}
                    className={cn(
                      "group absolute bottom-0 top-0 -mx-px px-px text-left outline-offset-2 transition-colors",
                      isActive ? "bg-ochre/10" : "hover:bg-ochre/[0.06]"
                    )}
                    style={{ left: `${left}%`, width: `${width}%` }}
                  >
                    {/* volume above the route */}
                    <span
                      aria-hidden
                      className="absolute inset-x-1 border border-ochre/35"
                      style={{
                        bottom: trackHeight - routeY + 3,
                        height: 10 + density * 46,
                        background: `hsl(var(--ochre) / ${
                          0.1 + density * 0.2
                        })`,
                      }}
                    />
                    {/* peak churn marker */}
                    {isPeakChurn && (
                      <span
                        aria-hidden
                        className="absolute bottom-1/2 left-1/2 -translate-x-1/2 border-b-[6px] border-l-[4px] border-r-[4px] border-b-silt border-l-transparent border-r-transparent"
                        style={{ marginBottom: 58 }}
                        title="Peak churn"
                      />
                    )}
                    {/* horizon marker: first appearance of a component */}
                    {bandHorizons.length > 0 && (
                      <span
                        aria-hidden
                        className="absolute left-1/2 -translate-x-1/2 rotate-45 border border-ochre bg-panel"
                        style={{
                          top: routeY - 14,
                          width: 8,
                          height: 8,
                        }}
                      />
                    )}
                    {/* station ring */}
                    <span
                      aria-hidden
                      className={cn(
                        "absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border bg-panel",
                        isActive ? "border-ochre" : "border-ink"
                      )}
                      style={{ width: 13, height: 13 }}
                    >
                      <span
                        className={cn(
                          "block rounded-full",
                          b.defectCount ? "bg-iron" : "bg-verd"
                        )}
                        style={{ width: 4, height: 4 }}
                      />
                    </span>
                    {/* restricted airspace below the route */}
                    <span
                      aria-hidden
                      className={cn(
                        "absolute inset-x-1 border-t",
                        b.defectCount
                          ? "chart-hatch border-iron/60"
                          : "border-rule-soft"
                      )}
                      style={{
                        top: routeY + 7,
                        height: b.defectCount
                          ? 6 + defectShare * 34
                          : 3,
                      }}
                    />
                    {/* waypoint label */}
                    {i % labelEvery === 0 && (
                      <span
                        className={cn(
                          "absolute left-1/2 -translate-x-1/2 whitespace-nowrap font-mono text-3xs tabular-nums",
                          isActive ? "text-ochre" : "text-ink-faint"
                        )}
                        style={{ bottom: 0 }}
                      >
                        {b.key}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-1 flex justify-between border-t border-rule-soft pt-1.5 pl-[62px]">
            <span className="log-label text-3xs">oldest waypoint</span>
            <span className="log-label text-3xs">newest waypoint →</span>
          </div>
        </div>
      </div>

      {/* caption */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-rule px-4 py-1.5">
        <Label>time runs left to right · band width = commit volume</Label>
        <div className="flex items-center gap-4">
          <span className="font-mono text-2xs text-ink-faint sm:hidden">
            scroll →
          </span>
          <span className="font-mono text-2xs text-ink-faint">
            ring = quarter
          </span>
          <span className="hidden font-mono text-2xs text-silt sm:inline">
            ▲ peak churn
          </span>
        </div>
      </div>

      {/* selected waypoint */}
      <div className="border-t border-rule bg-well/60 px-4 py-3">
        {active ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                <span className="font-mono text-xs font-semibold tabular-nums text-ochre">
                  {active.key}
                </span>
                <span className="text-2xs text-ink-faint">
                  {fmtDate(active.start)} — {fmtDate(active.end)}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3 font-mono text-2xs tabular-nums text-ink-dim">
                <span>{active.count} commits</span>
                <span>{fmtNum(active.churn)} lines</span>
                <span className={active.defectCount ? "text-iron" : ""}>
                  {active.defectCount} repairs
                </span>
                <span>{active.authors.length} authors</span>
              </div>
            </div>
            {activeHorizons.length > 0 && (
              <p className="font-mono text-2xs text-ochre">
                First sighting · {activeHorizons.join(", ")}
              </p>
            )}
            <ul className="divide-y divide-rule-soft">
              {[...active.commits]
                .sort(
                  (a, b) => safeTime(b.committedAt) - safeTime(a.committedAt)
                )
                .slice(0, 3)
                .map((c) => (
                  <li
                    key={c.id || c.commitHash}
                    className="flex items-baseline gap-2.5 py-1.5 text-xs"
                  >
                    <span className="shrink-0 font-mono text-2xs text-ink-faint">
                      {c.commitHash.slice(0, 7)}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-ink-dim">
                      {c.message.split("\n")[0]}
                    </span>
                    {c.isDefectFix && (
                      <span className="shrink-0 font-mono text-3xs uppercase tracking-wide text-iron">
                        fix
                      </span>
                    )}
                    <span className="hidden shrink-0 font-mono text-2xs text-ink-faint sm:inline">
                      {c.authorName}
                    </span>
                  </li>
                ))}
            </ul>
            {onOpenHistory && (
              <button
                type="button"
                onClick={onOpenHistory}
                className="text-2xs font-medium text-ochre underline decoration-ochre/40 underline-offset-2 hover:decoration-ochre"
              >
                Open this waypoint in Git History
              </button>
            )}
          </div>
        ) : (
          <p className="text-2xs text-ink-faint">
            Hover or focus a station to read its sample. Waypoints are quarters
            unless the history runs longer than three years, in which case they
            are years. A diamond marks a component&rsquo;s first appearance in
            the commit record.
          </p>
        )}
      </div>
    </div>
  );
}
