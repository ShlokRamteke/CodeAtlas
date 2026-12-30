"use client";

import React, { useEffect, useState } from "react";
import {
  Layers,
  Box,
  Network,
  Download,
  Copy,
  Check,
  FileText,
  Sparkles,
  Database,
  Cpu,
  Share2,
  ExternalLink,
  ShieldCheck,
  ArrowRight,
  FolderTree,
  Code2,
  RefreshCw,
  Eye,
} from "lucide-react";
import type { C4ArchitectureExport } from "@codeatlas/contracts";
import { fetchRepositoryC4Architecture, exportRepositoryArchitectureUrl } from "@/lib/api";
import { copyText } from "@/lib/clipboard";
import { HumanText } from "./HumanText";
import { MermaidViewer } from "./MermaidViewer";
import { MarkdownRenderer } from "./MarkdownRenderer";

interface C4ArchitectureViewerProps {
  repositoryId: string;
  repositoryName: string;
  majorComponents?: Array<{ name: string; path: string }>;
}

export function C4ArchitectureViewer({
  repositoryId,
  repositoryName,
  majorComponents = [],
}: C4ArchitectureViewerProps) {
  const [c4Data, setC4Data] = useState<C4ArchitectureExport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedComponent, setSelectedComponent] = useState<string>("");
  const [activeDiagramLevel, setActiveDiagramLevel] = useState<
    "context" | "container" | "component" | "flowchart" | "markdown"
  >("flowchart");
  const [markdownViewMode, setMarkdownViewMode] = useState<"rendered" | "source">("rendered");
  const [copiedDiagram, setCopiedDiagram] = useState(false);
  const [copiedMarkdown, setCopiedMarkdown] = useState(false);
  const [expandedContainer, setExpandedContainer] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function loadC4() {
      setLoading(true);
      setError(null);
      try {
        const data = await fetchRepositoryC4Architecture(repositoryId, selectedComponent || undefined);
        if (cancelled) return;
        if (data) {
          setC4Data(data);
          if (data.containers && data.containers.length > 0) {
            setExpandedContainer(data.containers[0].id);
          } else {
            setExpandedContainer(null);
          }
        } else {
          setError("Failed to generate C4 architectural export.");
        }
      } catch (err: any) {
        if (!cancelled) {
          setError(err?.message || "An error occurred fetching C4 architecture.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadC4();
    return () => {
      cancelled = true;
    };
  }, [repositoryId, selectedComponent, reloadKey]);

  const getCurrentDiagramCode = (): string => {
    if (!c4Data || !c4Data.diagrams) return "";
    const d = c4Data.diagrams;
    switch (activeDiagramLevel) {
      case "context":
        return d.context_mermaid || d.contextMermaid || "";
      case "container":
        return d.container_mermaid || d.containerMermaid || "";
      case "component":
        return d.component_mermaid || d.componentMermaid || "";
      case "flowchart":
        return d.flowchart_mermaid || d.flowchartMermaid || "";
      case "markdown":
        return c4Data.markdown_export || c4Data.markdownExport || "";
      default:
        return d.flowchart_mermaid || d.flowchartMermaid || "";
    }
  };

  const getDiagramTitle = (): string => {
    switch (activeDiagramLevel) {
      case "flowchart":
        return "System Dependency Flowchart";
      case "context":
        return "C4 Level 1: System Context Diagram";
      case "container":
        return "C4 Level 2: Container Diagram";
      case "component":
        return "C4 Level 3: Component Diagram";
      default:
        return "Architecture Diagram";
    }
  };

  const handleCopy = async (text: string, setCopied: (v: boolean) => void) => {
    if (!(await copyText(text))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-20 space-y-4">
        <RefreshCw className="w-8 h-8 text-ochre animate-spin" />
        <div className="text-sm text-ink-dim">
          Synthesizing C4 container models &amp; Mermaid architecture diagrams...
        </div>
      </div>
    );
  }

  if (error || !c4Data) {
    return (
      <div role="alert" className="p-8 rounded-none bg-panel border border-rule text-center space-y-3">
        <div className="text-iron text-sm font-semibold">Architecture Export Unavailable</div>
        <p className="text-xs text-ink-dim max-w-md mx-auto">
          {error || "Unable to extract C4 models for this repository."}
        </p>
        <button
          type="button"
          onClick={() => setReloadKey((key) => key + 1)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-sm border border-rule bg-panel-2 text-xs font-medium text-ink hover:bg-rule transition"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Try again
        </button>
      </div>
    );
  }

  const containers = c4Data.containers || [];
  const components = c4Data.components || [];
  const relationships = c4Data.relationships || [];
  const constraints = c4Data.constraints || [];
  const persons = c4Data.persons || [];
  const systems = c4Data.systems || [];

  return (
    <div className="space-y-6">
      {/* 1. Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4 p-5 rounded-none bg-panel border border-rule">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-base font-semibold text-ink flex items-center gap-2">
              <Layers className="w-5 h-5 text-ochre" />
              C4 Architecture &amp; Dependency Export
            </h3>
            <span className="text-2xs font-mono px-2 py-0.5 rounded-sm bg-ochre/10 text-ochre border border-ochre/20">
              Portable C4 Model
            </span>
          </div>
          <p className="text-xs text-ink-dim mt-1">
            System Context, Container boundaries, Component structures, and standard Mermaid diagrams.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Scope Selector */}
          {majorComponents.length > 0 && (
            <select
              aria-label="C4 diagram scope"
              value={selectedComponent}
              onChange={(e) => setSelectedComponent(e.target.value)}
              className="bg-well border border-rule text-ink text-xs rounded-sm px-3 py-1.5 focus:outline-none focus:border-ochre font-mono"
            >
              <option value="">Full System Scope</option>
              {majorComponents.map((c) => (
                <option key={c.path} value={c.path}>
                  Scope: {c.name}
                </option>
              ))}
            </select>
          )}

          {/* Download Markdown */}
          <a
            href={exportRepositoryArchitectureUrl(repositoryId, "markdown", selectedComponent || undefined)}
            download={`${repositoryName}_architecture.md`}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-sm bg-ochre hover:bg-ochre-bright text-on-accent text-xs font-medium transition"
          >
            <Download className="w-3.5 h-3.5" />
            Download ARCHITECTURE.md
          </a>

          {/* Download JSON */}
          <a
            href={exportRepositoryArchitectureUrl(repositoryId, "json", selectedComponent || undefined)}
            download={`${repositoryName}_c4.json`}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-sm bg-panel-2 hover:bg-rule text-ink text-xs font-medium transition border border-rule"
          >
            <Code2 className="w-3.5 h-3.5" />
            Export JSON
          </a>
        </div>
      </div>

      {/* 2. C4 High-Level Summary Stats */}
      <div className="grid grid-cols-2 divide-x divide-y divide-rule-soft border border-rule bg-panel sm:grid-cols-4 sm:divide-y-0">
        <div className="p-3.5">
          <div className="flex items-center gap-2 text-ink-dim text-xs mb-1">
            <Box className="w-3.5 h-3.5 text-ochre" />
            Containers
          </div>
          <div className="text-lg font-bold text-ink">{containers.length}</div>
          <div className="text-2xs text-ink-faint">Deployable Units</div>
        </div>

        <div className="p-3.5">
          <div className="flex items-center gap-2 text-ink-dim text-xs mb-1">
            <Cpu className="w-3.5 h-3.5 text-silt" />
            Components
          </div>
          <div className="text-lg font-bold text-ink">{components.length}</div>
          <div className="text-2xs text-ink-faint">Modular Subsystems</div>
        </div>

        <div className="p-3.5">
          <div className="flex items-center gap-2 text-ink-dim text-xs mb-1">
            <Network className="w-3.5 h-3.5 text-verd" />
            Relationships
          </div>
          <div className="text-lg font-bold text-ink">{relationships.length}</div>
          <div className="text-2xs text-ink-faint">Verified Edge Links</div>
        </div>

        <div className="p-3.5">
          <div className="flex items-center gap-2 text-ink-dim text-xs mb-1">
            <ShieldCheck className="w-3.5 h-3.5 text-warn" />
            Invariants &amp; Docs
          </div>
          <div className="text-lg font-bold text-ink">{constraints.length}</div>
          <div className="text-2xs text-ink-faint">Design Invariants</div>
        </div>
      </div>

      {/* 3. Diagram Level Switcher & Viewer */}
      <div className="border border-rule bg-panel overflow-hidden">
        <div className="flex flex-wrap items-center justify-between border-b border-rule bg-panel px-4 py-2.5 gap-2">
          {/* Level Switcher Buttons */}
          <div className="flex items-center gap-1.5 overflow-x-auto">
            <button
              onClick={() => setActiveDiagramLevel("flowchart")}
              className={`px-3 py-1.5 rounded-sm text-xs font-medium transition flex items-center gap-1.5 ${
                activeDiagramLevel === "flowchart"
                  ? "bg-ochre/10 text-ochre border border-ochre/30 font-semibold"
                  : "text-ink-dim hover:text-ink hover:bg-panel-2/60"
              }`}
            >
              <Share2 className="w-3.5 h-3.5" />
              Dependency Flowchart
            </button>
            <button
              onClick={() => setActiveDiagramLevel("context")}
              className={`px-3 py-1.5 rounded-sm text-xs font-medium transition flex items-center gap-1.5 ${
                activeDiagramLevel === "context"
                  ? "bg-ochre/10 text-ochre border border-ochre/30 font-semibold"
                  : "text-ink-dim hover:text-ink hover:bg-panel-2/60"
              }`}
            >
              <Box className="w-3.5 h-3.5" />
              L1: System Context
            </button>
            <button
              onClick={() => setActiveDiagramLevel("container")}
              className={`px-3 py-1.5 rounded-sm text-xs font-medium transition flex items-center gap-1.5 ${
                activeDiagramLevel === "container"
                  ? "bg-ochre/10 text-ochre border border-ochre/30 font-semibold"
                  : "text-ink-dim hover:text-ink hover:bg-panel-2/60"
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              L2: Container Diagram
            </button>
            <button
              onClick={() => setActiveDiagramLevel("component")}
              className={`px-3 py-1.5 rounded-sm text-xs font-medium transition flex items-center gap-1.5 ${
                activeDiagramLevel === "component"
                  ? "bg-ochre/10 text-ochre border border-ochre/30 font-semibold"
                  : "text-ink-dim hover:text-ink hover:bg-panel-2/60"
              }`}
            >
              <Cpu className="w-3.5 h-3.5" />
              L3: Component Diagram
            </button>
            <button
              onClick={() => setActiveDiagramLevel("markdown")}
              className={`px-3 py-1.5 rounded-sm text-xs font-medium transition flex items-center gap-1.5 ${
                activeDiagramLevel === "markdown"
                  ? "bg-ochre/10 text-ochre border border-ochre/30 font-semibold"
                  : "text-ink-dim hover:text-ink hover:bg-panel-2/60"
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              Markdown Specification
            </button>
          </div>

          {/* Controls for Markdown view */}
          {activeDiagramLevel === "markdown" && (
            <div className="flex items-center gap-2">
              <div className="flex items-center rounded-sm bg-panel p-0.5 border border-rule text-xs">
                <button
                  onClick={() => setMarkdownViewMode("rendered")}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-sm transition ${
                    markdownViewMode === "rendered"
                      ? "bg-ochre/10 text-ochre border border-ochre/30 font-medium"
                      : "text-ink-dim hover:text-ink"
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  Rendered Document
                </button>
                <button
                  onClick={() => setMarkdownViewMode("source")}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-sm transition ${
                    markdownViewMode === "source"
                      ? "bg-ochre/10 text-ochre border border-ochre/30 font-medium"
                      : "text-ink-dim hover:text-ink"
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5" />
                  Raw Source
                </button>
              </div>

              <button
                onClick={() =>
                  handleCopy(c4Data.markdown_export || c4Data.markdownExport || "", setCopiedMarkdown)
                }
                className="flex items-center gap-1 px-2.5 py-1 bg-panel-2 hover:bg-rule border border-rule rounded-sm text-xs text-ink transition"
              >
                {copiedMarkdown ? (
                  <Check className="w-3.5 h-3.5 text-verd" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedMarkdown ? "Copied" : "Copy Markdown"}
              </button>
            </div>
          )}
        </div>

        {/* Display Pane */}
        {activeDiagramLevel === "markdown" ? (
          <div className="p-5 bg-ground max-h-[650px] overflow-y-auto">
            {markdownViewMode === "rendered" ? (
              <MarkdownRenderer content={c4Data.markdown_export || c4Data.markdownExport || ""} />
            ) : (
              <pre className="whitespace-pre-wrap font-mono text-xs text-ink-dim leading-relaxed">
                {c4Data.markdown_export || c4Data.markdownExport}
              </pre>
            )}
          </div>
        ) : (
          <MermaidViewer
            chart={getCurrentDiagramCode()}
            title={getDiagramTitle()}
            className="border-0 rounded-none bg-ground"
          />
        )}
      </div>

      {/* 4. Container & Component Catalog */}
      <div className="space-y-4">
        <h4 className="text-sm font-semibold text-ink flex items-center gap-2">
          <FolderTree className="w-4 h-4 text-ochre" />
          Container &amp; Component Inventory
        </h4>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {containers.map((c) => {
            const isExpanded = expandedContainer === c.id;
            return (
              <div
                key={c.id}
                className={`p-4 rounded-none border transition ${
                  isExpanded
                    ? "bg-ochre/5 border-ochre/40"
                    : "bg-ochre/5 border-ochre/40 hover:border-ochre/40"
                }`}
              >
                <div
                  role="button"
                  tabIndex={0}
                  aria-expanded={isExpanded}
                  className="w-full cursor-pointer text-left"
                  onClick={() => setExpandedContainer(isExpanded ? null : c.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setExpandedContainer(isExpanded ? null : c.id);
                    }
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="break-words text-sm font-semibold text-ink">{c.name}</span>
                      <div className="break-words text-2xs font-mono text-ochre mt-0.5">{c.technology}</div>
                    </div>
                    <span className="shrink-0 text-3xs uppercase font-bold px-2 py-0.5 rounded-sm bg-panel-2 text-ink-dim border border-rule">
                      {c.container_type || c.containerType || "container"}
                    </span>
                  </div>
                  <p className="break-words text-xs text-ink-dim mt-2">{c.description}</p>
                  <div className="flex items-center justify-between text-xs text-ink-dim mt-3 pt-2 border-t border-rule">
                    <span>{c.components ? c.components.length : 0} Components</span>
                    <span className="text-ochre hover:underline">
                      {isExpanded ? "Collapse" : "Inspect Components"}
                    </span>
                  </div>
                </div>

                {isExpanded && c.components && c.components.length > 0 && (
                  <div className="mt-4 pt-3 border-t border-rule space-y-2">
                    {c.components.map((comp) => {
                      const dominantRole = comp.dominant_role || comp.dominantRole;
                      const symbolRoles = comp.symbol_roles || comp.symbolRoles;
                      return (
                        <div
                          key={comp.id}
                          className="p-2.5 bg-panel text-xs space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-ink">{comp.name}</span>
                              {dominantRole && (
                                <span
                                  className={`px-1.5 py-0.5 rounded-sm text-3xs uppercase font-bold border ${
                                    dominantRole === "controller"
                                      ? "bg-silt/10 text-silt border-silt/30"
                                      : dominantRole === "service"
                                      ? "bg-silt/10 text-silt border-silt/30"
                                      : dominantRole === "repository"
                                      ? "bg-panel text-warn border-warn/30"
                                      : dominantRole === "entity"
                                      ? "bg-verd/10 text-verd border-verd/30"
                                      : dominantRole === "middleware"
                                      ? "bg-panel text-iron border-iron/30"
                                      : "bg-panel-2 text-ink-dim border-rule"
                                  }`}
                                >
                                  {dominantRole}
                                </span>
                              )}
                            </div>
                            <span className="text-2xs font-mono text-ink-dim">
                              {comp.file_count ?? comp.fileCount ?? 0} files &bull;{" "}
                              {comp.symbol_count ?? comp.symbolCount ?? 0} syms
                            </span>
                          </div>
                          <div className="text-2xs text-ink-dim font-mono truncate">
                            {comp.source_path || comp.sourcePath}
                          </div>
                          {symbolRoles && Object.keys(symbolRoles).length > 0 && (
                            <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                              <span className="text-2xs text-ink-dim">Roles:</span>
                              {Object.entries(symbolRoles).map(([role, count]) => (
                                <span
                                  key={role}
                                  className="text-3xs px-1.5 py-0.5 rounded-sm font-mono bg-panel text-ink-dim border border-rule"
                                >
                                  {role}: {count}
                                </span>
                              ))}
                            </div>
                          )}
                          {comp.dependencies && comp.dependencies.length > 0 && (
                            <div className="flex items-center gap-1 flex-wrap pt-1">
                              <span className="text-2xs text-ink-dim">Dependencies:</span>
                              {comp.dependencies.map((dep, idx) => (
                                <span
                                  key={idx}
                                  className="text-3xs px-1.5 py-0.5 rounded-sm bg-silt/10 text-silt border border-silt/30"
                                >
                                  {dep}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* 5. Invariants Table (if available) */}
      {constraints.length > 0 && (
        <div className="space-y-3 pt-2">
          <h4 className="text-sm font-semibold text-ink flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-verd" />
            Governing Architectural Invariants (Linked from Engineering Context)
          </h4>
          <div className="overflow-x-auto border border-rule bg-panel">
            <table className="w-full text-left text-xs text-ink-dim">
              <thead className="bg-well text-ink-dim border-b border-rule uppercase text-3xs tracking-label">
                <tr>
                  <th className="py-2.5 px-3">Domain</th>
                  <th className="py-2.5 px-3">Priority</th>
                  <th className="py-2.5 px-3">Invariant Statement</th>
                  <th className="py-2.5 px-3">Source Document</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-rule/60 font-sans">
                {constraints.map((c, i) => (
                  <tr key={i} className="hover:bg-panel-2">
                    <td className="py-2.5 px-3 font-semibold text-ochre">{c.domain || "General"}</td>
                    <td className="py-2.5 px-3">
                      <span className="text-3xs px-1.5 py-0.5 rounded-sm font-mono font-bold bg-panel text-warn border border-warn/20">
                        {c.priority || "MUST"}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 leading-relaxed">
                      <HumanText text={c.constraint_text || c.statement} />
                    </td>
                    <td className="py-2.5 px-3 font-mono text-2xs text-ink-faint">
                      {c.source_doc_path || "Repository Invariant"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
