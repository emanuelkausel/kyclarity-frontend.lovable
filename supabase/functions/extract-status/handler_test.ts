import {
  createExtractStatusHandler,
  type StatusHandlerDependencies,
  type StatusReference,
} from "./handler.ts";
import type { BackendJobEnvelope } from "../_shared/job_contract.ts";

const JOB_ID = "123e4567-e89b-42d3-a456-426614174000";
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

function activeRow(now: number): Record<string, unknown> {
  return {
    id: JOB_ID,
    status: "processing",
    result: null,
    error_message: null,
    error_code: null,
    created_at: new Date(now - 60_000).toISOString(),
    updated_at: new Date(now - 60_000).toISOString(),
    retry_count: 1,
    user_id: USER_ID,
    client_request_id: JOB_ID,
    upload_completed_at: new Date(now - 60_000).toISOString(),
    payload_scrubbed_at: null,
    backend_job_id: JOB_ID,
    backend_dispatched_at: new Date(now - 60_000).toISOString(),
    backend_last_checked_at: null,
    backend_terminal_at: null,
  };
}

function backendEnvelope(
  status: BackendJobEnvelope["status"] = "processing",
): BackendJobEnvelope {
  const terminal = status !== "queued" && status !== "processing";
  return {
    protocol_version: "v2",
    job_id: JOB_ID,
    request_id: JOB_ID,
    status,
    created_at: "2026-09-04T12:00:00.000Z",
    updated_at: "2026-09-04T12:01:00.000Z",
    files: ["redacted.pdf"],
    retry_count: 0,
    completed_at: status === "completed" ? "2026-09-04T12:01:00.000Z" : null,
    failed_at: terminal && status !== "completed"
      ? "2026-09-04T12:01:00.000Z"
      : null,
    result: status === "completed" ? { document_result_type: "other" } : null,
    error: terminal && status !== "completed"
      ? { code: "processing_error", message: "Document processing failed." }
      : null,
  };
}

type BackendMode =
  | "active"
  | "completed"
  | "tombstone"
  | "never_created"
  | "transport"
  | "malformed_tombstone";

function harness(
  mode: BackendMode,
  initial?: Record<string, unknown> | null,
  initialNow = Date.now(),
  tombstoneTerminalAtMs = initialNow - 60_000,
) {
  let now = initialNow;
  let row = initial === undefined ? activeRow(now) : initial;
  let retained = true;
  let casWins = true;
  let backendDelay = 0;
  let casDelay = 0;
  const tombstone = {
    job_id: JOB_ID,
    request_id: JOB_ID,
    status: "completed" as const,
    terminal_at: new Date(tombstoneTerminalAtMs).toISOString(),
    result_expires_at: new Date(tombstoneTerminalAtMs + 900_000).toISOString(),
    tombstone_expires_at: new Date(tombstoneTerminalAtMs + 7_200_000)
      .toISOString(),
    protocol_version: "v2" as const,
    error: {
      code: "job_result_expired" as const,
      message: "The job result is no longer available." as const,
      request_id: JOB_ID,
      retryable: false as const,
    },
  };
  const calls = { auth: 0, read: 0, get: 0, cas: 0, retained: 0, nudge: 0 };

  const dependencies: StatusHandlerDependencies = {
    clock: { now: () => now, monotonicNow: () => now },
    setTimer: () => 1,
    clearTimer: () => undefined,
    database: {
      authenticate: async (token) => {
        calls.auth += 1;
        return token === "token" ? USER_ID : null;
      },
      readJob: async (_reference: StatusReference, userId) => {
        calls.read += 1;
        return userId === USER_ID && row ? { ...row } : null;
      },
      payloadIsRetained: async () => {
        calls.retained += 1;
        return retained;
      },
      compareAndSwap: async (_job, patch) => {
        calls.cas += 1;
        now += casDelay;
        if (!casWins || !row) return false;
        row = { ...row, ...patch, updated_at: new Date(now).toISOString() };
        return true;
      },
    },
    backendConfig: () => ({ baseUrl: "http://localhost:9999", apiKey: "key" }),
    backendFetch: async (_input, init) => {
      calls.get += 1;
      now += backendDelay;
      assertEquals(init?.method, "GET");
      assertEquals(new Headers(init?.headers).get("X-Request-ID"), JOB_ID);
      if (mode === "transport") throw new Error("simulated_transport_failure");
      if (mode === "never_created") {
        return Response.json({ error: { code: "not_found" } }, { status: 404 });
      }
      if (mode === "tombstone" || mode === "malformed_tombstone") {
        if (mode === "tombstone") {
          return Response.json(tombstone, { status: 410 });
        }
        const { status: _status, ...malformed } = tombstone;
        return Response.json(malformed, { status: 410 });
      }
      return Response.json(
        backendEnvelope(mode === "completed" ? "completed" : "processing"),
      );
    },
    nudgeDispatchRecovery: async () => {
      calls.nudge += 1;
    },
  };
  const handler = createExtractStatusHandler(dependencies);
  const invoke = async () => {
    const response = await handler(
      new Request(
        `http://localhost/functions/v1/extract-status?job_id=${JOB_ID}`,
        { headers: { Authorization: "Bearer token" } },
      ),
    );
    return { response, body: await response.json() };
  };
  return {
    calls,
    tombstone,
    invoke,
    setRetained(value: boolean) {
      retained = value;
    },
    setCasWins(value: boolean) {
      casWins = value;
    },
    setBackendDelay(milliseconds: number) {
      backendDelay = milliseconds;
    },
    setCasDelay(milliseconds: number) {
      casDelay = milliseconds;
    },
    setRow(value: Record<string, unknown> | null) {
      row = value;
    },
    advance(milliseconds: number) {
      now += milliseconds;
    },
  };
}

Deno.test("status handler performs one bounded GET for an available job", async () => {
  const test = harness("active");
  const { response, body } = await test.invoke();
  assertEquals(response.status, 200);
  assertEquals(body.status, "processing");
  assertEquals(body.protocol_version, "v2");
  assertEquals(test.calls.get, 1);
  assertEquals(test.calls.cas, 1);
  assertEquals(test.calls.nudge, 0);
});

Deno.test("status handler persists and returns an authoritative terminal result", async () => {
  const test = harness("completed");
  const { response, body } = await test.invoke();
  assertEquals(response.status, 200);
  assertEquals(body.status, "completed");
  assertEquals(body.result, { document_result_type: "other" });
  assertEquals(test.calls.get, 1);
  assertEquals(test.calls.retained, 1);
});

Deno.test("status handler projects a validated backend tombstone as 410", async () => {
  const test = harness("tombstone");
  const { response, body } = await test.invoke();
  assertEquals(response.status, 410);
  assertEquals(body, test.tombstone);
  assertEquals(test.calls.get, 1);
  assertEquals(test.calls.cas, 1);
});

Deno.test("status handler returns 404 after the original tombstone deadline", async () => {
  const now = Date.now();
  const test = harness(
    "tombstone",
    undefined,
    now,
    now - 7_200_000,
  );
  const { response, body } = await test.invoke();
  assertEquals(response.status, 404);
  assertEquals(body, {
    error: { code: "not_found", message: "Job not found." },
  });
  assertEquals(test.calls.get, 1);
  assertEquals(test.calls.cas, 1);
});

Deno.test("status handler preserves the persistence reserve after a late backend read", async () => {
  const test = harness("tombstone");
  test.setBackendDelay(12_001);
  const { response, body } = await test.invoke();
  assertEquals(response.status, 503);
  assertEquals(body.error.code, "processing_error");
  assertEquals(test.calls.get, 1);
  assertEquals(test.calls.cas, 0);
});

Deno.test("status handler never reports a tombstone after late CAS persistence", async () => {
  const test = harness("tombstone");
  test.setCasDelay(15_001);
  const { response, body } = await test.invoke();
  assertEquals(response.status, 503);
  assertEquals(body.error.code, "processing_error");
  assertEquals(test.calls.get, 1);
  assertEquals(test.calls.cas, 1);
});

Deno.test("status handler maps locally expired terminal payload without backend GET", async () => {
  const now = Date.now();
  const terminalAtMs = now - 10 * 60_000;
  const terminalAt = new Date(terminalAtMs).toISOString();
  const terminal = {
    ...activeRow(now),
    status: "failed",
    retry_count: 1,
    backend_terminal_at: terminalAt,
    failed_at: terminalAt,
    error_code: "processing_error",
    error_message: "Document processing failed.",
  };
  const test = harness("active", terminal);
  test.setRetained(false);
  const { response, body } = await test.invoke();
  assertEquals(response.status, 410);
  assertEquals(body, {
    job_id: JOB_ID,
    request_id: JOB_ID,
    status: "failed",
    terminal_at: terminalAt,
    result_expires_at: new Date(terminalAtMs + 300_000).toISOString(),
    tombstone_expires_at: new Date(terminalAtMs + 7_200_000).toISOString(),
    protocol_version: "v2",
    error: {
      code: "job_result_expired",
      message: "The job result is no longer available.",
      request_id: JOB_ID,
      retryable: false,
    },
  });
  assertEquals(test.calls.get, 0);
  test.advance(60_000);
  const repeated = await test.invoke();
  assertEquals(repeated.response.status, 410);
  assertEquals(repeated.body, body);
  assertEquals(test.calls.get, 0);
});

Deno.test("status handler keeps true local absence distinct from expired", async () => {
  const test = harness("active", null);
  const { response, body } = await test.invoke();
  assertEquals(response.status, 404);
  assertEquals(body.error.code, "not_found");
  assertEquals(test.calls.get, 0);
});

Deno.test("status handler nudges an armed UUID only after backend 404", async () => {
  const now = Date.now();
  const row = {
    ...activeRow(now),
    updated_at: new Date(now - 121_000).toISOString(),
    backend_job_id: null,
    backend_dispatched_at: null,
  };
  const test = harness("never_created", row);
  const { response, body } = await test.invoke();
  assertEquals(response.status, 200);
  assertEquals(body.status, "processing");
  assertEquals(test.calls.get, 1);
  assertEquals(test.calls.nudge, 1);
});

Deno.test("status transport and malformed 410 remain nonterminal", async () => {
  for (const mode of ["transport", "malformed_tombstone"] as const) {
    const test = harness(mode);
    const { response, body } = await test.invoke();
    assertEquals(response.status, 200);
    assertEquals(body.status, "processing");
    assertEquals(test.calls.get, 1);
    assertEquals(test.calls.cas, 0);
    assertEquals(test.calls.retained, 0);
  }
});

Deno.test("status CAS loss re-reads local winner and never performs a second GET", async () => {
  const test = harness("completed");
  test.setCasWins(false);
  const { response, body } = await test.invoke();
  assertEquals(response.status, 200);
  assertEquals(body.status, "processing");
  assertEquals(test.calls.get, 1);
  assertEquals(test.calls.read, 2);
});

Deno.test("status absolute deadline stops work after slow authentication", async () => {
  let now = Date.now();
  let reads = 0;
  let gets = 0;
  const handler = createExtractStatusHandler({
    clock: { now: () => now, monotonicNow: () => now },
    setTimer: () => 1,
    clearTimer: () => undefined,
    database: {
      authenticate: async () => {
        now += 15_001;
        return USER_ID;
      },
      readJob: async () => {
        reads += 1;
        return null;
      },
      payloadIsRetained: async () => false,
      compareAndSwap: async () => false,
    },
    backendConfig: () => ({ baseUrl: "http://localhost:9999", apiKey: "key" }),
    backendFetch: async () => {
      gets += 1;
      return Response.json({});
    },
    nudgeDispatchRecovery: async () => undefined,
  });
  const response = await handler(
    new Request(
      `http://localhost/status?job_id=${JOB_ID}`,
      { headers: { Authorization: "Bearer token" } },
    ),
  );
  assertEquals(response.status, 503);
  assertEquals(reads, 0);
  assertEquals(gets, 0);
});
