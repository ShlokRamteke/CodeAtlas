import { test } from "node:test";
import assert from "node:assert/strict";
import {
  humanPlainText,
  humanSummary,
  humanTitle,
  parseInlineMarkdown,
  prepareInlineMarkdown,
  stripEmoji,
} from "../src/lib/humanText";

test("stripEmoji removes pictographs and variation selectors but keeps text", () => {
  assert.equal(stripEmoji("❌ Never passed to AI"), " Never passed to AI");
  assert.equal(stripEmoji("Build ✅ done"), "Build  done");
});

test("prepareInlineMarkdown flattens tables, blockquotes, headings, and lists", () => {
  const raw = "| **`private`** | AES-256-GCM | Excluded |\n| --- | --- | --- |\n> ## Note\n- item one";
  assert.equal(
    prepareInlineMarkdown(raw),
    "**`private`** · AES-256-GCM · Excluded Note item one"
  );
});

test("humanPlainText strips inline markers and links", () => {
  assert.equal(
    humanPlainText("| **`private`** | AES-256-GCM Encrypted | Excluded from vector embedding | ❌ Never passed to AI |"),
    "private · AES-256-GCM Encrypted · Excluded from vector embedding · Never passed to AI"
  );
  assert.equal(
    humanPlainText("Read [the docs](https://example.com) and **bold** text"),
    "Read the docs and bold text"
  );
});

test("humanTitle uses the first cell for table rows and falls back on truncated titles", () => {
  assert.equal(
    humanTitle(
      "| **`private`** | AES-256-GCM Encrypted | Excluded from...",
      "| **`private`** | AES-256-GCM Encrypted | Excluded from vector embedding | ❌ Never passed to AI |"
    ),
    "private"
  );
  const statement =
    "Public respondent links (`/share/:id`) require no login for smooth submission workflows.";
  assert.equal(
    humanTitle("Public respondent links (`/share/", statement),
    "Public respondent links (/share/:id) require no login for smooth submission workflows."
  );
  assert.equal(
    humanTitle("Prompt Injection Defense", statement),
    "Prompt Injection Defense"
  );
});

test("humanSummary takes the first sentence and elides long text on a word boundary", () => {
  assert.equal(
    humanSummary("First sentence. Second sentence.", 80),
    "First sentence."
  );
  const out = humanSummary("word ".repeat(40), 30);
  assert.ok(out.endsWith("…"));
  assert.ok(out.length <= 31);
});

test("parseInlineMarkdown renders bold, code, and safe links only", () => {
  assert.deepEqual(parseInlineMarkdown("Use **bold**, `code`, and [docs](https://example.com)"), [
    { type: "text", text: "Use " },
    { type: "strong", text: "bold" },
    { type: "text", text: ", " },
    { type: "code", text: "code" },
    { type: "text", text: ", and " },
    { type: "link", text: "docs", href: "https://example.com" },
  ]);
  assert.deepEqual(parseInlineMarkdown("[x](javascript:alert(1))"), [
    { type: "text", text: "x" },
  ]);
});

test("stray markdown markers are stripped from extracted prose and titles", () => {
  assert.equal(
    humanPlainText("Precision over hype:** Focus on **real** decisions"),
    "Precision over hype: Focus on real decisions"
  );
  assert.equal(
    humanTitle("Web3Forms Contact Gateway**", "Web3Forms Contact Gateway**"),
    "Web3Forms Contact Gateway"
  );
  const tokens = parseInlineMarkdown("CipherForm**: Zero-knowledge");
  assert.ok(tokens.every((t) => !t.text.includes("**")));
  assert.equal(
    tokens.map((t) => t.text).join(""),
    "CipherForm: Zero-knowledge"
  );
});
