"use client";

import React, { useEffect, useState, useMemo } from "react";
import {
  GitCommit,
  GitPullRequest,
  CircleDot,
  History,
  Sparkles,
  Zap,
  RefreshCw,
  Bug,
  Landmark,
  Wrench,
  Search,
  Filter,
  Calendar,
  User,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  FolderTree,
  FileCode,
  ShieldCheck,
  Tag,
  ArrowRight,
  TrendingUp,
  Clock,
  Layers,
  Check,
  Copy,
  ArrowDownUp,
  SlidersHorizontal,
} from "lucide-react";
import type {
  Repository,
  ArchitectureOverview,
  ComponentMilestoneEvent,
  ComponentTimelineResponse,
} from "@codeatlas/contracts";
import { fetchComponentTimeline, fetchRepositoryTimeline } from "@/lib/api";

export interface HistoricalTimelineViewerProps {
  repository: Repository;
  architecture?: ArchitectureOverview | null;
  initialComponentPath?: string;
  onSelectComponent?: (path: string) => void;
  onNavigateToPR?: (prNumber: number) => void;
  onNavigateToIssue?: (issueNumber: number) => void;
  onInvestigateFiles?: (files: string[], rationale?: string) => void;
  /** Hide the duplicated section heading when the parent already names the view. */
  compact?: boolean;
}

const EVENT_TYPE_CONFIG: Record<
  ComponentMilestoneEvent["eventType"],
  {
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badgeBg: string;
    badgeText: string;
    border: string;
    dotColor: string;
    barColor: string;
  }
> = {
  introduction: {
    label: "Introduction",
    icon: Sparkles,
    badgeBg: "bg-verd/10",
    badgeText: "text-verd",
    border: "border-verd/30",
    dotColor: "bg-verd ring-verd/20",
    barColor: "bg-verd",
  },
  feature_addition: {
    label: "Feature Addition",
    icon: Zap,
    badgeBg: "bg-silt/10",
    badgeText: "text-silt",
    border: "border-silt/30",
    dotColor: "bg-silt ring-silt/20",
    barColor: "bg-silt",
  },
  refactor: {
    label: "Refactor",
    icon: RefreshCw,
    badgeBg: "bg-silt/10",
    badgeText: "text-silt",
    border: "border-silt/30",
    dotColor: "bg-silt ring-silt/20",
    barColor: "bg-silt",
  },
  bug_fix: {
    label: "Bug Fix",
    icon: Bug,
    badgeBg: "bg-iron/10",
    badgeText: "text-iron",
    border: "border-iron/30",
    dotColor: "bg-iron ring-iron/20",
    barColor: "bg-iron",
  },
  architectural_decision: {
    label: "Architecture ADR",
    icon: Landmark,
    badgeBg: "bg-warn/10",
    badgeText: "text-warn",
    border: "border-warn/30",
    dotColor: "bg-warn ring-warn/20",
    barColor: "bg-warn",
  },
  maintenance: {
    label: "Maintenance",
    icon: Wrench,
    badgeBg: "bg-rule-soft/10",
    badgeText: "text-ink-dim",
    border: "border-rule/30",
    dotColor: "bg-rule-soft ring-rule/20",
    barColor: "bg-rule-soft",
  },
};

export function HistoricalTimelineViewer({
  repository,
  architecture,
  initialComponentPath,
  onSelectComponent,
  onNavigateToPR,
  onNavigateToIssue,
  onInvestigateFiles,
  compact = false,
}: HistoricalTimelineViewerProps) {
  // Available major components
  const availableComponents = useMemo(() => {
    if (!architecture || !architecture.majorComponents || architecture.majorComponents.length === 0) {
      return ["src", "app", "lib", "backend", "frontend"];
    }
    return architecture.majorComponents.map((c) => c.path);
  }, [architecture]);

  // Scope: 'all' = Repository-wide; or specific component path
  const [selectedPath, setSelectedPath] = useState<string>(
    initialComponentPath && initialComponentPath !== "all" ? initialComponentPath : "all"
  );
  const [customPathInput, setCustomPathInput] = useState<string>("");
  const [timelineData, setTimelineData] = useState<ComponentTimelineResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Filters & display state
  const [selectedEventType, setSelectedEventType] = useState<string>("all");
  const [defectFixesOnly, setDefectFixesOnly] = useState<boolean>(false);
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  const [sortOrder, setSortOrder] = useState<"desc" | "asc">("desc");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [expandedEvents, setExpandedEvents] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (initialComponentPath !== undefined && initialComponentPath !== selectedPath) {
      setSelectedPath(initialComponentPath);
    }
  }, [initialComponentPath]);

  // Load timeline data whenever selectedPath changes
  useEffect(() => {
    let isMounted = true;
    setLoading(true);
    setError(null);

    const isAll = !selectedPath || selectedPath === "all" || selectedPath === "*";
    const requestPromise = isAll
      ? fetchRepositoryTimeline(repository.id)
      : fetchComponentTimeline(repository.id, selectedPath);

    requestPromise
      .then((res) => {
        if (!isMounted) return;
        if (res) {
          setTimelineData(res);
        } else {
          setError(
            isAll
              ? "No evolution events found for this repository."
              : `No evolution events found for component '${selectedPath}'.`
          );
        }
      })
      .catch((err) => {
        if (!isMounted) return;
        setError(err.message || "Failed to load evolution timeline.");
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [repository.id, selectedPath]);

  const toggleExpand = (id: string) => {
    setExpandedEvents((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleCustomPathSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (customPathInput.trim()) {
      const clean = customPathInput.trim();
      setSelectedPath(clean);
      if (onSelectComponent) onSelectComponent(clean);
      setCustomPathInput("");
    }
  };

  // Filtered and sorted milestones
  const filteredMilestones = useMemo(() => {
    if (!timelineData) return [];
    let list = timelineData.milestones.filter((m) => {
      if (selectedEventType !== "all" && m.eventType !== selectedEventType) {
        return false;
      }
      if (defectFixesOnly && !m.isDefectFix && m.eventType !== "bug_fix") {
        return false;
      }
      if (selectedMonth && m.timestamp && !m.timestamp.startsWith(selectedMonth)) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchTitle = m.title.toLowerCase().includes(q);
        const matchSummary = m.summary.toLowerCase().includes(q);
        const matchAuthor = (m.author || "").toLowerCase().includes(q);
        const matchCommit = (m.commitHash || "").toLowerCase().includes(q);
        const matchCitations = (m.citations || []).some((c) => c.toLowerCase().includes(q));
        const matchFiles = (m.touchedFiles || []).some((f) => f.toLowerCase().includes(q));
        return matchTitle || matchSummary || matchAuthor || matchCommit || matchCitations || matchFiles;
      }
      return true;
    });

    list.sort((a, b) => {
      const ta = new Date(a.timestamp).getTime();
      const tb = new Date(b.timestamp).getTime();
      return sortOrder === "desc" ? tb - ta : ta - tb;
    });

    return list;
  }, [timelineData, selectedEventType, defectFixesOnly, selectedMonth, searchQuery, sortOrder]);

  const stats = timelineData?.stats;
  const isRepoWide = selectedPath === "all" || !selectedPath;

  return (
    <div className="space-y-6">
      {/* SaaS Header & Scope Control Bar */}
      <div
        className={
          compact
            ? "flex flex-wrap items-center justify-end gap-2"
            : "flex flex-wrap items-center justify-between gap-4 border-b border-rule pb-4"
        }
      >
        {!compact && (
          <div>
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-ochre" />
              <h4 className="text-sm font-semibold tracking-tight text-ink">
                Historical timeline &amp; evolution view
              </h4>
            </div>
            <p className="mt-1 max-w-[70ch] text-xs text-ink-dim">
              Chronological system evolution across introductions, feature additions, refactors, bug fixes, and architectural ADRs with grounded citations.
            </p>
          </div>
        )}

        {/* Scope Selector: Repository-Wide vs Component-Scoped */}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="flex items-stretch border border-rule bg-panel text-xs">
            <button
              onClick={() => {
                setSelectedPath("all");
                if (onSelectComponent) onSelectComponent("all");
              }}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 font-medium transition-colors ${
                isRepoWide
                  ? "bg-ochre text-ground"
                  : "text-ink-dim hover:bg-panel-2 hover:text-ink"
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              All repository
            </button>
            <button
              onClick={() => {
                const target = availableComponents[0] || "src";
                setSelectedPath(target);
                if (onSelectComponent) onSelectComponent(target);
              }}
              className={`flex items-center gap-1.5 border-l border-rule px-2.5 py-1.5 font-medium transition-colors ${
                !isRepoWide
                  ? "bg-ochre text-ground"
                  : "text-ink-dim hover:bg-panel-2 hover:text-ink"
              }`}
            >
              <FolderTree className="w-3.5 h-3.5" />
              By Component
            </button>
          </div>

          {!isRepoWide && (
            <div className="flex items-center gap-2">
              <select
                value={selectedPath}
                onChange={(e) => {
                  setSelectedPath(e.target.value);
                  if (onSelectComponent) onSelectComponent(e.target.value);
                }}
                className="bg-panel border border-rule text-xs text-ink rounded-lg px-3 py-1.5 focus:outline-none focus:border-ochre font-mono"
              >
                {availableComponents.map((comp) => (
                  <option key={comp} value={comp}>
                    {comp}
                  </option>
                ))}
              </select>

              {/* Custom Path Input */}
              <form onSubmit={handleCustomPathSubmit} className="flex items-center gap-1">
                <input
                  type="text"
                  placeholder="Or enter path..."
                  value={customPathInput}
                  onChange={(e) => setCustomPathInput(e.target.value)}
                  className="bg-ground border border-rule text-xs text-ink placeholder-rule rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-ochre w-32 font-mono"
                />
                <button
                  type="submit"
                  className="px-2.5 py-1.5 bg-panel-2 hover:bg-rule text-ink-dim text-xs rounded-lg transition"
                >
                  Go
                </button>
              </form>
            </div>
          )}
        </div>
      </div>

      {/* Executive Evolution & Velocity Metrics Bar */}
      {timelineData && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {/* Total Milestones */}
          <div className="p-3.5 rounded-xl bg-panel/50 border border-rule/80 flex flex-col justify-between">
            <div className="flex items-center justify-between text-ink-dim">
              <span className="text-[11px] font-medium uppercase tracking-wider">Milestones</span>
              <History className="w-4 h-4 text-ochre" />
            </div>
            <div className="mt-2 flex items-baseline gap-1.5">
              <span className="text-xl font-bold text-ink font-mono">{timelineData.totalEvents}</span>
              <span className="text-[10px] text-ink-dim">total events</span>
            </div>
            <div className="mt-1 text-[11px] text-ochre font-mono">
              {timelineData.componentPath === "all" ? "Whole Codebase" : timelineData.componentPath}
            </div>
          </div>

          {/* Commits & ADRs */}
          <div className="p-3.5 rounded-xl bg-panel/50 border border-rule/80 flex flex-col justify-between">
            <div className="flex items-center justify-between text-ink-dim">
              <span className="text-[11px] font-medium uppercase tracking-wider">Commits &amp; ADRs</span>
              <GitCommit className="w-4 h-4 text-warn" />
            </div>
            <div className="mt-2 flex items-baseline gap-1.5">
              <span className="text-xl font-bold text-warn font-mono">
                {stats?.totalCommits ?? timelineData.milestones.filter((m) => m.commitHash).length}
              </span>
              <span className="text-[10px] text-ink-dim">
                + {stats?.adrsCount ?? timelineData.milestones.filter((m) => m.eventType === "architectural_decision").length} ADRs
              </span>
            </div>
            <div className="mt-1 text-[11px] text-ink-dim font-mono">100% Provenance</div>
          </div>

          {/* Net Code Churn */}
          <div className="p-3.5 rounded-xl bg-panel/50 border border-rule/80 flex flex-col justify-between">
            <div className="flex items-center justify-between text-ink-dim">
              <span className="text-[11px] font-medium uppercase tracking-wider">Net Churn</span>
              <TrendingUp className="w-4 h-4 text-verd" />
            </div>
            <div className="mt-2 flex items-baseline gap-1.5">
              <span className="text-xl font-bold text-verd font-mono">
                +{stats?.totalInsertions ?? 0}
              </span>
              <span className="text-xs text-iron font-mono">
                -{stats?.totalDeletions ?? 0}
              </span>
            </div>
            <div className="mt-1 text-[11px] text-ink-dim font-mono">
              Δ {stats?.netChurn !== undefined ? (stats.netChurn >= 0 ? `+${stats.netChurn}` : stats.netChurn) : 0} lines
            </div>
          </div>

          {/* Defect Fixes & Repairs */}
          <div className="p-3.5 rounded-xl bg-panel/50 border border-rule/80 flex flex-col justify-between">
            <div className="flex items-center justify-between text-ink-dim">
              <span className="text-[11px] font-medium uppercase tracking-wider">Defect Repairs</span>
              <Bug className="w-4 h-4 text-iron" />
            </div>
            <div className="mt-2 flex items-baseline gap-1.5">
              <span className="text-xl font-bold text-iron font-mono">
                {stats?.defectFixesCount ?? 0}
              </span>
              <span className="text-[10px] text-ink-dim">
                ({timelineData.totalEvents > 0 ? Math.round(((stats?.defectFixesCount ?? 0) / timelineData.totalEvents) * 100) : 0}%)
              </span>
            </div>
            <div className="mt-1 text-[11px] text-ink-dim font-mono">
              Bug fix frequency
            </div>
          </div>

          {/* Active Authors */}
          <div className="p-3.5 rounded-xl bg-panel/50 border border-rule/80 flex flex-col justify-between">
            <div className="flex items-center justify-between text-ink-dim">
              <span className="text-[11px] font-medium uppercase tracking-wider">Authors</span>
              <User className="w-4 h-4 text-silt" />
            </div>
            <div className="mt-2 flex items-baseline gap-1.5">
              <span className="text-xl font-bold text-silt font-mono">
                {timelineData.topAuthors.length}
              </span>
              <span className="text-[10px] text-ink-dim">contributors</span>
            </div>
            <div className="mt-1 text-[11px] text-ink-dim truncate">
              {timelineData.topAuthors[0]?.name || "Unknown"}
            </div>
          </div>

          {/* Timespan */}
          <div className="p-3.5 rounded-xl bg-panel/50 border border-rule/80 flex flex-col justify-between">
            <div className="flex items-center justify-between text-ink-dim">
              <span className="text-[11px] font-medium uppercase tracking-wider">Timespan</span>
              <Clock className="w-4 h-4 text-silt" />
            </div>
            <div className="mt-2 flex flex-col">
              <span className="text-xs font-semibold text-ink font-mono">
                {stats?.dateRange.start ? stats.dateRange.start.slice(0, 10) : "Initial"}
              </span>
              <span className="text-[10px] text-ink-faint font-mono">
                to {stats?.dateRange.end ? stats.dateRange.end.slice(0, 10) : "Latest"}
              </span>
            </div>
            <div className="mt-1 text-[11px] text-silt font-mono">Verified Timeline</div>
          </div>
        </div>
      )}

      {/* Monthly Activity Cadence / Velocity Ribbon */}
      {stats?.velocity && stats.velocity.length > 0 && (
        <div className="p-4 rounded-xl bg-ground/60 border border-rule space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-ochre" />
              <span className="text-xs font-semibold text-ink">Monthly Activity Cadence &amp; Velocity</span>
              <span className="text-[10px] text-ink-faint font-mono">
                (Click month bar to filter milestones)
              </span>
            </div>
            {selectedMonth && (
              <button
                onClick={() => setSelectedMonth(null)}
                className="text-[11px] text-ochre hover:text-ochre font-medium transition"
              >
                Clear Month Filter ({selectedMonth}) &times;
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-12 gap-2 pt-1">
            {stats.velocity.map((v) => {
              const isSelected = selectedMonth === v.month;
              const maxVal = Math.max(...stats.velocity.map((x) => x.totalEvents), 1);
              const heightPct = Math.max(Math.round((v.totalEvents / maxVal) * 100), 20);

              return (
                <div
                  key={v.month}
                  onClick={() => setSelectedMonth(isSelected ? null : v.month)}
                  className={`p-2 rounded-lg cursor-pointer transition flex flex-col justify-between border ${
                    isSelected
                      ? "bg-ochre/40 border-ochre/80 shadow-lift ring-1 ring-ochre/30"
                      : "bg-panel/60 border-rule hover:border-rule hover:bg-panel"
                  }`}
                  title={`${v.month}: ${v.totalEvents} events (${v.features} feat, ${v.bugFixes} fix, ${v.refactors} refactor, ${v.adrs} adr)`}
                >
                  <div className="flex items-center justify-between text-[10px] font-mono text-ink-dim">
                    <span className="font-semibold text-ink-dim">{v.month.slice(2)}</span>
                    <span className="text-ochre font-bold">{v.totalEvents}</span>
                  </div>

                  {/* Micro Visual Stack Bar */}
                  <div className="h-10 flex items-end my-1 bg-ground/60 rounded p-0.5 overflow-hidden">
                    <div
                      style={{ height: `${heightPct}%` }}
                      className="w-full rounded-sm flex flex-col-reverse overflow-hidden"
                    >
                      {v.features > 0 && (
                        <div
                          style={{ height: `${(v.features / v.totalEvents) * 100}%` }}
                          className="bg-silt w-full"
                        />
                      )}
                      {v.bugFixes > 0 && (
                        <div
                          style={{ height: `${(v.bugFixes / v.totalEvents) * 100}%` }}
                          className="bg-iron w-full"
                        />
                      )}
                      {v.refactors > 0 && (
                        <div
                          style={{ height: `${(v.refactors / v.totalEvents) * 100}%` }}
                          className="bg-silt w-full"
                        />
                      )}
                      {v.adrs > 0 && (
                        <div
                          style={{ height: `${(v.adrs / v.totalEvents) * 100}%` }}
                          className="bg-warn w-full"
                        />
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[9px] font-mono text-ink-faint">
                    <span className="text-verd">+{v.insertions}</span>
                    <span className="text-iron">-{v.deletions}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Filter, Defect-Fix Toggle, Sort, and Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-ground/80 border border-rule rounded-xl">
        {/* Category Filter Chips */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-xs text-ink-dim flex items-center gap-1 font-medium mr-1">
            <Filter className="w-3.5 h-3.5 text-ink-faint" />
            Category:
          </span>
          <button
            onClick={() => setSelectedEventType("all")}
            className={`px-2.5 py-1 rounded-md text-xs font-medium transition ${
              selectedEventType === "all"
                ? "bg-panel-2 text-ink border border-rule shadow-lift"
                : "text-ink-dim hover:text-ink"
            }`}
          >
            All ({timelineData?.milestones.length || 0})
          </button>
          {(Object.keys(EVENT_TYPE_CONFIG) as Array<ComponentMilestoneEvent["eventType"]>).map((type) => {
            const cfg = EVENT_TYPE_CONFIG[type];
            const count = timelineData?.milestones.filter((m) => m.eventType === type).length || 0;
            if (count === 0) return null;
            const Icon = cfg.icon;
            return (
              <button
                key={type}
                onClick={() => setSelectedEventType(type)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition flex items-center gap-1.5 ${
                  selectedEventType === type
                    ? `${cfg.badgeBg} ${cfg.badgeText} border ${cfg.border} shadow-lift font-semibold`
                    : "text-ink-dim hover:text-ink"
                }`}
              >
                <Icon className="w-3 h-3" />
                {cfg.label} ({count})
              </button>
            );
          })}
        </div>

        {/* Right side controls: Defect Toggle, Sort, and Search */}
        <div className="flex items-center gap-2 flex-wrap">
          {/* Defect Fixes Only Toggle */}
          <button
            onClick={() => setDefectFixesOnly(!defectFixesOnly)}
            className={`px-2.5 py-1 rounded-md text-xs font-medium transition flex items-center gap-1.5 border ${
              defectFixesOnly
                ? "bg-iron/60 text-iron border-iron/40"
                : "text-ink-dim hover:text-ink border-rule"
            }`}
          >
            <Bug className="w-3 h-3 text-iron" />
            Defect Fixes Only
          </button>

          {/* Sort Order Toggle */}
          <button
            onClick={() => setSortOrder(sortOrder === "desc" ? "asc" : "desc")}
            className="px-2.5 py-1 rounded-md text-xs font-medium text-ink-dim hover:text-ink border border-rule flex items-center gap-1.5 transition"
            title={sortOrder === "desc" ? "Sorted Newest First" : "Sorted Oldest First"}
          >
            <ArrowDownUp className="w-3 h-3 text-ochre" />
            {sortOrder === "desc" ? "Newest First" : "Oldest First"}
          </button>

          {/* Search Input */}
          <div className="relative w-full sm:w-60">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint" />
            <input
              type="text"
              placeholder="Search milestones, commits, files..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full border border-rule bg-well py-1.5 pl-8 pr-3 text-xs text-ink placeholder:text-ink-faint focus:border-ochre/70 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Timeline Stream */}
      {loading ? (
        <div className="py-16 text-center space-y-3">
          <div className="inline-block animate-spin rounded-sm h-8 w-8 border-b-2 border-ochre" />
          <p className="text-xs text-ink-dim">
            Tracing historical milestones and engineering evidence for{" "}
            {isRepoWide ? "repository" : selectedPath}...
          </p>
        </div>
      ) : error ? (
        <div className="py-12 text-center bg-panel/30 rounded-xl border border-rule">
          <History className="w-8 h-8 text-ink-faint mx-auto mb-2" />
          <p className="text-ink-dim text-sm">{error}</p>
          <p className="text-xs text-ink-faint mt-1">
            Select another component or check if Git commits and documentation are indexed.
          </p>
        </div>
      ) : filteredMilestones.length === 0 ? (
        <div className="py-12 text-center bg-panel/30 rounded-xl border border-rule space-y-3">
          <History className="w-8 h-8 text-ink-faint mx-auto" />
          <p className="text-ink-dim text-sm font-medium">No milestones matched your current filter criteria.</p>
          <div className="flex justify-center gap-2">
            <button
              onClick={() => {
                setSelectedEventType("all");
                setDefectFixesOnly(false);
                setSelectedMonth(null);
                setSearchQuery("");
              }}
              className="px-3 py-1.5 bg-panel-2 hover:bg-rule text-xs text-ink-dim rounded-lg transition"
            >
              Reset Filters
            </button>
          </div>
        </div>
      ) : (
        <div className="relative pl-6 sm:pl-8 border-l-2 border-rule space-y-6 my-4">
          {filteredMilestones.map((milestone, idx) => {
            const cfg = EVENT_TYPE_CONFIG[milestone.eventType] || EVENT_TYPE_CONFIG.maintenance;
            const Icon = cfg.icon;
            const isExpanded = !!expandedEvents[milestone.id];

            return (
              <div key={milestone.id || idx} className="relative group">
                {/* Timeline Dot Indicator */}
                <div
                  className={`absolute -left-[31px] sm:-left-[39px] top-1.5 w-4 h-4 rounded-sm ring-4 ${cfg.dotColor} flex items-center justify-center`}
                >
                  <div className="w-1.5 h-1.5 bg-ink rounded-sm" />
                </div>

                {/* Milestone Event Card */}
                <div className="p-4 rounded-xl bg-ground/70 border border-rule/80 hover:border-rule transition space-y-3 shadow-lift">
                  {/* Header Row */}
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-sm text-[11px] font-semibold ${cfg.badgeBg} ${cfg.badgeText} border ${cfg.border}`}
                        >
                          <Icon className="w-3 h-3" />
                          {cfg.label}
                        </span>

                        <span className="text-sm font-semibold text-ink leading-snug">
                          {milestone.title}
                        </span>
                      </div>

                      <div className="flex items-center gap-3 text-[11px] text-ink-dim flex-wrap">
                        {milestone.author && (
                          <span className="flex items-center gap-1">
                            <User className="w-3 h-3 text-ink-faint" />
                            {milestone.author}
                          </span>
                        )}
                        <span className="flex items-center gap-1">
                          <Calendar className="w-3 h-3 text-ink-faint" />
                          {milestone.timestamp.slice(0, 10)} {milestone.timestamp.slice(11, 16)}
                        </span>
                      </div>
                    </div>

                    {/* Commit Hash & Diff stats badge */}
                    <div className="flex items-center gap-2 flex-shrink-0">
                      {milestone.commitIntent && (
                        <span
                          className={`text-[10px] uppercase font-mono px-1.5 py-0.5 rounded font-semibold border ${
                            milestone.commitIntent === "bugfix" || milestone.commitIntent === "security_patch"
                              ? "bg-iron/60 text-iron border-iron/30"
                              : milestone.commitIntent === "feature"
                              ? "bg-verd/60 text-verd border-verd/30"
                              : milestone.commitIntent === "refactor"
                              ? "bg-warn/60 text-warn border-warn/30"
                              : "bg-rule text-ink-dim border-rule"
                          }`}
                        >
                          {milestone.commitIntent}
                        </span>
                      )}
                      {milestone.isDefectFix && (
                        <span
                          className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-iron/70 text-iron border border-iron/40 font-semibold"
                          title="Defect Repair"
                        >
                          🐞 Defect Fix
                        </span>
                      )}
                      {milestone.commitHash && (
                        <button
                          onClick={() => handleCopy(milestone.commitHash!, `commit-${milestone.id}`)}
                          className="font-mono text-[11px] px-2 py-0.5 rounded bg-panel text-ochre border border-rule hover:border-ochre/50 flex items-center gap-1 transition"
                          title="Click to copy commit hash"
                        >
                          {copiedId === `commit-${milestone.id}` ? (
                            <Check className="w-3 h-3 text-verd" />
                          ) : (
                            <Copy className="w-2.5 h-2.5 text-ink-faint" />
                          )}
                          {milestone.commitHash.slice(0, 7)}
                        </button>
                      )}
                      {milestone.insertions !== null && milestone.insertions !== undefined && (
                        <span className="text-[10px] font-mono text-verd">+{milestone.insertions}</span>
                      )}
                      {milestone.deletions !== null && milestone.deletions !== undefined && (
                        <span className="text-[10px] font-mono text-iron">-{milestone.deletions}</span>
                      )}
                      {milestone.filesChanged !== null && milestone.filesChanged !== undefined && (
                        <span className="text-[10px] font-mono text-ink-dim">
                          {milestone.filesChanged} file{milestone.filesChanged === 1 ? "" : "s"}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Summary / Message Preview */}
                  {milestone.summary && (
                    <div className="text-xs text-ink-dim leading-relaxed font-sans">
                      {isExpanded ? (
                        <p className="whitespace-pre-wrap">{milestone.summary}</p>
                      ) : (
                        <p className="line-clamp-2">{milestone.summary.split("\n\n")[0]}</p>
                      )}
                      {milestone.summary.length > 120 && (
                        <button
                          onClick={() => toggleExpand(milestone.id)}
                          className="text-[11px] text-ochre hover:text-ochre flex items-center gap-1 mt-1 font-medium transition"
                        >
                          {isExpanded ? (
                            <>
                              Show less <ChevronUp className="w-3 h-3" />
                            </>
                          ) : (
                            <>
                              Show full description <ChevronDown className="w-3 h-3" />
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  )}

                  {/* Touched Files Chips (if present) */}
                  {milestone.touchedFiles && milestone.touchedFiles.length > 0 && (
                    <div className="pt-2 border-t border-rule/60">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[11px] text-ink-faint font-medium">Touched Files:</span>
                        {milestone.touchedFiles.map((file, fIdx) => (
                          <span
                            key={`f-${fIdx}`}
                            onClick={() => onInvestigateFiles && onInvestigateFiles([file], milestone.title)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-panel/80 hover:bg-ochre/50 hover:text-ochre border border-rule text-[10px] font-mono text-ink-dim transition cursor-pointer"
                            title={`Investigate changes on ${file}`}
                          >
                            <FileCode className="w-2.5 h-2.5 text-ink-faint" />
                            {file}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Evidence & Grounded Provenance Badges + 1-Click Investigation */}
                  <div className="pt-2 border-t border-rule/80 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] text-ink-faint font-medium">Evidence:</span>

                      {/* Linked PRs */}
                      {milestone.linkedPullRequests &&
                        milestone.linkedPullRequests.map((pr, prIdx) => (
                          <span
                            key={`pr-${prIdx}`}
                            onClick={() => onNavigateToPR && onNavigateToPR(pr.pr_number)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-silt/50 hover:bg-silt/50 text-silt border border-silt/30 text-[11px] font-mono cursor-pointer transition"
                            title={`PR #${pr.pr_number} (${pr.link_type})`}
                          >
                            <GitPullRequest className="w-3 h-3 text-silt" />
                            PR #{pr.pr_number}
                          </span>
                        ))}

                      {/* Linked Issues */}
                      {milestone.linkedIssues &&
                        milestone.linkedIssues.map((iss, issIdx) => (
                          <span
                            key={`iss-${issIdx}`}
                            onClick={() => onNavigateToIssue && onNavigateToIssue(iss.issue_number)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-verd/50 hover:bg-verd/50 text-verd border border-verd/30 text-[11px] font-mono cursor-pointer transition"
                            title={`Issue #${iss.issue_number} (${iss.link_type})`}
                          >
                            <CircleDot className="w-3 h-3 text-verd" />
                            Issue #{iss.issue_number}
                          </span>
                        ))}

                      {/* Linked ADRs */}
                      {milestone.linkedAdrs &&
                        milestone.linkedAdrs.map((adr, adrIdx) => (
                          <span
                            key={`adr-${adrIdx}`}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-warn/50 text-warn border border-warn/30 text-[11px] font-mono"
                            title={`${adr.title} (${adr.status})`}
                          >
                            <Landmark className="w-3 h-3 text-warn" />
                            {adr.title}
                            <span className="text-[10px] px-1 py-0.2 rounded bg-warn/20 text-warn">
                              {adr.status}
                            </span>
                          </span>
                        ))}

                      {/* Citations Badges */}
                      {milestone.citations &&
                        milestone.citations.map((cite, cIdx) => (
                          <span
                            key={`cite-${cIdx}`}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-panel text-ink-dim border border-rule text-[10px] font-mono"
                          >
                            <Tag className="w-2.5 h-2.5 text-ink-faint" />
                            {cite}
                          </span>
                        ))}
                    </div>

                    {/* 1-Click Pre-Change Investigation Button */}
                    {onInvestigateFiles && (
                      <button
                        onClick={() => {
                          const targets =
                            milestone.touchedFiles && milestone.touchedFiles.length > 0
                              ? milestone.touchedFiles
                              : [selectedPath !== "all" ? selectedPath : "src"];
                          onInvestigateFiles(targets, `Investigate rationale based on milestone: ${milestone.title}`);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-ochre/20 hover:bg-ochre/30 text-ochre border border-ochre/30 text-xs font-medium transition"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-ochre" />
                        Investigate Touched Files
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// Named alias export
export const EvolutionTimelineViewer = HistoricalTimelineViewer;
