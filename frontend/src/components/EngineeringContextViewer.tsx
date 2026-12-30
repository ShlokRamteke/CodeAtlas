"use client";

import React, { useState, useEffect } from "react";
import type {
  EngineeringContextOverviewResponse,
  EngineeringDocumentItem,
  EngineeringDocumentDetailItem,
  DesignConstraintItem,
  ADRItem,
  ConstraintCategory,
  ADRStatus,
  ConstraintLevel,
} from "@codeatlas/contracts";
import {
  fetchEngineeringOverview,
  fetchEngineeringDocs,
  fetchEngineeringDocDetail,
  fetchADRs,
  fetchDesignConstraints,
  searchEngineeringContext,
} from "@/lib/api";
import { humanTitle } from "@/lib/humanText";
import { HumanText } from "./HumanText";
import {
  BookOpen,
  FileText,
  ShieldCheck,
  ShieldAlert,
  Search,
  Filter,
  CheckCircle2,
  AlertCircle,
  HelpCircle,
  Layers,
  ArrowUpRight,
  ChevronRight,
  Tag,
  Clock,
  User,
  Scale,
  Hash,
  ExternalLink,
} from "lucide-react";

interface EngineeringContextViewerProps {
  repositoryId: string;
}

export function EngineeringContextViewer({ repositoryId }: EngineeringContextViewerProps) {
  const [subTab, setSubTab] = useState<"overview" | "adrs" | "constraints" | "docs" | "search">(
    "overview"
  );
  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState<EngineeringContextOverviewResponse | null>(null);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [overviewReload, setOverviewReload] = useState(0);

  // ADRs
  const [adrs, setAdrs] = useState<ADRItem[]>([]);
  const [adrStatusFilter, setAdrStatusFilter] = useState<string>("all");
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [selectedDocDetail, setSelectedDocDetail] = useState<EngineeringDocumentDetailItem | null>(null);
  const [docDetailLoading, setDocDetailLoading] = useState(false);
  const [docDetailError, setDocDetailError] = useState<string | null>(null);

  // Constraints
  const [constraints, setConstraints] = useState<DesignConstraintItem[]>([]);
  const [constraintCatFilter, setConstraintCatFilter] = useState<string>("all");
  const [constraintLevelFilter, setConstraintLevelFilter] = useState<string>("all");
  const [constraintSearch, setConstraintSearch] = useState<string>("");

  // Docs
  const [docs, setDocs] = useState<EngineeringDocumentItem[]>([]);
  const [docTypeFilter, setDocTypeFilter] = useState<string>("all");

  // Search
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<any>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  // Initial load
  useEffect(() => {
    let cancelled = false;
    async function loadOverview() {
      setLoading(true);
      setOverviewError(null);
      try {
        const data = await fetchEngineeringOverview(repositoryId);
        if (cancelled) return;
        setOverview(data);
        if (!data) {
          setOverviewError("Could not load engineering context for this repository.");
        }
      } catch (err: any) {
        if (!cancelled) {
          setOverviewError(err?.message || "Could not load engineering context for this repository.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadOverview();
    return () => {
      cancelled = true;
    };
  }, [repositoryId, overviewReload]);

  // Load ADRs on tab switch
  useEffect(() => {
    if (subTab !== "adrs") return;
    let cancelled = false;
    fetchADRs(repositoryId, adrStatusFilter === "all" ? undefined : adrStatusFilter).then((rows) => {
      if (!cancelled) setAdrs(rows);
    });
    return () => {
      cancelled = true;
    };
  }, [subTab, adrStatusFilter, repositoryId]);

  // Load Constraints on tab switch
  useEffect(() => {
    if (subTab !== "constraints") return;
    let cancelled = false;
    fetchDesignConstraints(
      repositoryId,
      constraintCatFilter === "all" ? undefined : constraintCatFilter,
      constraintLevelFilter === "all" ? undefined : constraintLevelFilter
    ).then((rows) => {
      if (!cancelled) setConstraints(rows);
    });
    return () => {
      cancelled = true;
    };
  }, [subTab, constraintCatFilter, constraintLevelFilter, repositoryId]);

  // Load Docs on tab switch
  useEffect(() => {
    if (subTab !== "docs") return;
    let cancelled = false;
    fetchEngineeringDocs(
      repositoryId,
      docTypeFilter === "all" ? undefined : docTypeFilter
    ).then((rows) => {
      if (!cancelled) setDocs(rows);
    });
    return () => {
      cancelled = true;
    };
  }, [subTab, docTypeFilter, repositoryId]);

  // Load single doc detail
  useEffect(() => {
    if (!selectedDocId) {
      setSelectedDocDetail(null);
      setDocDetailError(null);
      setDocDetailLoading(false);
      return;
    }
    let cancelled = false;
    setSelectedDocDetail(null);
    setDocDetailError(null);
    setDocDetailLoading(true);
    fetchEngineeringDocDetail(repositoryId, selectedDocId)
      .then((data) => {
        if (cancelled) return;
        setSelectedDocDetail(data);
        if (!data) setDocDetailError("Could not load this document.");
      })
      .catch(() => {
        if (!cancelled) setDocDetailError("Could not load this document.");
      })
      .finally(() => {
        if (!cancelled) setDocDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedDocId, repositoryId]);

  // Perform search
  const handleSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (searching || !searchQuery.trim()) return;
    setSearching(true);
    setSearchError(null);
    try {
      const res = await searchEngineeringContext(repositoryId, searchQuery.trim());
      setSearchResults(res);
      if (!res) setSearchError("Search failed. Please try again.");
    } catch {
      setSearchError("Search failed. Please try again.");
    } finally {
      setSearching(false);
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status.toLowerCase()) {
      case "accepted":
        return "bg-verd/10 text-verd border-verd/30";
      case "proposed":
        return "bg-panel text-warn border-warn/30";
      case "superseded":
      case "deprecated":
        return "bg-panel text-iron border-iron/30";
      case "draft":
        return "bg-silt/20 text-silt border-silt/30";
      default:
        return "bg-rule/50 text-ink-dim border-rule/30";
    }
  };

  const getLevelBadge = (level: string) => {
    switch (level.toLowerCase()) {
      case "must_not":
        return "bg-panel text-iron border-iron/40 font-bold";
      case "must":
        return "bg-panel text-warn border-warn/40 font-semibold";
      case "should":
        return "bg-silt/20 text-silt border-silt/40";
      default:
        return "bg-rule/50 text-ink-dim border-rule/30";
    }
  };

  const getCategoryIcon = (category: string) => {
    switch (category.toLowerCase()) {
      case "security":
        return <ShieldAlert className="w-3.5 h-3.5 text-iron" />;
      case "performance":
        return <Clock className="w-3.5 h-3.5 text-warn" />;
      case "architecture":
        return <Layers className="w-3.5 h-3.5 text-ochre" />;
      case "testing":
        return <ShieldCheck className="w-3.5 h-3.5 text-verd" />;
      case "data_integrity":
        return <Scale className="w-3.5 h-3.5 text-silt" />;
      default:
        return <Tag className="w-3.5 h-3.5 text-ink-dim" />;
    }
  };

  return (
    <div className="space-y-6">
      {/* Section index: one row, quieter than the work-area rail */}
      <div className="flex flex-wrap items-center gap-1 border-b border-rule pb-2">
        {[
          { id: "overview", label: "Summary", icon: null },
          { id: "adrs", label: `ADRs (${overview?.totalAdrs ?? 0})`, icon: null },
          {
            id: "constraints",
            label: `Constraints (${overview?.totalConstraints ?? 0})`,
            icon: null,
          },
          { id: "docs", label: `Documents (${overview?.totalDocs ?? 0})`, icon: null },
          { id: "search", label: "Search", icon: Search },
        ].map((item) => {
          const Icon = item.icon;
          const selected = subTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSubTab(item.id as typeof subTab)}
              aria-current={selected ? "page" : undefined}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs transition-colors ${
                selected
                  ? "font-semibold text-ink underline decoration-ochre decoration-2 underline-offset-[7px]"
                  : "text-ink-dim hover:text-ink"
              }`}
            >
              {Icon && <Icon className="h-3 w-3" />}
              {item.label}
            </button>
          );
        })}
      </div>

      {/* OVERVIEW SUB-TAB */}
      {subTab === "overview" &&
        (loading && !overview ? (
          <div className="py-16 text-center text-xs text-ink-dim">
            Loading engineering context…
          </div>
        ) : !overview ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 border border-iron/30 bg-panel px-4 py-3 text-xs text-iron"
          >
            <span className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              {overviewError || "No engineering context is available for this repository."}
            </span>
            <button
              type="button"
              onClick={() => setOverviewReload((n) => n + 1)}
              className="font-medium underline underline-offset-2 hover:text-ink"
            >
              Try again
            </button>
          </div>
        ) : (
        <div className="space-y-6">
          {/* Key metric ledger */}
          <div className="border border-rule bg-panel">
            <div className="grid grid-cols-2 divide-x divide-y divide-rule-soft sm:grid-cols-4 sm:divide-y-0">
              <div className="px-3 py-2.5">
                <span className="log-label">Indexed docs</span>
                <div className="mt-1 flex items-baseline gap-1.5">
                  <span className="font-mono text-lg font-semibold leading-none tabular-nums text-ink">
                    {overview?.totalDocs ?? 0}
                  </span>
                  <span className="text-2xs text-ink-faint">
                    architecture, READMEs, guides
                  </span>
                </div>
              </div>
              <div className="px-3 py-2.5">
                <span className="log-label">ADRs (decisions)</span>
                <div className="mt-1 flex items-baseline gap-1.5">
                  <span className="font-mono text-lg font-semibold leading-none tabular-nums text-silt">
                    {overview?.totalAdrs ?? 0}
                  </span>
                  <span className="text-2xs text-ink-faint">
                    documented decisions
                  </span>
                </div>
              </div>
              <div className="px-3 py-2.5">
                <span className="log-label">Design constraints</span>
                <div className="mt-1 flex items-baseline gap-1.5">
                  <span
                    className={`font-mono text-lg font-semibold leading-none tabular-nums ${
                      (overview?.totalConstraints ?? 0) > 0
                        ? "text-warn"
                        : "text-ink-dim"
                    }`}
                  >
                    {overview?.totalConstraints ?? 0}
                  </span>
                  <span className="text-2xs text-ink-faint">
                    RFC 2119 invariants
                  </span>
                </div>
              </div>
              <div className="px-3 py-2.5">
                <span className="log-label">Security invariants</span>
                <div className="mt-1 flex items-baseline gap-1.5">
                  <span
                    className={`font-mono text-lg font-semibold leading-none tabular-nums ${
                      (overview?.constraintsByCategory?.security ?? 0) > 0
                        ? "text-iron"
                        : "text-ink-dim"
                    }`}
                  >
                    {overview?.constraintsByCategory?.security ?? 0}
                  </span>
                  <span className="text-2xs text-ink-faint">
                    sanitization &amp; secrets
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Categories Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Category Distribution */}
            <div className="border border-rule bg-panel p-4">
              <h3 className="text-sm font-semibold text-ink mb-4 flex items-center gap-2">
                <Layers className="w-4 h-4 text-verd" />
                Constraints by Domain
              </h3>
              <div className="space-y-3">
                {overview && Object.entries(overview.constraintsByCategory).length > 0 ? (
                  Object.entries(overview.constraintsByCategory).map(([cat, count]) => (
                    <div key={cat} className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-2 text-ink-dim capitalize">
                        {getCategoryIcon(cat)}
                        {cat.replace("_", " ")}
                      </span>
                      <div className="flex items-center gap-3">
                        <div className="w-32 bg-panel-2 rounded-sm h-1.5 overflow-hidden">
                          <div
                            className="bg-verd h-full rounded-sm"
                            style={{
                              width: `${Math.min(
                                100,
                                ((count as number) / (overview.totalConstraints || 1)) * 100
                              )}%`,
                            }}
                          />
                        </div>
                        <span className="text-ink-dim font-mono w-6 text-right">{count}</span>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="text-xs text-ink-dim italic">No constraints indexed yet.</p>
                )}
              </div>
            </div>

            {/* Document Types Distribution */}
            <div className="border border-rule bg-panel p-4">
              <h3 className="text-sm font-semibold text-ink mb-4 flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-silt" />
                Documentation Breakdown
              </h3>
              <div className="space-y-3">
                {overview && Object.entries(overview.docsByType).length > 0 ? (
                  Object.entries(overview.docsByType).map(([docType, count]) => (
                    <div key={docType} className="flex items-center justify-between text-xs">
                      <span className="text-ink-dim uppercase tracking-wider text-2xs font-mono">
                        {docType.replace("_", " ")}
                      </span>
                      <div className="flex items-center gap-3">
                        <div className="w-32 bg-panel-2 rounded-sm h-1.5 overflow-hidden">
                          <div
                            className="bg-silt h-full rounded-sm"
                            style={{
                              width: `${Math.min(
                                100,
                                ((count as number) / (overview.totalDocs || 1)) * 100
                              )}%`,
                            }}
                          />
                        </div>
                        <span className="text-ink-dim font-mono w-6 text-right">{count}</span>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="text-xs text-ink-dim italic">No documents indexed yet.</p>
                )}
              </div>
            </div>
          </div>

          {/* Top Constraints Preview */}
          <div className="border border-rule bg-panel p-4">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-semibold text-ink flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-warn" />
                Critical Architectural Invariants
              </h3>
              <button
                onClick={() => setSubTab("constraints")}
                className="text-xs text-ochre hover:text-ochre-bright flex items-center gap-1"
              >
                View all ({overview?.totalConstraints}) <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 divide-x divide-y divide-rule-soft">
              {overview?.topConstraints?.slice(0, 6).map((c) => (
                <div
                  key={c.id}
                  className="bg-panel p-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`text-3xs px-2 py-0.5 rounded-sm border uppercase ${getLevelBadge(
                        c.level
                      )}`}
                    >
                      {c.level.replace("_", " ")}
                    </span>
                    <span className="text-3xs text-ink-dim flex items-center gap-1 font-mono">
                      {getCategoryIcon(c.category)}
                      {c.category}
                    </span>
                  </div>
                  <p className="text-xs font-medium text-ink line-clamp-1">
                    {humanTitle(c.title, c.statement)}
                  </p>
                  <p className="text-2xs text-ink-dim line-clamp-2 italic">
                    "<HumanText text={c.statement} />"
                  </p>
                  <div className="text-3xs text-ink-dim font-mono pt-1">
                    {c.sourcePath}:{c.lineStart}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ))}

      {/* ADRs SUB-TAB */}
      {subTab === "adrs" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-xs text-ink-dim flex items-center gap-1">
                <Filter className="w-3.5 h-3.5" /> Status:
              </span>
              {["all", "accepted", "proposed", "superseded", "deprecated"].map((st) => (
                <button
                  key={st}
                  onClick={() => setAdrStatusFilter(st)}
                  className={`px-2.5 py-1 text-xs rounded-sm capitalize transition ${
                    adrStatusFilter === st
                      ? "bg-ochre/10 text-ochre border border-ochre/30 font-semibold"
                      : "text-ink-dim hover:text-ink"
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
            <span className="text-xs text-ink-dim">{adrs.length} decisions recorded</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {adrs.map((adr) => (
              <div
                key={adr.id}
                role="button"
                tabIndex={0}
                onClick={() => {
                  setSelectedDocId(adr.id);
                  setSubTab("docs");
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelectedDocId(adr.id);
                    setSubTab("docs");
                  }
                }}
                className="w-full text-left bg-panel hover:bg-well border border-rule hover:border-silt/40 rounded-none p-4 cursor-pointer transition space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <h4 className="min-w-0 flex-1 break-words text-sm font-semibold text-ink">
                    {humanTitle(adr.title, adr.summary)}
                  </h4>
                  <span
                    className={`text-3xs px-2 py-0.5 rounded-sm border uppercase whitespace-nowrap ${getStatusBadge(
                      adr.status
                    )}`}
                  >
                    {adr.status}
                  </span>
                </div>
                {adr.summary && (
                  <p className="break-words text-xs text-ink-dim line-clamp-2">
                    <HumanText text={adr.summary} />
                  </p>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2 text-2xs text-ink-dim pt-1 border-t border-rule-soft font-mono">
                  <span className="break-all">{adr.path}</span>
                  {adr.deciders && (
                    <span className="flex items-center gap-1 text-ink-dim">
                      <User className="w-3 h-3 text-silt" />
                      {adr.deciders}
                    </span>
                  )}
                </div>
              </div>
            ))}
            {adrs.length === 0 && (
              <div className="col-span-2 text-center py-12 text-ink-dim text-xs">
                No Architecture Decision Records matched the selected filter.
              </div>
            )}
          </div>
        </div>
      )}

      {/* DESIGN CONSTRAINTS SUB-TAB */}
      {subTab === "constraints" && (
        <div className="space-y-4">
          {/* Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-panel p-3 rounded-sm border border-rule">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-ink-dim">Domain:</span>
              {[
                "all",
                "security",
                "architecture",
                "performance",
                "testing",
                "data_integrity",
              ].map((cat) => (
                <button
                  key={cat}
                  onClick={() => setConstraintCatFilter(cat)}
                  className={`px-2.5 py-1 text-xs rounded-sm capitalize transition ${
                    constraintCatFilter === cat
                      ? "bg-ochre/10 text-ochre border border-ochre/30 font-semibold"
                      : "text-ink-dim hover:text-ink"
                  }`}
                >
                  {cat.replace("_", " ")}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs text-ink-dim">Level:</span>
              {["all", "must", "must_not", "should"].map((lvl) => (
                <button
                  key={lvl}
                  onClick={() => setConstraintLevelFilter(lvl)}
                  className={`px-2 py-0.5 text-xs rounded-sm uppercase font-mono transition ${
                    constraintLevelFilter === lvl
                      ? "bg-ochre/10 text-ochre border border-ochre/30 font-bold"
                      : "text-ink-dim hover:text-ink"
                  }`}
                >
                  {lvl.replace("_", " ")}
                </button>
              ))}
            </div>
          </div>

          {/* Constraints List */}
          <div className="space-y-3">
            {constraints.map((c) => (
              <div
                key={c.id}
                className="bg-panel border border-rule rounded-sm p-4 space-y-2 hover:border-rule transition"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-3xs px-2 py-0.5 rounded-sm border uppercase ${getLevelBadge(
                        c.level
                      )}`}
                    >
                      {c.level.replace("_", " ")}
                    </span>
                    <span className="text-xs font-semibold text-ink">
                      {humanTitle(c.title, c.statement)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-2xs px-2 py-0.5 rounded-sm bg-panel-2 text-ink-dim flex items-center gap-1.5 capitalize font-mono">
                      {getCategoryIcon(c.category)}
                      {c.category.replace("_", " ")}
                    </span>
                    <span className="text-3xs text-ink-dim font-mono">
                      conf: {Math.round(c.confidence * 100)}%
                    </span>
                  </div>
                </div>

                <div className="text-xs text-ink-dim bg-well p-2.5 rounded-sm border border-rule-soft">
                  <HumanText text={c.statement} />
                </div>

                <div className="flex items-center justify-between text-2xs text-ink-dim font-mono pt-1">
                  <span>
                    Source: {c.sourcePath}
                    {c.lineStart ? ` (lines ${c.lineStart}-${c.lineEnd || c.lineStart})` : ""}
                  </span>
                  <button
                    type="button"
                    disabled={!c.documentId}
                    onClick={() => {
                      if (c.documentId) {
                        setSelectedDocId(c.documentId);
                        setSubTab("docs");
                      }
                    }}
                    className="text-ochre hover:text-ochre-bright flex items-center gap-1 disabled:cursor-not-allowed disabled:text-ink-faint disabled:no-underline"
                  >
                    View Document <ExternalLink className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ))}
            {constraints.length === 0 && (
              <div className="text-center py-12 text-ink-dim text-xs">
                No design constraints matched the selected filters.
              </div>
            )}
          </div>
        </div>
      )}

      {/* DOCUMENT CATALOG SUB-TAB */}
      {subTab === "docs" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Doc List Column */}
          <div className="lg:col-span-1 space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-rule">
              <span className="text-xs font-semibold text-ink-dim">Repository Documents</span>
              <select
                aria-label="Document type filter"
                value={docTypeFilter}
                onChange={(e) => setDocTypeFilter(e.target.value)}
                className="bg-panel border border-rule text-xs rounded-sm px-2 py-1 text-ink-dim"
              >
                <option value="all">All Types</option>
                <option value="readme">README</option>
                <option value="architecture">Architecture</option>
                <option value="adr">ADR</option>
                <option value="testing_guide">Testing</option>
                <option value="design_doc">Design</option>
                <option value="general_doc">General</option>
              </select>
            </div>

            <div className="space-y-2 max-h-[600px] overflow-y-auto pr-1">
              {docs.map((d) => (
                <div
                  key={d.id}
                  role="button"
                  tabIndex={0}
                  aria-pressed={selectedDocId === d.id}
                  onClick={() => setSelectedDocId(d.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelectedDocId(d.id);
                    }
                  }}
                  className={`w-full p-3 rounded-sm border cursor-pointer text-left transition ${
                    selectedDocId === d.id
                      ? "bg-ochre/10 border-ochre/40 text-ink"
                      : "bg-panel border-rule hover:border-rule text-ink-dim"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <span className="min-w-0 flex-1 truncate text-xs font-semibold">
                      {humanTitle(d.title)}
                    </span>
                    <span className="text-3xs px-1.5 py-0.5 rounded-sm bg-panel-2 text-ink-dim uppercase font-mono">
                      {d.docType}
                    </span>
                  </div>
                  <div className="text-2xs text-ink-dim font-mono truncate">{d.path}</div>
                </div>
              ))}
              {docs.length === 0 && (
                <div className="text-center py-8 text-ink-dim text-xs">
                  No documents found.
                </div>
              )}
            </div>
          </div>

          {/* Doc Detail Column */}
          <div className="lg:col-span-2 bg-panel border border-rule rounded-none p-5">
            {docDetailLoading ? (
              <div className="text-center py-20 text-ink-dim text-xs">
                Loading document detail...
              </div>
            ) : docDetailError ? (
              <div role="alert" className="py-16 text-center text-xs text-iron">
                {docDetailError}
              </div>
            ) : selectedDocDetail ? (
              <div className="space-y-5">
                <div className="border-b border-rule pb-3 flex items-start justify-between gap-4">
                  <div>
                    <h3 className="text-base font-bold text-ink">
                      {humanTitle(selectedDocDetail.title)}
                    </h3>
                    <p className="text-xs text-ink-dim font-mono mt-0.5">
                      {selectedDocDetail.path}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-2xs px-2 py-0.5 rounded-sm bg-panel-2 text-ink-dim uppercase font-mono">
                      {selectedDocDetail.docType}
                    </span>
                    {selectedDocDetail.status !== "n/a" && (
                      <span
                        className={`text-2xs px-2 py-0.5 rounded-sm border uppercase ${getStatusBadge(
                          selectedDocDetail.status
                        )}`}
                      >
                        {selectedDocDetail.status}
                      </span>
                    )}
                  </div>
                </div>

                {/* Extracted Constraints in this doc */}
                {selectedDocDetail.constraints && selectedDocDetail.constraints.length > 0 && (
                  <div className="bg-well border border-rule rounded-sm p-3 space-y-2">
                    <h4 className="text-xs font-semibold text-warn flex items-center gap-1.5">
                      <ShieldAlert className="w-3.5 h-3.5" />
                      Extracted Constraints ({selectedDocDetail.constraints.length})
                    </h4>
                    <div className="space-y-1.5">
                      {selectedDocDetail.constraints.map((c) => (
                        <div
                          key={c.id}
                          className="flex items-start gap-2 text-xs text-ink-dim bg-well p-2 rounded-sm"
                        >
                          <span
                            className={`text-3xs px-1.5 py-0.5 rounded-sm border uppercase shrink-0 mt-0.5 ${getLevelBadge(
                              c.level
                            )}`}
                          >
                            {c.level.replace("_", " ")}
                          </span>
                          <div className="flex-1">
                            <span className="font-medium text-ink">
                              {humanTitle(c.title, c.statement)}:{" "}
                            </span>
                            <span className="text-ink-dim">
                              <HumanText text={c.statement} />
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Content Render */}
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-ink-dim uppercase tracking-wider">
                    Document Content
                  </h4>
                  <pre className="text-xs text-ink-dim bg-ground p-4 rounded-sm overflow-x-auto max-h-[450px] font-mono whitespace-pre-wrap leading-relaxed border border-rule">
                    {selectedDocDetail.rawContent}
                  </pre>
                </div>
              </div>
            ) : (
              <div className="text-center py-20 text-ink-dim text-xs">
                Select a document from the left list to inspect its content and constraints.
              </div>
            )}
          </div>
        </div>
      )}

      {/* SEARCH SUB-TAB */}
      {subTab === "search" && (
        <div className="space-y-6">
          <form onSubmit={handleSearch} className="flex gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 absolute left-3 top-3 text-ink-dim" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search across READMEs, architecture docs, ADRs, & design constraints..."
                className="w-full bg-well border border-rule rounded-sm pl-9 pr-4 py-2 text-xs text-ink focus:outline-none focus:border-ochre"
              />
            </div>
            <button
              type="submit"
              disabled={searching || !searchQuery.trim()}
              className="bg-ochre hover:bg-ochre-bright disabled:opacity-50 text-on-accent px-4 py-2 text-xs rounded-sm font-medium transition flex items-center gap-1.5"
            >
              {searching ? "Searching..." : "Search"}
            </button>
          </form>

          {searchError && (
            <div
              role="alert"
              className="flex items-center gap-2 border border-iron/30 bg-panel px-3 py-2 text-xs text-iron"
            >
              <AlertCircle className="h-4 w-4 shrink-0" />
              {searchError}
            </div>
          )}

          {searchResults && (
            <div className="space-y-6">
              <div className="text-xs text-ink-dim">
                Found {searchResults.totalMatches} matches for query:{" "}
                <span className="font-semibold text-ink">"{searchResults.query}"</span>
              </div>

              {/* Matched Constraints */}
              {searchResults.constraints && searchResults.constraints.length > 0 && (
                <div className="space-y-3">
                  <h4 className="text-xs font-semibold text-warn flex items-center gap-1.5">
                    <ShieldAlert className="w-4 h-4" />
                    Matched Constraints ({searchResults.constraints.length})
                  </h4>
                  <div className="space-y-2">
                    {searchResults.constraints.map((c: any) => (
                      <div
                        key={c.id}
                        className="bg-panel border border-rule rounded-sm p-3 space-y-1.5"
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span
                              className={`text-3xs px-2 py-0.5 rounded-sm border uppercase ${getLevelBadge(
                                c.level
                              )}`}
                            >
                              {c.level}
                            </span>
                            <span className="text-xs font-semibold text-ink">
                              {humanTitle(c.title, c.statement)}
                            </span>
                          </div>
                          <span className="text-3xs text-verd font-mono">
                            score: {c.relevance_score}
                          </span>
                        </div>
                        <p className="text-xs text-ink-dim bg-well p-2 rounded-sm">
                          <HumanText text={c.statement} />
                        </p>
                        <div className="text-3xs text-ink-dim font-mono">
                          {c.source_path}:{c.line_start}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Matched Documents */}
              {searchResults.docs && searchResults.docs.length > 0 && (
                <div className="space-y-3">
                  <h4 className="text-xs font-semibold text-silt flex items-center gap-1.5">
                    <BookOpen className="w-4 h-4" />
                    Matched Documents ({searchResults.docs.length})
                  </h4>
                  <div className="space-y-2">
                    {searchResults.docs.map((d: any) => (
                      <div
                        key={d.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => {
                          setSelectedDocId(d.id);
                          setSubTab("docs");
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setSelectedDocId(d.id);
                            setSubTab("docs");
                          }
                        }}
                        className="w-full bg-panel hover:bg-well border border-rule rounded-sm p-3 cursor-pointer text-left transition space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="min-w-0 break-words text-xs font-semibold text-ink">
                            {humanTitle(d.title)}
                          </span>
                          <span className="text-3xs text-verd font-mono">
                            score: {d.relevance_score}
                          </span>
                        </div>
                        <p className="break-words text-xs text-ink-dim line-clamp-2">
                          <HumanText text={d.summary} />
                        </p>
                        <div className="break-all text-3xs text-ink-dim font-mono">{d.path}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
