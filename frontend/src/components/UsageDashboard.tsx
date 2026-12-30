"use client";

import { useEffect, useState } from "react";
import { Activity, Coins, Gauge, Sparkles } from "lucide-react";
import type { UsageSummary } from "@codeatlas/contracts";
import { fetchUsageSummary } from "@/lib/api";

function money(value: number): string {
  return `$${value.toFixed(value < 0.01 && value > 0 ? 4 : 2)}`;
}

function compact(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(value);
}

export function UsageDashboard() {
  const [summary, setSummary] = useState<UsageSummary | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchUsageSummary().then((result) => {
      if (!cancelled) {
        setSummary(result);
        setLoaded(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!loaded || !summary) return null;

  const monthLabel = new Date(summary.periodStart).toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
  });

  return (
    <div className="space-y-2.5 border border-rule bg-panel p-3 text-left">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Gauge className="h-3.5 w-3.5 text-verd" />
          <span className="text-xs font-semibold text-ink">LLM usage</span>
          <span className="text-2xs text-ink-dim">
            {monthLabel} · {summary.investigationCount} investigation
            {summary.investigationCount === 1 ? "" : "s"}
          </span>
        </div>
        <span className="inline-flex items-center gap-1 border border-rule bg-well px-1.5 py-0.5 text-3xs text-ink-dim">
          <Sparkles className="h-3 w-3 text-ochre" />
          {summary.modelCalls} model call{summary.modelCalls === 1 ? "" : "s"}
        </span>
      </div>

      <div className="divide-y divide-rule-soft border-t border-rule">
        <div className="py-2">
          <div className="flex items-center justify-between text-2xs text-ink-dim">
            <span className="inline-flex items-center gap-1">
              <Activity className="h-3 w-3" /> Tokens
            </span>
            <span className="font-mono tabular-nums">
              {compact(summary.totalTokens)} / {compact(summary.monthlyTokenBudget)}
            </span>
          </div>
          <div
            className="mt-1.5 h-1 w-full overflow-hidden bg-rule-soft"
            role="progressbar"
            aria-label="Monthly token budget used"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.max(0, Math.min(100, Math.round(summary.tokenBudgetUsedPercent)))}
          >
            <div
              className="h-full bg-ochre"
              style={{ width: `${Math.min(summary.tokenBudgetUsedPercent, 100)}%` }}
            />
          </div>
          <p className="mt-1 font-mono text-2xs tabular-nums text-ink-dim">
            {summary.tokenBudgetUsedPercent.toFixed(1)}% of monthly token budget
          </p>
        </div>

        <div className="py-2">
          <div className="flex items-center justify-between text-2xs text-ink-dim">
            <span className="inline-flex items-center gap-1">
              <Coins className="h-3 w-3" /> Estimated cost
            </span>
            <span className="font-mono tabular-nums">
              {money(summary.costUsd)} / {money(summary.monthlyCostBudgetUsd)}
            </span>
          </div>
          <div
            className="mt-1.5 h-1 w-full overflow-hidden bg-rule-soft"
            role="progressbar"
            aria-label="Monthly cost budget used"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.max(0, Math.min(100, Math.round(summary.costBudgetUsedPercent)))}
          >
            <div
              className="h-full bg-verd"
              style={{ width: `${Math.min(summary.costBudgetUsedPercent, 100)}%` }}
            />
          </div>
          <p className="mt-1 font-mono text-2xs tabular-nums text-ink-dim">
            {summary.costBudgetUsedPercent.toFixed(1)}% of monthly cost budget
          </p>
        </div>
      </div>

      {summary.byModel.length > 0 && (
        <div className="space-y-1 border-t border-rule pt-2">
          {summary.byModel.slice(0, 3).map((model) => (
            <div
              key={`${model.provider}:${model.model}`}
              className="flex items-center justify-between gap-2 text-3xs"
            >
              <span className="truncate font-mono text-ink-dim">{model.model}</span>
              <span className="whitespace-nowrap font-mono tabular-nums text-ink-faint">
                {compact(model.totalTokens)} tokens · {money(model.costUsd)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
