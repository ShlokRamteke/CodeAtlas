import { test } from "node:test";
import assert from "node:assert/strict";
import { formatApiErrorDetail, waitForIndexingJob } from "../src/lib/api";

const JOB = {
  id: "job-1",
  repository_id: "repo-1",
  kind: "reindex",
  status: "complete",
  stage: "done",
  progress: 100,
  attempts: 1,
  max_attempts: 3,
};

function okResponse(body: unknown): Response {
  return {
    ok: true,
    json: async () => body,
  } as Response;
}

function withFetch(
  handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
  run: () => Promise<void>
) {
  const original = globalThis.fetch;
  globalThis.fetch = handler as typeof fetch;
  return run().finally(() => {
    globalThis.fetch = original;
  });
}

test("waitForIndexingJob keeps polling after a transient status failure", async () => {
  let calls = 0;
  const updates: string[] = [];
  await withFetch(
    async () => {
      calls += 1;
      if (calls === 1) throw new Error("network down");
      return okResponse(JOB);
    },
    async () => {
      const result = await waitForIndexingJob(
        "repo-1",
        (job) => updates.push(job.status),
        1000,
        undefined,
        1
      );
      assert.equal(result?.status, "complete");
    }
  );
  assert.equal(calls, 2);
  assert.deepEqual(updates, ["complete"]);
});

test("formatApiErrorDetail turns FastAPI validation payloads into a string", () => {
  assert.equal(
    formatApiErrorDetail(
      [{ loc: ["body", "url_or_slug"], msg: "field required", type: "missing" }],
      "fallback"
    ),
    "field required"
  );
  assert.equal(formatApiErrorDetail({ detail: "not found" }, "fallback"), "not found");
  assert.equal(formatApiErrorDetail(undefined, "fallback"), "fallback");
  assert.equal(formatApiErrorDetail([], "fallback"), "fallback");
});

test("waitForIndexingJob returns null when aborted instead of hanging", async () => {
  const controller = new AbortController();
  controller.abort();
  let calls = 0;
  await withFetch(
    async () => {
      calls += 1;
      return okResponse(JOB);
    },
    async () => {
      const result = await waitForIndexingJob(
        "repo-1",
        undefined,
        1000,
        controller.signal,
        1
      );
      assert.equal(result, null);
    }
  );
  assert.equal(calls, 1);
});
