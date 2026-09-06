import { parseBearerToken } from "../_shared/authz.ts";
import {
  delayWithinDeadline,
  type FetchLike,
} from "../_shared/bounded_fetch.ts";
import {
  EDGE_DISPATCH_ATTEMPT_TIMEOUT_MS,
  EDGE_MAX_DISPATCH_ATTEMPTS,
  EDGE_START_PERSIST_RESERVE_MS,
  EDGE_START_TOTAL_TIMEOUT_MS,
  type EdgePublicError,
  EXTRACT_MAX_FILE_BYTES,
  EXTRACT_MAX_FILE_COUNT,
  EXTRACT_MAX_MULTIPART_REQUEST_BYTES,
  EXTRACT_MAX_TOTAL_FILE_BYTES,
  isBackendUploadContentType,
  isRetryableUpstreamStatus,
  JOB_PROTOCOL_VERSION,
  resolveInternalDispatchFailure,
  retryDelayMs,
  SAFE_EDGE_ERRORS,
} from "../_shared/job_contract.ts";
import {
  CLIENT_REQUEST_ID_HEADER,
  computeUploadIntentDigest,
  JOB_ID_HEADER,
  type MultipartReadResult,
  parseClientRequestId,
  parseUploadIntentDigest,
  preflightBoundedMultipartRequest,
  readBoundedMultipartRequest,
  type StartReservation,
  UPLOAD_INTENT_DIGEST_HEADER,
  uploadWireContentType,
  uploadWireFilename,
} from "./request.ts";

export const extractStartCorsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-job-id, x-client-request-id, x-upload-intent-digest, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
  "Access-Control-Expose-Headers": "Retry-After",
};

const CONSENT_VERSION = "v1.0 April 2026";
const CONSENT_MAX_AGE_MS = 10 * 60 * 1000;
const ALLOWED_FILE_EXTENSIONS = new Set([
  ".pdf",
  ".txt",
  ".csv",
  ".json",
  ".md",
  ".docx",
  ".pptx",
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".tif",
  ".tiff",
  ".bmp",
]);
const INVALID_REQUEST_METADATA = {
  code: "invalid_input",
  message: "Invalid request metadata.",
} as const;
const IDEMPOTENCY_CONFLICT = {
  code: "idempotency_conflict",
  message: "The upload request does not match the original request.",
} as const;

export interface ExtractStartOperation {
  deadlineAt: number;
  monotonicDeadlineAt: number;
  signal: AbortSignal;
}

export interface ExtractStartAuthGateway {
  authenticate(
    bearerToken: string,
    operation: ExtractStartOperation,
  ): Promise<{ userId: string | null }>;
}

export interface ExtractStartDatabaseGateway {
  readConsentTypes(
    input: { userId: string; version: string; acceptedAfter: string },
    operation: ExtractStartOperation,
  ): Promise<{ ok: boolean; consentTypes: readonly string[] }>;
  reserveStart(
    input: {
      proposedJobId: string;
      userId: string;
      clientRequestId: string;
      intentDigest: string;
      fileCount: number;
    },
    operation: ExtractStartOperation,
  ): Promise<StartReservation | null>;
  completeUpload(
    input: {
      jobId: string;
      userId: string;
      clientRequestId: string;
      intentDigest: string;
      uploadLeaseToken: string;
    },
    operation: ExtractStartOperation,
  ): Promise<boolean>;
  markStartFailure(
    input: {
      jobId: string;
      userId: string;
      clientRequestId: string;
      intentDigest: string;
      failedAt: string;
      publicError: EdgePublicError;
    },
    operation: ExtractStartOperation,
  ): Promise<"updated" | "not_queued" | "error">;
}

export interface ExtractStartStorageGateway {
  upload(
    input: {
      path: string;
      file: File;
      contentType: string;
    },
    operation: ExtractStartOperation,
  ): Promise<boolean>;
}

export type ExtractStartDispatchAttempt =
  | { ok: true }
  | {
    ok: false;
    kind: "timeout" | "transport" | "http" | "too_large";
    status?: number;
  };

export interface ExtractStartTransport {
  dispatch(
    input: {
      jobId: string;
      url: string;
      anonKey: string;
      internalSecret: string;
      timeoutMs: number;
    },
    operation: ExtractStartOperation,
  ): Promise<ExtractStartDispatchAttempt>;
}

export interface ExtractStartCleanupGateway {
  run(
    preferredJobId: string,
    workOperation: ExtractStartOperation,
    persistenceOperation: ExtractStartOperation,
  ): Promise<void>;
}

export interface ExtractStartClock {
  now(): number;
  monotonicNow(): number;
  setTimeout(callback: () => void, milliseconds: number): unknown;
  clearTimeout(handle: unknown): void;
}

interface ExtractStartLimits {
  totalTimeoutMs: number;
  persistenceReserveMs: number;
}

export interface ExtractStartHandlerDependencies {
  auth: ExtractStartAuthGateway;
  database: ExtractStartDatabaseGateway;
  storage: ExtractStartStorageGateway;
  transport: ExtractStartTransport;
  cleanup: ExtractStartCleanupGateway;
  dispatchConfig: {
    url: string;
    anonKey: string;
    internalSecret: string;
    /** Includes non-dispatch production prerequisites such as service role. */
    ready?: boolean;
  };
  clock?: ExtractStartClock;
  sleep?: (
    milliseconds: number,
    deadlineAt: number,
    signal: AbortSignal,
  ) => Promise<boolean>;
  waitUntil?: (promise: Promise<unknown>) => void;
  readMultipart?: (
    request: Request,
    signal: AbortSignal,
    maxBytes: number,
    deadlineAt: number,
  ) => Promise<MultipartReadResult>;
  digestUpload?: (
    files: readonly File[],
    signal: AbortSignal,
    deadlineAt: number,
  ) => Promise<string | null>;
  /** Test-only reductions are capped by the production handler budget. */
  limits?: Partial<ExtractStartLimits>;
  /** Retained for adapters that construct bounded SDK fetches. */
  fetcher?: FetchLike;
}

const defaultClock: ExtractStartClock = {
  now: () => Date.now(),
  monotonicNow: () => performance.now(),
  setTimeout: (callback, milliseconds) => setTimeout(callback, milliseconds),
  clearTimeout: (handle) => clearTimeout(handle as number),
};

function positiveInteger(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

function resolveLimits(
  overrides: Partial<ExtractStartLimits> | undefined,
): ExtractStartLimits {
  const totalTimeoutMs = Math.min(
    EDGE_START_TOTAL_TIMEOUT_MS,
    positiveInteger(
      overrides?.totalTimeoutMs ?? EDGE_START_TOTAL_TIMEOUT_MS,
      EDGE_START_TOTAL_TIMEOUT_MS,
    ),
  );
  const requestedReserve = positiveInteger(
    overrides?.persistenceReserveMs ?? EDGE_START_PERSIST_RESERVE_MS,
    EDGE_START_PERSIST_RESERVE_MS,
  );
  return {
    totalTimeoutMs,
    persistenceReserveMs: Math.min(totalTimeoutMs - 1, requestedReserve),
  };
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...extractStartCorsHeaders,
      "Content-Type": "application/json",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function acceptedJob(jobId: string, clientRequestId: string): Response {
  return json({
    job_id: jobId,
    client_request_id: clientRequestId,
    protocol_version: JOB_PROTOCOL_VERSION,
  }, 202);
}

function acceptedBeforeDeadline(
  clock: ExtractStartClock,
  operation: ExtractStartOperation,
  jobId: string,
  clientRequestId: string,
): Response {
  if (isExpired(clock, operation)) {
    return json({
      error: SAFE_EDGE_ERRORS.processing_error,
      job_id: jobId,
      client_request_id: clientRequestId,
    }, 503);
  }
  return acceptedJob(jobId, clientRequestId);
}

function capacityExceeded(retryAfterSeconds: 60): Response {
  return new Response(
    JSON.stringify({
      error: {
        code: "rate_limited",
        message: "The analysis service is at capacity. Please try again later.",
      },
    }),
    {
      status: 429,
      headers: {
        ...extractStartCorsHeaders,
        "Content-Type": "application/json",
        "X-Content-Type-Options": "nosniff",
        // Parser accepts the one migration-owned integer, never raw DB text.
        "Retry-After": String(retryAfterSeconds),
      },
    },
  );
}

function multipartFailure(kind: string): Response {
  if (kind === "payload_too_large") {
    return json({ error: SAFE_EDGE_ERRORS.payload_too_large }, 413);
  }
  if (kind === "timeout") {
    return json({ error: SAFE_EDGE_ERRORS.processing_error }, 408);
  }
  return json({
    error: { code: "invalid_input", message: "Invalid multipart upload." },
  }, 400);
}

function isExpired(
  clock: ExtractStartClock,
  operation: ExtractStartOperation,
): boolean {
  return operation.signal.aborted || clock.now() >= operation.deadlineAt ||
    clock.monotonicNow() >= operation.monotonicDeadlineAt;
}

function isConfigured(
  value: ExtractStartHandlerDependencies["dispatchConfig"],
): boolean {
  return value.ready !== false && value.url.trim().length > 0 &&
    value.anonKey.trim().length > 0 &&
    value.internalSecret.trim().length > 0;
}

async function dispatchProcessing(
  dependencies: ExtractStartHandlerDependencies,
  clock: ExtractStartClock,
  jobId: string,
  operation: ExtractStartOperation,
): Promise<"accepted" | "ambiguous" | "rejected"> {
  let sawAmbiguousAttempt = false;
  const sleep = dependencies.sleep ?? delayWithinDeadline;
  for (let attempt = 1; attempt <= EDGE_MAX_DISPATCH_ATTEMPTS; attempt++) {
    if (isExpired(clock, operation)) {
      return "ambiguous";
    }
    const dispatched = await dependencies.transport.dispatch({
      jobId,
      url: dependencies.dispatchConfig.url,
      anonKey: dependencies.dispatchConfig.anonKey,
      internalSecret: dependencies.dispatchConfig.internalSecret,
      timeoutMs: EDGE_DISPATCH_ATTEMPT_TIMEOUT_MS,
    }, operation);
    if (isExpired(clock, operation)) {
      return "ambiguous";
    }
    if (dispatched.ok) return "accepted";

    const status = dispatched.kind === "http" ? dispatched.status : undefined;
    const retryable = dispatched.kind === "timeout" ||
      dispatched.kind === "transport" ||
      (status !== undefined && isRetryableUpstreamStatus(status));
    if (!retryable) {
      console.error(
        `Processing dispatch rejected${status ? `, status=${status}` : ""}`,
      );
      return resolveInternalDispatchFailure(
        sawAmbiguousAttempt,
        dispatched.kind,
        status,
      );
    }
    sawAmbiguousAttempt = true;
    if (attempt === EDGE_MAX_DISPATCH_ATTEMPTS) {
      console.warn("Processing dispatch outcome ambiguous");
      return "ambiguous";
    }

    console.warn(
      `Processing dispatch retry ${attempt}${
        status ? `, status=${status}` : ""
      }`,
    );
    if (
      !await sleep(
        retryDelayMs(attempt),
        operation.deadlineAt,
        operation.signal,
      )
    ) return "ambiguous";
  }
  return "ambiguous";
}

/**
 * Build the complete upload-start request handler without starting a listener.
 * Every side effect is behind an injected gateway so deadline/crash behaviour
 * can be exercised with a fake clock and no network, database or Storage.
 */
export function createExtractStartHandler(
  dependencies: ExtractStartHandlerDependencies,
): (request: Request) => Promise<Response> {
  const clock = dependencies.clock ?? defaultClock;
  const readMultipart = dependencies.readMultipart ??
    readBoundedMultipartRequest;
  const digestUpload = dependencies.digestUpload ?? computeUploadIntentDigest;
  const waitUntil = dependencies.waitUntil ?? (() => undefined);
  const limits = resolveLimits(dependencies.limits);

  return async (req: Request): Promise<Response> => {
    // This is deliberately the first executable handler statement: method
    // routing, authentication, parsing, DB, Storage and response construction
    // all consume the same absolute budget.
    const handlerStartedAt = clock.now();
    const handlerStartedMonotonicAt = clock.monotonicNow();
    const deadlineAt = handlerStartedAt + limits.totalTimeoutMs;
    const workDeadlineAt = deadlineAt - limits.persistenceReserveMs;
    const monotonicDeadlineAt = handlerStartedMonotonicAt +
      limits.totalTimeoutMs;
    const workMonotonicDeadlineAt = monotonicDeadlineAt -
      limits.persistenceReserveMs;
    let reservedJobId: string | null = null;
    let clientRequestId: string | null = null;
    let computedIntentDigest: string | null = null;
    let uploadFinalized = false;
    const totalController = new AbortController();
    const workController = new AbortController();
    const abortWork = () => workController.abort();
    const abortFromRequest = () => totalController.abort();
    req.signal.addEventListener("abort", abortFromRequest, { once: true });
    totalController.signal.addEventListener("abort", abortWork, { once: true });
    if (req.signal.aborted) totalController.abort();
    const totalTimeout = clock.setTimeout(
      () => totalController.abort(),
      limits.totalTimeoutMs,
    );
    const workTimeout = clock.setTimeout(
      () => workController.abort(),
      limits.totalTimeoutMs - limits.persistenceReserveMs,
    );
    const workOperation = {
      deadlineAt: workDeadlineAt,
      monotonicDeadlineAt: workMonotonicDeadlineAt,
      signal: workController.signal,
    };
    const persistenceOperation = {
      deadlineAt,
      monotonicDeadlineAt,
      signal: totalController.signal,
    };

    try {
      if (req.method === "OPTIONS") {
        return new Response(null, { headers: extractStartCorsHeaders });
      }
      if (req.method !== "POST") {
        return json({
          error: { code: "method_not_allowed", message: "Method not allowed." },
        }, 405);
      }
      if (isExpired(clock, workOperation)) {
        return json({ error: SAFE_EDGE_ERRORS.processing_error }, 408);
      }

      const multipartPreflight = preflightBoundedMultipartRequest(req);
      if (multipartPreflight) return multipartFailure(multipartPreflight);
      if (!isConfigured(dependencies.dispatchConfig)) {
        return json({ error: SAFE_EDGE_ERRORS.processing_error }, 500);
      }

      clientRequestId = parseClientRequestId(
        req.headers.get(CLIENT_REQUEST_ID_HEADER),
      );
      const proposedJobId = parseClientRequestId(
        req.headers.get(JOB_ID_HEADER),
      );
      const suppliedIntentDigest = parseUploadIntentDigest(
        req.headers.get(UPLOAD_INTENT_DIGEST_HEADER),
      );
      if (!clientRequestId || !proposedJobId || !suppliedIntentDigest) {
        return json({ error: INVALID_REQUEST_METADATA }, 400);
      }

      const token = parseBearerToken(req.headers.get("Authorization"));
      if (!token) {
        return json({
          error: { code: "unauthorized", message: "Authentication failed." },
        }, 401);
      }
      const authenticated = await dependencies.auth.authenticate(
        token,
        workOperation,
      );
      if (isExpired(clock, workOperation)) {
        return json({ error: SAFE_EDGE_ERRORS.processing_error }, 408);
      }
      if (!authenticated.userId) {
        return json({
          error: { code: "unauthorized", message: "Authentication failed." },
        }, 401);
      }
      const userId = authenticated.userId;

      const consents = await dependencies.database.readConsentTypes({
        userId,
        version: CONSENT_VERSION,
        acceptedAfter: new Date(clock.now() - CONSENT_MAX_AGE_MS).toISOString(),
      }, workOperation);
      if (isExpired(clock, workOperation)) {
        return json({ error: SAFE_EDGE_ERRORS.processing_error }, 408);
      }
      if (!consents.ok) {
        console.error("Consent lookup failed");
        return json({
          error: {
            code: "consent_check_failed",
            message: "Could not verify consent.",
          },
        }, 500);
      }
      const consentTypes = new Set(consents.consentTypes);
      if (
        !consentTypes.has("upload_data_responsibility") ||
        !consentTypes.has("upload_ai_acknowledgement")
      ) {
        return json({
          error: {
            code: "consent_required",
            message:
              "Required consents are missing or expired. Please re-confirm before uploading.",
          },
        }, 403);
      }

      const multipart = await readMultipart(
        req,
        workController.signal,
        EXTRACT_MAX_MULTIPART_REQUEST_BYTES,
        workDeadlineAt,
      );
      if (isExpired(clock, workOperation)) {
        return json({ error: SAFE_EDGE_ERRORS.processing_error }, 408);
      }
      if (!multipart.ok) return multipartFailure(multipart.kind);

      const allEntries = Array.from(multipart.formData.entries());
      if (
        allEntries.some(([field, entry]) =>
          field !== "files" || !(entry instanceof File)
        )
      ) {
        return json({
          error: {
            code: "invalid_input",
            message: "Invalid multipart upload.",
          },
        }, 400);
      }
      const entries = multipart.formData.getAll("files");
      if (entries.length === 0) {
        return json({
          error: { code: "no_files", message: "No files provided." },
        }, 400);
      }
      if (entries.length > EXTRACT_MAX_FILE_COUNT) {
        return json({
          error: {
            code: "too_many_files",
            message: `Maximum ${EXTRACT_MAX_FILE_COUNT} files allowed.`,
          },
        }, 400);
      }
      if (entries.some((entry) => !(entry instanceof File))) {
        return json({
          error: {
            code: "invalid_input",
            message: "Invalid multipart upload.",
          },
        }, 400);
      }
      const files = entries as File[];

      for (const file of files) {
        const wireFilename = uploadWireFilename(file);
        const extensionIndex = wireFilename.lastIndexOf(".");
        const extension = extensionIndex >= 0
          ? wireFilename.slice(extensionIndex).toLowerCase()
          : "";
        if (!ALLOWED_FILE_EXTENSIONS.has(extension)) {
          return json({
            error: {
              code: "invalid_file_type",
              message: "An uploaded file type is not allowed.",
            },
          }, 400);
        }
        if (file.size > EXTRACT_MAX_FILE_BYTES) {
          return json({
            error: {
              code: "file_too_large",
              message: "A file exceeds the 10 MB limit.",
            },
          }, 400);
        }
        if (!isBackendUploadContentType(uploadWireContentType(file))) {
          return json({
            error: {
              code: "invalid_file_type",
              message: "An uploaded file type is not allowed.",
            },
          }, 400);
        }
      }
      if (isExpired(clock, workOperation)) {
        return json({ error: SAFE_EDGE_ERRORS.processing_error }, 408);
      }
      const totalFileBytes = files.reduce(
        (total, file) => total + file.size,
        0,
      );
      if (totalFileBytes > EXTRACT_MAX_TOTAL_FILE_BYTES) {
        return json({ error: SAFE_EDGE_ERRORS.payload_too_large }, 400);
      }

      computedIntentDigest = await digestUpload(
        files,
        workController.signal,
        workDeadlineAt,
      );
      if (
        !computedIntentDigest ||
        isExpired(clock, workOperation)
      ) {
        return json({ error: SAFE_EDGE_ERRORS.processing_error }, 408);
      }
      if (computedIntentDigest !== suppliedIntentDigest) {
        return json({ error: IDEMPOTENCY_CONFLICT }, 409);
      }

      // The browser persists this canonical UUID before sending any bytes. The
      // atomic reservation either binds this exact identity or returns the
      // existing identity already bound to the same client request and intent.
      const reservation = await dependencies.database.reserveStart({
        proposedJobId,
        userId,
        clientRequestId,
        intentDigest: computedIntentDigest,
        fileCount: files.length,
      }, workOperation);
      if (isExpired(clock, workOperation)) {
        return json({ error: SAFE_EDGE_ERRORS.processing_error }, 408);
      }
      if (!reservation) {
        console.error("Extract job reservation failed");
        return json({
          error: {
            code: "start_failed",
            message: "The analysis could not be started.",
          },
        }, 500);
      }
      if (!reservation.admitted) {
        return capacityExceeded(reservation.retryAfterSeconds);
      }
      if (
        parseClientRequestId(reservation.jobId) === null ||
        (reservation.created && reservation.jobId !== proposedJobId)
      ) {
        console.error("Extract job reservation returned an invalid job ID");
        return json({ error: SAFE_EDGE_ERRORS.processing_error }, 500);
      }
      reservedJobId = reservation.jobId;
      if (!reservation.intentMatches) {
        return json({ error: IDEMPOTENCY_CONFLICT }, 409);
      }
      if (reservation.uploadCompleted) {
        return acceptedBeforeDeadline(
          clock,
          persistenceOperation,
          reservation.jobId,
          clientRequestId,
        );
      }
      if (!reservation.uploadLeaseToken) {
        return json({
          error: SAFE_EDGE_ERRORS.processing_error,
          job_id: reservation.jobId,
          client_request_id: clientRequestId,
        }, 503);
      }
      const uploadLeaseToken = reservation.uploadLeaseToken;

      for (let index = 0; index < files.length; index++) {
        if (isExpired(clock, workOperation)) {
          return json({
            error: SAFE_EDGE_ERRORS.upload_failed,
            job_id: reservation.jobId,
            client_request_id: clientRequestId,
          }, 503);
        }
        const file = files[index];
        const uploaded = await dependencies.storage.upload({
          path: `${reservation.jobId}/${index}_${uploadWireFilename(file)}`,
          file,
          contentType: uploadWireContentType(file),
        }, workOperation);
        if (
          !uploaded || isExpired(clock, workOperation)
        ) {
          console.error(
            `File upload failed at index=${index}`,
          );
          // Abort/timeout is not a rollback acknowledgement from Storage. Keep
          // the lease until its database expiry so a replacement cannot overlap
          // a late commit from this already-issued request.
          return json({
            error: SAFE_EDGE_ERRORS.upload_failed,
            job_id: reservation.jobId,
            client_request_id: clientRequestId,
          }, 503);
        }
      }

      if (isExpired(clock, persistenceOperation)) {
        return json({
          error: SAFE_EDGE_ERRORS.processing_error,
          job_id: reservation.jobId,
          client_request_id: clientRequestId,
        }, 503);
      }
      const ownsInitialDispatch = await dependencies.database.completeUpload({
        jobId: reservation.jobId,
        userId,
        clientRequestId,
        intentDigest: computedIntentDigest,
        uploadLeaseToken,
      }, persistenceOperation);
      if (
        !ownsInitialDispatch ||
        isExpired(clock, persistenceOperation)
      ) {
        console.warn("Upload finalization ambiguous");
        return json({
          error: SAFE_EDGE_ERRORS.processing_error,
          job_id: reservation.jobId,
          client_request_id: clientRequestId,
        }, 503);
      }
      uploadFinalized = true;

      console.log(`Upload finalized for ${files.length} file(s)`);
      if (isExpired(clock, workOperation)) {
        // Finalization committed inside its reserve. Scheduler recovery owns
        // dispatch once external work no longer fits the absolute work window.
        return acceptedBeforeDeadline(
          clock,
          persistenceOperation,
          reservation.jobId,
          clientRequestId,
        );
      }
      const dispatchOutcome = await dispatchProcessing(
        dependencies,
        clock,
        reservation.jobId,
        workOperation,
      );
      if (dispatchOutcome === "rejected") {
        if (isExpired(clock, persistenceOperation)) {
          return acceptedBeforeDeadline(
            clock,
            persistenceOperation,
            reservation.jobId,
            clientRequestId,
          );
        }
        const transition = await dependencies.database.markStartFailure({
          jobId: reservation.jobId,
          userId,
          clientRequestId,
          intentDigest: computedIntentDigest,
          failedAt: new Date(clock.now()).toISOString(),
          publicError: SAFE_EDGE_ERRORS.processing_error,
        }, persistenceOperation);
        if (isExpired(clock, persistenceOperation)) {
          return acceptedBeforeDeadline(
            clock,
            persistenceOperation,
            reservation.jobId,
            clientRequestId,
          );
        }
        if (transition === "updated") {
          if (isExpired(clock, workOperation)) {
            // The terminal CAS is durable. Scheduled cleanup will remove the
            // upload; the persistence reserve is never spent on Storage I/O.
            return json({ error: SAFE_EDGE_ERRORS.processing_error }, 502);
          }
          const cleanupPromise = dependencies.cleanup.run(
            reservation.jobId,
            workOperation,
            persistenceOperation,
          );
          waitUntil(cleanupPromise);
          await cleanupPromise;
          return json({ error: SAFE_EDGE_ERRORS.processing_error }, 502);
        }
        console.warn(
          "Dispatch outcome resolved by current job state",
        );
        return acceptedBeforeDeadline(
          clock,
          persistenceOperation,
          reservation.jobId,
          clientRequestId,
        );
      }

      if (dispatchOutcome === "ambiguous") {
        console.warn(
          "Processing dispatch outcome ambiguous",
        );
        return acceptedBeforeDeadline(
          clock,
          persistenceOperation,
          reservation.jobId,
          clientRequestId,
        );
      }

      console.log("Processing accepted");
      return acceptedBeforeDeadline(
        clock,
        persistenceOperation,
        reservation.jobId,
        clientRequestId,
      );
    } catch {
      console.error("extract-start failed");
      if (reservedJobId && clientRequestId && uploadFinalized) {
        return acceptedBeforeDeadline(
          clock,
          persistenceOperation,
          reservedJobId,
          clientRequestId,
        );
      }
      if (reservedJobId && clientRequestId) {
        return json({
          error: SAFE_EDGE_ERRORS.processing_error,
          job_id: reservedJobId,
          client_request_id: clientRequestId,
        }, 503);
      }
      return json({
        error: {
          code: "start_failed",
          message: "The analysis could not be started.",
        },
      }, 500);
    } finally {
      clock.clearTimeout(workTimeout);
      clock.clearTimeout(totalTimeout);
      totalController.abort();
      totalController.signal.removeEventListener("abort", abortWork);
      req.signal.removeEventListener("abort", abortFromRequest);
    }
  };
}
