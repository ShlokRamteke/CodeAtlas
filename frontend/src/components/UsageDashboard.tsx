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
    <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-3 text-left">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="p-1.5 rounded-lg bg-slate-800 border border-slate-700 text-emerald-300">
            <Gauge className="w-4 h-4" />
          </div>
          <div>
            <p className="text-sm font-semibold text-white">LLM Usage</p>
            <p className="text-[11px] text-slate-400">
              {monthLabel} &bull; {summary.investigationCount} investigation
              {summary.investigationCount === 1 ? "" : "s"}
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-950 px-2 py-0.5 text-[10px] text-slate-400">
          <Sparkles className="w-3 h-3 text-indigo-300" />
          {summary.modelCalls} model call{summary.modelCalls === 1 ? "" : "s"}
        </span>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1">
              <Activity className="w-3 h-3" /> Tokens
            </span>
            <span className="font-mono text-slate-300">
              {compact(summary.totalTokens)} / {compact(summary.monthlyTokenBudget)}
            </span>
          </div>
          <div
            className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800"
            role="progressbar"
            aria-label="Monthly token budget used"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(summary.tokenBudgetUsedPercent)}
          >
            <div
              className="h-full rounded-full bg-indigo-400"
              style={{ width: `${Math.min(summary.tokenBudgetUsedPercent, 100)}%` }}
            />
          </div>
          <p className="mt-1 text-[10px] text-slate-500">
            {summary.tokenBudgetUsedPercent.toFixed(1)}% of monthly token budget
          </p>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1">
              <Coins className="w-3 h-3" /> Estimated cost
            </span>
            <span className="font-mono text-slate-300">
              {money(summary.costUsd)} / {money(summary.monthlyCostBudgetUsd)}
            </span>
          </div>
          <div
            className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800"
            role="progressbar"
            aria-label="Monthly cost budget used"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(summary.costBudgetUsedPercent)}
          >
            <div
              className="h-full rounded-full bg-emerald-400"
              style={{ width: `${Math.min(summary.costBudgetUsedPercent, 100)}%` }}
            />
          </div>
          <p className="mt-1 text-[10px] text-slate-500">
            {summary.costBudgetUsedPercent.toFixed(1)}% of monthly cost budget
          </p>
        </div>
      </div>

      {summary.byModel.length > 0 && (
        <div className="space-y-1 border-t border-slate-800 pt-2">
          {summary.byModel.slice(0, 3).map((model) => (
            <div
              key={`${model.provider}:${model.model}`}
              className="flex items-center justify-between gap-2 text-[10px]"
            >
              <span className="truncate font-mono text-slate-400">{model.model}</span>
              <span className="whitespace-nowrap text-slate-500">
                {compact(model.totalTokens)} tokens &bull; {money(model.costUsd)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
