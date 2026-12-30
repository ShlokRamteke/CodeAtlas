import { safeHref } from "./safeHref";

const EMOJI_RE =
  /\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*/gu;

export function stripEmoji(value: string): string {
  return value.replace(EMOJI_RE, "").replace(/\uFE0F/g, "");
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("-")) return false;
  return /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(trimmed);
}

function splitTableRow(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) return null;
  const inner = trimmed.replace(/^\|/, "").replace(/\|$/, "");
  const cells = inner
    .split("|")
    .map((cell) => cell.trim())
    .filter(Boolean);
  return cells.length > 1 ? cells : null;
}

/**
 * Turn extracted Markdown (tables, blockquotes, headings) into readable inline
 * text while keeping inline formatting markers that parseInlineMarkdown renders.
 */
export function prepareInlineMarkdown(raw: string | null | undefined): string {
  if (!raw) return "";
  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  for (const rawLine of lines) {
    let line = rawLine.trim();
    if (!line || isTableSeparator(line)) continue;
    line = line.replace(/^(?:>\s?)+/, "").trim();
    line = line.replace(/^#{1,6}\s+/, "").trim();
    line = line.replace(/^(?:[-*+]|\d+[.)])\s+/, "").trim();
    const cells = splitTableRow(line);
    if (cells) line = cells.join(" · ");
    if (line) out.push(line);
  }
  return stripEmoji(out.join(" "))
    .replace(/[ \t]+/g, " ")
    .trim();
}

export function humanPlainText(raw: string | null | undefined): string {
  return prepareInlineMarkdown(raw)
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*|__|`/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function looksTruncated(text: string): boolean {
  const t = text.trim();
  if (!t) return true;
  if (/(\.\.\.|…)$/.test(t)) return true;
  if ((t.match(/`/g)?.length ?? 0) % 2 === 1) return true;
  if ((t.match(/\(/g)?.length ?? 0) > (t.match(/\)/g)?.length ?? 0)) return true;
  if (/[(\/]$/.test(t)) return true;
  return false;
}

export function humanSummary(raw: string | null | undefined, max = 90): string {
  const text = humanPlainText(raw);
  if (!text) return "";
  const sentence = text.match(/^(.+?[.!?])(?:\s|$)/)?.[1] ?? text;
  if (sentence.length <= max) return sentence;
  const cut = text.slice(0, max);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 40 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

/**
 * Clean an extracted title. Markdown table rows use the first cell; truncated
 * titles fall back to the statement's first sentence.
 */
export function humanTitle(
  title: string | null | undefined,
  fallback?: string | null
): string {
  const raw = (title || "").trim();
  if (!raw) return humanSummary(fallback, 90);
  if (raw.includes("|")) {
    const firstCell =
      raw
        .replace(/^\|/, "")
        .split("|")
        .map((cell) => cell.trim())
        .filter(Boolean)[0] || "";
    const cleaned = humanPlainText(firstCell || raw);
    if (cleaned) return cleaned;
  }
  const candidate = humanPlainText(raw);
  if ((!candidate || looksTruncated(raw) || looksTruncated(candidate)) && fallback) {
    const summary = humanSummary(fallback, 90);
    if (summary) return summary;
  }
  return candidate;
}

export type InlineToken =
  | { type: "text"; text: string }
  | { type: "strong"; text: string }
  | { type: "code"; text: string }
  | { type: "link"; text: string; href: string };

const INLINE_RE =
  /\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)|\*\*([^*]+)\*\*|`([^`]+)`/g;

function sanitizeText(text: string): string {
  return text.replace(/\*\*|__|`/g, "");
}

export function parseInlineMarkdown(raw: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  INLINE_RE.lastIndex = 0;
  while ((match = INLINE_RE.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      const text = sanitizeText(raw.slice(lastIndex, match.index));
      if (text) tokens.push({ type: "text", text });
    }
    if (match[1] !== undefined && match[2] !== undefined) {
      const href = safeHref(match[2]);
      if (href) tokens.push({ type: "link", text: match[1], href });
      else tokens.push({ type: "text", text: sanitizeText(match[1]) });
    } else if (match[3] !== undefined) {
      tokens.push({ type: "strong", text: match[3] });
    } else if (match[4] !== undefined) {
      tokens.push({ type: "code", text: match[4] });
    }
    lastIndex = INLINE_RE.lastIndex;
  }
  if (lastIndex < raw.length) {
    const text = sanitizeText(raw.slice(lastIndex));
    if (text) tokens.push({ type: "text", text });
  }
  return tokens;
}
