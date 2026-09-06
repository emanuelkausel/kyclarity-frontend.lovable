/**
 * One-shot reconciliation for local extraction jobs.
 *
 * Each call performs zero or one backend GET and one compare-and-swap write.
 * Browser requests and periodic workers share this exact path, so terminal
 * result, scope and error handling cannot diverge.
 */

import type { FetchLike } from "./bounded_fetch.ts";
import {
  type BackendResultExpiredEnvelope,
  readDeterministicBackendJob,
} from "./backend_job_transport.ts";
import type { Database } from "../../../src/integrations/supabase/types.ts";
import {
  BACKEND_TOTAL_JOB_WINDOW_MS,
  type BackendJobEnvelope,
  backendTerminalTimestamp,
  EDGE_MAX_DISPATCH_CYCLES,
  EDGE_PROCESS_TOTAL_TIMEOUT_MS,
  EDGE_RECONCILE_MIN_INTERVAL_MS,
  EDGE_START_TOTAL_TIMEOUT_MS,
  type EdgePublicError,
  isActiveBackendJobStatus,
  isBackendJobId,
  isLocalJobId,
  isRecord,
  isTerminalBackendJobStatus,
  projectBackendJobError,
  readTimestampMs,
  type TerminalBackendJobStatus,
} from "./job_contract.ts";

export const RECONCILE_JOB_SELECT =
  "id, status, result, error_message, error_code, created_at, updated_at, retry_count, user_id, client_request_id, upload_completed_at, payload_scrubbed_at, backend_job_id, backend_dispatched_at, backend_last_checked_at, backend_terminal_at";

export interface ActiveJobSnapshot {
  id: string;
  status: "queued" | "processing";
  result: null;
  createdAt: string;
  updatedAt: string;
  retryCount: number;
  userId: string;
  clientRequestId: string;
  uploadCompletedAt: string;
  backendJobId: string | null;
  backendDispatchedAt: string | null;
  backendLastCheckedAt: string | null;
  backendTerminalAt: null;
}

export type ActiveJobSnapshotResult =
  | { ok: true; job: ActiveJobSnapshot }
  | { ok: false; error: "invalid_job" | "scope_mismatch" };

export type ReconcilePatch =
  & Database["public"]["Tables"]["extract_jobs"]["Update"]
  & {
    status: "processing" | "completed" | "failed" | "timed_out" | "interrupted";
    backend_last_checked_at: string;
  };

export type BackendStatusRead =
  | { kind: "envelope"; envelope: BackendJobEnvelope }
  | { kind: "result_expired"; tombstone: BackendResultExpiredEnvelope }
  | { kind: "transient" };

export type ReconcileOutcome =
  | { kind: "waiting"; backendQueried: false }
  | { kind: "active"; backendQueried: boolean; patch?: ReconcilePatch }
  | {
    kind: "terminal";
    backendQueried: boolean;
    patch: ReconcilePatch;
  }
  | { kind: "lost"; backendQueried: boolean };

export interface ReconcileDependencies {
  readBackendStatus: (
    job: ActiveJobSnapshot & { backendJobId: string },
  ) => Promise<BackendStatusRead>;
  compareAndSwap: (
    job: ActiveJobSnapshot,
    patch: ReconcilePatch,
  ) => Promise<boolean>;
}

export interface ReconcileDatabaseQuery {
  eq(column: string, value: unknown): ReconcileDatabaseQuery;
  in(column: string, values: readonly string[]): ReconcileDatabaseQuery;
  is(column: string, value: null): ReconcileDatabaseQuery;
  select(columns: string): ReconcileDatabaseQuery;
  maybeSingle(): PromiseLike<{ data: unknown; error: unknown }>;
}

export interface ReconcileDatabaseTable {
  update(patch: ReconcilePatch): ReconcileDatabaseQuery;
}

export interface ReconcileDatabaseClient {
  from(table: "extract_jobs"): ReconcileDatabaseTable;
}

function isNullableTimestamp(value: unknown): value is string | null {
  return value === null || readTimestampMs(value) !== null;
}

/** Parse the exact active row and bind it to the authenticated owner. */
export function readActiveJobSnapshot(
  value: unknown,
  expectedJobId?: string,
  expectedUserId?: string,
): ActiveJobSnapshotResult {
  if (!isRecord(value) || !isLocalJobId(value.id)) {
    return { ok: false, error: "invalid_job" };
  }
  if (expectedJobId !== undefined && value.id !== expectedJobId) {
    return { ok: false, error: "scope_mismatch" };
  }
  if (
    typeof value.user_id !== "string" || value.user_id.length === 0 ||
    (expectedUserId !== undefined && value.user_id !== expectedUserId)
  ) {
    return { ok: false, error: "scope_mismatch" };
  }
  if (
    !isActiveBackendJobStatus(value.status) ||
    (value.result !== null && value.result !== undefined) ||
    readTimestampMs(value.created_at) === null ||
    readTimestampMs(value.updated_at) === null ||
    !Number.isInteger(value.retry_count) ||
    (value.retry_count as number) < 0 ||
    (value.retry_count as number) > EDGE_MAX_DISPATCH_CYCLES ||
    !isLocalJobId(value.client_request_id) ||
    readTimestampMs(value.upload_completed_at) === null ||
    value.payload_scrubbed_at !== null
  ) {
    return { ok: false, error: "invalid_job" };
  }

  const backendJobId = value.backend_job_id;
  const backendDispatchedAt = value.backend_dispatched_at;
  const backendLastCheckedAt = value.backend_last_checked_at;
  if (value.backend_terminal_at !== null) {
    return { ok: false, error: "invalid_job" };
  }
  if (value.status === "queued" && value.retry_count !== 0) {
    return { ok: false, error: "invalid_job" };
  }
  if (backendJobId === null) {
    if (backendDispatchedAt !== null || backendLastCheckedAt !== null) {
      return { ok: false, error: "invalid_job" };
    }
  } else if (
    (value.retry_count as number) < 1 ||
    !isBackendJobId(backendJobId) ||
    readTimestampMs(backendDispatchedAt) === null ||
    !isNullableTimestamp(backendLastCheckedAt)
  ) {
    return { ok: false, error: "invalid_job" };
  }

  return {
    ok: true,
    job: {
      id: value.id,
      status: value.status,
      result: null,
      createdAt: value.created_at as string,
      updatedAt: value.updated_at as string,
      retryCount: value.retry_count as number,
      userId: value.user_id,
      clientRequestId: value.client_request_id,
      uploadCompletedAt: value.upload_completed_at as string,
      backendJobId,
      backendDispatchedAt: backendDispatchedAt as string | null,
      backendLastCheckedAt: backendLastCheckedAt as string | null,
      backendTerminalAt: null,
    },
  };
}

/** Browser observation planning horizon, never a terminalization authority. */
export function activeJobDeadlineMs(job: ActiveJobSnapshot): number {
  if (!job.backendJobId) return Number.POSITIVE_INFINITY;
  const origin = job.backendDispatchedAt;
  const originMs = readTimestampMs(origin);
  if (originMs === null) return Number.NaN;
  return originMs + BACKEND_TOTAL_JOB_WINDOW_MS;
}

export function isDispatchRecoveryDue(
  job: ActiveJobSnapshot,
  nowMs: number,
): boolean {
  if (job.backendJobId) return false;
  if (job.retryCount >= EDGE_MAX_DISPATCH_CYCLES) return false;
  const updatedAtMs = readTimestampMs(job.updatedAt);
  const staleAfterMs = job.status === "queued"
    ? EDGE_START_TOTAL_TIMEOUT_MS
    : EDGE_PROCESS_TOTAL_TIMEOUT_MS;
  return updatedAtMs !== null &&
    nowMs - updatedAtMs >= staleAfterMs;
}

export function isBackendCheckDue(
  job: ActiveJobSnapshot,
  nowMs: number,
): boolean {
  if (!job.backendJobId) return false;
  const lastCheckedMs = readTimestampMs(job.backendLastCheckedAt);
  return lastCheckedMs === null ||
    nowMs - lastCheckedMs >= EDGE_RECONCILE_MIN_INTERVAL_MS;
}

function failurePatch(
  checkedAt: string,
  status: "failed" | "timed_out" | "interrupted",
  error: EdgePublicError,
  terminalAt = checkedAt,
): ReconcilePatch {
  return {
    status,
    result: null,
    error_code: error.code,
    error_message: error.message,
    last_error: error.code,
    failed_at: terminalAt,
    backend_last_checked_at: checkedAt,
    backend_terminal_at: terminalAt,
  };
}

/** Preserve the backend-authored terminal status while storing no payload. */
export function patchForExpiredBackendTombstone(
  tombstone: BackendResultExpiredEnvelope,
  checkedAt: string,
): ReconcilePatch {
  return {
    status: tombstone.status,
    result: null,
    error_code: null,
    error_message: null,
    last_error: null,
    failed_at: null,
    payload_scrubbed_at: checkedAt,
    backend_last_checked_at: checkedAt,
    backend_terminal_at: tombstone.terminal_at,
  };
}

/** Project a validated backend envelope to the only allowed local write. */
export function patchForBackendEnvelope(
  envelope: BackendJobEnvelope,
  checkedAt: string,
): ReconcilePatch {
  if (envelope.status === "completed") {
    const terminalAt = backendTerminalTimestamp(envelope);
    if (!terminalAt) throw new Error("missing_backend_terminal_timestamp");
    return {
      status: "completed",
      result: envelope
        .result as Database["public"]["Tables"]["extract_jobs"]["Row"][
          "result"
        ],
      error_code: null,
      error_message: null,
      last_error: null,
      failed_at: null,
      backend_last_checked_at: checkedAt,
      backend_terminal_at: terminalAt,
    };
  }
  if (isTerminalBackendJobStatus(envelope.status)) {
    const status = envelope.status as Exclude<
      TerminalBackendJobStatus,
      "completed"
    >;
    return failurePatch(
      checkedAt,
      status,
      projectBackendJobError(envelope, status),
      backendTerminalTimestamp(envelope) ?? envelope.updated_at,
    );
  }
  return {
    status: "processing",
    result: null,
    error_code: null,
    error_message: null,
    last_error: null,
    failed_at: null,
    backend_last_checked_at: checkedAt,
    backend_terminal_at: null,
  };
}

/** One authenticated/scheduled observation, with at most one backend request. */
export async function reconcileActiveJob(
  job: ActiveJobSnapshot,
  dependencies: ReconcileDependencies,
  options: { nowMs?: number; forceBackendCheck?: boolean } = {},
): Promise<ReconcileOutcome> {
  const nowMs = options.nowMs ?? Date.now();
  const checkedAt = new Date(nowMs).toISOString();
  if (!job.backendJobId) return { kind: "waiting", backendQueried: false };
  if (!options.forceBackendCheck && !isBackendCheckDue(job, nowMs)) {
    return { kind: "waiting", backendQueried: false };
  }

  const scopedJob = { ...job, backendJobId: job.backendJobId };
  const backend = await dependencies.readBackendStatus(scopedJob);
  let patch: ReconcilePatch;
  if (backend.kind === "envelope") {
    patch = patchForBackendEnvelope(backend.envelope, checkedAt);
  } else if (backend.kind === "result_expired") {
    patch = patchForExpiredBackendTombstone(backend.tombstone, checkedAt);
  } else {
    patch = {
      status: "processing",
      result: null,
      error_code: null,
      error_message: null,
      last_error: null,
      failed_at: null,
      backend_last_checked_at: checkedAt,
      backend_terminal_at: null,
    };
  }

  const updated = await dependencies.compareAndSwap(job, patch);
  if (!updated) return { kind: "lost", backendQueried: true };
  return isActiveBackendJobStatus(patch.status)
    ? { kind: "active", backendQueried: true, patch }
    : { kind: "terminal", backendQueried: true, patch };
}

export async function requestBackendJobStatus(
  input: {
    backendBaseUrl: string;
    apiKey: string;
    job: ActiveJobSnapshot & { backendJobId: string };
    deadlineAt: number;
    signal?: AbortSignal;
    fetcher?: FetchLike;
  },
): Promise<BackendStatusRead> {
  const response = await readDeterministicBackendJob({
    config: { baseUrl: input.backendBaseUrl, apiKey: input.apiKey },
    jobId: input.job.backendJobId,
    deadlineAt: input.deadlineAt,
    signal: input.signal,
    fetcher: input.fetcher,
  });
  if (input.signal?.aborted || Date.now() >= input.deadlineAt) {
    return { kind: "transient" };
  }
  if (response.kind === "envelope") return response;
  if (response.kind === "result_expired") return response;
  // A true 404 and every transport/schema error are nonterminal. A worker may
  // repair an unpersisted deterministic identity through the process path.
  return { kind: "transient" };
}

/**
 * Supabase adapter: every write is bound to owner, backend scope, exact
 * observed updated_at and an active status. A concurrent terminal/auth change
 * therefore wins instead of being overwritten.
 */
export async function compareAndSwapReconcilePatch(
  supabase: ReconcileDatabaseClient,
  job: ActiveJobSnapshot,
  patch: ReconcilePatch,
): Promise<boolean> {
  let query = supabase.from("extract_jobs")
    .update(patch)
    .eq("id", job.id)
    .eq("updated_at", job.updatedAt)
    .eq("user_id", job.userId)
    .in("status", ["queued", "processing"]);
  query = job.backendJobId === null
    ? query.is("backend_job_id", null)
    : query.eq("backend_job_id", job.backendJobId);
  const { data, error } = await query.select("id")
    .maybeSingle();
  if (error) throw new Error("reconcile_cas_failed");
  return data !== null;
}
