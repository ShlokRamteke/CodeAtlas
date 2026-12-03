import React from "react";

const KEYWORDS = new Set([
  "and", "as", "async", "await", "break", "case", "catch", "class", "const", "continue",
  "def", "default", "delete", "elif", "else", "except", "export", "extends", "false",
  "finally", "for", "from", "function", "if", "import", "in", "interface", "is", "lambda",
  "let", "new", "none", "not", "null", "or", "pass", "private", "protected", "public",
  "raise", "return", "static", "super", "switch", "this", "throw", "true", "try", "type",
  "typeof", "undefined", "var", "void", "while", "with", "yield",
]);

const TOKEN_PATTERN =
  /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|#[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][\w$]*\b)/g;

/** Small deterministic token highlighter: no dependency, no network, no execution. */
export function highlightCode(line: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  TOKEN_PATTERN.lastIndex = 0;
  while ((match = TOKEN_PATTERN.exec(line)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(line.slice(lastIndex, match.index));
    }

    const token = match[0];
    let className = "text-slate-200";
    if (/^(\/\/|\/\*|#)/.test(token)) {
      className = "text-slate-500 italic";
    } else if (/^["'`]/.test(token)) {
      className = "text-emerald-300";
    } else if (/^\d/.test(token)) {
      className = "text-amber-300";
    } else if (KEYWORDS.has(token.toLowerCase())) {
      className = "text-indigo-300";
    }

    nodes.push(
      <span key={`${match.index}-${token}`} className={className}>
        {token}
      </span>
    );
    lastIndex = match.index + token.length;
  }

  if (lastIndex < line.length) {
    nodes.push(line.slice(lastIndex));
  }
  return nodes;
}
