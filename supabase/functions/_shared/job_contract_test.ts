import {
  BACKEND_CONCURRENCY_SLOT_TTL_MS,
  BACKEND_JOB_STATUSES,
  BACKEND_PROCESSING_TIMEOUT_MAX_MS,
  BACKEND_QUEUE_GRACE_MS,
  BACKEND_SPOOL_VALIDITY_MS,
  BACKEND_TERMINAL_OBSERVATION_GRACE_MS,
  BACKEND_TOTAL_JOB_WINDOW_MS,
  BACKEND_UPLOAD_CONTENT_TYPE_BY_EXTENSION,
  boundedTimeoutMs,
  BROWSER_DEADLINE_MARGIN_MS,
  BROWSER_POLL_INTERVAL_MS,
  BROWSER_POLL_REQUEST_TIMEOUT_MS,
  BROWSER_POLL_TIMEOUT_MS,
  canonicalUploadContentType,
  canonicalUploadFilename,
  classifyBackendCreateFailure,
  classifyInternalDispatchFailure,
  EDGE_BACKEND_STATUS_TIMEOUT_MS,
  EDGE_CLEANUP_PERSIST_RESERVE_MS,
  EDGE_CLEANUP_TOTAL_TIMEOUT_MS,
  EDGE_CREATE_ATTEMPT_TIMEOUT_MS,
  EDGE_CREATE_RETRY_BUDGET_MS,
  EDGE_DISPATCH_ATTEMPT_TIMEOUT_MS,
  EDGE_DISPATCH_OBSERVATION_GRACE_MS,
  EDGE_DISPATCH_RECOVERY_BATCH_SIZE,
  EDGE_DISPATCH_RETRY_BUDGET_MS,
  EDGE_DISPATCH_TOTAL_WINDOW_MS,
  EDGE_INITIAL_DISPATCH_RECOVERY_GRACE_MS,
  EDGE_MAX_BACKEND_STATUS_BYTES,
  EDGE_MAX_CREATE_ATTEMPTS,
  EDGE_MAX_CREATE_RESPONSE_BYTES,
  EDGE_MAX_DISPATCH_ATTEMPTS,
  EDGE_MAX_DISPATCH_CYCLES,
  EDGE_PLATFORM_MIN_RESERVE_MS,
  EDGE_PLATFORM_WALL_CLOCK_LIMIT_MS,
  EDGE_PROCESS_FAILURE_PERSIST_RESERVE_MS,
  EDGE_PROCESS_TOTAL_TIMEOUT_MS,
  EDGE_RECONCILE_BATCH_SIZE,
  EDGE_RECONCILE_PERSIST_RESERVE_MS,
  EDGE_RECONCILE_SCHEDULER_CADENCE_MS,
  EDGE_SCHEDULER_PERSIST_RESERVE_MS,
  EDGE_SCHEDULER_TOTAL_TIMEOUT_MS,
  EDGE_START_PERSIST_RESERVE_MS,
  EDGE_START_TOTAL_TIMEOUT_MS,
  EDGE_STATUS_PERSIST_RESERVE_MS,
  EDGE_STATUS_TOTAL_TIMEOUT_MS,
  EDGE_STORAGE_DOWNLOAD_CONCURRENCY,
  EDGE_STORAGE_DOWNLOAD_PHASE_TIMEOUT_MS,
  EDGE_STORAGE_DOWNLOAD_TIMEOUT_MS,
  EDGE_STORAGE_LIST_TIMEOUT_MS,
  EXTRACT_MAX_FILE_BYTES,
  EXTRACT_MAX_FILE_COUNT,
  EXTRACT_MAX_TOTAL_FILE_BYTES,
  hasPriorDispatchAmbiguity,
  isActiveBackendJobStatus,
  isBackendJobId,
  isBackendJobStatus,
  isLocalJobId,
  isRetryableUpstreamStatus,
  isTerminalBackendJobStatus,
  LOCAL_CLAIMED_JOB_STATUS,
  mayTerminalizeDispatchFailure,
  nextDispatchCycle,
  normalizeBackendBaseUrl,
  planBoundedPollStep,
  projectBackendJobError,
  projectStoredEdgeError,
  readBackendJobEnvelope,
  readStoredUploadNames,
  remainingBudgetMs,
  resolveInternalDispatchFailure,
  retryDelayMs,
  totalRetryBudgetMs,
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

// This is the backend's own minimal completed corporate example shape from
// services/registry/contract_examples.py at the pinned commit. Keep it as JSON:
// scripts/validate_current_contract_fixtures.py extracts this exact source block
// and validates it through the real backend JobStatusResponse before this suite.
const PYDANTIC_VALID_CURRENT_RESULT_JSON = String.raw`{
  "document_result_type": "corporate",
  "entities": [],
  "relationships": [],
  "corporate_result": {
    "entities": [],
    "relationships": [],
    "graph": { "target_resolution_status": "unresolved" }
  }
}`;
const PYDANTIC_VALID_CURRENT_RESULT = JSON.parse(
  PYDANTIC_VALID_CURRENT_RESULT_JSON,
) as Record<string, unknown>;

Deno.test("recognizes exactly the six backend job statuses", () => {
  assertEquals(BACKEND_JOB_STATUSES, [
    "queued",
    "processing",
    "completed",
    "failed",
    "timed_out",
    "interrupted",
  ]);
  assert(isActiveBackendJobStatus("queued"));
  assert(isActiveBackendJobStatus("processing"));
  assert(isTerminalBackendJobStatus("completed"));
  assert(isTerminalBackendJobStatus("failed"));
  assert(isTerminalBackendJobStatus("timed_out"));
  assert(isTerminalBackendJobStatus("interrupted"));
  assert(!isBackendJobStatus("canceled"));
  assert(!isBackendJobStatus(undefined));
  assertEquals(LOCAL_CLAIMED_JOB_STATUS, "processing");
});

Deno.test("accepts only bounded UUID local job identifiers", () => {
  assert(isLocalJobId("11111111-1111-4111-8111-111111111111"));
  assert(!isLocalJobId("11111111-1111-1111-8111-111111111111"));
  assert(!isLocalJobId("AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA"));
  assert(!isLocalJobId("../another-job"));
  assert(!isLocalJobId("SYNTHETIC_PRIVATE_CANARY"));
});

Deno.test("canonical upload metadata matches the pinned backend allowlist", () => {
  assertEquals(BACKEND_UPLOAD_CONTENT_TYPE_BY_EXTENSION, {
    ".pdf": "application/pdf",
    ".txt": "text/plain",
    ".csv": "text/csv",
    ".json": "application/json",
    ".md": "text/markdown",
    ".docx":
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".pptx":
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".tif": "image/tiff",
    ".tiff": "image/tiff",
    ".bmp": "image/bmp",
  });
  assertEquals(canonicalUploadContentType("report.PDF", ""), "application/pdf");
  assertEquals(
    canonicalUploadContentType("report.pdf", "application/octet-stream"),
    "application/pdf",
  );
  assertEquals(
    canonicalUploadContentType("report.pdf", "IMAGE/PNG"),
    "image/png",
  );
  assertEquals(canonicalUploadContentType("report.exe", ""), "");
  assertEquals(canonicalUploadFilename('quo"te.pdf'), "quo_te.pdf");
  assertEquals(
    canonicalUploadFilename("Synthetic Errichtungserkla\u0308rung.pdf"),
    "Synthetic_Errichtungserklarung.pdf",
  );
  assertEquals(
    canonicalUploadFilename("Synthetic Errichtungserklärung.pdf"),
    "Synthetic_Errichtungserklarung.pdf",
  );
  assertEquals(
    canonicalUploadFilename(`${"a".repeat(180)}.pdf`),
    `${"a".repeat(176)}.pdf`,
  );
});

Deno.test("bounds backend identifiers, URLs, and storage object scope", () => {
  assert(isBackendJobId("backend-job_1:retry.2"));
  assert(!isBackendJobId(""));
  assert(!isBackendJobId("../foreign"));
  assert(!isBackendJobId("x".repeat(201)));
  assertEquals(
    normalizeBackendBaseUrl("https://backend.example.test/api/"),
    "https://backend.example.test/api",
  );
  assertEquals(normalizeBackendBaseUrl("http://backend.example.test"), null);
  assertEquals(
    normalizeBackendBaseUrl("http://127.0.0.1:8000/"),
    "http://127.0.0.1:8000",
  );
  assertEquals(
    normalizeBackendBaseUrl("https://user:secret@example.test"),
    null,
  );

  assertEquals(
    readStoredUploadNames([
      { name: "1_second.pdf" },
      { name: "0_first.pdf" },
    ], 2),
    {
      ok: true,
      names: ["0_first.pdf", "1_second.pdf"],
    },
  );
  for (
    const invalid of [
      [{ name: "0_../foreign.pdf" }],
      [{ name: "1_wrong-index.pdf" }],
      [{ name: "0_a.pdf" }, { name: "0_duplicate.pdf" }],
      [{ name: ".hidden" }],
    ]
  ) {
    assert(!readStoredUploadNames(invalid, invalid.length).ok);
  }
});

Deno.test("validates job identity and status/result invariants", () => {
  const base = {
    protocol_version: "v2",
    job_id: "backend-1",
    request_id: "request-1",
    created_at: "2026-09-04T00:00:00Z",
    updated_at: "2026-09-04T00:00:00Z",
    files: ["synthetic.txt"],
    retry_count: 0,
  };
  assert(
    readBackendJobEnvelope(
      { ...base, status: "queued" },
      "backend-1",
      "request-1",
    ).ok,
  );
  assert(
    readBackendJobEnvelope(
      {
        ...base,
        status: "completed",
        result: PYDANTIC_VALID_CURRENT_RESULT,
      },
      "backend-1",
      "request-1",
    ).ok,
  );
  assert(
    readBackendJobEnvelope(
      {
        ...base,
        status: "failed",
        last_error: {
          code: "processing_error",
          message: "Document processing failed.",
        },
      },
      "backend-1",
      "request-1",
    ).ok,
  );
  assert(
    readBackendJobEnvelope(
      { ...base, status: "timed_out" },
      "backend-1",
      "request-1",
    ).ok,
  );
  assert(
    readBackendJobEnvelope(
      { ...base, status: "interrupted" },
      "backend-1",
      "request-1",
    ).ok,
  );
  assert(!readBackendJobEnvelope({ ...base, job_id: "", status: "queued" }).ok);
  const { protocol_version: _protocolVersion, ...withoutProtocolVersion } =
    base;
  assert(
    !readBackendJobEnvelope({ ...withoutProtocolVersion, status: "queued" }).ok,
  );
  assert(
    !readBackendJobEnvelope(
      { ...base, protocol_version: "job-v2", status: "queued" },
    ).ok,
  );
  assert(
    !readBackendJobEnvelope({ ...base, request_id: "", status: "queued" }).ok,
  );
  assert(
    !readBackendJobEnvelope(
      { ...base, job_id: "backend-2", status: "queued" },
      "backend-1",
    ).ok,
  );
  assert(
    !readBackendJobEnvelope(
      { ...base, request_id: "other", status: "queued" },
      "backend-1",
      "request-1",
    ).ok,
  );
  assert(
    !readBackendJobEnvelope({ ...base, status: "mystery" }, "backend-1").ok,
  );
  assert(
    !readBackendJobEnvelope({ ...base, status: "completed" }, "backend-1").ok,
  );
  assert(
    !readBackendJobEnvelope(
      { ...base, status: "processing", result: {} },
      "backend-1",
    ).ok,
  );
  assert(
    !readBackendJobEnvelope({ ...base, status: "failed" }, "backend-1").ok,
  );
  assert(
    !readBackendJobEnvelope(
      { ...base, status: "queued", files: [42] },
      "backend-1",
    ).ok,
  );
  assert(
    !readBackendJobEnvelope(
      { ...base, status: "queued", retry_count: -1 },
      "backend-1",
    ).ok,
  );
  assert(
    !readBackendJobEnvelope(
      { ...base, status: "completed", completed_at: "not-a-date", result: {} },
      "backend-1",
    ).ok,
  );
  assert(
    !readBackendJobEnvelope(
      { ...base, status: "queued", invented: true },
      "backend-1",
    ).ok,
  );
  assert(
    !readBackendJobEnvelope({
      ...base,
      status: "failed",
      error: { code: "processing_error", invented: "private" },
    }, "backend-1").ok,
  );

  const withMetadata = readBackendJobEnvelope(
    {
      ...base,
      status: "completed",
      started_at: "2026-09-04T00:00:01Z",
      completed_at: "2026-09-04T00:00:02Z",
      result_version: "synthetic-result-version",
      extractor_version: "synthetic-extractor-version",
      response_schema_version: "synthetic-schema-version",
      pipeline_version: "synthetic-pipeline-version",
      postprocess_version: "synthetic-postprocess-version",
      git_sha: "synthetic-git-sha",
      result: PYDANTIC_VALID_CURRENT_RESULT,
    },
    "backend-1",
    "request-1",
  );
  assert(withMetadata.ok);
  if (withMetadata.ok) {
    assertEquals(withMetadata.envelope.files, ["synthetic.txt"]);
    assertEquals(
      withMetadata.envelope.result_version,
      "synthetic-result-version",
    );
    assertEquals(
      withMetadata.envelope.response_schema_version,
      "synthetic-schema-version",
    );
  }
});

Deno.test("retries only bounded transient HTTP classes", () => {
  assertEquals(EDGE_MAX_CREATE_ATTEMPTS, 1);
  assertEquals(EDGE_MAX_DISPATCH_ATTEMPTS, 3);
  assertEquals(EDGE_MAX_DISPATCH_CYCLES, 32);
  assertEquals(EDGE_DISPATCH_RECOVERY_BATCH_SIZE, 3);
  assertEquals(EDGE_RECONCILE_BATCH_SIZE, 3);
  assertEquals(EDGE_CREATE_ATTEMPT_TIMEOUT_MS, 15_000);
  assertEquals(EDGE_DISPATCH_ATTEMPT_TIMEOUT_MS, 10_000);
  for (const status of [408, 429, 500, 502, 503, 599]) {
    assert(isRetryableUpstreamStatus(status), `${status} should retry`);
  }
  for (const status of [0, 400, 401, 403, 404, 409, 422, 499, 600]) {
    assert(!isRetryableUpstreamStatus(status), `${status} must not retry`);
  }
  assertEquals(classifyInternalDispatchFailure("timeout"), "ambiguous");
  assertEquals(classifyInternalDispatchFailure("transport"), "ambiguous");
  assertEquals(classifyInternalDispatchFailure("too_large", 202), "ambiguous");
  assertEquals(
    classifyInternalDispatchFailure("invalid_json", 202),
    "ambiguous",
  );
  assertEquals(classifyInternalDispatchFailure("http", 429), "ambiguous");
  assertEquals(classifyInternalDispatchFailure("http", 503), "ambiguous");
  assertEquals(classifyInternalDispatchFailure("http", 401), "rejected");
  assertEquals(
    resolveInternalDispatchFailure(true, "http", 401),
    "ambiguous",
  );
  assertEquals(
    resolveInternalDispatchFailure(true, "http", 422),
    "ambiguous",
  );
  assertEquals(
    resolveInternalDispatchFailure(false, "http", 401),
    "rejected",
  );
  assert(!hasPriorDispatchAmbiguity(0));
  assert(hasPriorDispatchAmbiguity(1));
  assert(hasPriorDispatchAmbiguity(EDGE_MAX_DISPATCH_CYCLES));
  assert(mayTerminalizeDispatchFailure(0));
  assert(!mayTerminalizeDispatchFailure(1));
  assert(!mayTerminalizeDispatchFailure(EDGE_MAX_DISPATCH_CYCLES));
  assertEquals(nextDispatchCycle(0), 1);
  assertEquals(nextDispatchCycle(EDGE_MAX_DISPATCH_CYCLES), null);
  assertEquals(nextDispatchCycle(-1), null);
  assertEquals(nextDispatchCycle(EDGE_MAX_DISPATCH_CYCLES + 1), null);
  assertEquals(nextDispatchCycle(1.5), null);
  assertEquals([1, 2, 3, 4, 20].map(retryDelayMs), [
    500,
    1_000,
    2_000,
    4_000,
    4_000,
  ]);
});

Deno.test("re-arms only a definitive first backend create rejection", () => {
  assertEquals(classifyBackendCreateFailure(false, "http", 429), "rejected");
  assertEquals(classifyBackendCreateFailure(false, "http", 400), "rejected");
  assertEquals(classifyBackendCreateFailure(false, "http", 408), "ambiguous");
  assertEquals(classifyBackendCreateFailure(false, "http", 500), "ambiguous");
  assertEquals(classifyBackendCreateFailure(false, "transport"), "ambiguous");
  assertEquals(classifyBackendCreateFailure(true, "http", 429), "ambiguous");
});

Deno.test("preflight and ambiguous creates retain bounded same-ID recovery", () => {
  const preflight = 0;
  assert(!hasPriorDispatchAmbiguity(preflight));
  assert(mayTerminalizeDispatchFailure(preflight));
  const firstArmedPost = nextDispatchCycle(preflight);
  assertEquals(firstArmedPost, 1);
  assert(hasPriorDispatchAmbiguity(firstArmedPost!));
  assert(!mayTerminalizeDispatchFailure(firstArmedPost!));

  const armed = nextDispatchCycle(EDGE_MAX_DISPATCH_CYCLES - 1);
  assertEquals(armed, EDGE_MAX_DISPATCH_CYCLES);
  assertEquals(
    resolveInternalDispatchFailure(
      hasPriorDispatchAmbiguity(armed!),
      "timeout",
    ),
    "ambiguous",
  );
  assertEquals(nextDispatchCycle(armed!), null);
  for (const laterStatus of [401, 422]) {
    assert(
      resolveInternalDispatchFailure(
        hasPriorDispatchAmbiguity(armed!),
        "http",
        laterStatus,
      ) === "ambiguous",
      `a later ${laterStatus} cannot disprove the earlier accepted POST`,
    );
  }
  assert(
    !mayTerminalizeDispatchFailure(armed!),
    "local/config/storage failures after an earlier unknown POST must retain the claim",
  );
});

Deno.test("edge budgets fit hosted wallclock and browser equation closes", () => {
  assertEquals(BACKEND_PROCESSING_TIMEOUT_MAX_MS, 900_000);
  assertEquals(BACKEND_SPOOL_VALIDITY_MS, 1_800_000);
  assertEquals(BACKEND_CONCURRENCY_SLOT_TTL_MS, 900_000);
  assertEquals(BACKEND_QUEUE_GRACE_MS, BACKEND_SPOOL_VALIDITY_MS);
  assertEquals(
    BACKEND_TERMINAL_OBSERVATION_GRACE_MS,
    EDGE_RECONCILE_SCHEDULER_CADENCE_MS,
  );
  assertEquals(
    BACKEND_TOTAL_JOB_WINDOW_MS,
    BACKEND_QUEUE_GRACE_MS + BACKEND_PROCESSING_TIMEOUT_MAX_MS +
      BACKEND_TERMINAL_OBSERVATION_GRACE_MS,
  );
  assertEquals(EDGE_CREATE_RETRY_BUDGET_MS, 15_000);
  assertEquals(EDGE_DISPATCH_RETRY_BUDGET_MS, 31_500);
  assertEquals(totalRetryBudgetMs(3, 15_000), 46_500);
  assertEquals(
    EDGE_MAX_CREATE_RESPONSE_BYTES,
    EDGE_MAX_BACKEND_STATUS_BYTES,
  );
  assertEquals(EDGE_STORAGE_LIST_TIMEOUT_MS, 8_000);
  assertEquals(EDGE_STORAGE_DOWNLOAD_TIMEOUT_MS, 12_000);
  assertEquals(EDGE_STORAGE_DOWNLOAD_PHASE_TIMEOUT_MS, 40_000);
  assertEquals(EDGE_STORAGE_DOWNLOAD_CONCURRENCY, 4);
  assertEquals(EDGE_PROCESS_FAILURE_PERSIST_RESERVE_MS, 10_000);
  assertEquals(EDGE_START_PERSIST_RESERVE_MS, 10_000);
  assertEquals(EDGE_STATUS_PERSIST_RESERVE_MS, 3_000);
  assertEquals(EDGE_RECONCILE_PERSIST_RESERVE_MS, 5_000);
  assertEquals(EDGE_CLEANUP_PERSIST_RESERVE_MS, 5_000);
  assertEquals(EDGE_SCHEDULER_PERSIST_RESERVE_MS, 10_000);
  assertEquals(EXTRACT_MAX_FILE_COUNT, 10);
  assertEquals(EXTRACT_MAX_FILE_BYTES, 10 * 1024 * 1024);
  assertEquals(EXTRACT_MAX_TOTAL_FILE_BYTES, 40 * 1024 * 1024);
  assert(
    EDGE_STORAGE_LIST_TIMEOUT_MS + EDGE_STORAGE_DOWNLOAD_PHASE_TIMEOUT_MS +
        EDGE_CREATE_RETRY_BUDGET_MS <
      EDGE_PROCESS_TOTAL_TIMEOUT_MS -
        EDGE_PROCESS_FAILURE_PERSIST_RESERVE_MS,
  );
  for (
    const totalBudget of [
      EDGE_START_TOTAL_TIMEOUT_MS,
      EDGE_PROCESS_TOTAL_TIMEOUT_MS,
      EDGE_CLEANUP_TOTAL_TIMEOUT_MS,
      EDGE_SCHEDULER_TOTAL_TIMEOUT_MS,
    ]
  ) {
    assert(
      totalBudget <=
        EDGE_PLATFORM_WALL_CLOCK_LIMIT_MS - EDGE_PLATFORM_MIN_RESERVE_MS,
      "a full handler chain must retain at least 30 seconds of platform reserve",
    );
  }
  assert(EDGE_STATUS_TOTAL_TIMEOUT_MS < EDGE_PLATFORM_WALL_CLOCK_LIMIT_MS);
  assert(EDGE_BACKEND_STATUS_TIMEOUT_MS < EDGE_STATUS_TOTAL_TIMEOUT_MS);
  assert(
    EDGE_BACKEND_STATUS_TIMEOUT_MS <=
      EDGE_STATUS_TOTAL_TIMEOUT_MS - EDGE_STATUS_PERSIST_RESERVE_MS,
  );
  assertEquals(
    EDGE_DISPATCH_TOTAL_WINDOW_MS,
    EDGE_INITIAL_DISPATCH_RECOVERY_GRACE_MS +
      EDGE_DISPATCH_OBSERVATION_GRACE_MS +
      EDGE_PROCESS_TOTAL_TIMEOUT_MS,
  );
  assertEquals(EDGE_DISPATCH_OBSERVATION_GRACE_MS, 60_000);
  assertEquals(EDGE_INITIAL_DISPATCH_RECOVERY_GRACE_MS, 120_000);
  assertEquals(EDGE_DISPATCH_TOTAL_WINDOW_MS, 300_000);
  assertEquals(BACKEND_TOTAL_JOB_WINDOW_MS, 2_760_000);
  assertEquals(BROWSER_POLL_TIMEOUT_MS, 3_142_000);
  assertEquals(nextDispatchCycle(EDGE_MAX_DISPATCH_CYCLES), null);
  const requiredBrowserWindow = EDGE_DISPATCH_TOTAL_WINDOW_MS +
    BACKEND_TOTAL_JOB_WINDOW_MS + EDGE_RECONCILE_SCHEDULER_CADENCE_MS +
    BROWSER_POLL_REQUEST_TIMEOUT_MS + BROWSER_POLL_INTERVAL_MS;
  assertEquals(BROWSER_DEADLINE_MARGIN_MS, 1_000);
  assert(
    BROWSER_POLL_TIMEOUT_MS > requiredBrowserWindow,
    "browser must strictly outlive its complete inner budget",
  );
});

Deno.test("absolute deadline helpers cannot overshoot on the last poll", () => {
  assertEquals(remainingBudgetMs(10_000, 9_250), 750);
  assertEquals(remainingBudgetMs(10_000, 10_001), 0);
  assertEquals(boundedTimeoutMs(10_000, 5_000, 9_250), 750);
  assertEquals(planBoundedPollStep(30_000), {
    delayMs: BROWSER_POLL_INTERVAL_MS,
    requestTimeoutMs: BROWSER_POLL_REQUEST_TIMEOUT_MS,
  });
  assertEquals(planBoundedPollStep(10_000), {
    delayMs: 0,
    requestTimeoutMs: 10_000,
  });
  assertEquals(planBoundedPollStep(1), { delayMs: 0, requestTimeoutMs: 1 });
  assertEquals(planBoundedPollStep(0), null);
  for (const remaining of [1, 100, 3_000, 18_000, 21_000, 60_000]) {
    const step = planBoundedPollStep(remaining);
    assert(step !== null);
    assert(step.delayMs + step.requestTimeoutMs <= remaining);
  }
});

Deno.test("terminal error projection never forwards arbitrary messages or codes", () => {
  const canary = "SYNTHETIC_PRIVATE_CANARY";
  const projected = projectBackendJobError(
    {
      error: { code: "raw_exception", message: canary, details: canary },
    },
    "failed",
  );
  assertEquals(projected, {
    code: "processing_error",
    message: "Die Analyse ist fehlgeschlagen. Bitte erneut versuchen.",
  });
  assert(!JSON.stringify(projected).includes(canary));
});

Deno.test("terminal error projection preserves reviewed backend public values", () => {
  const projected = projectBackendJobError(
    {
      last_error: {
        code: "upstream_error",
        message: "Upstream document processing failed.",
      },
    },
    "failed",
  );
  assertEquals(projected, {
    code: "upstream_error",
    message: "Upstream document processing failed.",
  });
});

Deno.test("historical local error columns are projected through safe constants", () => {
  assertEquals(
    projectStoredEdgeError(
      "failed",
      "upload_failed",
      "SYNTHETIC_PRIVATE_CANARY",
    ),
    {
      code: "upload_failed",
      message: "Der Upload ist fehlgeschlagen. Bitte erneut versuchen.",
    },
  );
  const unknown = projectStoredEdgeError(
    "failed",
    "unknown",
    "SYNTHETIC_PRIVATE_CANARY",
  );
  assert(!JSON.stringify(unknown).includes("SYNTHETIC_PRIVATE_CANARY"));
  assertEquals(
    projectStoredEdgeError("failed", "__proto__", "SYNTHETIC_PRIVATE_CANARY"),
    {
      code: "processing_error",
      message: "Die Analyse ist fehlgeschlagen. Bitte erneut versuchen.",
    },
  );
  assertEquals(
    projectStoredEdgeError(
      "timed_out",
      "processing_error",
      "Document processing failed.",
    ),
    {
      code: "timeout",
      message:
        "Die Analyse hat das Zeitlimit überschritten. Bitte erneut versuchen.",
    },
  );
  assertEquals(
    projectStoredEdgeError(
      "interrupted",
      "processing_error",
      "Document processing failed.",
    ),
    {
      code: "interrupted",
      message: "Die Analyse wurde unterbrochen. Bitte erneut versuchen.",
    },
  );
});
