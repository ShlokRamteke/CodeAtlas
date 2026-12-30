"use client";

import React, { useState, useEffect, useRef, useMemo } from "react";
import {
  Play,
  FileCode,
  Code2,
  Layers,
  GitPullRequest,
  Search,
  Check,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  ShieldCheck,
  Copy,
  X,
  Wrench,
  Database,
  Bug,
  Plus,
  Loader2,
} from "lucide-react";
import type {
  Repository,
  RepositoryFileItem,
  SymbolItem,
  ArchitectureOverview,
  PullRequestItem,
  PreFlightImpactResponse,
  ArchitecturalRole,
} from "@codeatlas/contracts";
import {
  fetchRepositoryFiles,
  fetchRepositorySymbols,
  fetchRepositoryArchitecture,
  fetchRepositoryPullRequests,
  previewInvestigationImpact,
} from "@/lib/api";
import { copyText } from "@/lib/clipboard";

interface InvestigationEntryFlowProps {
  repository: Repository;
  initialTargetPath?: string;
  onRunInvestigation: (params: {
    query: string;
    targetPath?: string;
    targetSymbol?: string;
    targetFiles?: string[];
    diff?: string;
  }) => Promise<void>;
  running: boolean;
  errorMsg: string | null;
}

type SelectorMode = "autocomplete" | "component" | "pull_request";

interface SearchResultItem {
  id: string;
  type: "file" | "symbol";
  title: string;
  subtitle: string;
  filePath: string;
  symbolName?: string;
  kind?: string;
  role?: ArchitecturalRole | null;
  symbolCount?: number;
}

export function InvestigationEntryFlow({
  repository,
  initialTargetPath,
  onRunInvestigation,
  running,
  errorMsg,
}: InvestigationEntryFlowProps) {
  // Selector Mode
  const [selectorMode, setSelectorMode] = useState<SelectorMode>("autocomplete");

  // Repository Data
  const [files, setFiles] = useState<RepositoryFileItem[]>([]);
  const [symbols, setSymbols] = useState<SymbolItem[]>([]);
  const [architecture, setArchitecture] = useState<ArchitectureOverview | null>(null);
  const [openPRs, setOpenPRs] = useState<PullRequestItem[]>([]);
  const [loadingData, setLoadingData] = useState(true);

  // Form inputs
  const [query, setQuery] = useState(
    initialTargetPath ? `Investigate changes in ${initialTargetPath}` : ""
  );
  const [targetPath, setTargetPath] = useState(initialTargetPath || "");
  const [targetSymbol, setTargetSymbol] = useState("");
  const [targetFiles, setTargetFiles] = useState<string[]>(
    initialTargetPath ? [initialTargetPath] : []
  );
  const [diff, setDiff] = useState("");
  const [showDiffInput, setShowDiffInput] = useState(false);

  // Combobox Autocomplete state
  const [searchQuery, setSearchQuery] = useState("");
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Pre-Flight Impact Preview State
  const [impactPreview, setImpactPreview] = useState<PreFlightImpactResponse | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewReload, setPreviewReload] = useState(0);
  const [copiedSummary, setCopiedSummary] = useState(false);

  // Evidence integrity and intent ownership
  const [dataError, setDataError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [queryTouched, setQueryTouched] = useState(false);
  const [undoQuery, setUndoQuery] = useState<string | null>(null);
  const [activePreset, setActivePreset] = useState<string | null>(null);
  const [showAllComponents, setShowAllComponents] = useState(false);
  const [showAllPRs, setShowAllPRs] = useState(false);
  const hasTarget = Boolean(targetPath || targetSymbol || targetFiles.length > 0);

  // Initial target path propagation
  useEffect(() => {
    if (initialTargetPath) {
      setTargetPath(initialTargetPath);
      setTargetFiles([initialTargetPath]);
      if (!query) {
        setQuery(`Investigate changes in ${initialTargetPath}`);
      }
    }
  }, [initialTargetPath]);

  // Load files, symbols, architecture, and open PRs
  useEffect(() => {
    let cancelled = false;
    async function loadRepoIntelligence() {
      setLoadingData(true);
      setDataError(null);
      try {
        const [filesRes, symsRes, archRes, prsRes] = await Promise.all([
          fetchRepositoryFiles(repository.id),
          fetchRepositorySymbols(repository.id),
          fetchRepositoryArchitecture(repository.id),
          fetchRepositoryPullRequests(repository.id, "open"),
        ]);
        if (!cancelled) {
          setFiles(filesRes);
          setSymbols(symsRes);
          setArchitecture(archRes);
          setOpenPRs(prsRes);
        }
      } catch (err) {
        console.error("Failed loading repository intelligence:", err);
        if (!cancelled) {
          setDataError(
            "Couldn't load files, symbols, or pull requests for this repository."
          );
        }
      } finally {
        if (!cancelled) setLoadingData(false);
      }
    }
    loadRepoIntelligence();
    return () => {
      cancelled = true;
    };
  }, [repository.id, reloadToken]);

  // Filtered autocomplete search results
  const searchResults: SearchResultItem[] = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const results: SearchResultItem[] = [];

    // Filter files
    const matchedFiles = files
      .filter((f) => !q || f.path.toLowerCase().includes(q))
      .slice(0, 15)
      .map((f) => ({
        id: `file-${f.id}`,
        type: "file" as const,
        title: f.path,
        subtitle: `${f.language} · ${f.symbolCount} symbols · ${(f.sizeBytes / 1024).toFixed(1)} KB`,
        filePath: f.path,
        symbolCount: f.symbolCount,
      }));

    // Filter symbols
    const matchedSymbols = symbols
      .filter(
        (s) =>
          !q ||
          s.name.toLowerCase().includes(q) ||
          (s.filePath && s.filePath.toLowerCase().includes(q)) ||
          (s.architecturalRole && s.architecturalRole.toLowerCase().includes(q))
      )
      .slice(0, 20)
      .map((s) => ({
        id: `sym-${s.id}`,
        type: "symbol" as const,
        title: s.name,
        subtitle: s.filePath
          ? `in ${s.filePath}${s.lineStart ? `:${s.lineStart}` : ""}`
          : "in target file",
        filePath: s.filePath || "",
        symbolName: s.name,
        kind: s.kind,
        role: s.architecturalRole,
      }));

    // Order: symbols first if typed query matches symbol name directly, else files
    if (q && symbols.some((s) => s.name.toLowerCase().startsWith(q))) {
      results.push(...matchedSymbols, ...matchedFiles);
    } else {
      results.push(...matchedFiles, ...matchedSymbols);
    }

    return results.slice(0, 8);
  }, [searchQuery, files, symbols]);

  const visibleComponents = showAllComponents
    ? architecture?.majorComponents ?? []
    : (architecture?.majorComponents ?? []).slice(0, 4);
  const visiblePRs = showAllPRs ? openPRs : openPRs.slice(0, 3);

  // Close dropdown on outside click
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(e.target as Node) &&
        inputRef.current &&
        !inputRef.current.contains(e.target as Node)
      ) {
        setIsDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Keyboard navigation for combobox
  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!isDropdownOpen && (e.key === "ArrowDown" || e.key === "Enter")) {
      setIsDropdownOpen(true);
      return;
    }

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev < searchResults.length - 1 ? prev + 1 : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev > 0 ? prev - 1 : searchResults.length - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (searchResults[highlightedIndex]) {
        selectSearchResult(searchResults[highlightedIndex]);
      }
    } else if (e.key === "Escape") {
      setIsDropdownOpen(false);
    }
  }

  // Auto-prefill only when the person has not written their own intent.
  function prefillFromTarget(next: string) {
    if (queryTouched) return;
    setUndoQuery(query);
    setQuery(next);
  }

  function selectSearchResult(item: SearchResultItem) {
    setActivePreset(null);
    if (item.type === "file") {
      setTargetPath(item.filePath);
      setTargetSymbol("");
      setTargetFiles([item.filePath]);
      prefillFromTarget(`Refactor ${item.filePath}`);
    } else {
      setTargetSymbol(item.symbolName || "");
      if (item.filePath) {
        setTargetPath(item.filePath);
        setTargetFiles([item.filePath]);
      }
      prefillFromTarget(
        `Refactor ${item.symbolName} in ${item.filePath || "target file"}`
      );
    }
    setSearchQuery("");
    setIsDropdownOpen(false);
  }

  // Component Selection
  function selectComponent(comp: any) {
    const compFiles = comp.files || [];
    const primaryFile = compFiles.length > 0 ? compFiles[0] : comp.path;
    setTargetPath(primaryFile);
    setTargetFiles(compFiles.length > 0 ? compFiles : [primaryFile]);
    setTargetSymbol("");
    setActivePreset(null);
    prefillFromTarget(`Refactor ${comp.name} subsystem`);
  }

  // PR Selection
  function selectPR(pr: PullRequestItem) {
    const prFiles = pr.touchedFiles || [];
    const primaryFile = prFiles.length > 0 ? prFiles[0] : "";
    setTargetPath(primaryFile);
    setTargetFiles(prFiles);
    setTargetSymbol("");
    setActivePreset(null);
    prefillFromTarget(
      `Investigate in-flight PR #${pr.number}: ${pr.title}`
    );
  }

  // Check collision for a PR against currently active targetFiles
  function checkPRCollision(pr: PullRequestItem): boolean {
    if (!pr.touchedFiles || pr.touchedFiles.length === 0) return false;
    if (targetFiles.length === 0 && !targetPath) return false;
    const currentSet = new Set(targetFiles.concat(targetPath ? [targetPath] : []));
    return pr.touchedFiles.some((f) => currentSet.has(f));
  }

  // Intent Presets
  const INTENT_PRESETS = [
    {
      id: "refactor",
      label: "Refactor API",
      icon: Wrench,
      makeQuery: (tgt: string) => `Refactor API contracts and endpoints in ${tgt || "target files"}`,
    },
    {
      id: "migration",
      label: "Schema Migration",
      icon: Database,
      makeQuery: (tgt: string) => `Migrate schema models and database constraints for ${tgt || "target files"}`,
    },
    {
      id: "bugfix",
      label: "Bug Fix",
      icon: Bug,
      makeQuery: (tgt: string) => `Fix defect in ${tgt || "target"} and verify guarding test reachability`,
    },
    {
      id: "add_endpoint",
      label: "Add Endpoint",
      icon: Plus,
      makeQuery: (tgt: string) => `Add new service endpoint and request/response validation in ${tgt || "target"}`,
    },
    {
      id: "security",
      label: "Security Patch",
      icon: ShieldCheck,
      makeQuery: (tgt: string) => `Apply security validation, sanitization, and auth guards to ${tgt || "target"}`,
    },
  ];

  function applyPreset(preset: (typeof INTENT_PRESETS)[0]) {
    if (!hasTarget) return;
    const tgt = targetSymbol || targetPath || targetFiles[0];
    if (!tgt) return;
    setUndoQuery(query);
    setActivePreset(preset.id);
    setQuery(preset.makeQuery(tgt));
  }

  // Keep the highlighted option in the scroll port.
  useEffect(() => {
    if (!isDropdownOpen) return;
    document
      .getElementById(`target-option-${highlightedIndex}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [highlightedIndex, isDropdownOpen]);

  // Debounced Pre-Flight Impact Preview
  useEffect(() => {
    const effectiveTargets = targetFiles.length > 0 ? targetFiles : (targetPath ? [targetPath] : []);
    if (effectiveTargets.length === 0 && !targetSymbol && !diff.trim()) {
      setImpactPreview(null);
      setPreviewError(null);
      setLoadingPreview(false);
      return;
    }

    let cancelled = false;
    setImpactPreview(null);
    setPreviewError(null);
    const timer = setTimeout(async () => {
      setLoadingPreview(true);
      try {
        const preview = await previewInvestigationImpact({
          repositoryId: repository.id,
          query: query.trim() || undefined,
          targetPath: targetPath.trim() || undefined,
          targetSymbol: targetSymbol.trim() || undefined,
          targetFiles: effectiveTargets,
          diff: diff.trim() || undefined,
        });
        if (!cancelled) {
          if (preview) {
            setImpactPreview(preview);
          } else {
            setPreviewError("Couldn't compute the impact preview for this target.");
          }
        }
      } catch (err) {
        console.error("Preview impact failed:", err);
        if (!cancelled) {
          setPreviewError("Couldn't compute the impact preview for this target.");
        }
      } finally {
        if (!cancelled) setLoadingPreview(false);
      }
    }, 350);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [repository.id, targetPath, targetSymbol, JSON.stringify(targetFiles), diff, query, previewReload]);

  async function handleCopyImpactSummary() {
    if (!impactPreview) return;
    const br = impactPreview.blastRadius;
    const gt = impactPreview.guardingTests;
    const cr = impactPreview.changeRisk;
    const co = impactPreview.concurrentOverlaps;

    const summaryText = `### ⚡ Pre-Flight Impact Summary
- **Targets**: ${impactPreview.targetFiles.join(", ") || targetSymbol || "None"}
- **Blast Radius**: ${br.total_affected_count ?? 0} affected files (${(br.upstream_callers || []).length} upstream callers)
- **Guarding Tests**: ${gt.total_guarding_tests ?? 0} suites (${(gt.untested_changes || []).length} untested files)
- **Change Risk**: ${cr.risk_level ?? "MODERATE"} (Defect Pressure: ${(cr.defect_pressure ?? 0).toFixed(2)})
- **In-Flight PR Collisions**: ${co.overlapping_pr_count ?? 0} open PRs`;

    if (!(await copyText(summaryText))) return;
    setCopiedSummary(true);
    setTimeout(() => setCopiedSummary(false), 2000);
  }

  async function submit() {
    if (!query.trim() || !hasTarget || running) return;
    await onRunInvestigation({
      query: query.trim(),
      targetPath: targetPath.trim() || undefined,
      targetSymbol: targetSymbol.trim() || undefined,
      targetFiles: targetFiles.length > 0 ? targetFiles : undefined,
      diff: diff.trim() || undefined,
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    await submit();
  }

  function resetForm() {
    setQuery("");
    setTargetPath("");
    setTargetSymbol("");
    setTargetFiles([]);
    setDiff("");
    setShowDiffInput(false);
    setQueryTouched(false);
    setUndoQuery(null);
    setActivePreset(null);
    setImpactPreview(null);
    setPreviewError(null);
    setSearchQuery("");
  }

  return (
    <div className="space-y-5 border border-rule bg-panel p-5">
      {/* Target type + reset */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rule-soft pb-3">
        <div
          role="group"
          aria-label="Choose a target type"
          className="flex flex-wrap items-center gap-1"
        >
          {[
            { id: "autocomplete" as const, label: "File or symbol", icon: Search },
            { id: "component" as const, label: "Component", icon: Layers },
            {
              id: "pull_request" as const,
              label: "Open pull request",
              icon: GitPullRequest,
            },
          ].map((mode) => {
            const Icon = mode.icon;
            const selected = selectorMode === mode.id;
            return (
              <button
                key={mode.id}
                type="button"
                aria-pressed={selected}
                onClick={() => setSelectorMode(mode.id)}
                className={`flex min-h-[44px] items-center gap-1.5 rounded-sm px-2.5 py-2 text-xs transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ochre ${
                  selected
                    ? "bg-ochre/10 font-semibold text-ochre"
                    : "text-ink-dim hover:bg-panel-2 hover:text-ink"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span className="whitespace-nowrap">{mode.label}</span>
                {mode.id === "pull_request" && openPRs.length > 0 && (
                  <span
                    className={`font-mono text-3xs tabular-nums ${
                      selected ? "text-ochre" : "text-ink-faint"
                    }`}
                  >
                    {openPRs.length}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="submit"
            form="investigation-form"
            disabled={running || !query.trim() || !hasTarget}
            title={!hasTarget ? "Choose a target first" : undefined}
            className="flex min-h-[44px] items-center justify-center gap-2 rounded-sm border border-ochre bg-ochre px-3 py-2 text-xs font-medium text-on-accent transition-colors hover:bg-ochre-bright disabled:border-rule disabled:bg-panel-2 disabled:text-ink-faint"
          >
            {running ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span className="hidden sm:inline">Running…</span>
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>Run investigation</span>
              </>
            )}
          </button>
          {(hasTarget || query || diff) && (
            <button
              type="button"
              onClick={resetForm}
              className="text-2xs font-medium text-ink-dim underline decoration-rule underline-offset-2 hover:text-ink"
            >
              Start over
            </button>
          )}
        </div>
      </div>

      {/* Target Selector Body depending on Mode */}
      <div className="space-y-4">
        {dataError && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 border border-iron/30 bg-panel px-3 py-2 text-xs text-iron"
          >
            <span className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              {dataError}
            </span>
            <button
              type="button"
              onClick={() => setReloadToken((t) => t + 1)}
              className="font-medium underline underline-offset-2 hover:text-ink"
            >
              Try again
            </button>
          </div>
        )}
        {/* MODE 1: Accessible Autocomplete Combobox */}
        {selectorMode === "autocomplete" && (
          <div className="space-y-2">
            <label
              htmlFor="target-search"
              className="block text-xs font-medium text-ink"
            >
              Find a file or symbol
            </label>
            <div className="relative">
              <div className="relative flex items-center">
                <Search className="w-4 h-4 text-ink-faint absolute left-3 pointer-events-none" />
                <input
                  autoComplete="off"
                  spellCheck={false}
                  ref={inputRef}
                  id="target-search"
                  type="text"
                  role="combobox"
                  aria-expanded={isDropdownOpen}
                  aria-autocomplete="list"
                  aria-haspopup="listbox"
                  aria-controls="target-autocomplete-list"
                  aria-activedescendant={
                    isDropdownOpen && searchResults[highlightedIndex]
                      ? `target-option-${highlightedIndex}`
                      : undefined
                  }
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setIsDropdownOpen(true);
                    setHighlightedIndex(0);
                  }}
                  onFocus={() => setIsDropdownOpen(true)}
                  onKeyDown={handleKeyDown}
                  placeholder={
                    loadingData
                      ? "Loading files and symbols…"
                      : "Search by file path, symbol, or role"
                  }
                  className="w-full pl-9 pr-8 py-2 text-xs rounded-sm bg-well border border-rule focus:outline-none focus:ring-2 focus:ring-ochre/50 text-ink placeholder:text-ink-faint font-mono"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      inputRef.current?.focus();
                    }}
                    className="absolute right-2.5 p-1 text-ink-faint hover:text-ink-dim"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Combobox Dropdown */}
              {isDropdownOpen && (
                <div
                  ref={dropdownRef}
                  id="target-autocomplete-list"
                  role="listbox"
                  className="mt-1.5 border border-rule bg-well divide-y divide-rule/40"
                >
                  {searchResults.length === 0 ? (
                    <div className="p-4 text-center text-xs text-ink-faint">
                      No files or symbols match.
                    </div>
                  ) : (
                    searchResults.map((item, idx) => {
                      const isHighlighted = idx === highlightedIndex;
                      return (
                        <div
                          key={item.id}
                          id={`target-option-${idx}`}
                          role="option"
                          aria-selected={isHighlighted}
                          tabIndex={-1}
                          onClick={() => selectSearchResult(item)}
                          onMouseEnter={() => setHighlightedIndex(idx)}
                          className={`p-2.5 text-xs cursor-pointer flex items-center justify-between gap-3 transition-colors ${
                            isHighlighted
                              ? "bg-ochre/20 text-ink"
                              : "text-ink-dim hover:bg-panel"
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            {item.type === "file" ? (
                              <FileCode className="w-4 h-4 text-silt flex-shrink-0" />
                            ) : (
                              <Code2 className="w-4 h-4 text-ochre flex-shrink-0" />
                            )}
                            <div className="truncate">
                              <span className="font-semibold text-ink">{item.title}</span>
                              <span className="ml-2 text-2xs text-ink-dim truncate">
                                {item.subtitle}
                              </span>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 flex-shrink-0">
                            {item.role && (
                              <span className="px-1.5 py-0.5 rounded-sm text-3xs font-mono bg-silt/10 text-silt border border-silt/20">
                                {item.role}
                              </span>
                            )}
                            {item.kind && (
                              <span className="px-1.5 py-0.5 rounded-sm text-3xs font-mono bg-panel-2 text-ink-dim">
                                {item.kind}
                              </span>
                            )}
                            <span className="text-2xs uppercase font-mono px-1 rounded-sm bg-panel-2 text-ink-dim">
                              {item.type}
                            </span>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* MODE 2: Component-Scoped Selector */}
        {selectorMode === "component" && (
          <div className="space-y-2">
            <label className="block text-xs font-medium text-ink">
              Pick a component
            </label>
            {!architecture || architecture.majorComponents.length === 0 ? (
              <div className="p-4 bg-well border border-rule text-xs text-ink-faint italic text-center">
                No components indexed for this repository.
              </div>
            ) : (
              <>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {visibleComponents.map((comp) => {
                  const isSelected = targetPath === comp.path || targetFiles.includes(comp.path);
                  return (
                    <button
                      key={comp.name}
                      type="button"
                      onClick={() => selectComponent(comp)}
                      className={`min-h-[56px] p-2.5 rounded-sm border text-left transition-colors flex flex-col justify-between gap-1.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ochre ${
                        isSelected
                          ? "bg-ochre/20 border-ochre/50 text-ink"
                          : "bg-well border-rule text-ink-dim hover:bg-panel-2"
                      }`}
                    >
                      <div className="flex items-center justify-between w-full">
                        <span className="font-semibold text-xs text-ink truncate">
                          {comp.name}
                        </span>
                        {comp.dominantRole && (
                          <span className="px-1.5 py-0.5 rounded-sm text-3xs font-mono bg-silt/10 text-silt">
                            {comp.dominantRole}
                          </span>
                        )}

                      </div>
                      <div className="text-2xs text-ink-dim flex items-center gap-3">
                        <span>{comp.fileCount ?? 0} files</span>
                        <span>&bull;</span>
                        <span>{comp.symbolCount ?? 0} symbols</span>
                      </div>
                    </button>
                  );
                })}
              </div>
              {(architecture?.majorComponents.length ?? 0) > 4 && (
                <button
                  type="button"
                  onClick={() => setShowAllComponents((v) => !v)}
                  className="text-2xs font-medium text-ochre underline decoration-ochre/40 underline-offset-2 hover:decoration-ochre"
                >
                  {showAllComponents
                    ? "Show fewer components"
                    : `Show all ${architecture?.majorComponents.length} components`}
                </button>
              )}
              </>
            )}
          </div>
        )}

        {/* MODE 3: In-Flight PR Selector */}
        {selectorMode === "pull_request" && (
          <div className="space-y-2">
            <label className="block text-xs font-medium text-ink">
              Pick an open pull request
            </label>
            {openPRs.length === 0 ? (
              <div className="p-4 bg-well border border-rule text-xs text-ink-faint italic text-center">
                No open pull requests recorded for this repository.
              </div>
            ) : (
              <div className="space-y-2">
                {visiblePRs.map((pr) => {
                  const isColliding = checkPRCollision(pr);
                  const isSelected = query.includes(`PR #${pr.number}`);
                  return (
                    <button
                      key={pr.id}
                      type="button"
                      onClick={() => selectPR(pr)}
                      className={`min-h-[56px] w-full p-2.5 rounded-sm border text-left transition-colors flex items-center justify-between gap-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ochre ${
                        isSelected
                          ? "bg-ochre/20 border-ochre/50 text-ink"
                          : "bg-well border-rule text-ink-dim hover:bg-panel-2"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-ochre font-bold">#{pr.number}</span>
                          <span className="font-medium text-ink truncate">{pr.title}</span>
                        </div>
                        <div className="text-2xs text-ink-dim flex items-center gap-2 mt-0.5">
                          <span>by @{pr.author}</span>
                          <span>&bull;</span>
                          <span className="font-mono text-ink-dim truncate max-w-[120px]">
                            {pr.headBranch || "branch"}
                          </span>
                          <span>&bull;</span>
                          <span>{(pr.touchedFiles || []).length} files</span>
                        </div>
                      </div>

                      {isColliding && (
                        <div className="flex items-center gap-1 px-2 py-1 rounded-sm bg-panel border border-warn/30 text-warn text-3xs font-mono flex-shrink-0">
                          <AlertTriangle className="w-3 h-3" />
                          <span>Collision risk</span>
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
            {openPRs.length > 3 && (
              <button
                type="button"
                onClick={() => setShowAllPRs((v) => !v)}
                className="text-2xs font-medium text-ochre underline decoration-ochre/40 underline-offset-2 hover:decoration-ochre"
              >
                {showAllPRs
                  ? "Show fewer pull requests"
                  : `Show all ${openPRs.length} open pull requests`}
              </button>
            )}
          </div>
        )}

        {/* Active Target Chips */}
        {hasTarget && (
          <div className="flex flex-wrap items-center gap-2 border border-rule bg-well px-3 py-2">
            <span className="text-xs font-medium text-ink">Target</span>
            {targetSymbol && (
              <span className="inline-flex items-center gap-1.5 border border-rule bg-panel px-2 py-1 text-xs font-mono text-ink">
                <Code2 className="h-3.5 w-3.5 text-ochre" />
                <span>{targetSymbol}</span>
                <button
                  type="button"
                  aria-label={`Remove symbol target ${targetSymbol}`}
                  onClick={() => setTargetSymbol("")}
                  className="text-ink-faint hover:text-ink"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            )}
            {targetPath && (
              <span className="inline-flex items-center gap-1.5 border border-rule bg-panel px-2 py-1 text-xs font-mono text-ink">
                <FileCode className="h-3.5 w-3.5 text-silt" />
                <span className="max-w-[220px] truncate" title={targetPath}>
                  {targetPath}
                </span>
                <button
                  type="button"
                  aria-label={`Remove file target ${targetPath}`}
                  onClick={() => {
                    setTargetPath("");
                    setTargetFiles([]);
                  }}
                  className="text-ink-faint hover:text-ink"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            )}
            {targetFiles.length > 1 && (
              <span
                className="border border-rule bg-panel px-2 py-1 text-2xs font-mono text-ink-dim"
                title={targetFiles.slice(1).join("\n")}
              >
                +{targetFiles.length - 1} more files
              </span>
            )}
          </div>
        )}

        {/* Examples appear only after a target resolves */}
        {hasTarget && (
          <div className="space-y-1">
            <label
              htmlFor="intent-example"
              className="block text-xs font-medium text-ink"
            >
              Start from an example
            </label>
            <select
              id="intent-example"
              value={activePreset ?? ""}
              onChange={(e) => {
                const preset = INTENT_PRESETS.find((p) => p.id === e.target.value);
                if (preset) applyPreset(preset);
              }}
              className="w-full border border-rule bg-well px-2.5 py-2 text-xs text-ink focus:outline-none focus:ring-2 focus:ring-ochre/50"
            >
              <option value="">Choose an example…</option>
              {INTENT_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
        )}
        {/* Change intent */}
        <form
          id="investigation-form"
          onSubmit={handleSubmit}
          className="space-y-4 pt-1"
        >
          <div>
            <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
              <label
                htmlFor="change-intent"
                className="text-xs font-medium text-ink"
              >
                What are you changing?{" "}
                <span className="font-normal text-ink-faint">(required)</span>
              </label>
              {undoQuery !== null && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery(undoQuery);
                    setUndoQuery(null);
                    setActivePreset(null);
                  }}
                  className="text-2xs font-medium text-ochre underline decoration-ochre/40 underline-offset-2 hover:decoration-ochre"
                >
                  Undo suggestion
                </button>
              )}
            </div>
            <textarea
              id="change-intent"
              rows={3}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setQueryTouched(true);
                setActivePreset(null);
              }}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  submit();
                }
              }}
              placeholder="Describe the change in your own words"
              aria-describedby="intent-hint"
              className="w-full px-3.5 py-2.5 text-xs rounded-sm bg-well border border-rule focus:outline-none focus:ring-2 focus:ring-ochre/50 text-ink placeholder:text-ink-faint resize-none font-sans"
            />
            <p id="intent-hint" className="mt-1 text-2xs text-ink-faint">
              Cmd/Ctrl + Enter runs it. The selected target supplies the file or
              symbol.
            </p>
          </div>

          {/* Optional diff */}
          <div>
            <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
              <label
                htmlFor="change-diff"
                className="text-xs font-medium text-ink"
              >
                Paste a diff{" "}
                <span className="font-normal text-ink-faint">(optional)</span>
              </label>
              <button
                type="button"
                onClick={() => setShowDiffInput(!showDiffInput)}
                className="text-2xs font-medium text-ochre underline decoration-ochre/40 underline-offset-2 hover:decoration-ochre"
              >
                {showDiffInput ? "Remove diff" : "Add diff"}
              </button>
            </div>
            {showDiffInput && (
              <>
                <textarea
                  id="change-diff"
                  rows={4}
                  value={diff}
                  onChange={(e) => setDiff(e.target.value)}
                  placeholder="Paste a unified diff to include change size and risk"
                  className="w-full px-3 py-2 text-xs rounded-sm bg-well border border-rule focus:outline-none focus:ring-2 focus:ring-ochre/50 text-ink font-mono placeholder:text-ink-faint resize-y"
                />
                <p className="mt-1 text-2xs text-ink-faint">
                  Adds change-size and defect-pressure detail to the preview.
                </p>
              </>
            )}
          </div>

          {/* Impact preview: reserved strip, always present once there is a target */}
          {(hasTarget || diff.trim()) && (
            <div className="min-h-[148px] border border-rule bg-panel">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule px-3 py-2">
                <span className="text-xs font-semibold text-ink">
                  Impact preview
                </span>
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-2xs text-ink-faint">No model call</span>
                  {impactPreview && (
                    <button
                      type="button"
                      onClick={handleCopyImpactSummary}
                      className="flex items-center gap-1 text-2xs font-medium text-ink-dim underline decoration-rule underline-offset-2 hover:text-ink"
                    >
                      {copiedSummary ? (
                        <>
                          <Check className="w-3 h-3 text-verd" />
                          <span className="text-verd" role="status" aria-live="polite">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>Copy summary</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>

              <div className="p-3">
                {previewError ? (
                  <div
                    role="alert"
                    className="flex flex-wrap items-center justify-between gap-2 border border-iron/30 px-3 py-2 text-xs text-iron"
                  >
                    <span className="flex items-center gap-2">
                      <AlertCircle className="h-4 w-4 shrink-0" />
                      {previewError}
                    </span>
                    <button
                      type="button"
                      onClick={() => setPreviewReload((n) => n + 1)}
                      className="font-medium underline underline-offset-2 hover:text-ink"
                    >
                      Try again
                    </button>
                  </div>
                ) : loadingPreview ? (
                  <div className="flex h-24 items-center justify-center gap-2 text-xs text-ink-dim">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Computing blast radius, tests, and risk…</span>
                  </div>
                ) : impactPreview ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 divide-x divide-y divide-rule-soft border border-rule">
                      <div className="flex flex-col justify-between p-2.5">
                        <span className="text-2xs text-ink-dim">
                          Blast radius
                        </span>
                        <div className="mt-1 text-lg font-semibold text-ink">
                          {impactPreview.blastRadius.total_affected_count ?? 0}
                          <span className="ml-1 text-2xs font-normal text-ink-dim">
                            files
                          </span>
                        </div>
                        <span className="mt-0.5 truncate text-2xs text-ink-dim">
                          {(impactPreview.blastRadius.upstream_callers || []).length}{" "}
                          callers
                        </span>
                      </div>

                      <div className="flex flex-col justify-between p-2.5">
                        <span className="text-2xs text-ink-dim">
                          Guarding tests
                        </span>
                        <div className="mt-1 text-lg font-semibold text-ink">
                          {impactPreview.guardingTests.total_guarding_tests ?? 0}
                          <span className="ml-1 text-2xs font-normal text-ink-dim">
                            suites
                          </span>
                        </div>
                        <div className="mt-0.5">
                          {(impactPreview.guardingTests.untested_changes || [])
                            .length === 0 ? (
                            <span className="text-2xs text-verd">Guarded</span>
                          ) : (
                            <span className="text-2xs text-iron">
                              Untested gap
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-col justify-between p-2.5">
                        <span className="text-2xs text-ink-dim">
                          Change risk
                        </span>
                        <div className="mt-1">
                          <span
                            className={`border px-2 py-0.5 text-xs font-semibold ${
                              impactPreview.changeRisk.risk_level === "LOW"
                                ? "border-verd/40 bg-verd/10 text-verd"
                                : impactPreview.changeRisk.risk_level ===
                                    "MODERATE"
                                  ? "border-warn/40 bg-panel text-warn"
                                  : "border-iron/40 bg-panel text-iron"
                            }`}
                          >
                            {impactPreview.changeRisk.risk_level || "LOW"}
                          </span>
                        </div>
                        <span className="mt-0.5 text-2xs text-ink-dim">
                          Defect{" "}
                          {(impactPreview.changeRisk.defect_pressure ?? 0).toFixed(
                            1
                          )}
                        </span>
                      </div>

                      <div className="flex flex-col justify-between p-2.5">
                        <span className="text-2xs text-ink-dim">Open PRs</span>
                        <div className="mt-1">
                          <span
                            className={`border px-2 py-0.5 text-xs font-semibold ${
                              (impactPreview.concurrentOverlaps
                                .overlapping_pr_count ?? 0) === 0
                                ? "border-verd/40 bg-verd/10 text-verd"
                                : "border-warn/40 bg-panel text-warn"
                            }`}
                          >
                            {impactPreview.concurrentOverlaps
                              .overlapping_pr_count ?? 0}{" "}
                            overlapping
                          </span>
                        </div>
                        <span className="mt-0.5 text-2xs text-ink-dim">
                          {impactPreview.governingConstraintsCount} invariants
                        </span>
                      </div>
                    </div>

                    {(impactPreview.guardingTests.untested_changes || []).length >
                      0 && (
                      <div className="flex items-center gap-2 border border-iron/30 px-2.5 py-2 text-xs text-iron">
                        <AlertCircle className="h-4 w-4 shrink-0" />
                        <span>
                          Untested change on{" "}
                          <span className="font-mono font-semibold">
                            {(impactPreview.guardingTests.untested_changes || [])
                              .map((u) => u.target_file)
                              .join(", ")}
                          </span>
                        </span>
                      </div>
                    )}

                    {(impactPreview.concurrentOverlaps.overlapping_prs || [])
                      .length > 0 && (
                      <div className="flex items-center gap-2 border border-warn/30 px-2.5 py-2 text-xs text-warn">
                        <AlertTriangle className="h-4 w-4 shrink-0" />
                        <span>
                          Overlaps with{" "}
                          {(impactPreview.concurrentOverlaps.overlapping_prs || [])
                            .map((p) => (
                              <span
                                key={p.pr_number}
                                className="mr-1.5 font-mono font-semibold"
                              >
                                #{p.pr_number} (@{p.pr_author})
                              </span>
                            ))}
                        </span>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="py-8 text-center text-xs text-ink-faint">
                    Select a target to preview its blast radius, guarding tests,
                    and risk.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Error Message */}
          {errorMsg && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 border border-iron/30 bg-panel px-3 py-2 text-xs text-iron"
            >
              <span className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                {errorMsg}
              </span>
              <button
                type="button"
                onClick={() => submit()}
                className="font-medium underline underline-offset-2 hover:text-ink"
              >
                Try again
              </button>
            </div>
          )}

        </form>
      </div>
    </div>
  );
}
