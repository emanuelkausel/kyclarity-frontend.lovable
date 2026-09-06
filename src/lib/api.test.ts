import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  buildTerminalError,
  EXTRACT_REQUEST_TIMEOUT_MS,
  extractDocuments,
  isExtractError,
  isJobId,
  isRetryablePollStatus,
  isTerminalStatus,
  isTransientStatus,
  pollRetryDelayMs,
  resumeExtractDocuments,
  START_AMBIGUITY_SETTLE_MS,
  waitForObservationRetry,
} from "./api";
import {
  BACKEND_TOTAL_JOB_WINDOW_MS,
  BROWSER_DEADLINE_MARGIN_MS,
  BROWSER_POLL_INTERVAL_MS,
  BROWSER_POLL_REQUEST_TIMEOUT_MS,
  BROWSER_POLL_TIMEOUT_MS,
  EDGE_DISPATCH_ATTEMPT_TIMEOUT_MS,
  EDGE_DISPATCH_TOTAL_WINDOW_MS,
  EDGE_MAX_DISPATCH_ATTEMPTS,
  EDGE_RECONCILE_SCHEDULER_CADENCE_MS,
  EDGE_START_TOTAL_TIMEOUT_MS,
  retryDelayMs,
} from "../../supabase/functions/_shared/job_contract";
import {
  attachJobToResumeReference,
  createExtractJobResumeReference,
  extractJobResumeStorageKey,
  markResumeStatusUnknown,
  readExtractJobResumeReference,
  writeExtractJobResumeReference,
} from "./extractJobResume";

const LOCAL_JOB_ID = "11111111-1111-4111-8111-111111111111";
const LOCAL_USER_ID = "22222222-2222-4222-8222-222222222222";
const CLIENT_REQUEST_ID = "33333333-3333-4333-8333-333333333333";
const INTENT_DIGEST_PATTERN = /^[0-9a-f]{64}$/;

function referenceStorageKey(): string {
  return extractJobResumeStorageKey({
    userId: LOCAL_USER_ID,
    clientRequestId: CLIENT_REQUEST_ID,
  });
}

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>();
  get length(): number {
    return this.values.size;
  }
  clear(): void {
    this.values.clear();
  }
  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null;
  }
  removeItem(key: string): void {
    this.values.delete(key);
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function statusEnvelope(
  status: "queued" | "processing" | "failed" | "timed_out" | "interrupted",
) {
  return {
    protocol_version: "v2",
    id: LOCAL_JOB_ID,
    status,
    created_at: "2026-09-04T10:00:00.000Z",
    updated_at: "2026-09-04T10:00:01.000Z",
    result: null,
    error: status === "failed"
      ? { code: "processing_error", message: "Document processing failed." }
      : null,
  };
}

function expiredEnvelope(
  status: "completed" | "failed" | "timed_out" | "interrupted" =
    "completed",
) {
  const terminalAt = "2026-09-04T10:00:00.000Z";
  const resultRetentionMs = status === "completed" ? 900_000 : 300_000;
  return {
    job_id: LOCAL_JOB_ID,
    request_id: LOCAL_JOB_ID,
    status,
    terminal_at: terminalAt,
    result_expires_at: new Date(Date.parse(terminalAt) + resultRetentionMs)
      .toISOString(),
    tombstone_expires_at: new Date(Date.parse(terminalAt) + 7_200_000)
      .toISOString(),
    protocol_version: "v2",
    error: {
      code: "job_result_expired",
      message: "The job result is no longer available.",
      request_id: LOCAL_JOB_ID,
      retryable: false,
    },
  };
}

function savedJobReference(
  storage: MemoryStorage,
  options: { deadlineAt?: number; unknown?: boolean } = {},
) {
  const now = Date.now();
  const deadlineAt = options.deadlineAt ?? now + BROWSER_POLL_TIMEOUT_MS;
  const base = createExtractJobResumeReference({
    userId: LOCAL_USER_ID,
    clientRequestId: CLIENT_REQUEST_ID,
    jobId: LOCAL_JOB_ID,
    intentDigest: "ab".repeat(32),
    startedAt: Math.min(now, deadlineAt - 1),
    observationWindowMs: Math.max(
      1,
      deadlineAt - Math.min(now, deadlineAt - 1),
    ),
  });
  const attached = attachJobToResumeReference(base, LOCAL_JOB_ID);
  const reference = options.unknown
    ? markResumeStatusUnknown(attached)
    : attached;
  expect(writeExtractJobResumeReference(reference, storage, now)).toBe(true);
  return reference;
}

beforeEach(() => {
  let call = 0;
  vi.spyOn(globalThis.crypto, "randomUUID").mockImplementation(() =>
    (call++ % 2 === 0 ? CLIENT_REQUEST_ID : LOCAL_JOB_ID)
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("closed async job transport helpers", () => {
  it("recognizes exactly the backend's active and terminal statuses", () => {
    expect(["queued", "processing"].every(isTransientStatus)).toBe(true);
    expect(
      ["completed", "failed", "timed_out", "interrupted"].every(
        isTerminalStatus,
      ),
    ).toBe(true);
    expect(isTransientStatus("cancelled")).toBe(false);
    expect(isTerminalStatus("cancelled")).toBe(false);
  });

  it("retries only timeout, rate-limit, and 5xx poll responses", () => {
    for (const status of [408, 429, 500, 502, 503, 599]) {
      expect(isRetryablePollStatus(status)).toBe(true);
    }
    for (const status of [0, 400, 401, 403, 404, 409, 422, 499, 600]) {
      expect(isRetryablePollStatus(status)).toBe(false);
    }
  });

  it("derives the browser deadline from dispatch, backend, cadence and network budgets", () => {
    const requiredWindow = EDGE_DISPATCH_TOTAL_WINDOW_MS +
      BACKEND_TOTAL_JOB_WINDOW_MS + EDGE_RECONCILE_SCHEDULER_CADENCE_MS +
      BROWSER_POLL_REQUEST_TIMEOUT_MS + BROWSER_POLL_INTERVAL_MS;
    expect(BROWSER_DEADLINE_MARGIN_MS).toBeGreaterThan(0);
    expect(BROWSER_POLL_TIMEOUT_MS).toBeGreaterThan(requiredWindow);
  });

  it("gives extract-start more time than the complete bounded dispatch window", () => {
    const maximumDispatchWindow =
      EDGE_MAX_DISPATCH_ATTEMPTS * EDGE_DISPATCH_ATTEMPT_TIMEOUT_MS +
      Array.from(
        { length: EDGE_MAX_DISPATCH_ATTEMPTS - 1 },
        (_, index) => retryDelayMs(index + 1),
      ).reduce((sum, delay) => sum + delay, 0);

    expect(maximumDispatchWindow).toBe(31_500);
    expect(EXTRACT_REQUEST_TIMEOUT_MS).toEqual({
      start: 135_000,
      poll: 18_000,
    });
    expect(EXTRACT_REQUEST_TIMEOUT_MS.start).toBe(
      EDGE_START_TOTAL_TIMEOUT_MS + 15_000,
    );
    expect(EXTRACT_REQUEST_TIMEOUT_MS.start).toBeGreaterThan(
      maximumDispatchWindow,
    );
    expect(EXTRACT_REQUEST_TIMEOUT_MS.start).toBeLessThan(150_000);
  });

  it("accepts only local UUID job identifiers", () => {
    expect(isJobId("11111111-1111-4111-8111-111111111111")).toBe(true);
    expect(isJobId("11111111-1111-1111-8111-111111111111")).toBe(false);
    expect(isJobId("11111111-1111-4111-8111-11111111111A")).toBe(false);
    expect(isJobId("../foreign-job")).toBe(false);
    expect(isJobId("SYNTHETIC_FILENAME_CANARY.pdf")).toBe(false);
  });

  it("does not treat arbitrary thrown objects as display-safe errors", () => {
    expect(isExtractError({
      code: "processing_error",
      message: "Die Analyse ist fehlgeschlagen. Bitte erneut versuchen.",
      requestId: null,
    })).toBe(true);
    expect(isExtractError({ code: "safe", message: "safe", requestId: null }))
      .toBe(false);
    expect(isExtractError({
      code: "processing_error",
      message: "SYNTHETIC_PRIVATE_EXCEPTION_CANARY",
      requestId: null,
    })).toBe(false);
    expect(isExtractError({
      code: "processing_error",
      message: "Die Analyse ist fehlgeschlagen. Bitte erneut versuchen.",
      requestId: "SYNTHETIC_FILENAME_CANARY.pdf",
    })).toBe(false);
    expect(
      isExtractError({
        code: "unsafe",
        message: { raw: "exception" },
        requestId: null,
      }),
    ).toBe(false);
    expect(isExtractError(new Error("raw exception"))).toBe(false);
  });

  it("does not promote arbitrary terminal error text to the UI", () => {
    const canary = "SYNTHETIC_PRIVATE_EXCEPTION_CANARY";
    const error = buildTerminalError(
      "failed",
      { error: { code: "raw_exception", message: canary, details: canary } },
      "11111111-1111-4111-8111-111111111111",
    );
    expect(error.code).toBe("processing_error");
    expect(error.message).not.toContain(canary);
    expect(buildTerminalError("timed_out", {
      error: { code: "processing_error", message: canary },
    }, null)).toEqual({
      code: "timeout",
      message:
        "Die Analyse hat das Zeitlimit überschritten. Bitte erneut versuchen.",
      requestId: null,
    });
  });

  it("fails closed before network I/O when no in-memory access token exists", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const phases: string[] = [];

    await expect(
      extractDocuments(
        [],
        (phase) => phases.push(phase),
        () => null,
        { userId: LOCAL_USER_ID, storage: null },
      ),
    ).rejects.toEqual({
      code: "unauthorized",
      message: "Deine Sitzung ist abgelaufen. Bitte erneut anmelden.",
      requestId: null,
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(phases).toEqual(["uploading", "failed"]);
  });

  it("re-reads a rotated session token after a bounded 401 poll", async () => {
    vi.useFakeTimers();
    vi.stubEnv("VITE_SUPABASE_URL", "https://project.example.invalid");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "synthetic-publishable-key");
    const accessTokenProvider = vi.fn()
      .mockReturnValueOnce("SYNTHETIC_ACCESS_TOKEN_OLD")
      .mockReturnValueOnce("SYNTHETIC_ACCESS_TOKEN_OLD")
      .mockReturnValueOnce("SYNTHETIC_ACCESS_TOKEN_OLD")
      .mockReturnValueOnce("SYNTHETIC_ACCESS_TOKEN_OLD")
      .mockReturnValueOnce("SYNTHETIC_ACCESS_TOKEN_OLD")
      .mockReturnValue("SYNTHETIC_ACCESS_TOKEN_ROTATED");
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() =>
      undefined
    );
    const fetchSpy = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse({
        job_id: LOCAL_JOB_ID,
        client_request_id: CLIENT_REQUEST_ID,
        protocol_version: "v2",
      }, 202))
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(jsonResponse(statusEnvelope("failed")));
    const phases: string[] = [];

    const outcome = extractDocuments(
      [new File(["synthetic"], "synthetic.pdf", { type: "application/pdf" })],
      (phase) => phases.push(phase),
      accessTokenProvider,
      { userId: LOCAL_USER_ID, storage: new MemoryStorage() },
    ).then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    );

    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
    await vi.advanceTimersByTimeAsync(BROWSER_POLL_INTERVAL_MS);
    const settled = await outcome;

    expect(settled).toEqual({
      ok: false,
      error: {
        code: "processing_error",
        message: "Document processing failed.",
        requestId: LOCAL_JOB_ID,
      },
    });
    expect(accessTokenProvider).toHaveBeenCalledTimes(6);
    expect(new Headers(fetchSpy.mock.calls[0][1]?.headers).get("authorization"))
      .toBe("Bearer SYNTHETIC_ACCESS_TOKEN_OLD");
    expect(new Headers(fetchSpy.mock.calls[1][1]?.headers).get("authorization"))
      .toBe("Bearer SYNTHETIC_ACCESS_TOKEN_OLD");
    expect(new Headers(fetchSpy.mock.calls[2][1]?.headers).get("authorization"))
      .toBe("Bearer SYNTHETIC_ACCESS_TOKEN_ROTATED");
    for (const [, init] of fetchSpy.mock.calls) {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
    }
    expect(warnSpy).toHaveBeenCalledWith(
      "[extractDocuments] polling authentication retry 1",
    );
    expect(JSON.stringify(warnSpy.mock.calls)).not.toContain(
      "SYNTHETIC_ACCESS_TOKEN",
    );
    expect(phases).toEqual(["uploading", "queued", "failed"]);
  });

  it("persists the stable request key before POST and recovers a lost 202", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://project.example.invalid");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "synthetic-publishable-key");
    const storage = new MemoryStorage();
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() =>
      undefined
    );
    const fetchSpy = vi.spyOn(globalThis, "fetch")
      .mockImplementationOnce(async (_input, init) => {
        const saved = JSON.parse(storage.getItem(referenceStorageKey())!);
        expect(saved.clientRequestId).toBe(CLIENT_REQUEST_ID);
        expect(saved.jobId).toBe(LOCAL_JOB_ID);
        expect(saved.state).toBe("starting");
        expect(saved.intentDigest).toMatch(INTENT_DIGEST_PATTERN);
        expect(new Headers(init?.headers).get("x-client-request-id"))
          .toBe(CLIENT_REQUEST_ID);
        expect(new Headers(init?.headers).get("x-job-id"))
          .toBe(LOCAL_JOB_ID);
        expect(new Headers(init?.headers).get("x-upload-intent-digest"))
          .toBe(saved.intentDigest);
        expect(init?.body).toBeInstanceOf(FormData);
        const wireFile = (init?.body as FormData).get("files");
        expect(wireFile).toBeInstanceOf(File);
        expect((wireFile as File).name).toBe("quo_te.pdf");
        throw new TypeError("synthetic lost response");
      })
      .mockResolvedValueOnce(jsonResponse(statusEnvelope("timed_out")));

    await expect(extractDocuments(
      [new File(["synthetic"], 'quo"te.pdf', { type: "application/pdf" })],
      undefined,
      () => "SYNTHETIC_ACCESS_TOKEN",
      { userId: LOCAL_USER_ID, storage },
    )).rejects.toEqual({
      code: "timeout",
      message:
        "Die Analyse hat das Zeitlimit überschritten. Bitte erneut versuchen.",
      requestId: LOCAL_JOB_ID,
    });

    expect(String(fetchSpy.mock.calls[1][0])).toContain(
      `extract-status?job_id=${LOCAL_JOB_ID}`,
    );
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(storage.getItem(referenceStorageKey())).toBeNull();
    expect(warnSpy).toHaveBeenCalledWith(
      "[extractDocuments] ambiguous start response: transport",
    );
  });

  it("reuses one request key when an ambiguous start is retried with the same files", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-04T12:00:00.000Z"));
    vi.stubEnv("VITE_SUPABASE_URL", "https://project.example.invalid");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "synthetic-publishable-key");
    const storage = new MemoryStorage();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const file = new File(["same intent"], "synthetic.pdf", {
      type: "application/pdf",
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(new TypeError("synthetic network break"))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(jsonResponse({
        job_id: LOCAL_JOB_ID,
        client_request_id: CLIENT_REQUEST_ID,
        protocol_version: "v2",
      }, 202))
      .mockResolvedValueOnce(jsonResponse(statusEnvelope("failed")));

    await expect(extractDocuments(
      [file],
      undefined,
      () => "SYNTHETIC_ACCESS_TOKEN",
      { userId: LOCAL_USER_ID, storage },
    )).rejects.toMatchObject({ code: "status_unknown", requestId: LOCAL_JOB_ID });
    const retained = readExtractJobResumeReference(LOCAL_USER_ID, storage)!;
    expect(retained.clientRequestId).toBe(CLIENT_REQUEST_ID);
    expect(retained.jobId).toBe(LOCAL_JOB_ID);
    expect(retained.state).toBe("start_retry_required");

    vi.setSystemTime(Date.now() + START_AMBIGUITY_SETTLE_MS + 1);

    await expect(extractDocuments(
      [file],
      undefined,
      () => "SYNTHETIC_ACCESS_TOKEN",
      { userId: LOCAL_USER_ID, storage },
    )).rejects.toMatchObject({
      code: "processing_error",
      requestId: LOCAL_JOB_ID,
    });

    const postCalls = fetchSpy.mock.calls.filter(([, init]) =>
      init?.method === "POST"
    );
    expect(postCalls).toHaveLength(2);
    expect(
      postCalls.map(([, init]) =>
        new Headers(init?.headers).get("x-client-request-id")
      ),
    )
      .toEqual([CLIENT_REQUEST_ID, CLIENT_REQUEST_ID]);
    expect(
      postCalls.map(([, init]) => new Headers(init?.headers).get("x-job-id")),
    ).toEqual([LOCAL_JOB_ID, LOCAL_JOB_ID]);
    expect(fetchSpy.mock.calls.map(([, init]) => init?.method ?? "GET"))
      .toEqual(["POST", "GET", "GET", "POST", "GET"]);
    expect(storage.getItem(referenceStorageKey())).toBeNull();
  });

  it("serializes parallel identical starts onto one persisted browser key", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://project.example.invalid");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "synthetic-publishable-key");
    const storage = new MemoryStorage();
    const file = new File(["same intent"], "synthetic.pdf", {
      type: "application/pdf",
    });
    let releaseFirstPost!: () => void;
    const firstStatusStarted = new Promise<void>((resolve) => {
      releaseFirstPost = resolve;
    });
    let getCount = 0;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(
      async (input, init) => {
        if (String(input).endsWith("/extract-start")) {
          await firstStatusStarted;
          return jsonResponse({
            job_id: LOCAL_JOB_ID,
            client_request_id: CLIENT_REQUEST_ID,
            protocol_version: "v2",
          }, 202);
        }
        getCount += 1;
        if (getCount === 1) {
          releaseFirstPost();
          return jsonResponse(statusEnvelope("processing"));
        }
        return jsonResponse(statusEnvelope("failed"));
      },
    );

    const attempts = await Promise.allSettled([
      extractDocuments(
        [file],
        undefined,
        () => "SYNTHETIC_ACCESS_TOKEN",
        { userId: LOCAL_USER_ID, storage },
      ),
      extractDocuments(
        [file],
        undefined,
        () => "SYNTHETIC_ACCESS_TOKEN",
        { userId: LOCAL_USER_ID, storage },
      ),
    ]);

    expect(attempts.every((attempt) =>
      attempt.status === "rejected" &&
      isExtractError(attempt.reason) &&
      attempt.reason.requestId === LOCAL_JOB_ID
    )).toBe(true);
    const postCalls = fetchSpy.mock.calls
      .filter(([, init]) => init?.method === "POST");
    expect(postCalls).toHaveLength(1);
    expect(new Headers(postCalls[0][1]?.headers).get("x-client-request-id"))
      .toBe(CLIENT_REQUEST_ID);
    expect(new Headers(postCalls[0][1]?.headers).get("x-job-id"))
      .toBe(LOCAL_JOB_ID);
    expect(globalThis.crypto.randomUUID).toHaveBeenCalledTimes(2);
    expect(storage.length).toBe(0);
  });

  it("keeps a 5xx start failure retryable as the same starting upload", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-04T12:00:00.000Z"));
    vi.stubEnv("VITE_SUPABASE_URL", "https://project.example.invalid");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "synthetic-publishable-key");
    const storage = new MemoryStorage();
    const file = new File(["same intent"], "synthetic.pdf", {
      type: "application/pdf",
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse({
        error: {
          code: "upload_failed",
          message: "Der Upload ist fehlgeschlagen. Bitte erneut versuchen.",
        },
      }, 503))
      .mockResolvedValueOnce(new Response(null, { status: 409 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(jsonResponse({
        job_id: LOCAL_JOB_ID,
        client_request_id: CLIENT_REQUEST_ID,
        protocol_version: "v2",
      }, 202))
      .mockResolvedValueOnce(jsonResponse(statusEnvelope("failed")));

    await expect(extractDocuments(
      [file],
      undefined,
      () => "SYNTHETIC_ACCESS_TOKEN",
      { userId: LOCAL_USER_ID, storage },
    )).rejects.toMatchObject({ code: "status_unknown", requestId: LOCAL_JOB_ID });
    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(readExtractJobResumeReference(LOCAL_USER_ID, storage)?.state)
      .toBe("start_retry_required");

    await expect(resumeExtractDocuments(
      undefined,
      () => "SYNTHETIC_ACCESS_TOKEN",
      { userId: LOCAL_USER_ID, storage },
    )).rejects.toMatchObject({ code: "status_unknown", requestId: LOCAL_JOB_ID });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(readExtractJobResumeReference(LOCAL_USER_ID, storage)?.state)
      .toBe("start_retry_required");

    vi.setSystemTime(Date.now() + START_AMBIGUITY_SETTLE_MS + 1);

    await expect(extractDocuments(
      [file],
      undefined,
      () => "SYNTHETIC_ACCESS_TOKEN",
      { userId: LOCAL_USER_ID, storage },
    )).rejects.toMatchObject({
      code: "processing_error",
      requestId: LOCAL_JOB_ID,
    });
    const postKeys = fetchSpy.mock.calls
      .filter(([, init]) => init?.method === "POST")
      .map(([, init]) => new Headers(init?.headers).get("x-client-request-id"));
    expect(postKeys).toEqual([CLIENT_REQUEST_ID, CLIENT_REQUEST_ID]);
  });

  it("keeps a partial transport start retryable until the same upload is replayed", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-04T12:00:00.000Z"));
    vi.stubEnv("VITE_SUPABASE_URL", "https://project.example.invalid");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "synthetic-publishable-key");
    const storage = new MemoryStorage();
    const file = new File(["same intent"], "synthetic.pdf", {
      type: "application/pdf",
    });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fetchSpy = vi.spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(new TypeError("synthetic connection loss"))
      .mockResolvedValueOnce(new Response(null, { status: 409 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(jsonResponse({
        job_id: LOCAL_JOB_ID,
        client_request_id: CLIENT_REQUEST_ID,
        protocol_version: "v2",
      }, 202))
      .mockResolvedValueOnce(jsonResponse(statusEnvelope("failed")));

    await expect(extractDocuments(
      [file],
      undefined,
      () => "SYNTHETIC_ACCESS_TOKEN",
      { userId: LOCAL_USER_ID, storage },
    )).rejects.toMatchObject({ code: "status_unknown", requestId: LOCAL_JOB_ID });
    expect(readExtractJobResumeReference(LOCAL_USER_ID, storage)).toMatchObject(
      {
        clientRequestId: CLIENT_REQUEST_ID,
        jobId: LOCAL_JOB_ID,
        state: "start_retry_required",
      },
    );

    vi.setSystemTime(Date.now() + START_AMBIGUITY_SETTLE_MS + 1);

    await expect(extractDocuments(
      [file],
      undefined,
      () => "SYNTHETIC_ACCESS_TOKEN",
      { userId: LOCAL_USER_ID, storage },
    )).rejects.toMatchObject({
      code: "processing_error",
      requestId: LOCAL_JOB_ID,
    });
    const postCalls = fetchSpy.mock.calls.filter(([, init]) =>
      init?.method === "POST"
    );
    expect(postCalls).toHaveLength(2);
    expect(
      postCalls.map(([, init]) =>
        new Headers(init?.headers).get("x-client-request-id")
      ),
    )
      .toEqual([CLIENT_REQUEST_ID, CLIENT_REQUEST_ID]);
  });

  it("rechecks a retry-required lookup so another tab can make the job observable", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://project.example.invalid");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "synthetic-publishable-key");
    const storage = new MemoryStorage();
    const reference = createExtractJobResumeReference({
      userId: LOCAL_USER_ID,
      clientRequestId: CLIENT_REQUEST_ID,
      jobId: LOCAL_JOB_ID,
      intentDigest: "ab".repeat(32),
    });
    expect(writeExtractJobResumeReference(reference, storage)).toBe(true);
    const fetchSpy = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 409 }))
      .mockResolvedValueOnce(jsonResponse(statusEnvelope("processing")))
      .mockResolvedValueOnce(jsonResponse(statusEnvelope("timed_out")));

    await expect(resumeExtractDocuments(
      undefined,
      () => "SYNTHETIC_ACCESS_TOKEN",
      { userId: LOCAL_USER_ID, storage },
    )).rejects.toMatchObject({ code: "status_unknown", requestId: LOCAL_JOB_ID });
    expect(readExtractJobResumeReference(LOCAL_USER_ID, storage)?.state)
      .toBe("start_retry_required");

    await expect(resumeExtractDocuments(
      undefined,
      () => "SYNTHETIC_ACCESS_TOKEN",
      { userId: LOCAL_USER_ID, storage },
    )).rejects.toMatchObject({ code: "timeout", requestId: LOCAL_JOB_ID });
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(storage.getItem(referenceStorageKey())).toBeNull();
  });

  it("fails closed before network I/O when another upload intent is active", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://project.example.invalid");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "synthetic-publishable-key");
    const storage = new MemoryStorage();
    savedJobReference(storage);
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    await expect(extractDocuments(
      [new File(["different"], "different.pdf", { type: "application/pdf" })],
      undefined,
      () => "SYNTHETIC_ACCESS_TOKEN",
      { userId: LOCAL_USER_ID, storage },
    )).rejects.toMatchObject({ code: "active_job_conflict" });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(readExtractJobResumeReference(LOCAL_USER_ID, storage)?.jobId)
      .toBe(LOCAL_JOB_ID);
  });

  it("authorizes the same canonical job for replay only after its full start window and an authoritative 404", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://project.example.invalid");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "synthetic-publishable-key");
    const storage = new MemoryStorage();
    const reference = createExtractJobResumeReference({
      userId: LOCAL_USER_ID,
      clientRequestId: CLIENT_REQUEST_ID,
      jobId: LOCAL_JOB_ID,
      intentDigest: "ab".repeat(32),
      startedAt: Date.now() - START_AMBIGUITY_SETTLE_MS - 1,
    });
    expect(writeExtractJobResumeReference(reference, storage)).toBe(true);
    const fetchSpy = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 404 }));

    await expect(resumeExtractDocuments(
      undefined,
      () => "SYNTHETIC_ACCESS_TOKEN",
      { userId: LOCAL_USER_ID, storage },
    )).resolves.toBeNull();
    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(String(fetchSpy.mock.calls[0][0])).toContain(
      `extract-status?job_id=${LOCAL_JOB_ID}`,
    );
    expect(readExtractJobResumeReference(LOCAL_USER_ID, storage)?.state)
      .toBe("repost_authorized");
  });

  it("recovers a pre-202 canonical job after reload through the owner-bound lookup", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://project.example.invalid");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "synthetic-publishable-key");
    const storage = new MemoryStorage();
    const reference = createExtractJobResumeReference({
      userId: LOCAL_USER_ID,
      clientRequestId: CLIENT_REQUEST_ID,
      jobId: LOCAL_JOB_ID,
      intentDigest: "ab".repeat(32),
    });
    expect(writeExtractJobResumeReference(reference, storage)).toBe(true);
    const fetchSpy = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(statusEnvelope("timed_out")));

    await expect(resumeExtractDocuments(
      undefined,
      () => "SYNTHETIC_ACCESS_TOKEN",
      { userId: LOCAL_USER_ID, storage },
    )).rejects.toMatchObject({ code: "timeout", requestId: LOCAL_JOB_ID });
    expect(String(fetchSpy.mock.calls[0][0])).toContain(
      `extract-status?job_id=${LOCAL_JOB_ID}`,
    );
    expect(storage.getItem(referenceStorageKey())).toBeNull();
  });

  it("continues after more than five transport failures and accepts only the server timeout", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-04T12:00:00.000Z"));
    vi.stubEnv("VITE_SUPABASE_URL", "https://project.example.invalid");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "synthetic-publishable-key");
    const storage = new MemoryStorage();
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() =>
      undefined
    );
    const fetchSpy = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse({
        job_id: LOCAL_JOB_ID,
        client_request_id: CLIENT_REQUEST_ID,
        protocol_version: "v2",
      }, 202));
    for (let index = 0; index < 6; index += 1) {
      fetchSpy.mockRejectedValueOnce(new TypeError("synthetic offline"));
    }
    fetchSpy.mockResolvedValueOnce(jsonResponse(statusEnvelope("timed_out")));

    const outcome = extractDocuments(
      [new File(["synthetic"], "synthetic.pdf", { type: "application/pdf" })],
      undefined,
      () => "SYNTHETIC_ACCESS_TOKEN",
      { userId: LOCAL_USER_ID, storage },
    ).then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    );
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
    for (let expectedCalls = 3; expectedCalls <= 8; expectedCalls += 1) {
      await vi.advanceTimersToNextTimerAsync();
      await vi.waitFor(() =>
        expect(fetchSpy).toHaveBeenCalledTimes(expectedCalls)
      );
    }
    await expect(outcome).resolves.toEqual({
      ok: false,
      error: {
        code: "timeout",
        message:
          "Die Analyse hat das Zeitlimit überschritten. Bitte erneut versuchen.",
        requestId: LOCAL_JOB_ID,
      },
    });
    expect(fetchSpy).toHaveBeenCalledTimes(8);
    expect(warnSpy).toHaveBeenCalledWith(
      "[extractDocuments] status unavailable; retry 5",
    );
    expect(storage.getItem(referenceStorageKey())).toBeNull();
  });

  it("uses online and visible events to wake a bounded backoff", async () => {
    vi.useFakeTimers();
    const onlineTarget = new EventTarget();
    const visibilityTarget = new EventTarget();
    let visible = false;

    const onlineWake = waitForObservationRetry(
      30_000,
      Date.now() + 60_000,
      undefined,
      { onlineTarget, visibilityTarget: null },
    );
    onlineTarget.dispatchEvent(new Event("online"));
    await expect(onlineWake).resolves.toBe("wake");

    const visibleWake = waitForObservationRetry(
      30_000,
      Date.now() + 60_000,
      undefined,
      { onlineTarget: null, visibilityTarget, isVisible: () => visible },
    );
    visibilityTarget.dispatchEvent(new Event("visibilitychange"));
    visible = true;
    visibilityTarget.dispatchEvent(new Event("visibilitychange"));
    await expect(visibleWake).resolves.toBe("wake");
    expect(pollRetryDelayMs(1)).toBe(BROWSER_POLL_INTERVAL_MS);
    expect(pollRetryDelayMs(6)).toBe(30_000);
  });

  it("resumes a stored observation immediately when an offline browser comes online", async () => {
    vi.useFakeTimers();
    vi.stubEnv("VITE_SUPABASE_URL", "https://project.example.invalid");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "synthetic-publishable-key");
    const storage = new MemoryStorage();
    savedJobReference(storage);
    const onlineTarget = new EventTarget();
    let online = false;
    const fetchSpy = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(statusEnvelope("timed_out")));

    const outcome = resumeExtractDocuments(
      undefined,
      () => "SYNTHETIC_ACCESS_TOKEN",
      {
        userId: LOCAL_USER_ID,
        storage,
        wake: {
          onlineTarget,
          visibilityTarget: null,
          isOnline: () => online,
        },
      },
    ).then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    );
    await Promise.resolve();
    expect(fetchSpy).not.toHaveBeenCalled();
    online = true;
    onlineTarget.dispatchEvent(new Event("online"));
    await expect(outcome).resolves.toMatchObject({
      ok: false,
      error: { code: "timeout", requestId: LOCAL_JOB_ID },
    });
    expect(fetchSpy).toHaveBeenCalledOnce();
  });

  it("turns a local deadline with server processing into a resumable unknown state", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://project.example.invalid");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "synthetic-publishable-key");
    const storage = new MemoryStorage();
    savedJobReference(storage, { deadlineAt: Date.now() - 1, unknown: true });
    const fetchSpy = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(statusEnvelope("processing")));

    await expect(resumeExtractDocuments(
      undefined,
      () => "SYNTHETIC_ACCESS_TOKEN",
      { userId: LOCAL_USER_ID, storage },
    )).rejects.toEqual({
      code: "status_unknown",
      message: "Status derzeit unbekannt. Bitte erneut prüfen.",
      requestId: LOCAL_JOB_ID,
    });
    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(readExtractJobResumeReference(LOCAL_USER_ID, storage)?.state)
      .toBe("status_unknown");
  });

  it("does not open a fresh full request after an active observation reaches its deadline", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-04T12:00:00.000Z"));
    vi.stubEnv("VITE_SUPABASE_URL", "https://project.example.invalid");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "synthetic-publishable-key");
    const storage = new MemoryStorage();
    savedJobReference(storage, { deadlineAt: Date.now() + 1 });
    const fetchSpy = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(statusEnvelope("processing")));

    const outcome = resumeExtractDocuments(
      undefined,
      () => "SYNTHETIC_ACCESS_TOKEN",
      { userId: LOCAL_USER_ID, storage },
    ).then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    );
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledOnce());
    await vi.advanceTimersByTimeAsync(1);
    await expect(outcome).resolves.toMatchObject({
      ok: false,
      error: {
        code: "status_unknown",
        requestId: LOCAL_JOB_ID,
      },
    });
    expect(fetchSpy).toHaveBeenCalledOnce();
  });

  it("accepts only an exact owner-bound 410 tombstone and clears the resume key", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://project.example.invalid");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "synthetic-publishable-key");
    const storage = new MemoryStorage();
    savedJobReference(storage);
    const phases: string[] = [];
    const fetchSpy = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(expiredEnvelope("completed"), 410));

    await expect(resumeExtractDocuments(
      (phase) => phases.push(phase),
      () => "SYNTHETIC_ACCESS_TOKEN",
      { userId: LOCAL_USER_ID, storage },
    )).rejects.toEqual({
      code: "job_result_expired",
      message:
        "Das Analyseergebnis ist nicht mehr verfügbar. Bitte starte die Analyse erneut.",
      requestId: LOCAL_JOB_ID,
    });

    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(storage.getItem(referenceStorageKey())).toBeNull();
    expect(phases).toEqual(["queued", "failed"]);
  });

  it("does not treat a malformed 410 body as an authoritative terminal status", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://project.example.invalid");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "synthetic-publishable-key");
    const storage = new MemoryStorage();
    savedJobReference(storage, { deadlineAt: Date.now() - 1, unknown: true });
    const malformed = {
      ...expiredEnvelope("timed_out"),
      request_id: "44444444-4444-4444-8444-444444444444",
    };
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(malformed, 410));

    await expect(resumeExtractDocuments(
      undefined,
      () => "SYNTHETIC_ACCESS_TOKEN",
      { userId: LOCAL_USER_ID, storage },
    )).rejects.toMatchObject({
      code: "status_unknown",
      requestId: LOCAL_JOB_ID,
    });
    expect(readExtractJobResumeReference(LOCAL_USER_ID, storage)?.state)
      .toBe("status_unknown");
  });

  it("retains an unknown job after a failed final request and resolves it on later resume", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://project.example.invalid");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "synthetic-publishable-key");
    const storage = new MemoryStorage();
    savedJobReference(storage, { deadlineAt: Date.now() - 1, unknown: true });
    const fetchSpy = vi.spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(new TypeError("synthetic offline"))
      .mockResolvedValueOnce(jsonResponse(statusEnvelope("timed_out")));

    await expect(resumeExtractDocuments(
      undefined,
      () => "SYNTHETIC_ACCESS_TOKEN",
      { userId: LOCAL_USER_ID, storage },
    )).rejects.toMatchObject({
      code: "status_unknown",
      requestId: LOCAL_JOB_ID,
    });
    expect(readExtractJobResumeReference(LOCAL_USER_ID, storage)).not
      .toBeNull();

    await expect(resumeExtractDocuments(
      undefined,
      () => "SYNTHETIC_ACCESS_TOKEN",
      { userId: LOCAL_USER_ID, storage },
    )).rejects.toMatchObject({ code: "timeout", requestId: LOCAL_JOB_ID });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(storage.getItem(referenceStorageKey())).toBeNull();
  });

  it("does not start an upload when the pre-request persistence write fails", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://project.example.invalid");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "synthetic-publishable-key");
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const storage: Storage = {
      length: 0,
      clear: () => undefined,
      getItem: () => null,
      key: () => null,
      removeItem: () => undefined,
      setItem: () => {
        throw new Error("synthetic quota");
      },
    };

    await expect(extractDocuments(
      [new File(["synthetic"], "synthetic.pdf", { type: "application/pdf" })],
      undefined,
      () => "SYNTHETIC_ACCESS_TOKEN",
      { userId: LOCAL_USER_ID, storage },
    )).rejects.toMatchObject({ code: "resume_storage_unavailable" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("does not recreate a reference when sign-out aborts intent hashing", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://project.example.invalid");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "synthetic-publishable-key");
    const storage = new MemoryStorage();
    const controller = new AbortController();
    let releaseBytes!: (value: ArrayBuffer) => void;
    const bytes = new Promise<ArrayBuffer>((resolve) => {
      releaseBytes = resolve;
    });
    const file = new File(["synthetic"], "synthetic.pdf", {
      type: "application/pdf",
    });
    const arrayBufferSpy = vi.spyOn(file, "arrayBuffer").mockReturnValue(bytes);
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const outcome = extractDocuments(
      [file],
      undefined,
      () => "SYNTHETIC_ACCESS_TOKEN",
      { userId: LOCAL_USER_ID, storage, signal: controller.signal },
    );
    await vi.waitFor(() => expect(arrayBufferSpy).toHaveBeenCalledOnce());
    controller.abort();
    storage.clear();
    releaseBytes(new TextEncoder().encode("synthetic").buffer);

    await expect(outcome).rejects.toMatchObject({
      code: "observation_paused",
      requestId: null,
    });
    expect(storage.length).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("revalidates the authenticated account immediately before persistence", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://project.example.invalid");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "synthetic-publishable-key");
    const storage = new MemoryStorage();
    const accessTokenProvider = vi.fn()
      .mockReturnValueOnce("SYNTHETIC_ACCESS_TOKEN_A")
      .mockReturnValue(null);
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    await expect(extractDocuments(
      [new File(["synthetic"], "synthetic.pdf", { type: "application/pdf" })],
      undefined,
      accessTokenProvider,
      { userId: LOCAL_USER_ID, storage },
    )).rejects.toMatchObject({ code: "unauthorized", requestId: null });
    expect(storage.length).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
