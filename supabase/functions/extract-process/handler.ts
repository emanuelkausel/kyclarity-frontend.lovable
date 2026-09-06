/** Executable request handler for one bounded extraction dispatch. */

import type { FetchLike } from "../_shared/bounded_fetch.ts";
import {
  type BackendResultExpiredEnvelope,
  type BackendTransportConfig,
  createDeterministicBackendJob,
  readDeterministicBackendJob,
} from "../_shared/backend_job_transport.ts";
import {
  type BackendJobEnvelope,
  EDGE_INTERNAL_REQUEST_TIMEOUT_MS,
  EDGE_MAX_INTERNAL_REQUEST_BYTES,
  EDGE_PROCESS_FAILURE_PERSIST_RESERVE_MS,
  EDGE_PROCESS_TOTAL_TIMEOUT_MS,
  type EdgePublicError,
  isLocalJobId,
  SAFE_EDGE_ERRORS,
} from "../_shared/job_contract.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-internal-secret, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

export interface ProcessClock {
  now(): number;
  monotonicNow(): number;
}

export interface ProcessDispatchClaim {
  jobId: string;
  fileCount: number;
  dispatchCycle: number;
  updatedAt: string;
  userId: string;
  intentDigest: string;
}

export interface ProcessOperationContext {
  deadlineAt: number;
  workDeadlineAt: number;
  signal: AbortSignal;
  startedAt: number;
  startedMonotonicAt: number;
}

export interface ProcessDatabasePort {
  claim(
    jobId: string,
    context: ProcessOperationContext,
  ): Promise<ProcessDispatchClaim | null>;
  arm(
    claim: ProcessDispatchClaim,
    context: ProcessOperationContext,
  ): Promise<ProcessDispatchClaim | null>;
  persistAccepted(
    claim: ProcessDispatchClaim,
    envelope: BackendJobEnvelope,
    context: ProcessOperationContext,
  ): Promise<boolean>;
  persistFailure(
    claim: ProcessDispatchClaim,
    error: EdgePublicError,
    context: ProcessOperationContext,
  ): Promise<boolean>;
  persistExpired(
    claim: ProcessDispatchClaim,
    tombstone: BackendResultExpiredEnvelope,
    context: ProcessOperationContext,
  ): Promise<boolean>;
  releaseRateLimit(
    claim: ProcessDispatchClaim,
    context: ProcessOperationContext,
  ): Promise<boolean>;
}

export interface ProcessStoragePort {
  prepareMultipart(
    claim: ProcessDispatchClaim,
    context: ProcessOperationContext,
  ): Promise<FormData>;
}

export type ProcessDispatchOutcome =
  | "persisted"
  | "retryable"
  | "ambiguous"
  | "ignored"
  | "failed"
  | "result_expired";

export interface ProcessHandlerDependencies {
  clock: ProcessClock;
  setTimer(callback: () => void, milliseconds: number): unknown;
  clearTimer(timer: unknown): void;
  verifyInternalSecret(presented: string | null): boolean;
  readRequestBody(
    request: Request,
    maximumBytes: number,
    deadlineAt: number,
    signal: AbortSignal,
  ): Promise<Uint8Array | null>;
  database: ProcessDatabasePort;
  storage: ProcessStoragePort;
  backendConfig(): BackendTransportConfig | null;
  backendFetch: FetchLike;
  /** Test/fault-injection seam at the exact arm-commit -> POST boundary. */
  beforeBackendPost?(
    claim: ProcessDispatchClaim,
    context: ProcessOperationContext,
  ): Promise<void>;
  sleep(milliseconds: number, signal: AbortSignal): Promise<boolean>;
  waitUntil(promise: Promise<unknown>): void;
  handleMaintenance?(
    action: "cleanup" | "reconcile",
    request: Request,
    context: ProcessOperationContext,
  ): Promise<Response>;
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function cancelRequestBody(request: Request): void {
  try {
    void request.body?.cancel().catch(() => undefined);
  } catch {
    // Cancellation is best effort and never exposes body contents.
  }
}

function declaredRequestLength(request: Request): number | null | "invalid" {
  const value = request.headers.get("content-length");
  if (value === null) return null;
  if (!/^(0|[1-9][0-9]*)$/.test(value)) return "invalid";
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : "invalid";
}

/** Reject an invalid/oversized declaration before auth or body consumption. */
export function preflightInternalRequestBody(
  request: Request,
  maximumBytes = EDGE_MAX_INTERNAL_REQUEST_BYTES,
): number | null | "invalid" {
  const declared = declaredRequestLength(request);
  if (
    declared === "invalid" || declared !== null && declared > maximumBytes
  ) {
    cancelRequestBody(request);
    return "invalid";
  }
  return declared;
}

function withinWorkBudget(
  dependencies: ProcessHandlerDependencies,
  context: ProcessOperationContext,
): boolean {
  return !context.signal.aborted &&
    dependencies.clock.now() < context.workDeadlineAt &&
    dependencies.clock.monotonicNow() - context.startedMonotonicAt <
      EDGE_PROCESS_TOTAL_TIMEOUT_MS - EDGE_PROCESS_FAILURE_PERSIST_RESERVE_MS;
}

function withinTotalBudget(
  dependencies: ProcessHandlerDependencies,
  context: ProcessOperationContext,
): boolean {
  return !context.signal.aborted &&
    dependencies.clock.now() < context.deadlineAt &&
    dependencies.clock.monotonicNow() - context.startedMonotonicAt <
      EDGE_PROCESS_TOTAL_TIMEOUT_MS;
}

async function persistSafeFailure(
  dependencies: ProcessHandlerDependencies,
  claim: ProcessDispatchClaim,
  error: EdgePublicError,
  context: ProcessOperationContext,
): Promise<ProcessDispatchOutcome> {
  if (!withinTotalBudget(dependencies, context)) return "ambiguous";
  try {
    const persisted = await dependencies.database.persistFailure(
      claim,
      error,
      context,
    );
    return persisted && withinTotalBudget(dependencies, context)
      ? "failed"
      : "ambiguous";
  } catch {
    return "ambiguous";
  }
}

/**
 * One invocation performs at most one recovery GET and one create POST.  An
 * armed replay first observes the stable UUID; it posts again only after an
 * authoritative 404, so a lost 202 and a pre-POST crash take disjoint paths.
 */
export async function executeProcessDispatch(
  jobId: string,
  dependencies: ProcessHandlerDependencies,
  context: ProcessOperationContext,
): Promise<ProcessDispatchOutcome> {
  let claim: ProcessDispatchClaim | null = null;
  try {
    if (!withinWorkBudget(dependencies, context)) return "ignored";
    claim = await dependencies.database.claim(jobId, context);
    if (!claim || !withinWorkBudget(dependencies, context)) return "ignored";
    if (
      claim.jobId !== jobId || !isLocalJobId(claim.jobId) ||
      !/^[0-9a-f]{64}$/.test(claim.intentDigest)
    ) {
      return await persistSafeFailure(
        dependencies,
        claim,
        SAFE_EDGE_ERRORS.processing_error,
        context,
      );
    }
    const config = dependencies.backendConfig();
    if (!config) {
      // Once an attempt has been armed, a previous POST may already have been
      // accepted. Missing local configuration cannot prove otherwise and must
      // leave that deterministic UUID recoverable.
      if (claim.dispatchCycle > 0) return "ambiguous";
      return await persistSafeFailure(
        dependencies,
        claim,
        SAFE_EDGE_ERRORS.processing_error,
        context,
      );
    }

    if (claim.dispatchCycle > 0) {
      if (!withinWorkBudget(dependencies, context)) return "ambiguous";
      const observed = await readDeterministicBackendJob({
        config,
        jobId,
        deadlineAt: context.workDeadlineAt,
        signal: context.signal,
        fetcher: dependencies.backendFetch,
      });
      if (!withinTotalBudget(dependencies, context)) return "ambiguous";
      if (observed.kind === "envelope") {
        const persisted = await dependencies.database.persistAccepted(
          claim,
          observed.envelope,
          context,
        );
        return persisted && withinTotalBudget(dependencies, context)
          ? "persisted"
          : "ambiguous";
      }
      if (observed.kind === "result_expired") {
        // The backend tombstone is authoritative, but its original terminal
        // status must not be rewritten as a fabricated local failure.
        const persisted = await dependencies.database.persistExpired(
          claim,
          observed.tombstone,
          context,
        );
        return persisted && withinTotalBudget(dependencies, context)
          ? "result_expired"
          : "ambiguous";
      }
      // A transport/timeout/malformed response cannot prove absence.  Only a
      // validated 404 permits another POST for this already-armed UUID.
      if (observed.kind !== "never_created") return "ambiguous";
    }

    if (!withinWorkBudget(dependencies, context)) return "ambiguous";
    const body = await dependencies.storage.prepareMultipart(claim, context);
    if (!withinWorkBudget(dependencies, context)) return "ambiguous";
    const armed = await dependencies.database.arm(claim, context);
    if (!armed) return "ignored";
    claim = armed;
    if (!withinWorkBudget(dependencies, context)) return "ambiguous";
    await dependencies.beforeBackendPost?.(armed, context);
    if (!withinWorkBudget(dependencies, context)) return "ambiguous";

    const created = await createDeterministicBackendJob({
      config,
      jobId,
      intentDigest: armed.intentDigest,
      body,
      deadlineAt: context.workDeadlineAt,
      signal: context.signal,
      fetcher: dependencies.backendFetch,
    });
    if (!withinTotalBudget(dependencies, context)) return "ambiguous";
    if (created.kind === "envelope") {
      const persisted = await dependencies.database.persistAccepted(
        armed,
        created.envelope,
        context,
      );
      return persisted && withinTotalBudget(dependencies, context)
        ? "persisted"
        : "ambiguous";
    }
    if (created.kind === "result_expired") {
      const persisted = await dependencies.database.persistExpired(
        armed,
        created.tombstone,
        context,
      );
      return persisted && withinTotalBudget(dependencies, context)
        ? "result_expired"
        : "ambiguous";
    }
    if (created.kind === "idempotency_conflict") {
      return await persistSafeFailure(
        dependencies,
        armed,
        {
          code: "idempotency_conflict",
          message:
            "The job identity is already bound to a different upload intent.",
        },
        context,
      );
    }
    if (created.kind === "rate_limited") {
      try {
        const released = await dependencies.database.releaseRateLimit(
          armed,
          context,
        );
        return released && withinTotalBudget(dependencies, context)
          ? "retryable"
          : "ambiguous";
      } catch {
        return "ambiguous";
      }
    }
    if (created.kind === "rejected") {
      return await persistSafeFailure(
        dependencies,
        armed,
        SAFE_EDGE_ERRORS.processing_error,
        context,
      );
    }
    return "ambiguous";
  } catch {
    // Errors are deliberately collapsed: after arm, any exception may hide an
    // accepted backend request and must remain recoverable under the same ID.
    if (claim?.dispatchCycle === 0) {
      return await persistSafeFailure(
        dependencies,
        claim,
        SAFE_EDGE_ERRORS.processing_error,
        context,
      );
    }
    return "ambiguous";
  }
}

/** Create the production request shape with every external boundary injected. */
export function createExtractProcessHandler(
  dependencies: ProcessHandlerDependencies,
): (request: Request) => Promise<Response> {
  return async (request: Request): Promise<Response> => {
    // First executable statement: both clocks start the single absolute
    // request/dispatch budget before method, auth or body processing.
    const startedAt = dependencies.clock.now();
    const startedMonotonicAt = dependencies.clock.monotonicNow();
    const deadlineAt = startedAt + EDGE_PROCESS_TOTAL_TIMEOUT_MS;
    const workDeadlineAt = deadlineAt - EDGE_PROCESS_FAILURE_PERSIST_RESERVE_MS;
    const controller = new AbortController();
    const abortFromRequest = () => controller.abort();
    request.signal.addEventListener("abort", abortFromRequest, { once: true });
    const timer = dependencies.setTimer(
      () => controller.abort(),
      EDGE_PROCESS_TOTAL_TIMEOUT_MS,
    );
    const context: ProcessOperationContext = {
      deadlineAt,
      workDeadlineAt,
      signal: controller.signal,
      startedAt,
      startedMonotonicAt,
    };
    let cleanupOwnedByBackground = false;
    const cleanup = () => {
      dependencies.clearTimer(timer);
      request.signal.removeEventListener("abort", abortFromRequest);
    };
    try {
      if (request.method === "OPTIONS") {
        return new Response(null, { headers: corsHeaders });
      }
      if (request.method !== "POST") {
        return json({
          error: { code: "method_not_allowed", message: "Method not allowed." },
        }, 405);
      }
      const declaredLength = preflightInternalRequestBody(request);
      if (declaredLength === "invalid") {
        return json({
          error: { code: "invalid_input", message: "Invalid request body." },
        }, 400);
      }
      if (
        !dependencies.verifyInternalSecret(
          request.headers.get("X-Internal-Secret"),
        )
      ) {
        return json(
          { error: { code: "unauthorized", message: "Unauthorized." } },
          401,
        );
      }

      const bodyDeadlineAt = Math.min(
        workDeadlineAt,
        startedAt + EDGE_INTERNAL_REQUEST_TIMEOUT_MS,
      );
      const bytes = await dependencies.readRequestBody(
        request,
        EDGE_MAX_INTERNAL_REQUEST_BYTES,
        bodyDeadlineAt,
        controller.signal,
      );
      if (
        bytes === null ||
        (declaredLength !== null && declaredLength !== bytes.byteLength) ||
        !withinWorkBudget(dependencies, context) ||
        dependencies.clock.now() >= bodyDeadlineAt
      ) {
        return json({
          error: { code: "invalid_input", message: "Invalid request body." },
        }, 400);
      }
      let body: unknown;
      try {
        body = JSON.parse(
          new TextDecoder("utf-8", { fatal: true }).decode(bytes),
        );
      } catch {
        return json({
          error: { code: "invalid_input", message: "Invalid request body." },
        }, 400);
      }
      const record = body && typeof body === "object" && !Array.isArray(body)
        ? body as Record<string, unknown>
        : null;
      if (!record) {
        return json({
          error: { code: "invalid_input", message: "Invalid request body." },
        }, 400);
      }
      if (record.action === "cleanup" || record.action === "reconcile") {
        if (
          Object.keys(record).length !== 1 || !dependencies.handleMaintenance
        ) {
          return json({
            error: { code: "invalid_input", message: "Invalid request body." },
          }, 400);
        }
        const response = await dependencies.handleMaintenance(
          record.action,
          request,
          context,
        );
        return withinTotalBudget(dependencies, context)
          ? response
          : json({ accepted: false }, 503);
      }
      if (
        !isLocalJobId(record.job_id) ||
        Object.keys(record).some((key) => key !== "job_id")
      ) {
        return json({
          error: { code: "invalid_input", message: "Invalid job identifier." },
        }, 400);
      }
      if (!withinWorkBudget(dependencies, context)) {
        return json({ accepted: false }, 503);
      }
      const work = executeProcessDispatch(record.job_id, dependencies, context)
        .finally(cleanup);
      cleanupOwnedByBackground = true;
      dependencies.waitUntil(work);
      return json({ accepted: true, job_id: record.job_id }, 202);
    } finally {
      if (!cleanupOwnedByBackground) cleanup();
    }
  };
}
