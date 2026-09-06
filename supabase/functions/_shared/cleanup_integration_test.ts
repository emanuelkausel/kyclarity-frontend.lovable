// Executable cross-handler test: every boundary is an in-memory dependency.
// deno-lint-ignore-file require-await
import {
  createExtractProcessHandler,
  type ProcessDispatchClaim,
  type ProcessHandlerDependencies,
} from "../extract-process/handler.ts";
import {
  createExtractStartHandler,
  type ExtractStartHandlerDependencies,
} from "../extract-start/handler.ts";
import {
  createExtractStatusHandler,
  type StatusHandlerDependencies,
} from "../extract-status/handler.ts";
import type { BackendJobEnvelope } from "./job_contract.ts";

const JOB_ID = "10000000-0000-4000-8000-000000000001";
const USER_ID = "20000000-0000-4000-8000-000000000001";
const CLIENT_REQUEST_ID = "30000000-0000-4000-8000-000000000001";
const LEASE_ID = "40000000-0000-4000-8000-000000000001";
const DIGEST = "ab".repeat(32);
const STARTED_AT = Date.parse("2026-09-04T12:00:00.000Z");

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

function uploadForm(): FormData {
  const form = new FormData();
  form.append(
    "files",
    new File(["synthetic"], "synthetic.pdf", { type: "application/pdf" }),
  );
  return form;
}

function backendEnvelope(
  status: BackendJobEnvelope["status"],
): BackendJobEnvelope {
  const terminal = status !== "queued" && status !== "processing";
  return {
    protocol_version: "v2",
    job_id: JOB_ID,
    request_id: JOB_ID,
    status,
    created_at: new Date(STARTED_AT).toISOString(),
    updated_at: new Date(STARTED_AT + 60_000).toISOString(),
    completed_at: status === "completed"
      ? new Date(STARTED_AT + 60_000).toISOString()
      : null,
    failed_at: terminal && status !== "completed"
      ? new Date(STARTED_AT + 60_000).toISOString()
      : null,
    files: ["synthetic.pdf"],
    retry_count: 0,
    result: status === "completed" ? { document_result_type: "other" } : null,
    error: terminal && status !== "completed"
      ? { code: "processing_error", message: "Document processing failed." }
      : null,
  };
}

Deno.test("synthetic v2 E2E closes a lost-202 chain on one stable UUID", async () => {
  let now = Date.now();
  let local: Record<string, unknown> | null = null;
  let backend: BackendJobEnvelope | null = null;
  let loseFirstCreateResponse = true;
  let backendPosts = 0;
  let backendGets = 0;
  const backendPaths: string[] = [];
  let storageUploads = 0;
  let processClaims = 0;
  let processArms = 0;
  let multipartPrepares = 0;
  let prePosts = 0;
  let prePostSignalAborted = false;
  const background: Promise<unknown>[] = [];

  const currentClaim = (): ProcessDispatchClaim | null => {
    if (
      !local ||
      (local.status !== "queued" && local.status !== "processing") ||
      typeof local.retry_count !== "number" ||
      typeof local.updated_at !== "string"
    ) return null;
    return {
      jobId: JOB_ID,
      fileCount: 1,
      dispatchCycle: local.retry_count,
      updatedAt: local.updated_at,
      userId: USER_ID,
      intentDigest: DIGEST,
    };
  };

  const processDependencies: ProcessHandlerDependencies = {
    clock: { now: () => now, monotonicNow: () => now },
    setTimer: () => 1,
    clearTimer: () => undefined,
    verifyInternalSecret: (value) => value === "internal-secret",
    readRequestBody: async (request) =>
      new Uint8Array(await request.arrayBuffer()),
    database: {
      claim: async () => {
        processClaims += 1;
        return currentClaim();
      },
      arm: async (claim) => {
        processArms += 1;
        const current = currentClaim();
        if (!current || current.updatedAt !== claim.updatedAt) return null;
        local = {
          ...local,
          status: "processing",
          retry_count: claim.dispatchCycle + 1,
          updated_at: new Date(++now).toISOString(),
        };
        return currentClaim();
      },
      persistAccepted: async (_claim, envelope) => {
        if (!local) return false;
        local = {
          ...local,
          status: envelope.status === "queued" ? "processing" : envelope.status,
          backend_job_id: JOB_ID,
          backend_dispatched_at: envelope.created_at,
          backend_last_checked_at: new Date(now).toISOString(),
          updated_at: new Date(++now).toISOString(),
        };
        return true;
      },
      persistFailure: async (_claim, error) => {
        if (!local) return false;
        local = {
          ...local,
          status: "failed",
          error_code: error.code,
          error_message: error.message,
          backend_terminal_at: new Date(now).toISOString(),
        };
        return true;
      },
      persistExpired: async (_claim, tombstone) => {
        if (!local) return false;
        local = {
          ...local,
          status: tombstone.status,
          result: null,
          payload_scrubbed_at: new Date(now).toISOString(),
          backend_terminal_at: tombstone.terminal_at,
        };
        return true;
      },
      releaseRateLimit: async () => true,
    },
    storage: {
      prepareMultipart: async () => {
        multipartPrepares += 1;
        return uploadForm();
      },
    },
    backendConfig: () => ({ baseUrl: "http://backend.test", apiKey: "key" }),
    beforeBackendPost: async (_claim, context) => {
      prePosts += 1;
      prePostSignalAborted = context.signal.aborted;
    },
    backendFetch: async (input, init) => {
      backendPaths.push(String(input));
      if (init?.method === "GET") {
        backendGets += 1;
        return backend
          ? Response.json(backend)
          : Response.json({ error: { code: "not_found" } }, { status: 404 });
      }
      backendPosts += 1;
      assert(String(input).endsWith("/v2/jobs"));
      const headers = new Headers(init?.headers);
      assertEquals(headers.get("X-Job-ID"), JOB_ID);
      assertEquals(headers.get("X-Request-ID"), JOB_ID);
      assertEquals(headers.get("X-Upload-Intent-Digest"), DIGEST);
      backend ??= backendEnvelope("queued");
      if (loseFirstCreateResponse) {
        loseFirstCreateResponse = false;
        throw new TypeError("synthetic response loss");
      }
      return Response.json(backend, { status: 202 });
    },
    sleep: async () => true,
    waitUntil: (promise) => background.push(promise),
  };
  const processHandler = createExtractProcessHandler(processDependencies);

  const startDependencies: ExtractStartHandlerDependencies = {
    clock: {
      now: () => now,
      monotonicNow: () => now,
      setTimeout: () => 1,
      clearTimeout: () => undefined,
    },
    readMultipart: async () => ({
      ok: true,
      formData: uploadForm(),
      byteLength: 9,
    }),
    digestUpload: async () => DIGEST,
    sleep: async () => true,
    waitUntil: (promise) => background.push(promise),
    dispatchConfig: {
      url: "http://edge.test/extract-process",
      anonKey: "anon-key",
      internalSecret: "internal-secret",
    },
    auth: { authenticate: async () => ({ userId: USER_ID }) },
    database: {
      readConsentTypes: async () => ({
        ok: true,
        consentTypes: [
          "upload_data_responsibility",
          "upload_ai_acknowledgement",
        ],
      }),
      reserveStart: async (input) => {
        assertEquals(input.proposedJobId, JOB_ID);
        assertEquals(input.intentDigest, DIGEST);
        local = {
          id: JOB_ID,
          status: "queued",
          result: null,
          error_message: null,
          error_code: null,
          created_at: new Date(now).toISOString(),
          updated_at: new Date(now).toISOString(),
          retry_count: 0,
          user_id: USER_ID,
          client_request_id: CLIENT_REQUEST_ID,
          intent_digest: DIGEST,
          upload_completed_at: null,
          payload_scrubbed_at: null,
          backend_job_id: null,
          backend_dispatched_at: null,
          backend_last_checked_at: null,
          backend_terminal_at: null,
        };
        return {
          admitted: true,
          jobId: JOB_ID,
          created: true,
          intentMatches: true,
          uploadCompleted: false,
          uploadLeaseToken: LEASE_ID,
          retryAfterSeconds: null,
        };
      },
      completeUpload: async () => {
        assert(local);
        local = {
          ...local,
          upload_completed_at: new Date(now).toISOString(),
          updated_at: new Date(++now).toISOString(),
        };
        return true;
      },
      markStartFailure: async () => "updated",
    },
    storage: {
      upload: async () => {
        storageUploads += 1;
        return true;
      },
    },
    transport: {
      dispatch: async (input) => {
        const response = await processHandler(
          new Request(input.url, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Internal-Secret": input.internalSecret,
            },
            body: JSON.stringify({ job_id: input.jobId }),
          }),
        );
        return response.status === 202
          ? { ok: true }
          : { ok: false, kind: "http", status: response.status };
      },
    },
    cleanup: { run: async () => undefined },
  };
  const startHandler = createExtractStartHandler(startDependencies);
  const startResponse = await startHandler(
    new Request("http://edge.test/extract-start", {
      method: "POST",
      headers: {
        Authorization: "Bearer token",
        "X-Job-ID": JOB_ID,
        "X-Client-Request-ID": CLIENT_REQUEST_ID,
        "X-Upload-Intent-Digest": DIGEST,
      },
      body: uploadForm(),
    }),
  );
  assertEquals(startResponse.status, 202);
  assertEquals(await startResponse.json(), {
    job_id: JOB_ID,
    client_request_id: CLIENT_REQUEST_ID,
    protocol_version: "v2",
  });
  assertEquals(storageUploads, 1);
  assertEquals(background.length, 1);
  const firstOutcome = await background.shift();
  assertEquals(firstOutcome, "ambiguous");
  assertEquals(prePosts, 1);
  assertEquals(prePostSignalAborted, false);
  assert(
    backend !== null,
    "backend reservation must survive response loss",
  );
  assertEquals([processClaims, processArms, multipartPrepares], [1, 1, 1]);

  const retryResponse = await processHandler(
    new Request("http://edge.test/extract-process", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Internal-Secret": "internal-secret",
      },
      body: JSON.stringify({ job_id: JOB_ID }),
    }),
  );
  assertEquals(retryResponse.status, 202);
  assertEquals(await background.shift(), "persisted");
  assertEquals(backendPosts, 1);
  assertEquals(backendGets, 1);
  assert(backendPaths[1].endsWith(`/v2/jobs/${JOB_ID}`));

  backend = backendEnvelope("completed");
  now += 3_000;
  const statusDependencies: StatusHandlerDependencies = {
    clock: { now: () => now, monotonicNow: () => now },
    setTimer: () => 1,
    clearTimer: () => undefined,
    database: {
      authenticate: async () => USER_ID,
      readJob: async () => local ? { ...local } : null,
      payloadIsRetained: async () => true,
      compareAndSwap: async (_job, patch) => {
        if (!local) return false;
        local = {
          ...local,
          ...patch,
          updated_at: new Date(++now).toISOString(),
        };
        return true;
      },
    },
    backendConfig: processDependencies.backendConfig,
    backendFetch: processDependencies.backendFetch,
    nudgeDispatchRecovery: async () => undefined,
  };
  const statusHandler = createExtractStatusHandler(statusDependencies);
  const statusResponse = await statusHandler(
    new Request(`http://edge.test/extract-status?job_id=${JOB_ID}`, {
      headers: { Authorization: "Bearer token" },
    }),
  );
  const statusBody = await statusResponse.json();
  assertEquals(statusResponse.status, 200);
  assertEquals(statusBody.id, JOB_ID);
  assertEquals(statusBody.status, "completed");
  assertEquals(statusBody.protocol_version, "v2");
  assertEquals(statusBody.result, { document_result_type: "other" });
  assertEquals(backendPosts, 1);
  assertEquals(backendGets, 2);
});
