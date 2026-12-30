import { test } from "node:test";
import assert from "node:assert/strict";
import { copyText } from "../src/lib/clipboard";

function withGlobals(
  overrides: { navigator?: unknown; document?: unknown },
  run: () => Promise<void>
) {
  const descriptors = {
    navigator: Object.getOwnPropertyDescriptor(globalThis, "navigator"),
    document: Object.getOwnPropertyDescriptor(globalThis, "document"),
  };
  for (const [key, value] of Object.entries(overrides)) {
    Object.defineProperty(globalThis, key, {
      value,
      configurable: true,
      writable: true,
    });
  }
  return run().finally(() => {
    for (const key of ["navigator", "document"] as const) {
      if (descriptors[key]) {
        Object.defineProperty(globalThis, key, descriptors[key]);
      } else {
        delete (globalThis as Record<string, unknown>)[key];
      }
    }
  });
}

function fakeDocument(execResult: boolean) {
  const appended: unknown[] = [];
  const removed: unknown[] = [];
  const area = {
    value: "",
    style: {} as Record<string, string>,
    setAttribute: () => {},
    select: () => {},
  };
  return {
    area,
    document: {
      createElement: () => area,
      body: {
        appendChild: (node: unknown) => appended.push(node),
        removeChild: (node: unknown) => removed.push(node),
      },
      execCommand: () => execResult,
    },
    appended,
    removed,
  };
}

test("copyText uses the async Clipboard API when available", async () => {
  let copied = "";
  await withGlobals(
    {
      navigator: {
        clipboard: {
          writeText: async (text: string) => {
            copied = text;
          },
        },
      },
    },
    async () => {
      assert.equal(await copyText("hello"), true);
    }
  );
  assert.equal(copied, "hello");
});

test("copyText falls back to execCommand when the Clipboard API rejects", async () => {
  const fake = fakeDocument(true);
  await withGlobals(
    {
      navigator: {
        clipboard: {
          writeText: async () => {
            throw new Error("NotAllowedError");
          },
        },
      },
      document: fake.document,
    },
    async () => {
      assert.equal(await copyText("fallback text"), true);
    }
  );
  assert.equal(fake.area.value, "fallback text");
  assert.equal(fake.appended.length, 1);
  assert.equal(fake.removed.length, 1);
});

test("copyText returns false without claiming success when both paths fail", async () => {
  const fake = fakeDocument(false);
  await withGlobals(
    { navigator: {}, document: fake.document },
    async () => {
      assert.equal(await copyText("nope"), false);
    }
  );
  assert.equal(fake.removed.length, 1);
});

test("copyText returns false when no DOM exists", async () => {
  await withGlobals(
    { navigator: undefined, document: undefined },
    async () => {
      assert.equal(await copyText("nope"), false);
    }
  );
});
