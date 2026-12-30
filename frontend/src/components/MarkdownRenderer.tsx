"use client";

import React, { useState } from "react";
import { Copy, Check, FileCode, Layers } from "lucide-react";
import { copyText } from "@/lib/clipboard";
import { safeHref } from "@/lib/safeHref";
import { MermaidViewer } from "./MermaidViewer";

interface MarkdownRendererProps {
  content: string;
  className?: string;
}

export function MarkdownRenderer({ content, className = "" }: MarkdownRendererProps) {
  // Helper to render inline markdown (bold, code, links)
  const renderInline = (text: string): React.ReactNode => {
    // Regex matches inline code `code`, bold **text**, and links [text](url)
    const tokens: React.ReactNode[] = [];
    let remaining = text;
    let key = 0;

    const regex = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/;

    while (remaining) {
      const match = remaining.match(regex);
      if (!match) {
        tokens.push(remaining);
        break;
      }

      const matchIndex = match.index ?? 0;
      if (matchIndex > 0) {
        tokens.push(remaining.substring(0, matchIndex));
      }

      const matchedStr = match[0];
      if (matchedStr.startsWith("`") && matchedStr.endsWith("`")) {
        tokens.push(
          <code
            key={key++}
            className="px-1.5 py-0.5 rounded-sm bg-panel border border-rule-soft font-mono text-2xs text-ink"
          >
            {matchedStr.slice(1, -1)}
          </code>
        );
      } else if (matchedStr.startsWith("**") && matchedStr.endsWith("**")) {
        tokens.push(
          <strong key={key++} className="font-semibold text-ink">
            {matchedStr.slice(2, -2)}
          </strong>
        );
      } else if (matchedStr.startsWith("[") && matchedStr.includes("](")) {
        const linkMatch = matchedStr.match(/\[([^\]]+)\]\(([^)]+)\)/);
        const href = linkMatch ? safeHref(linkMatch[2]) : null;
        if (linkMatch && href) {
          tokens.push(
            <a
              key={key++}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-ochre hover:text-ochre-bright underline underline-offset-2"
            >
              {linkMatch[1]}
            </a>
          );
        } else {
          tokens.push(matchedStr);
        }
      }

      remaining = remaining.substring(matchIndex + matchedStr.length);
    }

    return <>{tokens}</>;
  };

  // Parse lines into structured blocks
  const renderBlocks = () => {
    const lines = content.split("\n");
    const blocks: React.ReactNode[] = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      // 1. Code blocks (```lang ... ```)
      if (line.trim().startsWith("```")) {
        const lang = line.trim().slice(3).trim();
        const codeLines: string[] = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith("```")) {
          codeLines.push(lines[i]);
          i++;
        }
        i++; // skip closing ```
        const codeStr = codeLines.join("\n");
        const isMermaid = lang === "mermaid";

        blocks.push(
          <CodeBlockItem key={`code-${i}`} lang={lang} code={codeStr} isMermaid={isMermaid} />
        );
        continue;
      }

      // 2. Table (| Col 1 | Col 2 |)
      if (line.trim().startsWith("|") && line.trim().endsWith("|")) {
        const tableLines: string[] = [];
        while (i < lines.length && lines[i].trim().startsWith("|") && lines[i].trim().endsWith("|")) {
          tableLines.push(lines[i].trim());
          i++;
        }

        if (tableLines.length >= 2) {
          const headerCells = tableLines[0]
            .split("|")
            .slice(1, -1)
            .map((c) => c.trim());
          // tableLines[1] is separator (e.g. | :--- | :--- |)
          const dataRows = tableLines.slice(2).map((rowLine) =>
            rowLine
              .split("|")
              .slice(1, -1)
              .map((c) => c.trim())
          );

          blocks.push(
            <div key={`table-${i}`} className="my-4 overflow-x-auto border border-rule bg-panel">
              <table className="w-full text-left text-xs text-ink-dim">
                <thead className="bg-well text-ink-dim border-b border-rule uppercase text-3xs tracking-label">
                  <tr>
                    {headerCells.map((h, hIdx) => (
                      <th key={hIdx} className="py-2.5 px-3.5 font-semibold text-ink-dim">
                        {renderInline(h)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-rule/60 font-sans">
                  {dataRows.map((row, rIdx) => (
                    <tr key={rIdx} className="hover:bg-panel-2 transition">
                      {row.map((cell, cIdx) => (
                        <td key={cIdx} className="py-2 px-3.5 leading-relaxed align-top">
                          {renderInline(cell)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        continue;
      }

      // 3. Blockquotes (> ...)
      if (line.trim().startsWith(">")) {
        const quoteLines: string[] = [];
        while (i < lines.length && lines[i].trim().startsWith(">")) {
          quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
          i++;
        }
        blocks.push(
          <blockquote
            key={`quote-${i}`}
            className="my-3 border-l-2 border-rule bg-well p-3.5 text-xs leading-relaxed text-ink-dim"
          >
            {quoteLines.map((ql, qIdx) => (
              <p key={qIdx}>{renderInline(ql)}</p>
            ))}
          </blockquote>
        );
        continue;
      }

      // 4. Headings
      if (line.startsWith("# ")) {
        blocks.push(
          <h1 key={`h1-${i}`} className="text-xl font-bold text-ink tracking-tight mt-6 mb-3 pb-2 border-b border-rule flex items-center gap-2">
            {renderInline(line.slice(2).trim())}
          </h1>
        );
        i++;
        continue;
      }
      if (line.startsWith("## ")) {
        blocks.push(
          <h2 key={`h2-${i}`} className="text-base font-bold text-ink tracking-tight mt-5 mb-2.5 pb-1.5 border-b border-rule flex items-center gap-2">
            {renderInline(line.slice(3).trim())}
          </h2>
        );
        i++;
        continue;
      }
      if (line.startsWith("### ")) {
        blocks.push(
          <h3 key={`h3-${i}`} className="text-sm font-semibold text-ink mt-4 mb-2">
            {renderInline(line.slice(4).trim())}
          </h3>
        );
        i++;
        continue;
      }
      if (line.startsWith("#### ")) {
        blocks.push(
          <h4 key={`h4-${i}`} className="text-xs font-semibold text-ink-dim mt-3 mb-1.5">
            {renderInline(line.slice(5).trim())}
          </h4>
        );
        i++;
        continue;
      }

      // 5. Unordered list (- or *)
      if (line.trim().startsWith("- ") || line.trim().startsWith("* ")) {
        const listItems: string[] = [];
        while (i < lines.length && (lines[i].trim().startsWith("- ") || lines[i].trim().startsWith("* "))) {
          listItems.push(lines[i].trim().slice(2));
          i++;
        }
        blocks.push(
          <ul key={`ul-${i}`} className="my-2.5 space-y-1 pl-4 list-disc marker:text-ink-faint text-xs text-ink-dim font-sans">
            {listItems.map((item, itemIdx) => (
              <li key={itemIdx}>{renderInline(item)}</li>
            ))}
          </ul>
        );
        continue;
      }

      // 6. Horizontal rule
      if (line.trim() === "---" || line.trim() === "***") {
        blocks.push(<hr key={`hr-${i}`} className="my-5 border-rule" />);
        i++;
        continue;
      }

      // 7. Regular paragraph / empty line
      if (line.trim() === "") {
        i++;
        continue;
      }

      blocks.push(
        <p key={`p-${i}`} className="my-1.5 text-xs text-ink-dim leading-relaxed font-sans">
          {renderInline(line)}
        </p>
      );
      i++;
    }

    return blocks;
  };

  return <div className={`space-y-1 ${className}`}>{renderBlocks()}</div>;
}

function CodeBlockItem({ lang, code, isMermaid }: { lang: string; code: string; isMermaid: boolean }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (!(await copyText(code))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  if (isMermaid) {
    return <MermaidViewer chart={code} title="Mermaid Architecture Diagram" className="my-4" />;
  }

  return (
    <div className="my-4 rounded-none border border-rule bg-ground overflow-hidden">
      <div className="flex items-center justify-between px-3.5 py-2 bg-well border-b border-rule">
        <div className="flex items-center gap-2">
          {isMermaid ? (
            <Layers className="w-3.5 h-3.5 text-silt" />
          ) : (
            <FileCode className="w-3.5 h-3.5 text-ink-dim" />
          )}
          <span className="text-2xs font-mono font-medium text-ink-dim">
            {isMermaid ? "Mermaid Architecture Diagram" : lang || "code"}
          </span>
        </div>
        <button
          onClick={handleCopy}
          className="flex items-center gap-1 px-2 py-0.5 rounded-sm text-3xs font-mono bg-panel-2 hover:bg-rule text-ink-dim transition"
        >
          {copied ? <Check className="w-3 h-3 text-verd" /> : <Copy className="w-3 h-3" />}
          {copied ? "Copied" : isMermaid ? "Copy Diagram" : "Copy"}
        </button>
      </div>
      <pre className={`p-4 font-mono text-xs overflow-x-auto whitespace-pre leading-relaxed ${
        isMermaid ? "text-ink-dim bg-ground" : "text-ink bg-ground"
      }`}>
        {code}
      </pre>
    </div>
  );
}
