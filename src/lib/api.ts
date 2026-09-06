import { adaptExtraction } from "./extractionAdapter";
import type { CanonicalExtraction } from "./extractionAdapter";
import {
  type BoundedJsonResult,
  fetchBoundedJson,
} from "../../supabase/functions/_shared/bounded_fetch";
import {
  isBackendResultExpiredEnvelope,
} from "../../supabase/functions/_shared/backend_job_transport";
import {
  type BackendJobStatus,
  boundedTimeoutMs,
  BROWSER_MAX_START_RESPONSE_BYTES,
  BROWSER_MAX_STATUS_RESPONSE_BYTES,
  BROWSER_POLL_INTERVAL_MS,
  BROWSER_POLL_REQUEST_TIMEOUT_MS,
  BROWSER_POLL_TIMEOUT_MS,
  EDGE_START_TOTAL_TIMEOUT_MS,
  isLocalJobId,
  JOB_PROTOCOL_VERSION,
  remainingBudgetMs,
} from "../../supabase/functions/_shared/job_contract";
import {
  attachJobToResumeReference,
  browserResumeStorage,
  clearMatchingExtractJobResumeReference,
  createClientRequestId,
  createExtractJobResumeReference,
  createExtractJobResumeReferenceIfAvailable,
  createUploadIntentDigest,
  type ExtractJobResumeReference,
  isClientRequestId,
  markResumeRepostAuthorized,
  markResumeStartIssued,
  markResumeStartRetryRequired,
  markResumeStatusUnknown,
  readExtractJobResumeReference,
  replaceExtractJobResumeReference,
  type ResumeStorage,
  uploadWireFilename,
} from "./extractJobResume";

export interface ExtractResult {
  model: CanonicalExtraction;
  requestId: string | null;
}

export interface ExtractError {
  code: string;
  message: string;
  requestId: string | null;
}

/** Phase updates emitted during async processing */
export type AnalysisPhase =
  | "uploading"
  | "queued"
  | "processing"
  | "completed"
  | "failed";

/** Job status values of the closed backend contract. */
export type JobStatus = BackendJobStatus;
export type TransientJobStatus = Extract<JobStatus, "queued" | "processing">;
export type TerminalJobStatus = Exclude<JobStatus, TransientJobStatus>;
export type FailedJobStatus = Exclude<TerminalJobStatus, "completed">;

export const TERMINAL_JOB_STATUSES = [
  "completed",
  "failed",
  "timed_out",
  "interrupted",
] as const satisfies readonly TerminalJobStatus[];

export const TRANSIENT_JOB_STATUSES = [
  "queued",
  "processing",
] as const satisfies readonly TransientJobStatus[];

export function isTerminalStatus(status: unknown): status is TerminalJobStatus {
  return typeof status === "string" &&
    TERMINAL_JOB_STATUSES.includes(status as TerminalJobStatus);
}

export function isTransientStatus(
  status: unknown,
): status is TransientJobStatus {
  return typeof status === "string" &&
    TRANSIENT_JOB_STATUSES.includes(status as TransientJobStatus);
}

/** Only these HTTP failures may be retried while polling. */
export function isRetryablePollStatus(httpStatus: number): boolean {
  if (httpStatus === 401 || httpStatus === 403 || httpStatus === 404) {
    return false;
  }
  if (httpStatus === 408 || httpStatus === 429) return true;
  return httpStatus >= 500 && httpStatus <= 599;
}

const MAX_CONSECUTIVE_AUTH_FAILURES = 5;
export const START_AMBIGUITY_SETTLE_MS = 150_000;
const resumeAttemptLocks = new Map<string, Promise<void>>();
const INVALID_RESPONSE_MESSAGE = "Ungültige Antwortstruktur vom Backend.";
const INCOMPATIBLE_RESULT_MESSAGE =
  "Das gespeicherte Ergebnis ist nicht mehr kompatibel. Bitte starte die Verarbeitung der Dokumente erneut.";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export type AccessTokenProvider = () => string | null | undefined;

function readAccessToken(provider: AccessTokenProvider): string | null {
  try {
    const token = provider();
    return typeof token === "string" && token.length > 0 ? token : null;
  } catch {
    return null;
  }
}

function unauthorizedError(requestId: string | null): ExtractError {
  return {
    code: "unauthorized",
    message: "Deine Sitzung ist abgelaufen. Bitte erneut anmelden.",
    requestId,
  };
}

const EDGE_JOB_RESPONSE_FIELDS = new Set([
  "protocol_version",
  "id",
  "status",
  "created_at",
  "updated_at",
  "result",
  "error",
]);

export const EXTRACT_REQUEST_TIMEOUT_MS = {
  // Fifteen seconds of browser/network headroom while remaining below the
  // hosted 150-second wallclock even when the Edge handler uses 120 seconds.
  start: Math.min(145_000, EDGE_START_TOTAL_TIMEOUT_MS + 15_000),
  poll: BROWSER_POLL_REQUEST_TIMEOUT_MS,
} as const;

export function isJobId(value: unknown): value is string {
  return isLocalJobId(value);
}

function statusUnknownError(jobId: string | null): ExtractError {
  return {
    code: "status_unknown",
    message: "Status derzeit unbekannt. Bitte erneut prüfen.",
    requestId: jobId,
  };
}

/** Public error surface of a job envelope: only `code` and `message`. */
export function readJobError(
  job: unknown,
): { code: string; message: string } | null {
  if (!isRecord(job)) return null;
  const candidates = [job.error, job.last_error];
  for (const candidate of candidates) {
    if (isRecord(candidate)) {
      const code = typeof candidate.code === "string" ? candidate.code : null;
      const message = typeof candidate.message === "string"
        ? candidate.message
        : null;
      if (code || message) {
        return { code: code ?? "processing_error", message: message ?? "" };
      }
    }
  }
  const code = typeof job.error_code === "string" ? job.error_code : null;
  const message = typeof job.error_message === "string"
    ? job.error_message
    : null;
  if (code || message) {
    return { code: code ?? "processing_error", message: message ?? "" };
  }
  return null;
}

export function defaultStatusMessage(status: JobStatus): string {
  switch (status) {
    case "timed_out":
      return "Die Analyse hat das Zeitlimit überschritten. Bitte erneut versuchen.";
    case "interrupted":
      return "Die Analyse wurde unterbrochen. Bitte erneut versuchen.";
    default:
      return "Die Analyse ist fehlgeschlagen. Bitte erneut versuchen.";
  }
}

const SAFE_JOB_ERROR_CODES = new Set([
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
  "upload_failed",
  "timeout",
  "interrupted",
  "invalid_response",
  "consent_required",
  "consent_check_failed",
  "no_files",
  "too_many_files",
  "file_too_large",
  "invalid_file_type",
  "invalid_input",
  "start_failed",
  "idempotency_conflict",
  "job_result_expired",
]);

const SAFE_JOB_ERROR_MESSAGES = new Set([
  "Request could not be processed.",
  "Authentication failed.",
  "The request conflicts with the current processing mode.",
  "The uploaded payload exceeds the maximum allowed size.",
  "The uploaded file type is not supported.",
  "Invalid request payload.",
  "The request rate limit was exceeded.",
  "Internal server error.",
  "Upstream document processing failed.",
  "Upstream document processing is unavailable.",
  "Upstream document processing timed out.",
  "Request failed.",
  "Document processing failed.",
  "Document processing timed out.",
  "Processing was interrupted before completion.",
  "Stored extraction result is incompatible with the current response schema.",
  "Queued job input was no longer available.",
  "Die Analyse ist fehlgeschlagen. Bitte erneut versuchen.",
  "Die Analyse hat das Zeitlimit überschritten. Bitte erneut versuchen.",
  "Die Analyse wurde unterbrochen. Bitte erneut versuchen.",
  "Das Ergebnis entspricht nicht dem unterstützten Backend-Vertrag.",
  "Das Backend hat eine ungültige Antwort geliefert.",
  "Der Upload ist fehlgeschlagen. Bitte erneut versuchen.",
  "Die Gesamtgröße der Uploads überschreitet 40 MB.",
  "Die Backend-Verarbeitung ist derzeit nicht verfügbar.",
  "Die Verbindung zum Backend hat das Zeitlimit überschritten.",
  "Das Backend ist ausgelastet. Bitte später erneut versuchen.",
  "Required consents are missing or expired. Please re-confirm before uploading.",
  "Could not verify consent.",
  "No files provided.",
  `Maximum 10 files allowed.`,
  "A file exceeds the 10 MB limit.",
  "An uploaded file type is not allowed.",
  "Invalid multipart upload.",
  "The analysis could not be started.",
  "The upload request does not match the original request.",
  "Das Analyseergebnis ist nicht mehr verfügbar. Bitte starte die Analyse erneut.",
]);

const SAFE_CLIENT_ERROR_CODES = new Set([
  ...SAFE_JOB_ERROR_CODES,
  "network_error",
  "status_unavailable",
  "forbidden",
  "not_found",
  "status_unknown",
  "resume_storage_unavailable",
  "active_job_conflict",
  "observation_paused",
]);

const SAFE_CLIENT_ERROR_MESSAGES = new Set([
  ...SAFE_JOB_ERROR_MESSAGES,
  INVALID_RESPONSE_MESSAGE,
  INCOMPATIBLE_RESULT_MESSAGE,
  "Die Sitzung konnte nicht geprüft werden. Bitte erneut versuchen.",
  "Deine Sitzung ist abgelaufen. Bitte erneut anmelden.",
  "Die Verbindung zum Backend ist fehlgeschlagen. Bitte erneut versuchen.",
  "Keine Job-ID vom Server erhalten.",
  "Die Statusabfrage ist vorübergehend nicht verfügbar. Bitte erneut versuchen.",
  "Zugriff auf diese Analyse ist nicht erlaubt.",
  "Die Analyse wurde nicht gefunden.",
  "Status derzeit unbekannt. Bitte erneut prüfen.",
  "Die sichere Wiederaufnahme konnte im Browser nicht gespeichert werden.",
  "Eine andere Analyse wird für dieses Konto noch beobachtet.",
  "Die Statusbeobachtung wurde pausiert.",
]);

function isSafeClientCode(code: string): boolean {
  return SAFE_CLIENT_ERROR_CODES.has(code) || /^http_[1-5][0-9]{2}$/.test(code);
}

function isSafeClientMessage(message: string): boolean {
  return (
    SAFE_CLIENT_ERROR_MESSAGES.has(message) ||
    /^Upload fehlgeschlagen \(Status [1-5][0-9]{2}\)$/.test(message) ||
    /^Die Statusabfrage ist fehlgeschlagen \(Status [1-5][0-9]{2}\)\.$/.test(
      message,
    )
  );
}

/** Map a terminal non-completed job envelope to a user-facing error. */
export function buildTerminalError(
  status: FailedJobStatus,
  job: unknown,
  requestId: string | null,
): ExtractError {
  if (status === "timed_out" || status === "interrupted") {
    return {
      code: status === "timed_out" ? "timeout" : "interrupted",
      message: defaultStatusMessage(status),
      requestId,
    };
  }
  const publicError = readJobError(job);
  return {
    code: publicError?.code && SAFE_JOB_ERROR_CODES.has(publicError.code)
      ? publicError.code
      : "processing_error",
    message:
      publicError?.message && SAFE_JOB_ERROR_MESSAGES.has(publicError.message)
        ? publicError.message
        : defaultStatusMessage(status),
    requestId,
  };
}

/**
 * Validate + canonicalize a completed job result.
 * `incompatible_result` never appears as a success.
 */
export function readCompletedResult(
  rawResult: unknown,
  requestId: string | null,
): { ok: true; model: CanonicalExtraction } | {
  ok: false;
  error: ExtractError;
} {
  if (rawResult == null) {
    return {
      ok: false,
      error: {
        code: "invalid_response",
        message: INVALID_RESPONSE_MESSAGE,
        requestId,
      },
    };
  }
  try {
    const adapted = adaptExtraction(rawResult);
    if (adapted.ok) return { ok: true, model: adapted.model };
  } catch {
    // Contract/parser exceptions may contain raw payload fragments. Collapse
    // every such failure to the same static incompatibility response.
  }
  return {
    ok: false,
    error: {
      code: "incompatible_result",
      message: INCOMPATIBLE_RESULT_MESSAGE,
      requestId,
    },
  };
}

export interface ObservationWakeOptions {
  onlineTarget?: EventTarget | null;
  visibilityTarget?: EventTarget | null;
  isOnline?: () => boolean;
  isVisible?: () => boolean;
}

export interface ExtractClientOptions {
  userId: string;
  storage?: ResumeStorage | null;
  signal?: AbortSignal;
  wake?: ObservationWakeOptions;
}

function resolveStorage(options: ExtractClientOptions): ResumeStorage | null {
  return options.storage === undefined
    ? browserResumeStorage()
    : options.storage;
}

function storageUnavailableError(): ExtractError {
  return {
    code: "resume_storage_unavailable",
    message:
      "Die sichere Wiederaufnahme konnte im Browser nicht gespeichert werden.",
    requestId: null,
  };
}

function observationPausedError(jobId: string | null): ExtractError {
  return {
    code: "observation_paused",
    message: "Die Statusbeobachtung wurde pausiert.",
    requestId: jobId,
  };
}

function requireCreatedReference(
  reference: ExtractJobResumeReference,
  storage: ResumeStorage | null,
): void {
  const result = createExtractJobResumeReferenceIfAvailable(reference, storage);
  if (result === "unavailable") throw storageUnavailableError();
  if (result === "superseded") {
    throw {
      code: "active_job_conflict",
      message: "Eine andere Analyse wird für dieses Konto noch beobachtet.",
      requestId: null,
    } as ExtractError;
  }
}

function requireReferenceTransition(
  expected: ExtractJobResumeReference,
  next: ExtractJobResumeReference,
  storage: ResumeStorage | null,
): void {
  const result = replaceExtractJobResumeReference(expected, next, storage);
  if (result === "unavailable") throw storageUnavailableError();
  if (result === "superseded") throw observationPausedError(expected.jobId);
}

async function withInProcessResumeLock<T>(
  name: string,
  operation: () => Promise<T>,
): Promise<T> {
  const previous = resumeAttemptLocks.get(name) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  resumeAttemptLocks.set(name, current);
  await previous;
  try {
    return await operation();
  } finally {
    release();
    if (resumeAttemptLocks.get(name) === current) {
      resumeAttemptLocks.delete(name);
    }
  }
}

/** Web Locks serialize attempt creation across tabs; the fallback covers one tab. */
async function withResumeAttemptLock<T>(
  userId: string,
  operation: () => Promise<T>,
): Promise<T> {
  const name = `kyclarity.extract-job.resume:${userId}`;
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (locks) return await locks.request(name, operation);
  return await withInProcessResumeLock(name, operation);
}

export function pollRetryDelayMs(consecutiveFailures: number): number {
  const exponent = Math.min(
    4,
    Math.max(0, Math.trunc(consecutiveFailures) - 1),
  );
  return Math.min(30_000, BROWSER_POLL_INTERVAL_MS * (2 ** exponent));
}

/** Wait for bounded backoff, but let connectivity or a visible tab wake it. */
export async function waitForObservationRetry(
  delayMs: number,
  deadlineAt: number,
  signal: AbortSignal | undefined,
  wake: ObservationWakeOptions = {},
): Promise<"timer" | "wake" | "deadline" | "aborted"> {
  if (signal?.aborted) return "aborted";
  const remaining = remainingBudgetMs(deadlineAt);
  if (remaining === 0) return "deadline";
  const boundedDelay = Math.min(Math.max(0, Math.trunc(delayMs)), remaining);
  if (boundedDelay === 0) return "timer";

  const onlineTarget = wake.onlineTarget === undefined
    ? (typeof window === "undefined" ? null : window)
    : wake.onlineTarget;
  const visibilityTarget = wake.visibilityTarget === undefined
    ? (typeof document === "undefined" ? null : document)
    : wake.visibilityTarget;
  const isVisible = wake.isVisible ??
    (() =>
      typeof document === "undefined" ||
      document.visibilityState === "visible");

  return await new Promise((resolve) => {
    let settled = false;
    const finish = (result: "timer" | "wake" | "deadline" | "aborted") => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      onlineTarget?.removeEventListener("online", onOnline);
      visibilityTarget?.removeEventListener("visibilitychange", onVisible);
      resolve(result);
    };
    const onAbort = () => finish("aborted");
    const onOnline = () => finish("wake");
    const onVisible = () => {
      if (isVisible()) finish("wake");
    };
    const timer = setTimeout(
      () => finish(boundedDelay === remaining ? "deadline" : "timer"),
      boundedDelay,
    );
    signal?.addEventListener("abort", onAbort, { once: true });
    onlineTarget?.addEventListener("online", onOnline, { once: true });
    visibilityTarget?.addEventListener("visibilitychange", onVisible);
    if (signal?.aborted) onAbort();
  });
}

function requestHeaders(
  supabaseKey: string,
  token: string,
  reference?: ExtractJobResumeReference,
): Record<string, string> {
  return {
    apikey: supabaseKey,
    Authorization: `Bearer ${token}`,
    ...(reference
      ? {
        "X-Job-ID": reference.jobId,
        "X-Client-Request-ID": reference.clientRequestId,
        "X-Upload-Intent-Digest": reference.intentDigest,
      }
      : {}),
  };
}

function expiredJobError(jobId: string): ExtractError {
  return {
    code: "job_result_expired",
    message:
      "Das Analyseergebnis ist nicht mehr verfügbar. Bitte starte die Analyse erneut.",
    requestId: jobId,
  };
}

function readExpiredJobId(value: unknown): string | null {
  if (!isRecord(value) || !isJobId(value.job_id)) return null;
  return isBackendResultExpiredEnvelope(value, value.job_id)
    ? value.job_id
    : null;
}

function finishExpiredJob(
  jobId: string,
  reference: ExtractJobResumeReference,
  storage: ResumeStorage | null,
  onPhaseChange?: (phase: AnalysisPhase) => void,
): never {
  clearMatchingExtractJobResumeReference(reference, storage);
  onPhaseChange?.("failed");
  throw expiredJobError(jobId);
}

async function resolvePendingStart(
  reference: ExtractJobResumeReference,
  onPhaseChange: ((phase: AnalysisPhase) => void) | undefined,
  accessTokenProvider: AccessTokenProvider,
  options: ExtractClientOptions,
): Promise<ExtractResult | "repost_authorized"> {
  if (options.signal?.aborted) throw observationPausedError(reference.jobId);
  const token = readAccessToken(accessTokenProvider);
  if (!token) throw unauthorizedError(reference.jobId);
  const deadlineAt = Date.now() + EXTRACT_REQUEST_TIMEOUT_MS.poll;
  const response = await fetchJobStatus(
    reference,
    accessTokenProvider,
    deadlineAt,
    options,
  );
  if (response.status === 409) {
    requireReferenceTransition(
      reference,
      markResumeStartRetryRequired(reference),
      resolveStorage(options),
    );
    throw statusUnknownError(reference.jobId);
  }
  if (response.status === 404) {
    if (Date.now() < reference.startAttemptedAt + START_AMBIGUITY_SETTLE_MS) {
      requireReferenceTransition(
        reference,
        markResumeStartRetryRequired(reference),
        resolveStorage(options),
      );
      throw statusUnknownError(reference.jobId);
    }
    const authorized = markResumeRepostAuthorized(reference);
    requireReferenceTransition(reference, authorized, resolveStorage(options));
    return "repost_authorized";
  }
  if (response.status === 401) {
    throw unauthorizedError(reference.jobId);
  }
  if (response.status === 403) {
    clearMatchingExtractJobResumeReference(
      reference,
      resolveStorage(options),
    );
    throw {
      code: "forbidden",
      message: "Zugriff auf diese Analyse ist nicht erlaubt.",
      requestId: reference.jobId,
    } as ExtractError;
  }
  if (response.ok === false) {
    throw statusUnknownError(reference.jobId);
  }
  if (response.status < 200 || response.status >= 300) {
    if (response.status === 410) {
      const expiredJobId = readExpiredJobId(response.value);
      if (expiredJobId) {
        finishExpiredJob(
          expiredJobId,
          reference,
          resolveStorage(options),
        );
      }
    }
    throw statusUnknownError(reference.jobId);
  }
  const parsed = parseJobStatus(response.value, reference.jobId);
  if (parsed.kind === "invalid") throw statusUnknownError(reference.jobId);
  const attached = attachJobToResumeReference(reference, reference.jobId);
  requireReferenceTransition(reference, attached, resolveStorage(options));
  const settled = finishParsedStatus(
    parsed,
    attached,
    resolveStorage(options),
    onPhaseChange,
  );
  return settled ?? await observeJob(
    attached,
    onPhaseChange,
    accessTokenProvider,
    options,
  );
}

type ParsedJobStatus =
  | { kind: "transient"; status: TransientJobStatus }
  | { kind: "completed"; result: ExtractResult }
  | { kind: "terminal_error"; error: ExtractError }
  | { kind: "invalid" };

function parseJobStatus(value: unknown, jobId: string): ParsedJobStatus {
  if (
    !isRecord(value) ||
    !Object.keys(value).every((key) => EDGE_JOB_RESPONSE_FIELDS.has(key)) ||
    value.id !== jobId ||
    value.protocol_version !== JOB_PROTOCOL_VERSION ||
    typeof value.created_at !== "string" ||
    typeof value.updated_at !== "string"
  ) {
    return { kind: "invalid" };
  }
  const status = value.status;
  if (status !== "completed" && value.result != null) {
    return { kind: "invalid" };
  }
  if (status === "completed") {
    const result = readCompletedResult(value.result, jobId);
    return "error" in result
      ? { kind: "terminal_error", error: result.error }
      : {
        kind: "completed",
        result: { model: result.model, requestId: jobId },
      };
  }
  if (
    status === "failed" || status === "timed_out" || status === "interrupted"
  ) {
    return {
      kind: "terminal_error",
      error: buildTerminalError(status, value, jobId),
    };
  }
  if (status === "queued" || status === "processing") {
    return { kind: "transient", status };
  }
  return { kind: "invalid" };
}

async function fetchJobStatus(
  reference: ExtractJobResumeReference,
  accessTokenProvider: AccessTokenProvider,
  deadlineAt: number,
  options: ExtractClientOptions,
): Promise<BoundedJsonResult> {
  if (options.signal?.aborted) throw observationPausedError(reference.jobId);
  const token = readAccessToken(accessTokenProvider);
  if (!token) throw unauthorizedError(reference.jobId);
  const timeoutMs = boundedTimeoutMs(
    deadlineAt,
    EXTRACT_REQUEST_TIMEOUT_MS.poll,
  );
  if (timeoutMs === 0) return { ok: false, kind: "timeout" };
  return await fetchBoundedJson(
    `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/extract-status?job_id=${
      encodeURIComponent(reference.jobId!)
    }`,
    {
      headers: requestHeaders(
        import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
        token,
      ),
    },
    {
      deadlineAt,
      timeoutMs,
      maxResponseBytes: BROWSER_MAX_STATUS_RESPONSE_BYTES,
      readHttpErrorBody: true,
      signal: options.signal,
    },
  );
}

function finishParsedStatus(
  parsed: Exclude<ParsedJobStatus, { kind: "invalid" }>,
  reference: ExtractJobResumeReference,
  storage: ResumeStorage | null,
  onPhaseChange: ((phase: AnalysisPhase) => void) | undefined,
): ExtractResult | null {
  if (parsed.kind === "transient") {
    onPhaseChange?.(parsed.status);
    return null;
  }
  clearMatchingExtractJobResumeReference(reference, storage);
  if (parsed.kind === "completed") {
    onPhaseChange?.("completed");
    return parsed.result;
  }
  onPhaseChange?.("failed");
  if (parsed.error.code === "incompatible_result") {
    console.error(
      "[extractDocuments] completed job rejected: incompatible_result",
    );
  }
  throw parsed.error;
}

function persistUnknownAndThrow(
  reference: ExtractJobResumeReference,
  storage: ResumeStorage | null,
): never {
  const mutation = replaceExtractJobResumeReference(
    reference,
    markResumeStatusUnknown(reference),
    storage,
  );
  if (mutation === "superseded") throw observationPausedError(reference.jobId);
  throw statusUnknownError(reference.jobId);
}

function persistStartRetryAndThrow(
  reference: ExtractJobResumeReference,
  storage: ResumeStorage | null,
): never {
  requireReferenceTransition(
    reference,
    markResumeStartRetryRequired(reference),
    storage,
  );
  throw statusUnknownError(reference.jobId);
}

async function observeJob(
  reference: ExtractJobResumeReference,
  onPhaseChange: ((phase: AnalysisPhase) => void) | undefined,
  accessTokenProvider: AccessTokenProvider,
  options: ExtractClientOptions,
): Promise<ExtractResult> {
  if (!reference.jobId) throw statusUnknownError(null);
  const storage = resolveStorage(options);
  // A later reload/manual retry may make one fresh bounded probe for a record
  // whose original observation window already elapsed. An observation that
  // reaches its own absolute deadline never silently opens that new window.
  const resumedAfterObservationDeadline =
    remainingBudgetMs(reference.observationDeadlineAt) === 0;
  onPhaseChange?.("queued");
  let failures = 0;
  let authFailures = 0;
  let delayMs = options.wake?.isOnline?.() === false ||
      options.wake?.isVisible?.() === false
    ? BROWSER_POLL_INTERVAL_MS
    : 0;

  while (remainingBudgetMs(reference.observationDeadlineAt) > 0) {
    if (delayMs > 0) {
      const waited = await waitForObservationRetry(
        delayMs,
        reference.observationDeadlineAt,
        options.signal,
        options.wake,
      );
      if (waited === "aborted") throw observationPausedError(reference.jobId);
      if (waited === "deadline") break;
    }

    const response = await fetchJobStatus(
      reference,
      accessTokenProvider,
      reference.observationDeadlineAt,
      options,
    );
    if (
      response.ok === true && response.status >= 200 && response.status < 300
    ) {
      failures = 0;
      authFailures = 0;
      const parsed = parseJobStatus(response.value, reference.jobId);
      if (parsed.kind !== "invalid") {
        const settled = finishParsedStatus(
          parsed,
          reference,
          storage,
          onPhaseChange,
        );
        if (settled) return settled;
        delayMs = BROWSER_POLL_INTERVAL_MS;
        continue;
      }
    } else if (
      response.ok === true && response.status === 410 &&
      isBackendResultExpiredEnvelope(response.value, reference.jobId)
    ) {
      finishExpiredJob(reference.jobId, reference, storage, onPhaseChange);
    } else if (response.status === 401) {
      authFailures += 1;
      if (authFailures >= MAX_CONSECUTIVE_AUTH_FAILURES) {
        throw unauthorizedError(reference.jobId);
      }
      console.warn(
        `[extractDocuments] polling authentication retry ${authFailures}`,
      );
    } else if (
      (response.status === 403 || response.status === 404)
    ) {
      clearMatchingExtractJobResumeReference(reference, storage);
      throw {
        code: response.status === 403 ? "forbidden" : "not_found",
        message: response.status === 403
          ? "Zugriff auf diese Analyse ist nicht erlaubt."
          : "Die Analyse wurde nicht gefunden.",
        requestId: reference.jobId,
      } as ExtractError;
    } else if (
      response.status !== undefined &&
      !isRetryablePollStatus(response.status)
    ) {
      return persistUnknownAndThrow(reference, storage);
    }

    failures += 1;
    if (failures <= 5 || (failures & (failures - 1)) === 0) {
      console.warn(`[extractDocuments] status unavailable; retry ${failures}`);
    }
    delayMs = pollRetryDelayMs(failures);
  }

  if (!resumedAfterObservationDeadline) {
    return persistUnknownAndThrow(reference, storage);
  }

  // A distinct later resume is allowed one fresh bounded status probe; this
  // is not an extension of the earlier observation invocation.
  const finalDeadlineAt = Date.now() + EXTRACT_REQUEST_TIMEOUT_MS.poll;
  const finalResponse = await fetchJobStatus(
    reference,
    accessTokenProvider,
    finalDeadlineAt,
    options,
  );
  if (
    finalResponse.ok === true && finalResponse.status >= 200 &&
    finalResponse.status < 300
  ) {
    const parsed = parseJobStatus(finalResponse.value, reference.jobId);
    if (parsed.kind !== "invalid") {
      const settled = finishParsedStatus(
        parsed,
        reference,
        storage,
        onPhaseChange,
      );
      if (settled) return settled;
    }
  } else if (
    finalResponse.ok === true && finalResponse.status === 410 &&
    isBackendResultExpiredEnvelope(finalResponse.value, reference.jobId)
  ) {
    finishExpiredJob(reference.jobId, reference, storage, onPhaseChange);
  } else if (
    finalResponse.status === 403 || finalResponse.status === 404
  ) {
    clearMatchingExtractJobResumeReference(reference, storage);
    throw {
      code: finalResponse.status === 403 ? "forbidden" : "not_found",
      message: finalResponse.status === 403
        ? "Zugriff auf diese Analyse ist nicht erlaubt."
        : "Die Analyse wurde nicht gefunden.",
      requestId: reference.jobId,
    } as ExtractError;
  }
  return persistUnknownAndThrow(reference, storage);
}

async function referenceForUpload(
  files: File[],
  accessTokenProvider: AccessTokenProvider,
  options: ExtractClientOptions,
): Promise<{ reference: ExtractJobResumeReference; created: boolean }> {
  const storage = resolveStorage(options);
  if (!storage || !isClientRequestId(options.userId)) {
    throw storageUnavailableError();
  }
  if (options.signal?.aborted) throw observationPausedError(null);
  const intentDigest = await createUploadIntentDigest(files);
  if (options.signal?.aborted) throw observationPausedError(null);
  if (!readAccessToken(accessTokenProvider)) throw unauthorizedError(null);
  return await withResumeAttemptLock(options.userId, async () => {
    if (options.signal?.aborted) throw observationPausedError(null);
    const existing = readExtractJobResumeReference(options.userId, storage);
    if (existing) {
      if (existing.intentDigest !== intentDigest) {
        throw {
          code: "active_job_conflict",
          message: "Eine andere Analyse wird für dieses Konto noch beobachtet.",
          requestId: null,
        } as ExtractError;
      }
      if (options.signal?.aborted) throw observationPausedError(existing.jobId);
      if (!readAccessToken(accessTokenProvider)) {
        throw unauthorizedError(existing.jobId);
      }
      return { reference: existing, created: false };
    }
    const reference = createExtractJobResumeReference({
      userId: options.userId,
      clientRequestId: createClientRequestId(),
      jobId: createClientRequestId(),
      intentDigest,
      observationWindowMs: BROWSER_POLL_TIMEOUT_MS +
        EXTRACT_REQUEST_TIMEOUT_MS.start,
    });
    // This verified write happens before FormData construction and before fetch.
    if (options.signal?.aborted) throw observationPausedError(null);
    if (!readAccessToken(accessTokenProvider)) throw unauthorizedError(null);
    requireCreatedReference(reference, storage);
    return { reference, created: true };
  });
}

async function recoverAmbiguousStart(
  reference: ExtractJobResumeReference,
  onPhaseChange: ((phase: AnalysisPhase) => void) | undefined,
  accessTokenProvider: AccessTokenProvider,
  options: ExtractClientOptions,
): Promise<ExtractResult> {
  try {
    const recovered = await resolvePendingStart(
      reference,
      onPhaseChange,
      accessTokenProvider,
      options,
    );
    if (recovered !== "repost_authorized") return recovered;
  } catch (error) {
    if (isExtractError(error) && error.code !== "status_unknown") throw error;
  }
  throw statusUnknownError(reference.jobId);
}

async function consumeReplayAuthorization(
  reference: ExtractJobResumeReference,
  options: ExtractClientOptions,
): Promise<{ reference: ExtractJobResumeReference; issued: boolean }> {
  return await withResumeAttemptLock(options.userId, async () => {
    const storage = resolveStorage(options);
    const current = readExtractJobResumeReference(options.userId, storage);
    if (!current || current.clientRequestId !== reference.clientRequestId ||
      current.jobId !== reference.jobId ||
      current.intentDigest !== reference.intentDigest) {
      throw observationPausedError(reference.jobId);
    }
    if (current.state !== "repost_authorized") {
      return { reference: current, issued: false };
    }
    const issued = markResumeStartIssued(current);
    requireReferenceTransition(current, issued, storage);
    return { reference: issued, issued: true };
  });
}

/**
 * Start one logical upload attempt. Its UUID and non-reversible intent digest
 * are durably written before the request and reused after ambiguous failures.
 */
export async function extractDocuments(
  files: File[],
  onPhaseChange: ((phase: AnalysisPhase) => void) | undefined,
  accessTokenProvider: AccessTokenProvider,
  options: ExtractClientOptions,
): Promise<ExtractResult> {
  onPhaseChange?.("uploading");
  if (!readAccessToken(accessTokenProvider)) {
    onPhaseChange?.("failed");
    throw unauthorizedError(null);
  }

  const selected = await referenceForUpload(
    files,
    accessTokenProvider,
    options,
  );
  let reference = selected.reference;
  let mayPost = selected.created;
  if (!selected.created &&
    (reference.state === "polling" || reference.state === "status_unknown")) {
    return await observeJob(
      reference,
      onPhaseChange,
      accessTokenProvider,
      options,
    );
  }
  if (!selected.created &&
    (reference.state === "starting" ||
      reference.state === "start_retry_required")) {
    const resolved = await resolvePendingStart(
      reference,
      onPhaseChange,
      accessTokenProvider,
      options,
    );
    if (resolved !== "repost_authorized") return resolved;
    reference = readExtractJobResumeReference(
      options.userId,
      resolveStorage(options),
    ) ?? reference;
  }
  if (!selected.created) {
    const consumed = await consumeReplayAuthorization(reference, options);
    reference = consumed.reference;
    mayPost = consumed.issued;
    if (!mayPost) {
      if (
        reference.state === "polling" || reference.state === "status_unknown"
      ) {
        return await observeJob(
          reference,
          onPhaseChange,
          accessTokenProvider,
          options,
        );
      }
      throw statusUnknownError(reference.jobId);
    }
  }
  if (!mayPost) throw statusUnknownError(reference.jobId);

  const formData = new FormData();
  files.forEach((file) =>
    formData.append("files", file, uploadWireFilename(file))
  );
  const token = readAccessToken(accessTokenProvider);
  if (!token) throw unauthorizedError(null);
  const deadlineAt = Date.now() + EXTRACT_REQUEST_TIMEOUT_MS.start;
  const startResponse = await fetchBoundedJson(
    `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/extract-start`,
    {
      method: "POST",
      headers: requestHeaders(
        import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
        token,
        reference,
      ),
      body: formData,
    },
    {
      deadlineAt,
      timeoutMs: EXTRACT_REQUEST_TIMEOUT_MS.start,
      maxResponseBytes: BROWSER_MAX_START_RESPONSE_BYTES,
      readHttpErrorBody: true,
      signal: options.signal,
    },
  );

  if (startResponse.ok === false) {
    if (
      startResponse.status === 408 || startResponse.status === 429 ||
      (startResponse.status !== undefined && startResponse.status >= 500)
    ) {
      return persistStartRetryAndThrow(reference, resolveStorage(options));
    }
    console.warn(
      `[extractDocuments] ambiguous start response: ${startResponse.kind}`,
    );
    return await recoverAmbiguousStart(
      reference,
      onPhaseChange,
      accessTokenProvider,
      options,
    );
  }

  if (startResponse.status < 200 || startResponse.status >= 300) {
    if (
      startResponse.status === 408 || startResponse.status === 429 ||
      startResponse.status >= 500
    ) {
      // The server has authoritatively returned a retryable start failure. Do
      // not attach a possibly only-partial row found by status lookup: retain
      // the pre-request state so the same files/key can replay the POST.
      return persistStartRetryAndThrow(reference, resolveStorage(options));
    }
    clearMatchingExtractJobResumeReference(reference, resolveStorage(options));
    const body = startResponse.value;
    const publicError = isRecord(body) && isRecord(body.error)
      ? body.error
      : null;
    const candidateCode = typeof publicError?.code === "string"
      ? publicError.code
      : "";
    const candidateMessage = typeof publicError?.message === "string"
      ? publicError.message
      : "";
    onPhaseChange?.("failed");
    throw {
      code: SAFE_JOB_ERROR_CODES.has(candidateCode)
        ? candidateCode
        : `http_${startResponse.status}`,
      message: SAFE_JOB_ERROR_MESSAGES.has(candidateMessage)
        ? candidateMessage
        : `Upload fehlgeschlagen (Status ${startResponse.status})`,
      requestId: null,
    } as ExtractError;
  }

  const responseKeys = isRecord(startResponse.value)
    ? Object.keys(startResponse.value).sort()
    : [];
  const jobId = isRecord(startResponse.value) ? startResponse.value.job_id : null;
  const echoedClientRequestId = isRecord(startResponse.value)
    ? startResponse.value.client_request_id
    : null;
  const protocolVersion = isRecord(startResponse.value)
    ? startResponse.value.protocol_version
    : null;
  if (
    JSON.stringify(responseKeys) !== JSON.stringify([
      "client_request_id",
      "job_id",
      "protocol_version",
    ]) || jobId !== reference.jobId ||
    echoedClientRequestId !== reference.clientRequestId ||
    protocolVersion !== JOB_PROTOCOL_VERSION
  ) {
    return await recoverAmbiguousStart(
      reference,
      onPhaseChange,
      accessTokenProvider,
      options,
    );
  }
  const attached = attachJobToResumeReference(reference, jobId);
  requireReferenceTransition(reference, attached, resolveStorage(options));
  return await observeJob(
    attached,
    onPhaseChange,
    accessTokenProvider,
    options,
  );
}

/** Resume after reload/new tab without retaining the original upload bytes. */
export async function resumeExtractDocuments(
  onPhaseChange: ((phase: AnalysisPhase) => void) | undefined,
  accessTokenProvider: AccessTokenProvider,
  options: ExtractClientOptions,
): Promise<ExtractResult | null> {
  const token = readAccessToken(accessTokenProvider);
  if (!token) throw unauthorizedError(null);
  const storage = resolveStorage(options);
  const reference = readExtractJobResumeReference(options.userId, storage);
  if (!reference) return null;
  if (reference.state === "polling" || reference.state === "status_unknown") {
    return await observeJob(
      reference,
      onPhaseChange,
      accessTokenProvider,
      options,
    );
  }
  if (reference.state === "repost_authorized") return null;
  const recovered = await resolvePendingStart(
    reference,
    onPhaseChange,
    accessTokenProvider,
    options,
  );
  return recovered === "repost_authorized" ? null : recovered;
}

export function isExtractError(err: unknown): err is ExtractError {
  if (!isRecord(err)) return false;
  return (
    typeof err.code === "string" &&
    isSafeClientCode(err.code) &&
    typeof err.message === "string" &&
    isSafeClientMessage(err.message) &&
    (err.requestId === null || isJobId(err.requestId))
  );
}
