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
  const display = useMemo(() => [...bands].reverse(), [bands]);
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

  const total = display.reduce((n, b) => n + b.count, 0);
  const maxCount = Math.max(1, ...display.map((b) => b.count));
  const maxChurn = Math.max(1, ...display.map((b) => b.churn));
  const totalDefect = display.reduce((n, b) => n + b.defectCount, 0);
  const active = bands.find((b) => b.key === selected) ?? null;
  const activeHorizons = active ? horizons.get(active.key) ?? [] : [];

  if (bands.length === 0) {
    return (
      <div className="border border-rule bg-panel">
        <div className="flex items-center justify-between border-b border-rule px-4 py-2.5">
          <h3 className="text-xs font-semibold tracking-wide text-ink">
            Core Column
          </h3>
          <Label>no samples</Label>
        </div>
        <div className="flex h-44 items-center justify-center border-b border-rule-soft bg-well">
          <p className="max-w-sm px-6 text-center text-xs leading-relaxed text-ink-faint">
            No commit history is indexed yet. Once the repository is sampled, its
            quarters appear here as strata.
          </p>
        </div>
        <div className="px-4 py-2 text-2xs text-ink-faint">
          Depth is time. Hover a band to read its sample; select one to see the
          evidence in that layer.
        </div>
      </div>
    );
  }

  return (
    <div id="core-column" className="border border-rule bg-panel">
      {/* header */}
      <div className="flex flex-wrap items-end justify-between gap-x-5 gap-y-2 border-b border-rule px-4 py-3">
        <div className="flex items-baseline gap-3">
          <h3 className="text-sm font-semibold tracking-tight text-ink">
            Core Column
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
            <Label>changes</Label>
          </div>
          <div className="flex items-center gap-1.5">
            <span
              aria-hidden
              className="h-2.5 w-5 border border-iron/40"
              style={{
                background:
                  "repeating-linear-gradient(45deg, hsl(var(--iron) / 0.9) 0 1px, transparent 1px 3px)",
              }}
            />
            <Label>defect repairs</Label>
          </div>
          <span className="font-mono text-2xs tabular-nums text-ink-faint">
            {fmtNum(total)} commits · {fmtNum(totalDefect)} fixes
          </span>
        </div>
      </div>

      {/* column grid */}
      <div className="grid grid-cols-[76px_minmax(0,1fr)] sm:grid-cols-[96px_minmax(0,1fr)_14px_132px]">
        <div className="col-span-3 hidden border-b border-rule-soft bg-well/40 px-2 py-1 sm:col-span-4 sm:block">
          <div className="grid grid-cols-[96px_minmax(0,1fr)_14px_132px]">
            <span className="log-label text-3xs">era</span>
            <span className="log-label text-3xs">
              commit volume · defect share
            </span>
            <span aria-hidden />
            <span className="flex justify-between pr-3">
              <span className="log-label text-3xs">lines · n</span>
              <span className="log-label text-3xs">horizon</span>
            </span>
          </div>
        </div>

        {/* left: era labels */}
        <div
          className="relative border-r border-rule-soft"
          style={{ height: maxHeight }}
          aria-hidden
        >
          {display.map((b, i) => {
            const top =
              display.slice(0, i).reduce((s, x) => s + x.count, 0) / total;
            const height = b.count / total;
            return (
              <div
                key={b.key}
                className="absolute inset-x-0 flex items-center justify-end pr-2"
                style={{ top: `${top * 100}%`, height: `${height * 100}%` }}
              >
                <span className="font-mono text-2xs tabular-nums text-ink-faint">
                  {b.key}
                </span>
              </div>
            );
          })}
        </div>

        {/* middle: strata */}
        <div style={{ height: maxHeight }} className="relative">
          {display.map((b, i) => {
            const isActive = b.key === selected;
            const height = Math.max((b.count / total) * 100, 100 / 40);
            const defectShare = b.count ? b.defectCount / b.count : 0;
            const density = b.count / maxCount;
            const isPeakChurn = b.churn === maxChurn && b.churn > 0;
            const bandHorizons = horizons.get(b.key) ?? [];
            return (
              <button
                key={b.key}
                type="button"
                onMouseEnter={() => setSelected(b.key)}
                onFocus={() => setSelected(b.key)}
                onClick={() => setSelected(b.key)}
                aria-label={`${b.key}: ${b.count} commits, ${
                  b.defectCount
                } defect repairs${
                  bandHorizons.length
                    ? `, first appearance of ${bandHorizons.join(", ")}`
                    : ""
                }`}
                aria-pressed={isActive}
                title={`${b.key} · ${b.count} commits · ${defectShare * 100 | 0}% repairs`}
                className={cn(
                  "group relative block w-full overflow-hidden border-t text-left transition-[filter] duration-200",
                  i === 0 ? "border-t-0" : "border-rule-soft",
                  isActive ? "brightness-125" : "hover:brightness-110"
                )}
                style={{
                  height: `${height}%`,
                  background: `linear-gradient(90deg, hsl(var(--ochre) / ${
                    0.08 + density * 0.16
                  }) 0%, hsl(var(--ochre) / ${0.05 + density * 0.09}) 100%)`,
                }}
              >
                {/* defect share: iron field at the right */}
                <span
                  aria-hidden
                  className="absolute inset-y-0 right-0"
                  style={{
                    width: `${Math.max(
                      defectShare * 100,
                      defectShare > 0 ? 2 : 0
                    )}%`,
                    background: "hsl(var(--iron) / 0.16)",
                    borderLeft:
                      defectShare > 0
                        ? "1px solid hsl(var(--iron) / 0.55)"
                        : undefined,
                  }}
                />
                {/* peak churn mark */}
                {isPeakChurn && (
                  <span
                    aria-hidden
                    className="absolute inset-y-2 left-2 w-px bg-silt/70"
                  />
                )}
                {isActive && (
                  <span
                    aria-hidden
                    className="absolute inset-0 border border-ochre/70"
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* depth tape */}
        <div
          className="relative hidden border-l border-rule-soft sm:block"
          style={{ height: maxHeight }}
          aria-hidden
          title="Depth scale"
        >
          <div
            className="absolute inset-0"
            style={{
              backgroundImage:
                "repeating-linear-gradient(to bottom, hsl(var(--ink-faint) / 0.75) 0 1px, transparent 1px 32px), repeating-linear-gradient(to bottom, hsl(var(--ink-faint) / 0.3) 0 1px, transparent 1px 8px)",
              backgroundSize: "12px 100%, 6px 100%",
              backgroundRepeat: "repeat-y, repeat-y",
              backgroundPosition: "left top, left top",
            }}
          />
        </div>

        {/* right: measurements and horizons */}
        <div
          className="relative hidden border-l border-rule-soft sm:block"
          style={{ height: maxHeight }}
          aria-hidden
        >
          {display.map((b, i) => {
            const top =
              display.slice(0, i).reduce((s, x) => s + x.count, 0) / total;
            const height = b.count / total;
            const bandHorizons = horizons.get(b.key) ?? [];
            return (
              <div
                key={b.key}
                className="absolute inset-x-0 flex flex-col justify-center gap-0.5 px-2"
                style={{ top: `${top * 100}%`, height: `${height * 100}%` }}
              >
                <span
                  className={cn(
                    "truncate font-mono text-3xs tabular-nums",
                    bandHorizons.length ? "text-ochre" : "text-ink-dim"
                  )}
                >
                  {bandHorizons.length
                    ? `+ ${bandHorizons[0]}${
                        bandHorizons.length > 1
                          ? ` +${bandHorizons.length - 1}`
                          : ""
                      }`
                    : `${fmtNum(b.churn)} ln · ${b.count} c`}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* caption */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-rule px-4 py-1.5">
        <Label>youngest at top · oldest at base</Label>
        <div className="flex items-center gap-4">
          <span className="font-mono text-2xs text-ink-faint">depth = time</span>
          <span className="hidden font-mono text-2xs text-silt sm:inline">
            ┃ peak churn, marked at the left edge
          </span>
        </div>
      </div>

      {/* selected sample */}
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
                Horizon · first appearance of {activeHorizons.join(", ")}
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
                Open this layer in Git History
              </button>
            )}
          </div>
        ) : (
          <p className="text-2xs text-ink-faint">
            Hover or focus a band to read its sample. Strata are quarters unless
            the history runs longer than three years, in which case they are
            years. A horizon marks a component&rsquo;s first appearance in the
            commit record.
          </p>
        )}
      </div>
    </div>
  );
}
