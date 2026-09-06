import {
  createExtractProcessHandler,
  type ProcessDispatchClaim,
  type ProcessDispatchOutcome,
  type ProcessHandlerDependencies,
} from "./handler.ts";
import type { BackendJobEnvelope } from "../_shared/job_contract.ts";

const JOB_ID = "123e4567-e89b-42d3-a456-426614174000";
const DIGEST = "a".repeat(64);
const USER_ID = "223e4567-e89b-42d3-a456-426614174000";

function assert(
  condition: unknown,
  message = "assertion failed",
): asserts condition {
  if (!condition) throw new Error(message);
}

function assertEquals(actual: unknown, expected: unknown): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `expected ${JSON.stringify(expected)}, received ${
        JSON.stringify(actual)
      }`,
    );
  }
}

function envelope(): BackendJobEnvelope {
  return {
    protocol_version: "v2",
    job_id: JOB_ID,
    request_id: JOB_ID,
    status: "queued",
    created_at: "2026-09-04T12:00:00.000Z",
    updated_at: "2026-09-04T12:00:00.000Z",
    files: ["redacted.pdf"],
    retry_count: 0,
  };
}

type PostMode = "normal" | "crash_before_post" | "lose_202" | "tombstone";

function harness(mode: PostMode = "normal") {
  let now = Date.now();
  let cycle = 0;
  let terminal = false;
  let backendJob: BackendJobEnvelope | null = null;
  let postMode = mode;
  let persistenceThrows = false;
  let persistenceReturns = true;
  let persistenceDelayMs = 0;
  let configAvailable = true;
  const calls = {
    claim: 0,
    arm: 0,
    storage: 0,
    get: 0,
    post: 0,
    persist: 0,
    failure: 0,
    expired: 0,
    sleep: 0,
  };
  const background: Promise<unknown>[] = [];

  const currentClaim = (): ProcessDispatchClaim => ({
    jobId: JOB_ID,
    fileCount: 1,
    dispatchCycle: cycle,
    updatedAt: new Date(now).toISOString(),
    userId: USER_ID,
    intentDigest: DIGEST,
  });

  const dependencies: ProcessHandlerDependencies = {
    clock: {
      now: () => now,
      monotonicNow: () => now,
    },
    setTimer: () => 1,
    clearTimer: () => undefined,
    verifyInternalSecret: (value) => value === "test-secret",
    readRequestBody: async (request) =>
      new Uint8Array(await request.arrayBuffer()),
    database: {
      claim: async () => {
        calls.claim += 1;
        return terminal ? null : currentClaim();
      },
      arm: async (claim) => {
        calls.arm += 1;
        if (claim.dispatchCycle !== cycle || terminal) return null;
        cycle += 1;
        return currentClaim();
      },
      persistAccepted: async () => {
        calls.persist += 1;
        now += persistenceDelayMs;
        if (persistenceThrows) {
          persistenceThrows = false;
          throw new Error("simulated_crash_after_acceptance");
        }
        if (!persistenceReturns) return false;
        terminal = true;
        return true;
      },
      persistFailure: async () => {
        calls.failure += 1;
        terminal = true;
        return true;
      },
      persistExpired: async () => {
        calls.expired += 1;
        terminal = true;
        return true;
      },
      releaseRateLimit: async () => {
        cycle = Math.max(0, cycle - 1);
        return true;
      },
    },
    storage: {
      prepareMultipart: async () => {
        calls.storage += 1;
        const form = new FormData();
        form.append(
          "files",
          new Blob([new Uint8Array([1, 2, 3])], { type: "application/pdf" }),
          "redacted.pdf",
        );
        return form;
      },
    },
    backendConfig: () =>
      configAvailable
        ? { baseUrl: "http://localhost:9999", apiKey: "key" }
        : null,
    beforeBackendPost: async () => {
      if (postMode === "crash_before_post") {
        postMode = "normal";
        throw new Error("simulated_crash_between_arm_and_post");
      }
    },
    backendFetch: async (input, init) => {
      const url = String(input);
      if (init?.method === "GET") {
        calls.get += 1;
        assert(url.endsWith(`/v2/jobs/${JOB_ID}`));
        if (postMode === "tombstone") {
          const terminalAt = "2026-09-04T12:00:00.000Z";
          return Response.json({
            job_id: JOB_ID,
            request_id: JOB_ID,
            status: "failed",
            terminal_at: terminalAt,
            result_expires_at: "2026-09-04T12:05:00.000Z",
            tombstone_expires_at: "2026-09-04T14:00:00.000Z",
            protocol_version: "v2",
            error: {
              code: "job_result_expired",
              message: "The job result is no longer available.",
              request_id: JOB_ID,
              retryable: false,
            },
          }, { status: 410 });
        }
        return backendJob
          ? Response.json(backendJob)
          : Response.json({ error: { code: "not_found" } }, { status: 404 });
      }
      calls.post += 1;
      assertEquals(new Headers(init?.headers).get("X-Job-ID"), JOB_ID);
      assertEquals(
        new Headers(init?.headers).get("X-Upload-Intent-Digest"),
        DIGEST,
      );
      assertEquals(new Headers(init?.headers).get("X-Request-ID"), JOB_ID);
      assert(url.endsWith("/v2/jobs"));
      backendJob ??= envelope();
      if (postMode === "lose_202") {
        postMode = "normal";
        throw new Error("simulated_lost_202");
      }
      return Response.json(backendJob, { status: 202 });
    },
    sleep: async () => {
      calls.sleep += 1;
      return true;
    },
    waitUntil: (promise) => background.push(promise),
  };

  const handler = createExtractProcessHandler(dependencies);
  const invoke = async (): Promise<ProcessDispatchOutcome> => {
    const response = await handler(
      new Request("http://localhost/functions/v1/extract-process", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Internal-Secret": "test-secret",
        },
        body: JSON.stringify({ job_id: JOB_ID }),
      }),
    );
    assertEquals(response.status, 202);
    const promise = background.shift();
    assert(promise, "handler did not register bounded background work");
    return await promise as ProcessDispatchOutcome;
  };

  return {
    calls,
    invoke,
    get backendJob() {
      return backendJob;
    },
    get cycle() {
      return cycle;
    },
    setPersistenceCrash() {
      persistenceThrows = true;
    },
    setPersistenceResult(value: boolean) {
      persistenceReturns = value;
    },
    setPersistenceDelay(milliseconds: number) {
      persistenceDelayMs = milliseconds;
    },
    setCycle(value: number) {
      cycle = value;
    },
    setBackendConfigAvailable(value: boolean) {
      configAvailable = value;
    },
    advance(milliseconds: number) {
      now += milliseconds;
    },
  };
}

Deno.test("process handler recovers crash-before-POST with one same-ID job", async () => {
  const test = harness("crash_before_post");
  assertEquals(await test.invoke(), "ambiguous");
  assertEquals(test.backendJob, null);
  assertEquals(test.cycle, 1);

  assertEquals(await test.invoke(), "persisted");
  assert(test.backendJob !== null);
  assertEquals(test.calls.get, 1);
  assertEquals(test.calls.post, 1);
  assertEquals(test.calls.persist, 1);
  assertEquals(test.calls.sleep, 0);
});

Deno.test("process handler resolves a lost 202 by GET without a second POST", async () => {
  const test = harness("lose_202");
  assertEquals(await test.invoke(), "ambiguous");
  assert(
    test.backendJob !== null,
    "backend reservation must survive lost response",
  );

  assertEquals(await test.invoke(), "persisted");
  assertEquals(test.calls.get, 1);
  assertEquals(test.calls.post, 1);
  assertEquals(test.calls.storage, 1);
});

Deno.test("process handler resolves crash-after-acceptance through stable UUID", async () => {
  const test = harness();
  test.setPersistenceCrash();
  assertEquals(await test.invoke(), "ambiguous");
  assert(test.backendJob !== null);

  assertEquals(await test.invoke(), "persisted");
  assertEquals(test.calls.post, 1);
  assertEquals(test.calls.get, 1);
  assertEquals(test.calls.persist, 2);
});

Deno.test("process handler keeps a lost CAS ambiguous and performs no poll loop", async () => {
  const test = harness();
  test.setPersistenceResult(false);
  assertEquals(await test.invoke(), "ambiguous");
  assertEquals(test.calls.post, 1);
  assertEquals(test.calls.get, 0);
  assertEquals(test.calls.sleep, 0);
});

Deno.test("process handler never reports persistence completed after its absolute deadline", async () => {
  const test = harness();
  test.setPersistenceDelay(120_001);
  assertEquals(await test.invoke(), "ambiguous");
  assertEquals(test.calls.post, 1);
  assertEquals(test.calls.persist, 1);
});

Deno.test("process handler persists the backend-authored expired terminal status", async () => {
  const test = harness("tombstone");
  test.setCycle(1);
  assertEquals(await test.invoke(), "result_expired");
  assertEquals(test.calls.get, 1);
  assertEquals(test.calls.post, 0);
  assertEquals(test.calls.expired, 1);
  assertEquals(test.calls.failure, 0);
});

Deno.test("missing backend config terminalizes only an unarmed dispatch", async () => {
  const unarmed = harness();
  unarmed.setBackendConfigAvailable(false);
  assertEquals(await unarmed.invoke(), "failed");
  assertEquals(unarmed.calls.failure, 1);
  assertEquals(unarmed.calls.get, 0);
  assertEquals(unarmed.calls.post, 0);

  const armed = harness();
  armed.setCycle(1);
  armed.setBackendConfigAvailable(false);
  assertEquals(await armed.invoke(), "ambiguous");
  assertEquals(armed.calls.failure, 0);
  assertEquals(armed.calls.get, 0);
  assertEquals(armed.calls.post, 0);
  assertEquals(armed.calls.storage, 0);
});

Deno.test("process handler shares request parsing and work absolute deadline", async () => {
  const test = harness();
  test.advance(111_000);
  // A fresh invocation gets a fresh request budget; the fake clock remains
  // stable during this chain and the work is accepted.
  assertEquals(await test.invoke(), "persisted");

  let now = Date.now();
  let claimed = false;
  const pending: Promise<unknown>[] = [];
  const handler = createExtractProcessHandler({
    clock: { now: () => now, monotonicNow: () => now },
    setTimer: () => 1,
    clearTimer: () => undefined,
    verifyInternalSecret: () => true,
    readRequestBody: async (request) => {
      const bytes = new Uint8Array(await request.arrayBuffer());
      now += 2_001;
      return bytes;
    },
    database: {
      claim: async () => {
        claimed = true;
        return null;
      },
      arm: async () => null,
      persistAccepted: async () => false,
      persistFailure: async () => false,
      persistExpired: async () => false,
      releaseRateLimit: async () => false,
    },
    storage: { prepareMultipart: async () => new FormData() },
    backendConfig: () => null,
    backendFetch: async () => Response.json({}),
    sleep: async () => true,
    waitUntil: (promise) => pending.push(promise),
  });
  const response = await handler(
    new Request("http://localhost/process", {
      method: "POST",
      headers: { "X-Internal-Secret": "x" },
      body: JSON.stringify({ job_id: JOB_ID }),
    }),
  );
  assertEquals(response.status, 400);
  assertEquals(claimed, false);
  assertEquals(pending.length, 0);
});

Deno.test("process handler rejects an oversized declared body before auth/read and cancels it", async () => {
  let verified = false;
  let read = false;
  let claimed = false;
  let cancelled = false;
  const now = Date.now();
  const handler = createExtractProcessHandler({
    clock: { now: () => now, monotonicNow: () => now },
    setTimer: () => 1,
    clearTimer: () => undefined,
    verifyInternalSecret: () => {
      verified = true;
      return true;
    },
    readRequestBody: async () => {
      read = true;
      return new Uint8Array();
    },
    database: {
      claim: async () => {
        claimed = true;
        return null;
      },
      arm: async () => null,
      persistAccepted: async () => false,
      persistFailure: async () => false,
      persistExpired: async () => false,
      releaseRateLimit: async () => false,
    },
    storage: { prepareMultipart: async () => new FormData() },
    backendConfig: () => null,
    backendFetch: async () => Response.json({}),
    sleep: async () => true,
    waitUntil: () => undefined,
  });
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("{}"));
    },
    cancel() {
      cancelled = true;
    },
  });
  const response = await handler(
    new Request("http://localhost/process", {
      method: "POST",
      headers: {
        "Content-Length": "4096",
        "X-Internal-Secret": "x",
      },
      body,
    }),
  );
  await Promise.resolve();
  assertEquals(response.status, 400);
  assertEquals({ verified, read, claimed, cancelled }, {
    verified: false,
    read: false,
    claimed: false,
    cancelled: true,
  });
});

Deno.test("process handler rejects a declared/actual length mismatch", async () => {
  let claimed = false;
  const now = Date.now();
  const handler = createExtractProcessHandler({
    clock: { now: () => now, monotonicNow: () => now },
    setTimer: () => 1,
    clearTimer: () => undefined,
    verifyInternalSecret: () => true,
    readRequestBody: async (request) =>
      new Uint8Array(await request.arrayBuffer()),
    database: {
      claim: async () => {
        claimed = true;
        return null;
      },
      arm: async () => null,
      persistAccepted: async () => false,
      persistFailure: async () => false,
      persistExpired: async () => false,
      releaseRateLimit: async () => false,
    },
    storage: { prepareMultipart: async () => new FormData() },
    backendConfig: () => null,
    backendFetch: async () => Response.json({}),
    sleep: async () => true,
    waitUntil: () => undefined,
  });
  const raw = JSON.stringify({ job_id: JOB_ID });
  const response = await handler(
    new Request("http://localhost/process", {
      method: "POST",
      headers: {
        "Content-Length": String(new TextEncoder().encode(raw).byteLength + 1),
        "X-Internal-Secret": "x",
      },
      body: raw,
    }),
  );
  assertEquals(response.status, 400);
  assertEquals(claimed, false);
});
