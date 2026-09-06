import { isBackendResultExpiredEnvelope } from "./backend_job_transport.ts";
import {
  activeJobDeadlineMs,
  type ActiveJobSnapshot,
  compareAndSwapReconcilePatch,
  isBackendCheckDue,
  isDispatchRecoveryDue,
  patchForBackendEnvelope,
  patchForExpiredBackendTombstone,
  readActiveJobSnapshot,
  reconcileActiveJob,
  type ReconcileDatabaseClient,
  type ReconcileDatabaseQuery,
  requestBackendJobStatus,
} from "./reconciliation.ts";
import {
  BACKEND_TOTAL_JOB_WINDOW_MS,
  type BackendJobEnvelope,
  EDGE_MAX_DISPATCH_CYCLES,
  EDGE_PROCESS_TOTAL_TIMEOUT_MS,
  EDGE_START_TOTAL_TIMEOUT_MS,
} from "./job_contract.ts";

function assert(
  condition: unknown,
  message = "assertion failed",
): asserts condition {
  if (!condition) throw new Error(message);
}

function assertEquals(actual: unknown, expected: unknown): void {
  const actualJson = JSON.stringify(actual);
  const expectedJson = JSON.stringify(expected);
  if (actualJson !== expectedJson) {
    throw new Error(`expected ${expectedJson}, received ${actualJson}`);
  }
}

const LOCAL_JOB_ID = "11111111-1111-4111-8111-111111111111";
const CLIENT_REQUEST_ID = "44444444-4444-4444-8444-444444444444";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const CREATED_AT = "2026-09-04T10:00:00.000Z";
const UPDATED_AT = "2026-09-04T10:00:10.000Z";
const DISPATCHED_AT = "2026-09-04T10:00:05.000Z";

function activeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: LOCAL_JOB_ID,
    status: "processing",
    result: null,
    error_code: null,
    error_message: null,
    created_at: CREATED_AT,
    updated_at: UPDATED_AT,
    retry_count: 1,
    user_id: USER_ID,
    client_request_id: CLIENT_REQUEST_ID,
    upload_completed_at: CREATED_AT,
    payload_scrubbed_at: null,
    backend_job_id: LOCAL_JOB_ID,
    backend_dispatched_at: DISPATCHED_AT,
    backend_last_checked_at: null,
    backend_terminal_at: null,
    ...overrides,
  };
}

function snapshot(
  overrides: Partial<ActiveJobSnapshot> = {},
): ActiveJobSnapshot {
  const parsed = readActiveJobSnapshot(activeRow(), LOCAL_JOB_ID, USER_ID);
  assert(parsed.ok);
  return { ...parsed.job, ...overrides };
}

function envelope(
  status:
    | "queued"
    | "processing"
    | "completed"
    | "failed"
    | "timed_out"
    | "interrupted",
  overrides: Record<string, unknown> = {},
): BackendJobEnvelope {
  return {
    protocol_version: "v2",
    job_id: LOCAL_JOB_ID,
    request_id: LOCAL_JOB_ID,
    status,
    created_at: CREATED_AT,
    updated_at: UPDATED_AT,
    files: ["synthetic.txt"],
    retry_count: 0,
    ...overrides,
  };
}

Deno.test("active snapshot parsing binds local id, owner and backend scope", () => {
  assert(readActiveJobSnapshot(activeRow(), LOCAL_JOB_ID, USER_ID).ok);
  assertEquals(
    readActiveJobSnapshot(activeRow(), "33333333-3333-4333-8333-333333333333"),
    { ok: false, error: "scope_mismatch" },
  );
  assertEquals(
    readActiveJobSnapshot(activeRow(), LOCAL_JOB_ID, "foreign-user"),
    { ok: false, error: "scope_mismatch" },
  );
  assert(!readActiveJobSnapshot(activeRow({ result: { private: true } })).ok);
  assert(
    !readActiveJobSnapshot(activeRow({ payload_scrubbed_at: UPDATED_AT })).ok,
  );
  assert(
    !readActiveJobSnapshot(activeRow({ backend_job_id: "../foreign" })).ok,
  );
  assert(!readActiveJobSnapshot(activeRow({ backend_dispatched_at: null })).ok);
  assert(!readActiveJobSnapshot(activeRow({ retry_count: -1 })).ok);
  assert(!readActiveJobSnapshot(activeRow({ client_request_id: null })).ok);
  assert(!readActiveJobSnapshot(activeRow({ upload_completed_at: null })).ok);
  assert(
    !readActiveJobSnapshot(activeRow({ status: "queued", retry_count: 1 })).ok,
  );
  assert(
    !readActiveJobSnapshot(activeRow({ status: "processing", retry_count: 0 }))
      .ok,
  );
  assert(
    readActiveJobSnapshot(activeRow({
      status: "processing",
      retry_count: 0,
      backend_job_id: null,
      backend_dispatched_at: null,
    })).ok,
    "pre-POST processing claims must remain valid without implying ambiguity",
  );
  assert(
    !readActiveJobSnapshot(activeRow({
      backend_job_id: null,
      backend_dispatched_at: null,
      backend_last_checked_at: UPDATED_AT,
    })).ok,
  );
});

Deno.test("active deadlines follow dispatch identity or consumed recovery cycles", () => {
  const dispatched = snapshot();
  assertEquals(
    activeJobDeadlineMs(dispatched),
    Date.parse(DISPATCHED_AT) + BACKEND_TOTAL_JOB_WINDOW_MS,
  );
  const undispatched = {
    ...dispatched,
    backendJobId: null,
    backendDispatchedAt: null,
    backendLastCheckedAt: null,
    retryCount: 0,
  };
  assertEquals(activeJobDeadlineMs(undispatched), Number.POSITIVE_INFINITY);
  const preflight = { ...undispatched, retryCount: 0 };
  assertEquals(activeJobDeadlineMs(preflight), Number.POSITIVE_INFINITY);
  assert(
    !isDispatchRecoveryDue(
      preflight,
      Date.parse(UPDATED_AT) + EDGE_PROCESS_TOTAL_TIMEOUT_MS - 1,
    ),
  );
  assert(
    isDispatchRecoveryDue(
      preflight,
      Date.parse(UPDATED_AT) + EDGE_PROCESS_TOTAL_TIMEOUT_MS,
    ),
  );
  assertEquals(
    activeJobDeadlineMs({
      ...undispatched,
      retryCount: EDGE_MAX_DISPATCH_CYCLES,
    }),
    Number.POSITIVE_INFINITY,
  );
  assert(
    !isDispatchRecoveryDue(
      undispatched,
      Date.parse(UPDATED_AT) + EDGE_PROCESS_TOTAL_TIMEOUT_MS - 1,
    ),
  );
  assert(
    isDispatchRecoveryDue(
      undispatched,
      Date.parse(UPDATED_AT) + EDGE_PROCESS_TOTAL_TIMEOUT_MS,
    ),
  );
  const queued = { ...undispatched, status: "queued" as const, retryCount: 0 };
  assert(
    !isDispatchRecoveryDue(
      queued,
      Date.parse(UPDATED_AT) + EDGE_START_TOTAL_TIMEOUT_MS - 1,
    ),
  );
  assert(
    isDispatchRecoveryDue(
      queued,
      Date.parse(UPDATED_AT) + EDGE_START_TOTAL_TIMEOUT_MS,
    ),
  );
  assert(
    !isDispatchRecoveryDue(
      { ...undispatched, retryCount: EDGE_MAX_DISPATCH_CYCLES },
      Date.parse(UPDATED_AT) + EDGE_PROCESS_TOTAL_TIMEOUT_MS,
    ),
  );
  assert(
    !isDispatchRecoveryDue(
      { ...undispatched, retryCount: EDGE_MAX_DISPATCH_CYCLES },
      Date.parse(UPDATED_AT) + 86_400_000,
    ),
  );
  assert(isBackendCheckDue(dispatched, Date.parse(UPDATED_AT)));
  assert(
    !isBackendCheckDue({
      ...dispatched,
      backendLastCheckedAt: UPDATED_AT,
    }, Date.parse(UPDATED_AT) + 2_499),
  );
});

Deno.test("completed backend result is persisted field-faithfully with one GET and one CAS", async () => {
  let reads = 0;
  let writes = 0;
  const result = {
    document_result_type: "corporate",
    corporate_result: {
      targets: [{
        target_scope_id: "synthetic-target",
        result_status: "partial",
        ubo_analysis: {
          ubo_resolution_status: "partial",
          fallback_candidates: [],
          direct_ownership_layer_complete: true,
          ultimate_ownership_chain_complete: false,
          resolved_direct_ownership_percent: 100,
          resolved_ultimate_ownership_percent: 33.3333,
          unresolved_upstream_entities: ["Synthetic Holding A GmbH"],
        },
      }],
      documents: [{
        source_document_id: "document_synthetic",
        document_kind: "commercial_register_excerpt",
        as_of_date: "2026-09-01",
        freshness_status: "current",
      }],
      dossier: {
        result_scope_count: 1,
        result_status: "partial",
      },
    },
  };
  const job = snapshot();
  const outcome = await reconcileActiveJob(job, {
    async readBackendStatus(scoped) {
      reads += 1;
      assertEquals(scoped.id, LOCAL_JOB_ID);
      assertEquals(scoped.backendJobId, LOCAL_JOB_ID);
      return {
        kind: "envelope",
        envelope: envelope("completed", {
          result,
          completed_at: "2026-09-04T10:00:08.000Z",
        }),
      };
    },
    async compareAndSwap(scoped, patch) {
      writes += 1;
      assertEquals(scoped.updatedAt, UPDATED_AT);
      assertEquals(patch.status, "completed");
      assertEquals(patch.result, result);
      assertEquals(
        patch.backend_terminal_at,
        "2026-09-04T10:00:08.000Z",
      );
      return true;
    },
  }, { nowMs: Date.parse(UPDATED_AT) });
  assertEquals(reads, 1);
  assertEquals(writes, 1);
  assertEquals(outcome.kind, "terminal");
  assert(outcome.backendQueried);
});

Deno.test("terminal errors are projected and CAS loss is never reported as success", async () => {
  const canary = "SYNTHETIC_PRIVATE_EXCEPTION_CANARY";
  let capturedPatch: Record<string, unknown> | null = null;
  const outcome = await reconcileActiveJob(snapshot(), {
    async readBackendStatus() {
      return {
        kind: "envelope",
        envelope: envelope("failed", {
          failed_at: "2026-09-04T10:00:07.000Z",
          error: { code: "raw_exception", message: canary },
        }),
      };
    },
    async compareAndSwap(_job, patch) {
      capturedPatch = patch;
      return false;
    },
  }, { nowMs: Date.parse(UPDATED_AT) });
  assertEquals(outcome, { kind: "lost", backendQueried: true });
  assert(capturedPatch !== null);
  const safePatch = capturedPatch as unknown as Record<string, unknown>;
  assert(!JSON.stringify(safePatch).includes(canary));
  assertEquals(safePatch.status, "failed");
  assertEquals(safePatch.error_code, "processing_error");
  assertEquals(
    safePatch.backend_terminal_at,
    "2026-09-04T10:00:07.000Z",
  );
});

Deno.test("planning horizon never terminalizes active or unknown backend work", async () => {
  let reads = 0;
  const compareAndSwap = async (
    _job: ActiveJobSnapshot,
    patch: Record<string, unknown>,
  ) => {
    assertEquals(patch.status, "processing");
    return true;
  };
  const dispatched = snapshot();
  const observed = await reconcileActiveJob(dispatched, {
    readBackendStatus: async () => {
      reads += 1;
      return { kind: "transient" };
    },
    compareAndSwap,
  }, { nowMs: activeJobDeadlineMs(dispatched) });
  assertEquals(observed.kind, "active");
  assertEquals(reads, 1);

  reads = 0;
  let writes = 0;
  const undispatched = {
    ...dispatched,
    backendJobId: null,
    backendDispatchedAt: null,
    backendLastCheckedAt: null,
    retryCount: EDGE_MAX_DISPATCH_CYCLES,
  };
  const waiting = await reconcileActiveJob(undispatched, {
    readBackendStatus: async () => {
      reads += 1;
      return { kind: "transient" };
    },
    compareAndSwap: async () => {
      writes += 1;
      return true;
    },
  }, { nowMs: Date.parse("2099-01-01T00:00:00.000Z") });
  assertEquals(waiting, { kind: "waiting", backendQueried: false });
  assertEquals(reads, 0);
  assertEquals(writes, 0);
});

Deno.test("backend completion observed after the planning horizon remains authoritative", async () => {
  const dispatched = snapshot();
  let reads = 0;
  const outcome = await reconcileActiveJob(dispatched, {
    readBackendStatus: async () => {
      reads += 1;
      return {
        kind: "envelope",
        envelope: envelope("completed", {
          completed_at: UPDATED_AT,
          result: { document_result_type: "other" },
        }),
      };
    },
    compareAndSwap: async (_job, patch) => {
      assertEquals(patch.status, "completed");
      return true;
    },
  }, { nowMs: activeJobDeadlineMs(dispatched) });
  assertEquals(reads, 1);
  assertEquals(outcome.kind, "terminal");
  assert(outcome.backendQueried);
});

Deno.test("transient backend failures stay active and consume only one observation", async () => {
  let reads = 0;
  const outcome = await reconcileActiveJob(snapshot(), {
    readBackendStatus: async () => {
      reads += 1;
      return { kind: "transient" };
    },
    compareAndSwap: async (_job, patch) => {
      assertEquals(patch.status, "processing");
      assertEquals(patch.result, null);
      return true;
    },
  }, { nowMs: Date.parse(UPDATED_AT) });
  assertEquals(reads, 1);
  assertEquals(outcome.kind, "active");
});

Deno.test("backend status request encodes route scope and rejects cross-job payload", async () => {
  const job = snapshot() as ActiveJobSnapshot & { backendJobId: string };
  let calls = 0;
  const accepted = await requestBackendJobStatus({
    backendBaseUrl: "https://backend.example.test/api",
    apiKey: "synthetic-key",
    job,
    deadlineAt: Date.now() + 1_000,
    fetcher: async (input, init) => {
      calls += 1;
      assertEquals(
        String(input),
        `https://backend.example.test/api/v2/jobs/${LOCAL_JOB_ID}`,
      );
      assertEquals(init?.method, "GET");
      assertEquals(
        new Headers(init?.headers).get("X-Request-ID"),
        LOCAL_JOB_ID,
      );
      return new Response(JSON.stringify(envelope("processing")), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  });
  assertEquals(calls, 1);
  assertEquals(accepted.kind, "envelope");

  const rejected = await requestBackendJobStatus({
    backendBaseUrl: "https://backend.example.test/api",
    apiKey: "synthetic-key",
    job,
    deadlineAt: Date.now() + 1_000,
    fetcher: async () =>
      new Response(
        JSON.stringify(envelope("completed", {
          request_id: "33333333-3333-4333-8333-333333333333",
          result: {},
        })),
        { status: 200 },
      ),
  });
  assertEquals(rejected, { kind: "transient" });
});

Deno.test("HTTP and malformed backend observations never invent a terminal status", async () => {
  const job = snapshot() as ActiveJobSnapshot & { backendJobId: string };
  for (
    const response of [
      new Response("{}", { status: 401 }),
      new Response("{}", { status: 403 }),
      new Response("{}", { status: 404 }),
      new Response("not-json", { status: 200 }),
    ]
  ) {
    const observed = await requestBackendJobStatus({
      backendBaseUrl: "https://backend.example.test/api",
      apiKey: "synthetic-key",
      job,
      deadlineAt: Date.now() + 1_000,
      fetcher: async () => response.clone(),
    });
    assertEquals(observed, { kind: "transient" });
  }
});

Deno.test("validated 410 preserves its original status without payload", async () => {
  const job = snapshot() as ActiveJobSnapshot & { backendJobId: string };
  const terminalAt = "2026-09-04T10:00:00.000Z";
  const resultExpiresAt = "2026-09-04T10:05:00.000Z";
  const tombstoneExpiresAt = "2026-09-04T12:00:00.000Z";
  const tombstone = {
    job_id: LOCAL_JOB_ID,
    request_id: LOCAL_JOB_ID,
    status: "timed_out" as const,
    terminal_at: terminalAt,
    result_expires_at: resultExpiresAt,
    tombstone_expires_at: tombstoneExpiresAt,
    protocol_version: "v2" as const,
    error: {
      code: "job_result_expired" as const,
      message: "The job result is no longer available." as const,
      request_id: LOCAL_JOB_ID,
      retryable: false as const,
    },
  };
  const observed = await requestBackendJobStatus({
    backendBaseUrl: "https://backend.example.test/api",
    apiKey: "synthetic-key",
    job,
    deadlineAt: Date.now() + 1_000,
    fetcher: async () => Response.json(tombstone, { status: 410 }),
  });
  assertEquals(observed, { kind: "result_expired", tombstone });

  const patch = patchForExpiredBackendTombstone(tombstone, UPDATED_AT);
  assertEquals(patch.status, "timed_out");
  assertEquals(patch.result, null);
  assertEquals(patch.error_code, null);
  assertEquals(patch.payload_scrubbed_at, UPDATED_AT);
  assertEquals(patch.backend_terminal_at, terminalAt);

  assert(
    !isBackendResultExpiredEnvelope(
      { ...tombstone, private: true },
      LOCAL_JOB_ID,
    ),
  );
  assert(
    !isBackendResultExpiredEnvelope(
      { ...tombstone, protocol_version: "job-v2" },
      LOCAL_JOB_ID,
    ),
  );
  assert(
    !isBackendResultExpiredEnvelope(
      { ...tombstone, tombstone_expires_at: UPDATED_AT },
      LOCAL_JOB_ID,
    ),
  );
});

Deno.test("patch projection never mixes terminal result and error fields", () => {
  const completed = patchForBackendEnvelope(
    envelope("completed", { result: { synthetic: true } }),
    UPDATED_AT,
  );
  assertEquals(completed.status, "completed");
  assertEquals(completed.result, { synthetic: true });
  assertEquals(completed.error_code, null);
  assertEquals(completed.backend_terminal_at, UPDATED_AT);

  const timedOut = patchForBackendEnvelope(envelope("timed_out"), UPDATED_AT);
  assertEquals(timedOut.status, "timed_out");
  assertEquals(timedOut.result, null);
  assertEquals(timedOut.error_code, "timeout");
  assertEquals(timedOut.backend_terminal_at, UPDATED_AT);
});

Deno.test("database adapter CAS binds owner, backend scope, timestamp and active status", async () => {
  const calls: unknown[][] = [];
  const chain = {} as ReconcileDatabaseQuery;
  chain.eq = (...args) => {
    calls.push(["eq", ...args]);
    return chain;
  };
  chain.in = (...args) => {
    calls.push(["in", ...args]);
    return chain;
  };
  chain.is = (...args) => {
    calls.push(["is", ...args]);
    return chain;
  };
  chain.select = (...args) => {
    calls.push(["select", ...args]);
    return chain;
  };
  chain.maybeSingle = () =>
    Promise.resolve({ data: { id: LOCAL_JOB_ID }, error: null });
  const supabase: ReconcileDatabaseClient = {
    from: (table) => {
      calls.push(["from", table]);
      return {
        update: (...args) => {
          calls.push(["update", ...args]);
          return chain;
        },
      };
    },
  };
  const job = snapshot();
  const updated = await compareAndSwapReconcilePatch(
    supabase,
    job,
    patchForBackendEnvelope(envelope("processing"), UPDATED_AT),
  );
  assert(updated);
  assert(
    calls.some((call) =>
      call[0] === "eq" && call[1] === "id" && call[2] === LOCAL_JOB_ID
    ),
  );
  assert(
    calls.some((call) =>
      call[0] === "eq" && call[1] === "updated_at" && call[2] === UPDATED_AT
    ),
  );
  assert(
    calls.some((call) =>
      call[0] === "eq" && call[1] === "user_id" && call[2] === USER_ID
    ),
  );
  assert(
    calls.some((call) =>
      call[0] === "eq" && call[1] === "backend_job_id" &&
      call[2] === LOCAL_JOB_ID
    ),
  );
  assert(
    calls.some((call) =>
      call[0] === "in" && call[1] === "status" &&
      JSON.stringify(call[2]) === '["queued","processing"]'
    ),
  );
  assert(
    calls.some((call) => call[0] === "select" && call[1] === "id"),
    "terminal CAS must return only its bounded identity, not the result payload",
  );
});
