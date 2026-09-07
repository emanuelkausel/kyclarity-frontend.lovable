/**
 * Pure transport helpers for the async extraction edge functions.
 *
 * The status vocabulary mirrors Backend JobStatusResponse at
 * 2bdd3bc725cfa4367fed5668d3c0a4bcdb7428c7. Keep this module free of
 * Supabase/Deno runtime side effects so its failure behaviour can be tested
 * without network access.
 */

export const BACKEND_JOB_STATUSES = [
  "queued",
  "processing",
  "completed",
  "failed",
  "timed_out",
  "interrupted",
] as const;

/** Versioned caller-owned job protocol served exclusively below `/v2/jobs`. */
export const JOB_PROTOCOL_VERSION = "v2" as const;
export const COMPLETED_RESULT_RETENTION_MS = 15 * 60_000;
export const NON_COMPLETED_RESULT_RETENTION_MS = 5 * 60_000;
export const JOB_TOMBSTONE_RETENTION_MS = 2 * 60 * 60_000;

// One POST is issued per Edge invocation. A later invocation first GETs the
// caller-owned UUID and may replay POST only after an authoritative 404. The
// backend's persistent UUID/digest binding makes every such replay idempotent.
export const EDGE_MAX_CREATE_ATTEMPTS = 1;
export const EDGE_MAX_DISPATCH_ATTEMPTS = 3;
// Persisted POST-attempt counter, not a preflight claim. Thirty-two bounded
// recovery cycles span the five-minute Edge dispatch window even if each
// scheduler invocation makes only one attempt; it is a corruption guard, not
// the idempotency mechanism.
export const EDGE_MAX_DISPATCH_CYCLES = 32;
export const EDGE_DISPATCH_ATTEMPT_TIMEOUT_MS = 10_000;
export const EDGE_CREATE_ATTEMPT_TIMEOUT_MS = 15_000;
export const EDGE_BACKEND_STATUS_TIMEOUT_MS = 10_000;
export const EDGE_STORAGE_LIST_TIMEOUT_MS = 8_000;
export const EDGE_STORAGE_DOWNLOAD_TIMEOUT_MS = 12_000;
export const EDGE_STORAGE_DOWNLOAD_PHASE_TIMEOUT_MS = 40_000;
export const EDGE_STORAGE_DOWNLOAD_CONCURRENCY = 4;
// Supabase Free currently permits 150 seconds of wall clock. Keep every full
// handler chain at or below 120 seconds so routing/cold-start work outside the
// application timer still has a meaningful platform reserve.
export const EDGE_PLATFORM_WALL_CLOCK_LIMIT_MS = 150_000;
export const EDGE_PLATFORM_MIN_RESERVE_MS = 30_000;
export const EDGE_START_TOTAL_TIMEOUT_MS = 120_000;
export const EDGE_START_PERSIST_RESERVE_MS = 10_000;
export const EDGE_PROCESS_TOTAL_TIMEOUT_MS = 120_000;
// Keep a final database-only window outside the download/create controller so
// a pre-POST timeout can be terminalized without turning it into fake backend
// ambiguity. If arming the POST raced the timeout, the exact CAS safely loses.
export const EDGE_PROCESS_FAILURE_PERSIST_RESERVE_MS = 10_000;
export const EDGE_STATUS_TOTAL_TIMEOUT_MS = 15_000;
export const EDGE_STATUS_PERSIST_RESERVE_MS = 3_000;
export const EDGE_RECONCILE_TOTAL_TIMEOUT_MS = 25_000;
export const EDGE_RECONCILE_PERSIST_RESERVE_MS = 5_000;
export const EDGE_CLEANUP_TOTAL_TIMEOUT_MS = 120_000;
export const EDGE_CLEANUP_PERSIST_RESERVE_MS = 5_000;
export const EDGE_SCHEDULER_TOTAL_TIMEOUT_MS = 120_000;
export const EDGE_SCHEDULER_PERSIST_RESERVE_MS = 10_000;
export const EDGE_SUPABASE_IO_TIMEOUT_MS = 10_000;
export const EDGE_INTERNAL_REQUEST_TIMEOUT_MS = 2_000;
// A terminal result envelope can reach 10 MiB and is copied for JSON/CAS.
// Select a small fair batch, process it sequentially, and stop when the shared
// external-work deadline cannot fit another complete backend observation.
export const EDGE_RECONCILE_BATCH_SIZE = 3;
// Cleanup runs every minute and can drain two full arrival cycles in one
// invocation, so one entirely missed cleanup cycle is recovered by the next
// successful run.
export const EDGE_CLEANUP_SCHEDULER_CADENCE_MS = 60_000;
export const EDGE_CLEANUP_BATCH_SIZE = EDGE_RECONCILE_BATCH_SIZE * 2;
// Scheduler recovery only nudges separate Edge invocations; it never downloads
// uploads itself. A small oldest-first batch prevents one unreachable job from
// starving every later ambiguous job while downstream claim CAS remains final.
export const EDGE_DISPATCH_RECOVERY_BATCH_SIZE = 3;
export const EDGE_RECONCILE_MIN_INTERVAL_MS = 2_500;
export const EDGE_RECONCILE_SCHEDULER_CADENCE_MS = 60_000;
// Idempotent POST /jobs may return an already-completed job with its full
// result, so recovery must accept the same bounded envelope as GET /jobs/:id.
export const EDGE_MAX_CREATE_RESPONSE_BYTES = 10 * 1024 * 1024;
export const EDGE_MAX_DISPATCH_RESPONSE_BYTES = 64 * 1024;
export const EDGE_MAX_BACKEND_STATUS_BYTES = 10 * 1024 * 1024;
export const EDGE_MAX_STORAGE_LIST_BYTES = 64 * 1024;
export const EDGE_MAX_SUPABASE_CONTROL_RESPONSE_BYTES = 512 * 1024;
export const EDGE_MAX_SUPABASE_STATUS_RESPONSE_BYTES = 12 * 1024 * 1024;
export const EDGE_MAX_INTERNAL_REQUEST_BYTES = 1_024;
export const BROWSER_MAX_START_RESPONSE_BYTES = 64 * 1024;
export const BROWSER_MAX_STATUS_RESPONSE_BYTES = EDGE_MAX_BACKEND_STATUS_BYTES +
  64 * 1024;
export const EXTRACT_MAX_FILE_BYTES = 10 * 1024 * 1024;
export const EXTRACT_MAX_TOTAL_FILE_BYTES = 40 * 1024 * 1024;
export const EXTRACT_MAX_FILE_COUNT = 10;
export const EXTRACT_MAX_MULTIPART_REQUEST_BYTES =
  EXTRACT_MAX_TOTAL_FILE_BYTES + 1024 * 1024;
export const LOCAL_CLAIMED_JOB_STATUS = "processing" as const;

/** Exact upload MIME contract at pinned backend commit 81e78a4e. */
export const BACKEND_UPLOAD_CONTENT_TYPE_BY_EXTENSION = {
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
} as const;

const BACKEND_UPLOAD_CONTENT_TYPES = new Set<string>(
  Object.values(BACKEND_UPLOAD_CONTENT_TYPE_BY_EXTENSION),
);

export function isBackendUploadContentType(value: unknown): value is string {
  return typeof value === "string" && BACKEND_UPLOAD_CONTENT_TYPES.has(value);
}

/**
 * Browsers encode a typeless File as application/octet-stream, which the
 * pinned backend rejects. Derive the one reviewed backend MIME from the
 * already-allowlisted extension for blank/generic input; preserve a specific
 * MIME so the Edge allowlist can still reject unsupported declarations.
 */
export function canonicalUploadContentType(
  filename: string,
  contentType: string,
): string {
  const normalized = contentType.trim().toLowerCase();
  if (normalized && normalized !== "application/octet-stream") {
    return normalized;
  }
  const extensionIndex = filename.lastIndexOf(".");
  const extension = extensionIndex >= 0
    ? filename.slice(extensionIndex).toLowerCase()
    : "";
  return BACKEND_UPLOAD_CONTENT_TYPE_BY_EXTENSION[
    extension as keyof typeof BACKEND_UPLOAD_CONTENT_TYPE_BY_EXTENSION
  ] ?? normalized;
}

/**
 * One ASCII filename is used by the browser manifest, multipart wire, Storage
 * object and backend upload. It prevents multipart implementation rewrites and
 * keeps the extension inside the backend's 180-character storage name.
 */
export function canonicalUploadFilename(filename: string): string {
  const extensionIndex = filename.lastIndexOf(".");
  const rawExtension = extensionIndex >= 0
    ? filename.slice(extensionIndex).toLowerCase()
    : "";
  const extension = /^\.[a-z0-9]{1,10}$/.test(rawExtension) ? rawExtension : "";
  const rawStem = extension ? filename.slice(0, extensionIndex) : filename;
  // Browsers may supply visually identical names in NFC or NFD. Strip only
  // Unicode combining marks before the ASCII transport allowlist so a letter
  // is not split into two tokens on the storage/backend path.
  const stem = rawStem.normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^A-Za-z0-9_-]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "") || "upload";
  const maximumStemLength = Math.max(1, 180 - extension.length);
  return `${stem.slice(0, maximumStemLength)}${extension}`;
}

// Deployment upper-bound contract at backend commit 81e78a4e. The runtime
// default is 240 seconds, while render.yaml deliberately configures 900 seconds.
// Backend startup/readiness must reject values above this bound: the worker
// queue is global and serial, and a valid spool can be claimed just before its
// 1,800-second expiry before consuming the complete processing attempt. Reserve
// one scheduler cadence for terminal persistence/observation as well. The
// browser additionally reserves dispatch and its final network/poll step.
export const BACKEND_PROCESSING_TIMEOUT_MAX_MS = 900_000;
export const BACKEND_SPOOL_VALIDITY_MS = 1_800_000;
export const BACKEND_CONCURRENCY_SLOT_TTL_MS = 900_000;
export const BACKEND_QUEUE_GRACE_MS = BACKEND_SPOOL_VALIDITY_MS;
export const BACKEND_TERMINAL_OBSERVATION_GRACE_MS =
  EDGE_RECONCILE_SCHEDULER_CADENCE_MS;
export const BACKEND_TOTAL_JOB_WINDOW_MS = BACKEND_QUEUE_GRACE_MS +
  BACKEND_PROCESSING_TIMEOUT_MAX_MS + BACKEND_TERMINAL_OBSERVATION_GRACE_MS;
// Pre-POST recovery becomes due only after the updated_at written by a process
// claim is stale. A positive counter is recovered by GET-before-POST.
export const EDGE_DISPATCH_OBSERVATION_GRACE_MS =
  EDGE_RECONCILE_SCHEDULER_CADENCE_MS;
// After extract-start returns an ambiguously dispatched job, a still-queued
// row may legitimately need the full upload/start guard before its first
// browser nudge. Include that phase in the post-response browser window.
export const EDGE_INITIAL_DISPATCH_RECOVERY_GRACE_MS =
  EDGE_START_TOTAL_TIMEOUT_MS;
export const EDGE_DISPATCH_TOTAL_WINDOW_MS =
  EDGE_INITIAL_DISPATCH_RECOVERY_GRACE_MS +
  EDGE_DISPATCH_OBSERVATION_GRACE_MS +
  EDGE_PROCESS_TOTAL_TIMEOUT_MS;
export const BROWSER_POLL_INTERVAL_MS = 3_000;
export const BROWSER_POLL_REQUEST_TIMEOUT_MS = EDGE_STATUS_TOTAL_TIMEOUT_MS +
  3_000;
export const BROWSER_DEADLINE_MARGIN_MS = 1_000;
export const BROWSER_POLL_TIMEOUT_MS = EDGE_DISPATCH_TOTAL_WINDOW_MS +
  BACKEND_TOTAL_JOB_WINDOW_MS +
  EDGE_RECONCILE_SCHEDULER_CADENCE_MS +
  BROWSER_POLL_REQUEST_TIMEOUT_MS +
  BROWSER_POLL_INTERVAL_MS +
  BROWSER_DEADLINE_MARGIN_MS;

export function totalRetryBudgetMs(
  attempts: number,
  attemptTimeoutMs: number,
): number {
  const boundedAttempts = Math.max(1, Math.trunc(attempts));
  let total = boundedAttempts * Math.max(0, Math.trunc(attemptTimeoutMs));
  for (let attempt = 1; attempt < boundedAttempts; attempt++) {
    total += retryDelayMs(attempt);
  }
  return total;
}

export const EDGE_CREATE_RETRY_BUDGET_MS = totalRetryBudgetMs(
  EDGE_MAX_CREATE_ATTEMPTS,
  EDGE_CREATE_ATTEMPT_TIMEOUT_MS,
);
export const EDGE_DISPATCH_RETRY_BUDGET_MS = totalRetryBudgetMs(
  EDGE_MAX_DISPATCH_ATTEMPTS,
  EDGE_DISPATCH_ATTEMPT_TIMEOUT_MS,
);

/** Milliseconds still available without ever returning a negative value. */
export function remainingBudgetMs(
  deadlineAt: number,
  now = Date.now(),
): number {
  if (!Number.isFinite(deadlineAt) || !Number.isFinite(now)) return 0;
  return Math.max(0, Math.floor(deadlineAt - now));
}

/** Bound one operation by both its own limit and the enclosing deadline. */
export function boundedTimeoutMs(
  deadlineAt: number,
  operationTimeoutMs: number,
  now = Date.now(),
): number {
  if (!Number.isFinite(operationTimeoutMs) || operationTimeoutMs <= 0) return 0;
  return Math.min(
    Math.floor(operationTimeoutMs),
    remainingBudgetMs(deadlineAt, now),
  );
}

export interface BoundedPollStep {
  delayMs: number;
  requestTimeoutMs: number;
}

/**
 * Reserve a whole request before choosing the next browser delay. Near the
 * deadline the delay becomes zero and the final request timeout is shortened,
 * so delay + request can never cross the absolute browser deadline.
 */
export function planBoundedPollStep(
  remainingMs: number,
  pollIntervalMs = BROWSER_POLL_INTERVAL_MS,
  requestTimeoutMs = BROWSER_POLL_REQUEST_TIMEOUT_MS,
): BoundedPollStep | null {
  const remaining = Math.max(0, Math.floor(remainingMs));
  const maximumRequest = Math.max(0, Math.floor(requestTimeoutMs));
  if (remaining === 0 || maximumRequest === 0) return null;
  const reservedRequest = Math.min(remaining, maximumRequest);
  const delayMs = Math.min(
    Math.max(0, Math.floor(pollIntervalMs)),
    remaining - reservedRequest,
  );
  return {
    delayMs,
    requestTimeoutMs: Math.min(maximumRequest, remaining - delayMs),
  };
}

export type BackendJobStatus = (typeof BACKEND_JOB_STATUSES)[number];
export type ActiveBackendJobStatus = Extract<
  BackendJobStatus,
  "queued" | "processing"
>;
export type TerminalBackendJobStatus = Exclude<
  BackendJobStatus,
  ActiveBackendJobStatus
>;

const BACKEND_JOB_STATUS_SET = new Set<string>(BACKEND_JOB_STATUSES);
const LOCAL_JOB_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const BACKEND_JOB_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const STORED_UPLOAD_NAME_PATTERN = /^(0|[1-9][0-9]*)_([A-Za-z0-9._-]{1,180})$/;

export interface BackendJobEnvelope {
  protocol_version: typeof JOB_PROTOCOL_VERSION;
  job_id: string;
  request_id: string;
  status: BackendJobStatus;
  created_at: string;
  updated_at: string;
  files: string[];
  retry_count: number;
  started_at?: string | null;
  completed_at?: string | null;
  failed_at?: string | null;
  result_version?: string | null;
  extractor_version?: string | null;
  response_schema_version?: string | null;
  pipeline_version?: string | null;
  postprocess_version?: string | null;
  git_sha?: string | null;
  result?: Record<string, unknown> | null;
  error?: Record<string, unknown> | null;
  last_error?: Record<string, unknown> | null;
}

export type BackendEnvelopeError =
  | "not_object"
  | "invalid_job_id"
  | "mismatched_job_id"
  | "invalid_status"
  | "invalid_status_payload";

export type BackendEnvelopeResult =
  | { ok: true; envelope: BackendJobEnvelope }
  | { ok: false; error: BackendEnvelopeError };

export interface EdgePublicError {
  code: string;
  message: string;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isBackendJobStatus(value: unknown): value is BackendJobStatus {
  return typeof value === "string" && BACKEND_JOB_STATUS_SET.has(value);
}

export function isLocalJobId(value: unknown): value is string {
  return typeof value === "string" && LOCAL_JOB_ID_PATTERN.test(value);
}

/** Backend identifiers are always URL-encoded, but still bounded at ingress. */
export function isBackendJobId(value: unknown): value is string {
  return typeof value === "string" && BACKEND_JOB_ID_PATTERN.test(value);
}

/** Strict ISO-like timestamp parser for database and backend deadline maths. */
export function readTimestampMs(value: unknown): number | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 64) {
    return null;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Closed outbound base URL: HTTPS, with loopback HTTP allowed for local dev. */
export function normalizeBackendBaseUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 2_048) return null;
  try {
    const url = new URL(trimmed);
    const isLoopback = url.hostname === "localhost" ||
      url.hostname === "127.0.0.1" || url.hostname === "::1";
    if (
      (url.protocol !== "https:" &&
        !(url.protocol === "http:" && isLoopback)) ||
      url.username !== "" || url.password !== "" || url.search !== "" ||
      url.hash !== ""
    ) return null;
    const pathname = url.pathname.replace(/\/+$/, "");
    return `${url.origin}${pathname}`;
  } catch {
    return null;
  }
}

export type StoredUploadNamesResult =
  | { ok: true; names: string[] }
  | { ok: false; error: "invalid_file_list" };

/**
 * Validate that Storage returned exactly the indexed objects created by
 * extract-start. No folder, hidden object or path segment can widen the job
 * prefix, and the list is returned in deterministic upload order.
 */
export function readStoredUploadNames(
  value: unknown,
  expectedFileCount: number,
): StoredUploadNamesResult {
  if (
    !Number.isInteger(expectedFileCount) || expectedFileCount < 1 ||
    expectedFileCount > EXTRACT_MAX_FILE_COUNT || !Array.isArray(value) ||
    value.length !== expectedFileCount
  ) {
    return { ok: false, error: "invalid_file_list" };
  }

  const indexedNames = new Map<number, string>();
  for (const candidate of value) {
    if (!isRecord(candidate)) {
      return { ok: false, error: "invalid_file_list" };
    }
    const name = candidate.name;
    if (typeof name !== "string") {
      return { ok: false, error: "invalid_file_list" };
    }
    const match = STORED_UPLOAD_NAME_PATTERN.exec(name);
    if (!match) return { ok: false, error: "invalid_file_list" };
    const index = Number(match[1]);
    const originalName = match[2];
    if (
      index >= expectedFileCount || indexedNames.has(index) ||
      originalName === "." || originalName === ".."
    ) {
      return { ok: false, error: "invalid_file_list" };
    }
    indexedNames.set(index, name);
  }

  const names: string[] = [];
  for (let index = 0; index < expectedFileCount; index++) {
    const name = indexedNames.get(index);
    if (!name) return { ok: false, error: "invalid_file_list" };
    names.push(name);
  }
  return { ok: true, names };
}

export function isActiveBackendJobStatus(
  value: unknown,
): value is ActiveBackendJobStatus {
  return value === "queued" || value === "processing";
}

export function isTerminalBackendJobStatus(
  value: unknown,
): value is TerminalBackendJobStatus {
  return value === "completed" || value === "failed" || value === "timed_out" ||
    value === "interrupted";
}

const BACKEND_JOB_FIELDS = new Set([
  "protocol_version",
  "job_id",
  "request_id",
  "status",
  "created_at",
  "updated_at",
  "files",
  "started_at",
  "completed_at",
  "failed_at",
  "retry_count",
  "result_version",
  "extractor_version",
  "response_schema_version",
  "pipeline_version",
  "postprocess_version",
  "git_sha",
  "result",
  "error",
  "last_error",
]);

const SAFE_JOB_ERROR_FIELDS = new Set([
  "code",
  "message",
  "stage",
  "type",
  "upstream_service",
  "request_id",
  "failure_category",
  "retryable",
  "upstream_status_code",
  "retry_attempt",
  "model",
  "execution_mode",
  "timeout_profile",
]);

const OPTIONAL_JOB_TIMESTAMP_FIELDS = [
  "started_at",
  "completed_at",
  "failed_at",
] as const;

const OPTIONAL_JOB_STRING_FIELDS = [
  "result_version",
  "extractor_version",
  "response_schema_version",
  "pipeline_version",
  "postprocess_version",
  "git_sha",
] as const;

function isOptionalString(value: unknown): boolean {
  return value === undefined || value === null || typeof value === "string";
}

function isOptionalTimestamp(value: unknown): boolean {
  return value === undefined || value === null ||
    readTimestampMs(value) !== null;
}

function isSafeJobError(value: unknown): value is Record<string, unknown> {
  if (
    !isRecord(value) ||
    !Object.keys(value).every((key) => SAFE_JOB_ERROR_FIELDS.has(key))
  ) return false;
  for (
    const field of [
      "code",
      "message",
      "stage",
      "type",
      "upstream_service",
      "request_id",
      "failure_category",
      "model",
      "execution_mode",
      "timeout_profile",
    ]
  ) {
    if (!isOptionalString(value[field])) return false;
  }
  if (
    value.retryable !== undefined && value.retryable !== null &&
    typeof value.retryable !== "boolean"
  ) return false;
  for (const field of ["upstream_status_code", "retry_attempt"]) {
    const fieldValue = value[field];
    if (
      fieldValue !== undefined &&
      fieldValue !== null &&
      (typeof fieldValue !== "number" || !Number.isInteger(fieldValue))
    ) return false;
  }
  return true;
}

/**
 * Validate and retain every public JobStatusResponse transport field.
 * Extraction-result domain validation remains at the exact frontend
 * Current/Legacy boundary; this helper validates its object envelope only.
 */
export function readBackendJobEnvelope(
  value: unknown,
  expectedJobId?: string,
  expectedRequestId?: string,
): BackendEnvelopeResult {
  if (!isRecord(value)) return { ok: false, error: "not_object" };
  if (!Object.keys(value).every((key) => BACKEND_JOB_FIELDS.has(key))) {
    return { ok: false, error: "invalid_status_payload" };
  }
  if (value.protocol_version !== JOB_PROTOCOL_VERSION) {
    return { ok: false, error: "invalid_status_payload" };
  }
  if (!isBackendJobId(value.job_id)) {
    return { ok: false, error: "invalid_job_id" };
  }
  if (expectedJobId !== undefined && value.job_id !== expectedJobId) {
    return { ok: false, error: "mismatched_job_id" };
  }
  if (
    typeof value.request_id !== "string" || value.request_id.length === 0 ||
    value.request_id.length > 200
  ) {
    return { ok: false, error: "invalid_status_payload" };
  }
  if (
    expectedRequestId !== undefined && value.request_id !== expectedRequestId
  ) {
    return { ok: false, error: "invalid_status_payload" };
  }
  const retryCount = value.retry_count;
  if (
    readTimestampMs(value.created_at) === null ||
    readTimestampMs(value.updated_at) === null ||
    !Array.isArray(value.files) ||
    !value.files.every((filename) => typeof filename === "string") ||
    typeof retryCount !== "number" ||
    !Number.isInteger(retryCount) ||
    retryCount < 0
  ) {
    return { ok: false, error: "invalid_status_payload" };
  }
  if (
    !OPTIONAL_JOB_TIMESTAMP_FIELDS.every((field) =>
      isOptionalTimestamp(value[field])
    ) ||
    !OPTIONAL_JOB_STRING_FIELDS.every((field) => isOptionalString(value[field]))
  ) {
    return { ok: false, error: "invalid_status_payload" };
  }
  if (
    value.result !== undefined && value.result !== null &&
    !isRecord(value.result)
  ) {
    return { ok: false, error: "invalid_status_payload" };
  }
  if (
    value.error !== undefined && value.error !== null &&
    !isSafeJobError(value.error)
  ) {
    return { ok: false, error: "invalid_status_payload" };
  }
  if (
    value.last_error !== undefined && value.last_error !== null &&
    !isSafeJobError(value.last_error)
  ) {
    return { ok: false, error: "invalid_status_payload" };
  }
  if (!isBackendJobStatus(value.status)) {
    return { ok: false, error: "invalid_status" };
  }

  const hasResult = value.result !== undefined && value.result !== null;
  if (value.status === "completed" && !isRecord(value.result)) {
    return { ok: false, error: "invalid_status_payload" };
  }
  if (isActiveBackendJobStatus(value.status) && hasResult) {
    return { ok: false, error: "invalid_status_payload" };
  }
  if (
    value.status === "failed" && !isRecord(value.error) &&
    !isRecord(value.last_error)
  ) {
    return { ok: false, error: "invalid_status_payload" };
  }

  return {
    ok: true,
    envelope: {
      protocol_version: JOB_PROTOCOL_VERSION,
      job_id: value.job_id,
      request_id: value.request_id,
      status: value.status,
      created_at: value.created_at as string,
      updated_at: value.updated_at as string,
      files: [...value.files],
      retry_count: retryCount,
      started_at: value.started_at as string | null | undefined,
      completed_at: value.completed_at as string | null | undefined,
      failed_at: value.failed_at as string | null | undefined,
      result_version: value.result_version as string | null | undefined,
      extractor_version: value.extractor_version as string | null | undefined,
      response_schema_version: value.response_schema_version as
        | string
        | null
        | undefined,
      pipeline_version: value.pipeline_version as string | null | undefined,
      postprocess_version: value.postprocess_version as
        | string
        | null
        | undefined,
      git_sha: value.git_sha as string | null | undefined,
      result: value.result as Record<string, unknown> | null | undefined,
      error: value.error as Record<string, unknown> | null | undefined,
      last_error: value.last_error as
        | Record<string, unknown>
        | null
        | undefined,
    },
  };
}

/** Backend-authored semantic terminal time, falling back to its updated_at. */
export function backendTerminalTimestamp(
  envelope: BackendJobEnvelope,
): string | null {
  if (isActiveBackendJobStatus(envelope.status)) return null;
  const explicit = envelope.status === "completed"
    ? envelope.completed_at
    : envelope.failed_at;
  return explicit ?? envelope.updated_at;
}

/** Poll retries are limited to timeout/rate-limit/server failures. */
export function isRetryableUpstreamStatus(httpStatus: number): boolean {
  if (httpStatus === 408 || httpStatus === 429) return true;
  return httpStatus >= 500 && httpStatus <= 599;
}

export type InternalDispatchFailureKind =
  | "timeout"
  | "transport"
  | "http"
  | "too_large"
  | "invalid_json";

/**
 * A missing/partial response cannot prove that an internal POST was rejected.
 * Only a received, non-retryable HTTP status is definitive; every other
 * failure must leave the queued job available for idempotent recovery.
 */
export function classifyInternalDispatchFailure(
  kind: InternalDispatchFailureKind,
  httpStatus?: number,
): "ambiguous" | "rejected" {
  return kind === "http" && httpStatus !== undefined &&
      !isRetryableUpstreamStatus(httpStatus)
    ? "rejected"
    : "ambiguous";
}

/** Once any earlier POST outcome was lost, a later rejection cannot undo it. */
export function resolveInternalDispatchFailure(
  sawEarlierAmbiguity: boolean,
  kind: InternalDispatchFailureKind,
  httpStatus?: number,
): "ambiguous" | "rejected" {
  const current = classifyInternalDispatchFailure(kind, httpStatus);
  return sawEarlierAmbiguity || current === "ambiguous"
    ? "ambiguous"
    : "rejected";
}

/**
 * The pinned backend emits 429 only from auth/rate/quota/concurrency guards
 * that run before job creation. Unlike a timeout/5xx, a complete first 429
 * response therefore proves that this create attempt made no backend job.
 */
export function classifyBackendCreateFailure(
  sawEarlierAmbiguity: boolean,
  kind: InternalDispatchFailureKind,
  httpStatus?: number,
): "ambiguous" | "rejected" {
  if (sawEarlierAmbiguity) return "ambiguous";
  if (kind !== "http" || httpStatus === undefined) return "ambiguous";
  return httpStatus === 429 || !isRetryableUpstreamStatus(httpStatus)
    ? "rejected"
    : "ambiguous";
}

/** A positive counter means at least one backend POST may have been issued. */
export function hasPriorDispatchAmbiguity(dispatchCycle: number): boolean {
  return Number.isInteger(dispatchCycle) && dispatchCycle > 0;
}

/** Arm one bounded attempt; every replay retains the same UUID and digest. */
export function nextDispatchCycle(currentCycle: number): number | null {
  if (
    !Number.isInteger(currentCycle) || currentCycle < 0 ||
    currentCycle >= EDGE_MAX_DISPATCH_CYCLES
  ) return null;
  return currentCycle + 1;
}

/** Only a never-armed claim may fail locally without a backend observation. */
export function mayTerminalizeDispatchFailure(dispatchCycle: number): boolean {
  return Number.isInteger(dispatchCycle) && dispatchCycle === 0;
}

/** Small bounded exponential delay; attempt numbers start at one. */
export function retryDelayMs(attempt: number): number {
  const boundedAttempt = Math.max(1, Math.min(Math.trunc(attempt), 4));
  return Math.min(500 * 2 ** (boundedAttempt - 1), 4_000);
}

const BACKEND_PUBLIC_ERROR_CODES = new Set([
  "bad_request",
  "unauthorized",
  "conflict",
  "payload_too_large",
  "unsupported_media_type",
  "validation_error",
  "rate_limited",
  "internal_server_error",
  "upstream_error",
  "upstream_unavailable",
  "upstream_timeout",
  "http_error",
  "processing_error",
  "processing_interrupted",
  "incompatible_result",
  "job_spool_missing",
]);

const CANONICAL_BACKEND_MESSAGES: Record<string, string> = {
  bad_request: "Request could not be processed.",
  unauthorized: "Authentication failed.",
  conflict: "The request conflicts with the current processing mode.",
  payload_too_large: "The uploaded payload exceeds the maximum allowed size.",
  unsupported_media_type: "The uploaded file type is not supported.",
  validation_error: "Invalid request payload.",
  rate_limited: "The request rate limit was exceeded.",
  internal_server_error: "Internal server error.",
  upstream_error: "Upstream document processing failed.",
  upstream_unavailable: "Upstream document processing is unavailable.",
  upstream_timeout: "Upstream document processing timed out.",
  http_error: "Request failed.",
  processing_error: "Document processing failed.",
  processing_interrupted: "Processing was interrupted before completion.",
  incompatible_result:
    "Stored extraction result is incompatible with the current response schema.",
  job_spool_missing: "Queued job input was no longer available.",
};

// These are the non-canonical messages admitted by the backend's closed
// public-error projector and relevant to async extraction jobs.
const SAFE_BACKEND_JOB_MESSAGES = new Set([
  ...Object.values(CANONICAL_BACKEND_MESSAGES),
  "Document processing timed out.",
  "No files uploaded.",
  "Uploaded file is missing a filename.",
  "Uploaded file is empty.",
  "Uploaded file exceeds the maximum allowed size.",
  "Uploaded file has an unsupported file type.",
  "Uploaded file has an unsupported content type.",
  "Failed to read uploaded file.",
  "No extractable content found in uploaded files.",
  "No processable document content found.",
  "Runtime state backend unavailable.",
  "Runtime job backend unavailable.",
]);

function fallbackTerminalError(
  status: TerminalBackendJobStatus,
): EdgePublicError {
  switch (status) {
    case "timed_out":
      return {
        code: "timeout",
        message:
          "Die Analyse hat das Zeitlimit überschritten. Bitte erneut versuchen.",
      };
    case "interrupted":
      return {
        code: "interrupted",
        message: "Die Analyse wurde unterbrochen. Bitte erneut versuchen.",
      };
    case "completed":
      return {
        code: "invalid_response",
        message: "Das Backend-Ergebnis ist ungültig.",
      };
    default:
      return {
        code: "processing_error",
        message: "Die Analyse ist fehlgeschlagen. Bitte erneut versuchen.",
      };
  }
}

/**
 * Project a terminal backend error through the backend's closed public
 * code/message vocabulary. Arbitrary exception text and details are ignored.
 */
export function projectBackendJobError(
  envelope: Pick<BackendJobEnvelope, "error" | "last_error">,
  status: TerminalBackendJobStatus,
): EdgePublicError {
  const candidate = isRecord(envelope.error)
    ? envelope.error
    : isRecord(envelope.last_error)
    ? envelope.last_error
    : null;
  if (!candidate) return fallbackTerminalError(status);

  const rawCode = typeof candidate.code === "string" ? candidate.code : "";
  if (!BACKEND_PUBLIC_ERROR_CODES.has(rawCode)) {
    return fallbackTerminalError(status);
  }

  const rawMessage = typeof candidate.message === "string"
    ? candidate.message
    : "";
  return {
    code: rawCode,
    message: SAFE_BACKEND_JOB_MESSAGES.has(rawMessage)
      ? rawMessage
      : CANONICAL_BACKEND_MESSAGES[rawCode],
  };
}

export function publicUpstreamHttpError(httpStatus: number): EdgePublicError {
  if (httpStatus === 408) {
    return {
      code: "timeout",
      message: "Die Verbindung zum Backend hat das Zeitlimit überschritten.",
    };
  }
  if (httpStatus === 429) {
    return {
      code: "rate_limited",
      message: "Das Backend ist ausgelastet. Bitte später erneut versuchen.",
    };
  }
  return {
    code: "upstream_error",
    message: "Die Backend-Verarbeitung ist derzeit nicht verfügbar.",
  };
}

export const SAFE_EDGE_ERRORS = {
  invalid_response: {
    code: "invalid_response",
    message: "Das Backend hat eine ungültige Antwort geliefert.",
  },
  processing_error: {
    code: "processing_error",
    message: "Die Analyse ist fehlgeschlagen. Bitte erneut versuchen.",
  },
  upload_failed: {
    code: "upload_failed",
    message: "Der Upload ist fehlgeschlagen. Bitte erneut versuchen.",
  },
  payload_too_large: {
    code: "payload_too_large",
    message: "Die Gesamtgröße der Uploads überschreitet 40 MB.",
  },
  timeout: {
    code: "timeout",
    message:
      "Die Analyse hat das Zeitlimit überschritten. Bitte erneut versuchen.",
  },
  interrupted: {
    code: "interrupted",
    message: "Die Analyse wurde unterbrochen. Bitte erneut versuchen.",
  },
  incompatible_result: {
    code: "incompatible_result",
    message: "Das Ergebnis entspricht nicht dem unterstützten Backend-Vertrag.",
  },
} as const satisfies Record<string, EdgePublicError>;

/** Re-project possibly historical local DB error columns before returning them. */
export function projectStoredEdgeError(
  status: Exclude<TerminalBackendJobStatus, "completed">,
  code: unknown,
  message: unknown,
): EdgePublicError {
  if (status === "timed_out") return SAFE_EDGE_ERRORS.timeout;
  if (status === "interrupted") return SAFE_EDGE_ERRORS.interrupted;
  if (
    typeof code === "string" &&
    Object.prototype.hasOwnProperty.call(SAFE_EDGE_ERRORS, code)
  ) {
    return SAFE_EDGE_ERRORS[code as keyof typeof SAFE_EDGE_ERRORS];
  }
  return projectBackendJobError(
    {
      error: { code, message },
    },
    status,
  );
}
