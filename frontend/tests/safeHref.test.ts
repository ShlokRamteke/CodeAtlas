import { test } from "node:test";
import assert from "node:assert/strict";
import { safeHref } from "../src/lib/safeHref";

test("safeHref allows http(s), mailto, and same-origin paths", () => {
  assert.equal(safeHref("https://github.com/a/b"), "https://github.com/a/b");
  assert.equal(safeHref("http://localhost:8000/x"), "http://localhost:8000/x");
  assert.equal(safeHref("mailto:dev@example.com"), "mailto:dev@example.com");
  assert.equal(safeHref("/docs/readme"), "/docs/readme");
  assert.equal(safeHref("#section"), "#section");
  assert.equal(safeHref("docs/readme.md"), "docs/readme.md");
});

test("safeHref rejects script-bearing and malformed links", () => {
  assert.equal(safeHref("javascript:alert(1)"), null);
  assert.equal(safeHref("  JavaScript:alert(1)"), null);
  assert.equal(safeHref("data:text/html,<script>"), null);
  assert.equal(safeHref("vbscript:msgbox(1)"), null);
  assert.equal(safeHref(""), null);
});
