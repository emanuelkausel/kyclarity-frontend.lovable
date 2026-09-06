/** Executable, dependency-injected status handler. */

import type { FetchLike } from "../_shared/bounded_fetch.ts";
import {
  BACKEND_RESULT_EXPIRED,
  type BackendResultExpiredEnvelope,
  type BackendTransportConfig,
  readDeterministicBackendJob,
} from "../_shared/backend_job_transport.ts";
import {
  COMPLETED_RESULT_RETENTION_MS,
  EDGE_STATUS_PERSIST_RESERVE_MS,
  EDGE_STATUS_TOTAL_TIMEOUT_MS,
  isBackendJobStatus,
  isLocalJobId,
  isRecord,
  JOB_PROTOCOL_VERSION,
  JOB_TOMBSTONE_RETENTION_MS,
  NON_COMPLETED_RESULT_RETENTION_MS,
  projectStoredEdgeError,
  readTimestampMs,
  SAFE_EDGE_ERRORS,
} from "../_shared/job_contract.ts";
import {
  type ActiveJobSnapshot,
  isBackendCheckDue,
  isDispatchRecoveryDue,
  patchForBackendEnvelope,
  patchForExpiredBackendTombstone,
  readActiveJobSnapshot,
  type ReconcilePatch,
} from "../_shared/reconciliation.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

export interface StatusClock {
  now(): number;
  monotonicNow(): number;
}

export interface StatusReference {
  jobId: string | null;
  clientRequestId: string | null;
}

export interface StatusOperationContext {
  deadlineAt: number;
  externalDeadlineAt: number;
  signal: AbortSignal;
  startedAt: number;
  startedMonotonicAt: number;
}

export interface StatusDatabasePort {
  authenticate(
    token: string,
    context: StatusOperationContext,
  ): Promise<string | null>;
  readJob(
    reference: StatusReference,
    userId: string,
    context: StatusOperationContext,
  ): Promise<Record<string, unknown> | null>;
  payloadIsRetained(
    jobId: string,
    context: StatusOperationContext,
  ): Promise<boolean>;
  compareAndSwap(
    job: ActiveJobSnapshot,
    patch: ReconcilePatch,
    context: StatusOperationContext,
  ): Promise<boolean>;
}

export interface StatusHandlerDependencies {
  clock: StatusClock;
  setTimer(callback: () => void, milliseconds: number): unknown;
  clearTimer(timer: unknown): void;
  database: StatusDatabasePort;
  backendConfig(): BackendTransportConfig | null;
  backendFetch: FetchLike;
  nudgeDispatchRecovery(
    jobId: string,
    context: StatusOperationContext,
  ): Promise<void>;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function readBearerToken(value: string | null): string | null {
  if (!value) return null;
  const match = /^Bearer ([^\s]{1,8192})$/.exec(value);
  return match?.[1] ?? null;
}

function readReference(url: URL): StatusReference | null {
  const keys = [...url.searchParams.keys()];
  if (
    keys.some((key) => key !== "job_id" && key !== "client_request_id") ||
    url.searchParams.getAll("job_id").length > 1 ||
    url.searchParams.getAll("client_request_id").length > 1
  ) return null;
  const jobId = url.searchParams.get("job_id");
  const clientRequestId = url.searchParams.get("client_request_id");
  if ((jobId === null) === (clientRequestId === null)) return null;
  if (jobId !== null && !isLocalJobId(jobId)) return null;
  if (clientRequestId !== null && !isLocalJobId(clientRequestId)) return null;
  return { jobId, clientRequestId };
}

function withinDeadline(
  dependencies: StatusHandlerDependencies,
  context: StatusOperationContext,
  external = false,
): boolean {
  const elapsed = dependencies.clock.monotonicNow() -
    context.startedMonotonicAt;
  const absolute = external ? context.externalDeadlineAt : context.deadlineAt;
  const budget = external
    ? EDGE_STATUS_TOTAL_TIMEOUT_MS - EDGE_STATUS_PERSIST_RESERVE_MS
    : EDGE_STATUS_TOTAL_TIMEOUT_MS;
  return !context.signal.aborted && dependencies.clock.now() < absolute &&
    elapsed < budget;
}

function authorizeJob(
  job: Record<string, unknown> | null,
  userId: string,
): job is Record<string, unknown> {
  return job !== null && job.user_id === userId;
}

function publicJobResponse(job: Record<string, unknown>): Response {
  if (
    !isLocalJobId(job.id) || !isBackendJobStatus(job.status) ||
    typeof job.created_at !== "string" || typeof job.updated_at !== "string"
  ) return json({ error: SAFE_EDGE_ERRORS.invalid_response }, 500);
  if (job.status === "completed" && !isRecord(job.result)) {
    return json({ error: SAFE_EDGE_ERRORS.invalid_response }, 500);
  }
  if (job.status !== "completed" && job.result != null) {
    return json({ error: SAFE_EDGE_ERRORS.invalid_response }, 500);
  }
  const response: Record<string, unknown> = {
    protocol_version: JOB_PROTOCOL_VERSION,
    id: job.id,
    status: job.status,
    created_at: job.created_at,
    updated_at: job.updated_at,
  };
  if (job.status === "completed") response.result = job.result;
  if (
    job.status === "failed" || job.status === "timed_out" ||
    job.status === "interrupted"
  ) {
    response.error = projectStoredEdgeError(
      job.status,
      job.error_code,
      job.error_message,
    );
  }
  return json(response);
}

function expiredResponse(
  tombstone: BackendResultExpiredEnvelope,
  nowMs: number,
): Response {
  const tombstoneExpiresAt = readTimestampMs(tombstone.tombstone_expires_at);
  if (tombstoneExpiresAt === null) {
    return json({ error: SAFE_EDGE_ERRORS.invalid_response }, 500);
  }
  if (nowMs >= tombstoneExpiresAt) {
    return json(
      { error: { code: "not_found", message: "Job not found." } },
      404,
    );
  }
  return json({
    job_id: tombstone.job_id,
    request_id: tombstone.request_id,
    status: tombstone.status,
    terminal_at: tombstone.terminal_at,
    result_expires_at: tombstone.result_expires_at,
    tombstone_expires_at: tombstone.tombstone_expires_at,
    protocol_version: JOB_PROTOCOL_VERSION,
    error: {
      ...BACKEND_RESULT_EXPIRED,
      request_id: tombstone.request_id,
      retryable: false,
    },
  }, 410);
}

function storedExpiredTombstone(
  job: Record<string, unknown>,
): BackendResultExpiredEnvelope | null {
  if (
    !isLocalJobId(job.id) ||
    !(job.status === "completed" || job.status === "failed" ||
      job.status === "timed_out" || job.status === "interrupted")
  ) return null;
  const terminalAt = job.backend_terminal_at ??
    (job.status === "completed"
      ? job.updated_at
      : job.failed_at ?? job.updated_at);
  const terminalAtMs = readTimestampMs(terminalAt);
  if (terminalAtMs === null) return null;
  const resultRetentionMs = job.status === "completed"
    ? COMPLETED_RESULT_RETENTION_MS
    : NON_COMPLETED_RESULT_RETENTION_MS;
  return {
    job_id: job.id,
    request_id: job.id,
    status: job.status,
    terminal_at: terminalAt as string,
    result_expires_at: new Date(terminalAtMs + resultRetentionMs).toISOString(),
    tombstone_expires_at: new Date(
      terminalAtMs + JOB_TOMBSTONE_RETENTION_MS,
    ).toISOString(),
    protocol_version: JOB_PROTOCOL_VERSION,
    error: {
      ...BACKEND_RESULT_EXPIRED,
      request_id: job.id,
      retryable: false,
    },
  };
}

/**
 * Construct the complete status request path.  It never performs more than
 * one backend GET, and only a validated backend envelope or 410 is terminal.
 */
export function createExtractStatusHandler(
  dependencies: StatusHandlerDependencies,
): (request: Request) => Promise<Response> {
  return async (request: Request): Promise<Response> => {
    // First executable statement starts both absolute clocks before method,
    // auth, database access, backend observation and terminal persistence.
    const startedAt = dependencies.clock.now();
    const startedMonotonicAt = dependencies.clock.monotonicNow();
    const deadlineAt = startedAt + EDGE_STATUS_TOTAL_TIMEOUT_MS;
    const externalDeadlineAt = deadlineAt - EDGE_STATUS_PERSIST_RESERVE_MS;
    const controller = new AbortController();
    const abortFromRequest = () => controller.abort();
    request.signal.addEventListener("abort", abortFromRequest, { once: true });
    const timer = dependencies.setTimer(
      () => controller.abort(),
      EDGE_STATUS_TOTAL_TIMEOUT_MS,
    );
    const context: StatusOperationContext = {
      deadlineAt,
      externalDeadlineAt,
      signal: controller.signal,
      startedAt,
      startedMonotonicAt,
    };
    try {
      if (request.method === "OPTIONS") {
        return new Response(null, { headers: corsHeaders });
      }
      if (request.method !== "GET") {
        return json({
          error: { code: "method_not_allowed", message: "Method not allowed." },
        }, 405);
      }
      const reference = readReference(new URL(request.url));
      if (!reference) {
        return json({
          error: { code: "invalid_input", message: "Invalid job identifier." },
        }, 400);
      }
      const token = readBearerToken(request.headers.get("Authorization"));
      if (!token) {
        return json(
          { error: { code: "unauthorized", message: "Unauthorized." } },
          401,
        );
      }
      const userId = await dependencies.database.authenticate(token, context);
      if (!withinDeadline(dependencies, context)) {
        return json({ error: SAFE_EDGE_ERRORS.processing_error }, 503);
      }
      if (!userId) {
        return json(
          { error: { code: "unauthorized", message: "Unauthorized." } },
          401,
        );
      }

      let job = await dependencies.database.readJob(reference, userId, context);
      if (!withinDeadline(dependencies, context)) {
        return json({ error: SAFE_EDGE_ERRORS.processing_error }, 503);
      }
      if (!authorizeJob(job, userId)) {
        return json(
          { error: { code: "not_found", message: "Job not found." } },
          404,
        );
      }
      const resolvedJobId = job.id;
      if (
        !isLocalJobId(resolvedJobId) ||
        (reference.jobId !== null && resolvedJobId !== reference.jobId) ||
        !isBackendJobStatus(job.status)
      ) return json({ error: SAFE_EDGE_ERRORS.invalid_response }, 500);

      if (job.payload_scrubbed_at !== null) {
        if (
          job.status === "completed" || job.status === "failed" ||
          job.status === "timed_out" || job.status === "interrupted"
        ) {
          const tombstone = storedExpiredTombstone(job);
          return tombstone
            ? expiredResponse(tombstone, dependencies.clock.now())
            : json({ error: SAFE_EDGE_ERRORS.invalid_response }, 500);
        }
        return json({ error: SAFE_EDGE_ERRORS.invalid_response }, 500);
      }

      if (job.status === "queued" && job.upload_completed_at === null) {
        return json({
          error: {
            code: "start_retry_required",
            message: "The upload must be retried.",
          },
        }, 409);
      }

      if (reference.clientRequestId !== null) {
        return json({
          id: resolvedJobId,
          protocol_version: JOB_PROTOCOL_VERSION,
        });
      }

      if (job.status === "queued" || job.status === "processing") {
        const parsed = readActiveJobSnapshot(job, resolvedJobId, userId);
        if (!parsed.ok) {
          return json({ error: SAFE_EDGE_ERRORS.invalid_response }, 500);
        }
        const config = dependencies.backendConfig();
        const deterministicBackendId = parsed.job.backendJobId ??
          (parsed.job.retryCount > 0 ? parsed.job.id : null);
        const shouldObserve = deterministicBackendId !== null &&
          (parsed.job.backendJobId === null ||
            isBackendCheckDue(parsed.job, startedAt));

        if (shouldObserve) {
          if (!config || !withinDeadline(dependencies, context, true)) {
            return json({ error: SAFE_EDGE_ERRORS.processing_error }, 503);
          }
          const observed = await readDeterministicBackendJob({
            config,
            jobId: deterministicBackendId,
            deadlineAt: externalDeadlineAt,
            signal: controller.signal,
            fetcher: dependencies.backendFetch,
          });
          if (!withinDeadline(dependencies, context, true)) {
            return json({ error: SAFE_EDGE_ERRORS.processing_error }, 503);
          }
          if (observed.kind === "result_expired") {
            const checkedAt = new Date(dependencies.clock.now()).toISOString();
            const projected = patchForExpiredBackendTombstone(
              observed.tombstone,
              checkedAt,
            );
            const patch: ReconcilePatch = parsed.job.backendJobId === null
              ? {
                ...projected,
                backend_job_id: deterministicBackendId,
                backend_dispatched_at: checkedAt,
              }
              : projected;
            await dependencies.database.compareAndSwap(
              parsed.job,
              patch,
              context,
            );
            if (!withinDeadline(dependencies, context)) {
              return json({ error: SAFE_EDGE_ERRORS.processing_error }, 503);
            }
            return expiredResponse(
              observed.tombstone,
              dependencies.clock.now(),
            );
          }
          if (observed.kind === "envelope") {
            const projected = patchForBackendEnvelope(
              observed.envelope,
              new Date(dependencies.clock.now()).toISOString(),
            );
            const patch: ReconcilePatch = parsed.job.backendJobId === null
              ? {
                ...projected,
                backend_job_id: deterministicBackendId,
                backend_dispatched_at: observed.envelope.created_at,
              }
              : projected;
            await dependencies.database.compareAndSwap(
              parsed.job,
              patch,
              context,
            );
            if (!withinDeadline(dependencies, context)) {
              return json({ error: SAFE_EDGE_ERRORS.processing_error }, 503);
            }
            // Re-read after either winning or losing the CAS. The owner and
            // scrub predicates are repeated by the database adapter.
            job = await dependencies.database.readJob(
              reference,
              userId,
              context,
            );
            if (!authorizeJob(job, userId)) {
              return json(
                { error: { code: "not_found", message: "Job not found." } },
                404,
              );
            }
          }
          // A 404 for an already-armed UUID is the proof needed by the process
          // worker to replay the same POST. Transport/schema errors do not
          // trigger a nudge and therefore remain nonterminal.
          if (
            observed.kind === "never_created" &&
            isDispatchRecoveryDue(parsed.job, dependencies.clock.now()) &&
            withinDeadline(dependencies, context, true)
          ) {
            await dependencies.nudgeDispatchRecovery(resolvedJobId, context);
            if (!withinDeadline(dependencies, context)) {
              return json({ error: SAFE_EDGE_ERRORS.processing_error }, 503);
            }
          }
        } else if (
          isDispatchRecoveryDue(parsed.job, dependencies.clock.now()) &&
          withinDeadline(dependencies, context, true)
        ) {
          await dependencies.nudgeDispatchRecovery(resolvedJobId, context);
          if (!withinDeadline(dependencies, context)) {
            return json({ error: SAFE_EDGE_ERRORS.processing_error }, 503);
          }
        }
      }

      if (!job || !isBackendJobStatus(job.status)) {
        return json({ error: SAFE_EDGE_ERRORS.invalid_response }, 500);
      }
      if (
        job.status === "completed" || job.status === "failed" ||
        job.status === "timed_out" || job.status === "interrupted"
      ) {
        const retained = await dependencies.database.payloadIsRetained(
          resolvedJobId,
          context,
        );
        if (!withinDeadline(dependencies, context)) {
          return json({ error: SAFE_EDGE_ERRORS.processing_error }, 503);
        }
        if (!retained) {
          const tombstone = storedExpiredTombstone(job);
          return tombstone
            ? expiredResponse(tombstone, dependencies.clock.now())
            : json({ error: SAFE_EDGE_ERRORS.invalid_response }, 500);
        }
      }
      return withinDeadline(dependencies, context)
        ? publicJobResponse(job)
        : json({ error: SAFE_EDGE_ERRORS.processing_error }, 503);
    } catch {
      return json({ error: SAFE_EDGE_ERRORS.processing_error }, 500);
    } finally {
      dependencies.clearTimer(timer);
      request.signal.removeEventListener("abort", abortFromRequest);
    }
  };
}
