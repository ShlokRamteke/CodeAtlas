"use client";

import React, { useState, useMemo, useEffect, useRef } from "react";
import type {
  Repository,
  ArchitectureOverview,
  ComponentOverviewItem,
  ComponentDetailResponse,
  ComponentSymbolDetail,
} from "@codeatlas/contracts";
import { fetchComponentDetail } from "@/lib/api";
import { copyText } from "@/lib/clipboard";
import {
  Boxes,
  FileCode,
  Code2,
  GitFork,
  CheckCircle2,
  AlertTriangle,
  Search,
  Filter,
  ArrowRight,
  ArrowUpRight,
  Layers,
  ExternalLink,
  ShieldCheck,
  History,
  Sparkles,
  RefreshCw,
  X,
  GitCommit,
  Eye,
  Activity,
  Check,
  Copy,
  Network,
  FolderTree,
  Target,
  FileText,
  SlidersHorizontal,
} from "lucide-react";

interface ComponentExplorerViewerProps {
  repository: Repository;
  architecture: ArchitectureOverview;
  onNavigateTab: (tab: string, target?: string) => void;
  onSelectComponentForContext?: (path: string) => void;
  onSelectComponentForTimeline?: (path: string) => void;
  initialSearchQuery?: string;
}

const ROLE_COLORS: Record<string, { bg: string; text: string; border: string }> = {
  service: {
    bg: "bg-silt/10",
    text: "text-silt",
    border: "border-silt/20",
  },
  controller: {
    bg: "bg-silt/10",
    text: "text-silt",
    border: "border-silt/20",
  },
  repository: {
    bg: "bg-warn/10",
    text: "text-warn",
    border: "border-warn/20",
  },
  entity: {
    bg: "bg-verd/10",
    text: "text-verd",
    border: "border-verd/20",
  },
  middleware: {
    bg: "bg-iron/10",
    text: "text-iron",
    border: "border-iron/20",
  },
  utility: {
    bg: "bg-silt/10",
    text: "text-silt",
    border: "border-silt/20",
  },
  general: {
    bg: "bg-rule-soft/10",
    text: "text-ink-dim",
    border: "border-rule/20",
  },
};

export function ComponentExplorerViewer({
  repository,
  architecture,
  onNavigateTab,
  onSelectComponentForContext,
  onSelectComponentForTimeline,
  initialSearchQuery,
}: ComponentExplorerViewerProps) {
  const [searchQuery, setSearchQuery] = useState(initialSearchQuery || "");
  const [selectedRole, setSelectedRole] = useState<string>("all");
  const [coverageFilter, setCoverageFilter] = useState<string>("all");
  const [sortBy, setSortBy] = useState<"symbols" | "name" | "fanIn" | "fanOut">("symbols");
  const [viewMode, setViewMode] = useState<"grid" | "topology">("topology");

  // Detail Modal State
  const [inspectingComponent, setInspectingComponent] = useState<ComponentOverviewItem | null>(null);
  const [detailData, setDetailData] = useState<ComponentDetailResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailReload, setDetailReload] = useState(0);
  const [detailTab, setDetailTab] = useState<"symbols" | "dependencies" | "files">("symbols");
  const [symbolSearch, setSymbolSearch] = useState("");
  const [copiedSymbol, setCopiedSymbol] = useState<string | null>(null);
  const modalCloseRef = useRef<HTMLButtonElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const detailTabs = useMemo(
    () =>
      [
        { id: "symbols", label: "AST Symbols" },
        { id: "dependencies", label: "Callers & Dependencies" },
        { id: "files", label: "Contained Files" },
      ] as const,
    []
  );

  const components = architecture.majorComponents || [];

  // Architecture High-Level Metrics
  const metrics = useMemo(() => {
    const totalComponents = components.length;
    const guardedCount = components.filter(
      (c) => c.testCoverageStatus === "guarded" || !!c.testedBy
    ).length;
    const guardedPercentage =
      totalComponents > 0 ? Math.round((guardedCount / totalComponents) * 100) : 0;

    const totalDependencies = components.reduce((acc, c) => acc + (c.dependencies?.length || 0), 0);
    const avgCoupling =
      totalComponents > 0 ? (totalDependencies / totalComponents).toFixed(1) : "0.0";

    const roleCounts: Record<string, number> = {};
    components.forEach((c) => {
      const role = c.dominantRole?.toLowerCase() || "utility";
      roleCounts[role] = (roleCounts[role] || 0) + 1;
    });

    return {
      totalComponents,
      guardedCount,
      guardedPercentage,
      totalDependencies,
      avgCoupling,
      roleCounts,
    };
  }, [components]);

  const filteredDetailSymbols = useMemo(() => {
    const all = detailData?.symbols ?? [];
    const q = symbolSearch.trim().toLowerCase();
    if (!q) return all;
    return all.filter(
      (sym) =>
        sym.name.toLowerCase().includes(q) ||
        sym.kind.toLowerCase().includes(q)
    );
  }, [detailData, symbolSearch]);

  // Filtered & Sorted Components
  const filteredComponents = useMemo(() => {
    return components
      .filter((comp) => {
        // Search query
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase();
          const matchName = comp.name.toLowerCase().includes(q);
          const matchPath = comp.path.toLowerCase().includes(q);
          const matchFiles = comp.files?.some((f) => f.toLowerCase().includes(q));
          if (!matchName && !matchPath && !matchFiles) return false;
        }

        // Role filter
        if (selectedRole !== "all") {
          const compRole = comp.dominantRole?.toLowerCase() || "utility";
          if (compRole !== selectedRole) return false;
        }

        // Coverage filter
        if (coverageFilter === "guarded") {
          const isGuarded = comp.testCoverageStatus === "guarded" || !!comp.testedBy;
          if (!isGuarded) return false;
        } else if (coverageFilter === "untested") {
          const isGuarded = comp.testCoverageStatus === "guarded" || !!comp.testedBy;
          if (isGuarded) return false;
        }

        return true;
      })
      .sort((a, b) => {
        if (sortBy === "symbols") {
          return (b.symbolCount || 0) - (a.symbolCount || 0);
        } else if (sortBy === "fanIn") {
          return (b.inboundCallers?.length || 0) - (a.inboundCallers?.length || 0);
        } else if (sortBy === "fanOut") {
          return (b.dependencies?.length || 0) - (a.dependencies?.length || 0);
        } else {
          return a.name.localeCompare(b.name);
        }
      });
  }, [components, searchQuery, selectedRole, coverageFilter, sortBy]);

  // Fetch component detail when inspecting
  useEffect(() => {
    if (!inspectingComponent) {
      setDetailData(null);
      setDetailError(null);
      return;
    }

    let active = true;
    setDetailData(null);
    setDetailError(null);
    setLoadingDetail(true);
    fetchComponentDetail(repository.id, inspectingComponent.path)
      .then((res) => {
        if (!active) return;
        if (res) setDetailData(res);
        else setDetailError("Could not load component details.");
      })
      .catch(() => {
        if (active) setDetailError("Could not load component details.");
      })
      .finally(() => {
        if (active) setLoadingDetail(false);
      });

    return () => {
      active = false;
    };
  }, [inspectingComponent, repository.id, detailReload]);

  // Close with Escape, trap Tab inside the dialog, and restore focus on close.
  useEffect(() => {
    if (!inspectingComponent) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    modalCloseRef.current?.focus();
    function getFocusable(): HTMLElement[] {
      const root = modalRef.current;
      if (!root) return [];
      return Array.from(
        root.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => el.offsetParent !== null);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setInspectingComponent(null);
        return;
      }
      if (e.key !== "Tab") return;
      const items = getFocusable();
      const root = modalRef.current;
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (!root?.contains(active)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      previousFocus?.focus?.();
    };
  }, [inspectingComponent]);

  function handleDetailTabKeyDown(e: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    let next = index;
    if (e.key === "ArrowLeft") next = (index - 1 + detailTabs.length) % detailTabs.length;
    else if (e.key === "ArrowRight") next = (index + 1) % detailTabs.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = detailTabs.length - 1;
    const tab = detailTabs[next];
    setDetailTab(tab.id);
    document.getElementById(`component-tab-${tab.id}`)?.focus();
  }

  const handleCopy = async (text: string, id: string) => {
    if (!(await copyText(text))) return;
    setCopiedSymbol(id);
    setTimeout(() => setCopiedSymbol(null), 1500);
  };

  const getRoleStyle = (role?: string | null) => {
    const key = (role || "").toLowerCase();
    return ROLE_COLORS[key] || ROLE_COLORS.general;
  };

  return (
    <div className="space-y-6">
      {/* 1. Architecture metrics ledger */}
      <div className="border border-rule bg-panel">
        <div className="grid grid-cols-2 divide-x divide-y divide-rule-soft sm:grid-cols-4 sm:divide-y-0">
          <div className="px-3 py-2.5">
            <span className="log-label">Total components</span>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="font-mono text-lg font-semibold leading-none tabular-nums text-ink">
                {metrics.totalComponents}
              </span>
              <span className="text-2xs text-ink-faint">
                across {architecture.fileCount} files
              </span>
            </div>
          </div>
          <div className="px-3 py-2.5">
            <span className="log-label">Guarded by tests</span>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="font-mono text-lg font-semibold leading-none tabular-nums text-verd">
                {metrics.guardedPercentage}%
              </span>
              <span className="text-2xs text-ink-faint">
                {metrics.guardedCount} of {metrics.totalComponents}
              </span>
            </div>
          </div>
          <div className="px-3 py-2.5">
            <span className="log-label">Coupling density</span>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="font-mono text-lg font-semibold leading-none tabular-nums text-silt">
                {metrics.avgCoupling}
              </span>
              <span className="text-2xs text-ink-faint">
                deps / component
              </span>
            </div>
          </div>
          <div className="px-3 py-2.5">
            <span className="log-label">Architectural roles</span>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              {Object.entries(metrics.roleCounts)
                .slice(0, 3)
                .map(([role, count]) => (
                  <span
                    key={role}
                    className="font-mono text-2xs text-ink-dim"
                  >
                    {role}{" "}
                    <span className="tabular-nums text-ink-faint">{count}</span>
                  </span>
                ))}
            </div>
          </div>
        </div>
      </div>

      {/* 2. Controls & Filter Bar */}
      <div className="border border-rule bg-panel p-3 space-y-3">
        <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
          {/* Search Box */}
          <div className="relative flex-1 min-w-[240px]">
            <Search className="w-4 h-4 text-ink-dim absolute left-3 top-2.5" />
            <input
              type="text"
              placeholder="Search components, file paths, or symbols..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-4 py-2 rounded-sm bg-well border border-rule text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-ochre transition"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery("")}
                className="absolute right-2.5 top-2.5 text-ink-dim hover:text-ink"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* View Mode Toggle */}
          <div className="flex items-center gap-1 bg-panel p-1 rounded-sm border border-rule self-start md:self-auto">
            <button
              onClick={() => setViewMode("grid")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-sm text-xs font-medium transition ${
                viewMode === "grid"
                  ? "bg-ochre/10 text-ochre font-semibold"
                  : "text-ink-dim hover:text-ink"
              }`}
            >
              <Boxes className="w-3.5 h-3.5" />
              Directory Grid
            </button>
            <button
              onClick={() => setViewMode("topology")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-sm text-xs font-medium transition ${
                viewMode === "topology"
                  ? "bg-ochre/10 text-ochre font-semibold"
                  : "text-ink-dim hover:text-ink"
              }`}
            >
              <Network className="w-3.5 h-3.5" />
              Coupling Topology
            </button>
          </div>
        </div>

        {/* Filter Chips & Sorting */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-rule-soft text-xs">
          {/* Role Filters */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-ink-faint text-2xs font-medium mr-1">Role:</span>
            {["all", "service", "controller", "repository", "entity", "middleware", "utility"].map(
              (role) => (
                <button
                  key={role}
                  onClick={() => setSelectedRole(role)}
                  className={`px-2 py-0.5 rounded-sm text-2xs capitalize font-medium transition ${
                    selectedRole === role
                      ? "bg-ochre/10 text-ochre border border-ochre/40"
                      : "bg-ground text-ink-dim border border-rule hover:text-ink"
                  }`}
                >
                  {role}
                </button>
              )
            )}
          </div>

          {/* Test Coverage & Sorting Dropdowns */}
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5">
              <span className="text-ink-faint text-2xs">Testing:</span>
              <select
                aria-label="Test coverage filter"
                value={coverageFilter}
                onChange={(e) => setCoverageFilter(e.target.value)}
                className="bg-well border border-rule text-ink-dim text-2xs rounded-sm px-2 py-1 focus:outline-none focus:border-ochre"
              >
                <option value="all">All Coverage</option>
                <option value="guarded">Guarded by Tests</option>
                <option value="untested">Untested / Gap</option>
              </select>
            </div>

            <div className="flex items-center gap-1.5">
              <span className="text-ink-faint text-2xs">Sort:</span>
              <select
                aria-label="Sort components"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as any)}
                className="bg-well border border-rule text-ink-dim text-2xs rounded-sm px-2 py-1 focus:outline-none focus:border-ochre"
              >
                <option value="symbols">Symbols (High to Low)</option>
                <option value="fanIn">Inbound Callers (Fan-in)</option>
                <option value="fanOut">Dependencies (Fan-out)</option>
                <option value="name">Component Name</option>
              </select>
            </div>
          </div>
        </div>
      </div>

      {/* 3. Main View: Grid vs Topology */}
      {filteredComponents.length === 0 ? (
        <div className="py-16 text-center border border-dashed border-rule">
          <FolderTree className="w-10 h-10 text-ink-faint mx-auto mb-3" />
          <p className="text-ink font-medium text-sm">No matching components found.</p>
          <p className="text-ink-faint text-xs mt-1">
            Try adjusting your search query, role filter, or test coverage setting.
          </p>
        </div>
      ) : viewMode === "grid" ? (
        /* Component Cards Grid */
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredComponents.map((comp) => {
            const roleStyle = getRoleStyle(comp.dominantRole);
            const isGuarded = comp.testCoverageStatus === "guarded" || !!comp.testedBy;
            const fanIn = comp.inboundCallers?.length || 0;
            const fanOut = comp.dependencies?.length || 0;

            return (
              <div
                key={comp.path}
                className="p-4 bg-panel border border-rule hover:border-ink-faint transition flex flex-col justify-between space-y-3 group"
              >
                <div>
                  {/* Card Header */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-ink flex items-center gap-2 truncate group-hover:text-ochre transition">
                        <FileCode className="w-4 h-4 text-ochre flex-shrink-0" />
                        <span className="truncate">{comp.name}</span>
                      </div>
                      <div className="text-2xs font-mono text-ink-dim truncate mt-0.5">
                        {comp.path}
                      </div>
                    </div>

                    {/* Dominant Role Badge */}
                    {comp.dominantRole && (
                      <span
                        className={`text-3xs px-2 py-0.5 rounded-sm border capitalize font-medium flex-shrink-0 ${roleStyle.bg} ${roleStyle.text} ${roleStyle.border}`}
                      >
                        {comp.dominantRole}
                      </span>
                    )}
                  </div>

                  {/* Metrics Badges */}
                  <div className="grid grid-cols-3 divide-x divide-rule-soft mt-3 border-t border-rule-soft text-center">
                    <div className="p-1.5">
                      <div className="text-xs font-bold text-ink">{comp.symbolCount}</div>
                      <div className="text-2xs text-ink-dim">Symbols</div>
                    </div>
                    <div className="p-1.5">
                      <div className="text-xs font-bold text-silt">{fanIn}</div>
                      <div className="text-2xs text-ink-dim">Callers (In)</div>
                    </div>
                    <div className="p-1.5">
                      <div className="text-xs font-bold text-silt">{fanOut}</div>
                      <div className="text-2xs text-ink-dim">Imports (Out)</div>
                    </div>
                  </div>

                  {/* Test Protection Status */}
                  <div className="mt-3 text-xs flex items-center justify-between">
                    <span className="text-ink-faint text-2xs">Test Protection:</span>
                    {isGuarded ? (
                      <span className="text-verd flex items-center gap-1 font-mono text-2xs">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {comp.testedBy ? comp.testedBy.split("/").pop() : "Guarded"}
                      </span>
                    ) : (
                      <span className="text-warn flex items-center gap-1 text-2xs">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        Verification Gap
                      </span>
                    )}
                  </div>

                  {/* Contained Files Preview */}
                  {comp.files && comp.files.length > 0 && (
                    <div className="mt-2.5 text-xs flex items-center gap-1 flex-wrap">
                      <span className="text-ink-dim text-2xs">Files:</span>
                      {comp.files.slice(0, 2).map((f) => (
                        <span
                          key={f}
                          className="px-1.5 py-0.5 bg-well text-ink-dim font-mono text-3xs truncate max-w-[130px]"
                        >
                          {f.split("/").pop()}
                        </span>
                      ))}
                      {comp.files.length > 2 && (
                        <span className="text-ink-dim text-2xs">
                          +{comp.files.length - 2} more
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* Card Actions Footer */}
                <div className="pt-3 border-t border-rule flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setInspectingComponent(comp)}
                      className="inline-flex items-center gap-1 text-ink-dim hover:text-ink font-medium hover:bg-panel-2/60 px-2 py-1 rounded-sm transition"
                      title="Inspect AST symbols and dependencies"
                    >
                      <Eye className="w-3.5 h-3.5 text-ochre" />
                      Inspect
                    </button>
                    <button
                      onClick={() => {
                        if (onSelectComponentForTimeline) onSelectComponentForTimeline(comp.path);
                        onNavigateTab("git_history", comp.path);
                      }}
                      className="inline-flex items-center gap-1 text-ink-dim hover:text-ink px-2 py-1 rounded-sm transition"
                      title="View component historical timeline"
                    >
                      <History className="w-3.5 h-3.5" />
                      Timeline
                    </button>
                  </div>

                  {/* 1-Click Investigate Button */}
                  <button
                    onClick={() => onNavigateTab("investigation", comp.path)}
                    className="inline-flex items-center gap-1 whitespace-nowrap text-2xs text-ochre hover:text-ochre-bright font-medium bg-ochre/10 hover:bg-ochre/20 px-2 py-1 rounded-sm border border-ochre/20 transition"
                    title="Investigate proposed changes on this component"
                  >
                    <Target className="w-3.5 h-3.5" />
                    Investigate &rarr;
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* Topology / Coupling Matrix View */
        <div className="border border-rule bg-panel p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-ink flex items-center gap-2">
                <Network className="w-4 h-4 text-ochre" />
                Component Coupling &amp; Dependency Topology
              </h3>
              <p className="text-xs text-ink-dim mt-0.5">
                Evaluates fan-in (inbound callers) and fan-out (outbound dependencies) across
                component boundaries.
              </p>
            </div>
            <span className="text-xs text-ink-faint">
              {filteredComponents.length}{" "}
              {filteredComponents.length === 1 ? "component" : "components"} shown
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-rule text-ink-dim text-3xs uppercase tracking-label">
                  <th className="py-2.5 px-3">Component</th>
                  <th className="py-2.5 px-3">Role</th>
                  <th className="py-2.5 px-3 text-center">Symbols</th>
                  <th className="py-2.5 px-3">Inbound Callers (Fan-in)</th>
                  <th className="py-2.5 px-3">Outbound Imports (Fan-out)</th>
                  <th className="py-2.5 px-3">Protection</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-rule/60">
                {filteredComponents.map((comp) => {
                  const roleStyle = getRoleStyle(comp.dominantRole);
                  const isGuarded = comp.testCoverageStatus === "guarded" || !!comp.testedBy;

                  return (
                    <tr key={comp.path} className="hover:bg-panel-2 transition">
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-ink">{comp.name}</div>
                        <div className="font-mono text-2xs text-ink-dim">{comp.path}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        {comp.dominantRole && (
                          <span
                            className={`text-3xs px-2 py-0.5 rounded-sm border capitalize font-medium ${roleStyle.bg} ${roleStyle.text} ${roleStyle.border}`}
                          >
                            {comp.dominantRole}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-center font-bold text-ink">
                        {comp.symbolCount}
                      </td>
                      <td className="py-2.5 px-3">
                        {comp.inboundCallers && comp.inboundCallers.length > 0 ? (
                          <div className="flex items-center gap-1 flex-wrap max-w-[220px]">
                            {comp.inboundCallers.map((c) => (
                              <span
                                key={c}
                                className="px-1.5 py-0.5 rounded-sm bg-panel text-silt font-mono text-3xs border border-silt/20"
                              >
                                {c}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-ink-faint italic text-2xs">No inbound callers</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        {comp.dependencies && comp.dependencies.length > 0 ? (
                          <div className="flex items-center gap-1 flex-wrap max-w-[220px]">
                            {comp.dependencies.slice(0, 3).map((dep) => (
                              <span
                                key={dep}
                                className="px-1.5 py-0.5 rounded-sm bg-panel text-silt font-mono text-3xs border border-silt/20 truncate max-w-[120px]"
                              >
                                {dep.split("/").pop()}
                              </span>
                            ))}
                            {comp.dependencies.length > 3 && (
                              <span className="text-ink-dim text-2xs">
                                +{comp.dependencies.length - 3}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-ink-faint italic text-2xs">Leaf component</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        {isGuarded ? (
                          <span className="inline-flex items-center gap-1 text-verd font-medium text-2xs">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Guarded
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-warn text-2xs">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            Gap
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => setInspectingComponent(comp)}
                            className="p-1 rounded-sm bg-panel-2 hover:bg-rule text-ink-dim hover:text-ink transition"
                            title="Inspect details"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => onNavigateTab("investigation", comp.path)}
                            className="p-1 rounded-sm bg-ochre/10 hover:bg-ochre/15 text-ochre border border-ochre/30 transition"
                            title="Investigate change"
                          >
                            <Target className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 4. Interactive Component Detail Modal */}
      {inspectingComponent && (
        <div className="fixed inset-0 z-50 bg-ink/40 flex items-center justify-center p-4">
          <div
            ref={modalRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="component-detail-title"
            className="bg-panel border border-rule w-full max-w-4xl max-h-[85vh] flex flex-col shadow-lift overflow-hidden animate-in fade-in zoom-in-95 duration-150"
          >
            {/* Modal Header */}
            <div className="p-5 border-b border-rule flex items-start justify-between gap-3 bg-panel">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <FileCode className="w-5 h-5 shrink-0 text-ochre" />
                  <h2 id="component-detail-title" className="break-words text-base font-bold text-ink">
                    {inspectingComponent.name}
                  </h2>
                  {inspectingComponent.dominantRole && (
                    <span
                      className={`text-xs px-2 py-0.5 rounded-sm border capitalize font-medium ${getRoleStyle(
                        inspectingComponent.dominantRole
                      ).bg} ${getRoleStyle(inspectingComponent.dominantRole).text} ${
                        getRoleStyle(inspectingComponent.dominantRole).border
                      }`}
                    >
                      {inspectingComponent.dominantRole}
                    </span>
                  )}
                  {inspectingComponent.testCoverageStatus === "guarded" ? (
                    <span className="text-xs px-2 py-0.5 rounded-sm bg-verd/10 text-verd border border-verd/20 font-medium flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3" />
                      Guarded
                    </span>
                  ) : (
                    <span className="text-xs px-2 py-0.5 rounded-sm bg-panel text-warn border border-warn/20 font-medium flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3" />
                      Untested
                    </span>
                  )}
                </div>
                <div className="break-all text-xs font-mono text-ink-dim">{inspectingComponent.path}</div>
              </div>
              <button
                ref={modalCloseRef}
                type="button"
                aria-label="Close component details"
                onClick={() => setInspectingComponent(null)}
                className="p-1.5 rounded-sm bg-panel-2 text-ink-dim hover:text-ink hover:bg-rule transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Tabs Bar */}
            <div
              role="tablist"
              aria-label="Component detail views"
              className="px-5 pt-3 border-b border-rule flex items-center gap-4 text-xs font-medium bg-panel"
            >
              {detailTabs.map((tab, index) => {
                const active = detailTab === tab.id;
                const count =
                  tab.id === "symbols"
                    ? detailData?.symbols.length || inspectingComponent.symbolCount
                    : tab.id === "files"
                      ? detailData?.files.length || inspectingComponent.files?.length || 0
                      : null;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    id={`component-tab-${tab.id}`}
                    aria-selected={active}
                    aria-controls="component-tabpanel"
                    tabIndex={active ? 0 : -1}
                    onClick={() => setDetailTab(tab.id)}
                    onKeyDown={(e) => handleDetailTabKeyDown(e, index)}
                    className={`pb-2 border-b-2 flex items-center gap-1.5 transition ${
                      active
                        ? "border-ochre text-ochre"
                        : "border-transparent text-ink-dim hover:text-ink"
                    }`}
                  >
                    {tab.id === "symbols" ? (
                      <Code2 className="w-3.5 h-3.5" />
                    ) : tab.id === "dependencies" ? (
                      <GitFork className="w-3.5 h-3.5" />
                    ) : (
                      <FileText className="w-3.5 h-3.5" />
                    )}
                    {tab.id === "symbols"
                      ? `AST Symbols (${count})`
                      : tab.id === "files"
                        ? `Contained Files (${count})`
                        : tab.label}
                  </button>
                );
              })}
            </div>

            {/* Modal Body */}
            <div
              role="tabpanel"
              id="component-tabpanel"
              aria-labelledby={`component-tab-${detailTab}`}
              className="flex-1 overflow-y-auto p-5 space-y-4"
            >
              {loadingDetail ? (
                <div className="py-16 text-center flex flex-col items-center justify-center space-y-3">
                  <RefreshCw className="w-7 h-7 text-ochre animate-spin" />
                  <p className="text-xs text-ink-dim">Loading structured component intelligence...</p>
                </div>
              ) : detailError ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 border border-iron/30 bg-panel px-3 py-2 text-xs text-iron"
                >
                  <span className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    {detailError}
                  </span>
                  <button
                    type="button"
                    onClick={() => setDetailReload((n) => n + 1)}
                    className="font-medium underline underline-offset-2 hover:text-ink"
                  >
                    Try again
                  </button>
                </div>
              ) : detailTab === "symbols" ? (
                /* Tab 1: AST Symbols */
                <div className="space-y-3">
                  {/* Symbol Search */}
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-ink-dim absolute left-3 top-2.5" />
                    <input
                      type="text"
                      aria-label="Filter symbols in this component"
                      placeholder="Filter symbols in this component..."
                      value={symbolSearch}
                      onChange={(e) => setSymbolSearch(e.target.value)}
                      className="w-full pl-8 pr-3 py-1.5 rounded-sm bg-panel border border-rule text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-ochre"
                    />
                  </div>

                  <div className="space-y-2">
                    {filteredDetailSymbols.length === 0 && (
                      <p className="py-8 text-center text-xs text-ink-faint">
                        No symbols match this filter.
                      </p>
                    )}
                    {filteredDetailSymbols.map((sym) => {
                        const symRoleStyle = getRoleStyle(sym.architecturalRole);

                        return (
                          <div
                            key={sym.id}
                            className="p-3 bg-well space-y-1.5"
                          >
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-xs font-semibold text-ink">
                                  {sym.name}
                                </span>
                                <span className="text-3xs px-1.5 py-0.5 rounded-sm bg-panel-2 text-ink-dim uppercase font-mono">
                                  {sym.kind}
                                </span>
                                {sym.architecturalRole && (
                                  <span
                                    className={`text-3xs px-1.5 py-0.5 rounded-sm border capitalize ${symRoleStyle.bg} ${symRoleStyle.text} ${symRoleStyle.border}`}
                                  >
                                    {sym.architecturalRole}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2 text-xs text-ink-faint font-mono">
                                <span>
                                  L{sym.lineStart}-{sym.lineEnd}
                                </span>
                                <button
                                  onClick={() => handleCopy(sym.name, sym.id)}
                                  className="text-ink-dim hover:text-ink"
                                  title="Copy symbol name"
                                >
                                  {copiedSymbol === sym.id ? (
                                    <Check className="w-3.5 h-3.5 text-verd" />
                                  ) : (
                                    <Copy className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </div>
                            </div>

                            {sym.signature && (
                              <div className="text-2xs font-mono text-ink-dim bg-panel-2 p-2 truncate">
                                {sym.signature}
                              </div>
                            )}

                            {sym.filePath && (
                              <div className="text-2xs text-ink-dim font-mono">
                                file: {sym.filePath}
                              </div>
                            )}
                          </div>
                        );
                      })}
                  </div>
                </div>
              ) : detailTab === "dependencies" ? (
                /* Tab 2: Callers & Dependencies */
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Inbound Callers */}
                  <div className="border-t border-rule pt-3 space-y-3">
                    <h4 className="text-xs font-bold text-silt uppercase tracking-wider flex items-center gap-1.5">
                      <ArrowRight className="w-3.5 h-3.5" />
                      Inbound Callers (Fan-in: {detailData?.inboundCallers.length || 0})
                    </h4>
                    {detailData?.inboundCallers && detailData.inboundCallers.length > 0 ? (
                      <div className="space-y-1.5">
                        {detailData.inboundCallers.map((caller) => (
                          <div
                            key={caller}
                            className="py-1.5 border-b border-rule-soft last:border-b-0 text-xs font-mono text-ink-dim flex items-center justify-between"
                          >
                            <span>{caller}</span>
                            <span className="text-2xs text-ink-dim">imports this</span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-ink-faint italic">
                        No external components directly import this component.
                      </p>
                    )}
                  </div>

                  {/* Outbound Dependencies */}
                  <div className="border-t border-rule pt-3 space-y-3">
                    <h4 className="text-xs font-bold text-silt uppercase tracking-wider flex items-center gap-1.5">
                      <ArrowUpRight className="w-3.5 h-3.5" />
                      Outbound Dependencies (Fan-out: {detailData?.dependencies.length || 0})
                    </h4>
                    {detailData?.dependencies && detailData.dependencies.length > 0 ? (
                      <div className="space-y-1.5">
                        {detailData.dependencies.map((dep) => (
                          <div
                            key={dep}
                            className="py-1.5 border-b border-rule-soft last:border-b-0 text-xs font-mono text-ink-dim flex items-center justify-between"
                          >
                            <span className="truncate">{dep}</span>
                            <span className="text-2xs text-ink-dim flex-shrink-0">imported</span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-ink-faint italic">
                        Leaf component — imports no external components.
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                /* Tab 3: Contained Files */
                <div className="space-y-2">
                  {(detailData?.files ?? []).length === 0 && (
                    <p className="py-8 text-center text-xs text-ink-faint">
                      No files recorded for this component.
                    </p>
                  )}
                  {detailData?.files.map((file) => (
                    <div
                      key={file}
                      className="py-2 border-b border-rule-soft last:border-b-0 flex items-center justify-between text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <FileCode className="w-4 h-4 text-ochre" />
                        <span className="font-mono text-ink">{file}</span>
                      </div>
                      <button
                        onClick={() => onNavigateTab("investigation", file)}
                        className="text-2xs text-ochre hover:text-ochre font-medium"
                      >
                        Investigate file &rarr;
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Modal Actions Footer */}
            <div className="p-4 border-t border-rule bg-panel flex items-center justify-between">
              <div className="flex items-center gap-3 text-xs text-ink-dim">
                {detailData?.originCommit && (
                  <span className="font-mono text-2xs flex items-center gap-1">
                    <GitCommit className="w-3 h-3 text-ochre" />
                    origin: {detailData.originCommit.slice(0, 7)}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-3">
                <button
                  onClick={() => {
                    const target = inspectingComponent.path;
                    setInspectingComponent(null);
                    if (onSelectComponentForTimeline) onSelectComponentForTimeline(target);
                    onNavigateTab("git_history", target);
                  }}
                  className="px-3 py-1.5 rounded-sm bg-panel-2 hover:bg-rule text-ink-dim text-xs font-medium transition flex items-center gap-1.5"
                >
                  <History className="w-3.5 h-3.5" />
                  View Timeline
                </button>

                <button
                  onClick={() => {
                    const target = inspectingComponent.path;
                    setInspectingComponent(null);
                    onNavigateTab("investigation", target);
                  }}
                  className="px-4 py-1.5 rounded-sm bg-ochre hover:bg-ochre-bright text-on-accent text-xs font-semibold transition flex items-center gap-1.5"
                >
                  <Target className="w-3.5 h-3.5" />
                  Investigate Change on Component &rarr;
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
