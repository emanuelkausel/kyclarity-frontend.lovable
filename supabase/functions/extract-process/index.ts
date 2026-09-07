import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import {
  createClient,
  type SupabaseClient,
} from "https://esm.sh/@supabase/supabase-js@2.49.1";
import type { Database } from "../../../src/integrations/supabase/types.ts";
import { verifyInternalSecret } from "../_shared/authz.ts";
import {
  createBoundedResponseFetch,
  delayWithinDeadline,
  fetchBoundedBytes,
  fetchBoundedJson,
  readBoundedStream,
} from "../_shared/bounded_fetch.ts";
import {
  createExtractProcessHandler,
  type ProcessHandlerDependencies,
  type ProcessOperationContext,
} from "./handler.ts";
import { createMaintenanceHandler } from "./maintenance.ts";
import { runClaimedReconcileBatch } from "./scheduler.ts";
import { runCleanupWorker } from "../_shared/cleanup.ts";
import {
  type BackendResultExpiredEnvelope,
} from "../_shared/backend_job_transport.ts";
import {
  type BackendJobEnvelope,
  boundedTimeoutMs,
  canonicalUploadContentType,
  EDGE_DISPATCH_ATTEMPT_TIMEOUT_MS,
  EDGE_DISPATCH_RECOVERY_BATCH_SIZE,
  EDGE_MAX_DISPATCH_CYCLES,
  EDGE_MAX_DISPATCH_RESPONSE_BYTES,
  EDGE_MAX_STORAGE_LIST_BYTES,
  EDGE_MAX_SUPABASE_CONTROL_RESPONSE_BYTES,
  EDGE_PROCESS_FAILURE_PERSIST_RESERVE_MS,
  EDGE_PROCESS_TOTAL_TIMEOUT_MS,
  EDGE_RECONCILE_PERSIST_RESERVE_MS,
  EDGE_RECONCILE_TOTAL_TIMEOUT_MS,
  EDGE_SCHEDULER_PERSIST_RESERVE_MS,
  EDGE_START_TOTAL_TIMEOUT_MS,
  EDGE_STORAGE_DOWNLOAD_CONCURRENCY,
  EDGE_STORAGE_DOWNLOAD_PHASE_TIMEOUT_MS,
  EDGE_STORAGE_DOWNLOAD_TIMEOUT_MS,
  EDGE_STORAGE_LIST_TIMEOUT_MS,
  EDGE_SUPABASE_IO_TIMEOUT_MS,
  type EdgePublicError,
  EXTRACT_MAX_FILE_BYTES,
  EXTRACT_MAX_TOTAL_FILE_BYTES,
  isBackendUploadContentType,
  isLocalJobId,
  LOCAL_CLAIMED_JOB_STATUS,
  nextDispatchCycle,
  normalizeBackendBaseUrl,
  readStoredUploadNames,
  readTimestampMs,
  remainingBudgetMs,
  SAFE_EDGE_ERRORS,
} from "../_shared/job_contract.ts";
import {
  compareAndSwapReconcilePatch,
  patchForBackendEnvelope,
  patchForExpiredBackendTombstone,
  reconcileActiveJob,
  type ReconcileDatabaseClient,
  type ReconcileDatabaseQuery,
  requestBackendJobStatus,
} from "../_shared/reconciliation.ts";

class SafeProcessFailure extends Error {
  readonly publicError: EdgePublicError;

  constructor(publicError: EdgePublicError) {
    super(publicError.code);
    this.name = "SafeProcessFailure";
    this.publicError = publicError;
  }
}

/** The backend may have accepted this idempotent request without a response. */
class AmbiguousBackendDispatch extends Error {
  constructor() {
    super("ambiguous_backend_dispatch");
    this.name = "AmbiguousBackendDispatch";
  }
}

interface ClaimedJob {
  jobId: string;
  fileCount: number;
  dispatchCycle: number;
  updatedAt: string;
  userId: string;
  intentDigest: string;
}

interface BackendConfig {
  baseUrl: string;
  apiKey: string;
}

type ServiceClient = SupabaseClient<Database>;

function serviceClient(
  supabaseUrl: string,
  serviceRoleKey: string,
  signal: AbortSignal,
  deadlineAt: number,
): ServiceClient {
  return createClient<Database>(supabaseUrl, serviceRoleKey, {
    global: {
      fetch: createBoundedResponseFetch({
        deadlineAt,
        timeoutMs: EDGE_SUPABASE_IO_TIMEOUT_MS,
        maxResponseBytes: EDGE_MAX_SUPABASE_CONTROL_RESPONSE_BYTES,
        signal,
      }),
    },
  });
}

function backendConfig(): BackendConfig | null {
  const apiKey = Deno.env.get("KYCLARITY_API_KEY")?.trim() ?? "";
  const baseUrl = normalizeBackendBaseUrl(
    Deno.env.get("KYCLARITY_BACKEND_URL") ?? Deno.env.get("BACKEND_URL"),
  );
  return apiKey && baseUrl ? { apiKey, baseUrl } : null;
}

function reconciliationClient(
  supabase: ServiceClient,
): ReconcileDatabaseClient {
  return {
    from: () => ({
      update: (patch) =>
        supabase.from("extract_jobs").update(
          patch,
        ) as unknown as ReconcileDatabaseQuery,
    }),
  };
}

function readClaimedJob(value: unknown): ClaimedJob | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (
    !Number.isInteger(row.file_count) || (row.file_count as number) < 1 ||
    !Number.isInteger(row.retry_count) || (row.retry_count as number) < 0 ||
    (row.retry_count as number) > EDGE_MAX_DISPATCH_CYCLES ||
    !isLocalJobId(row.id) || typeof row.updated_at !== "string" ||
    typeof row.user_id !== "string" ||
    typeof row.intent_digest !== "string" ||
    !/^[0-9a-f]{64}$/.test(row.intent_digest)
  ) return null;
  return {
    jobId: row.id,
    fileCount: row.file_count as number,
    dispatchCycle: row.retry_count as number,
    updatedAt: row.updated_at,
    userId: row.user_id,
    intentDigest: row.intent_digest,
  };
}

async function claimDispatchJob(
  supabase: ServiceClient,
  jobId: string,
): Promise<ClaimedJob | null> {
  const { data, error } = await supabase
    .from("extract_jobs")
    .update({ status: LOCAL_CLAIMED_JOB_STATUS, retry_count: 0 })
    .eq("id", jobId)
    .eq("status", "queued")
    .eq("retry_count", 0)
    .is("backend_job_id", null)
    .not("user_id", "is", null)
    .not("upload_completed_at", "is", null)
    .is("payload_scrubbed_at", null)
    .select("id, file_count, retry_count, updated_at, user_id, intent_digest")
    .maybeSingle();
  if (error) throw new SafeProcessFailure(SAFE_EDGE_ERRORS.processing_error);
  if (data) {
    const claimed = readClaimedJob(data);
    if (!claimed) {
      throw new SafeProcessFailure(SAFE_EDGE_ERRORS.processing_error);
    }
    return claimed;
  }

  // Reclaim a stale, still-unscoped dispatch under its exact row snapshot.
  // Positive counters are safe: the worker performs an authenticated GET of
  // the deterministic UUID before any same-ID/same-digest POST replay.
  const { data: candidate, error: readError } = await supabase
    .from("extract_jobs")
    .select("id, file_count, retry_count, updated_at, user_id, intent_digest")
    .eq("id", jobId)
    .eq("status", LOCAL_CLAIMED_JOB_STATUS)
    .is("backend_job_id", null)
    .not("user_id", "is", null)
    .not("upload_completed_at", "is", null)
    .is("payload_scrubbed_at", null)
    .maybeSingle();
  if (readError) {
    throw new SafeProcessFailure(SAFE_EDGE_ERRORS.processing_error);
  }
  if (!candidate || typeof candidate !== "object") return null;
  const previous = candidate as Record<string, unknown>;
  if (
    !Number.isInteger(previous.retry_count) ||
    (previous.retry_count as number) < 0 ||
    (previous.retry_count as number) > EDGE_MAX_DISPATCH_CYCLES ||
    !isLocalJobId(previous.id) || typeof previous.updated_at !== "string" ||
    typeof previous.user_id !== "string" ||
    typeof previous.intent_digest !== "string" ||
    !/^[0-9a-f]{64}$/.test(previous.intent_digest)
  ) throw new SafeProcessFailure(SAFE_EDGE_ERRORS.processing_error);

  const previousRetryCount = previous.retry_count as number;
  // This high ceiling is only a corruption/runaway guard; backend persistent
  // idempotency, not the counter, prevents duplicate logical jobs.
  if (previousRetryCount >= EDGE_MAX_DISPATCH_CYCLES) return null;
  const previousUpdatedAt = readTimestampMs(previous.updated_at);
  if (
    previousUpdatedAt === null ||
    previousUpdatedAt > Date.now() - EDGE_PROCESS_TOTAL_TIMEOUT_MS
  ) return null;
  const { data: recovered, error: recoveryError } = await supabase
    .from("extract_jobs")
    .update({
      status: LOCAL_CLAIMED_JOB_STATUS,
      retry_count: previousRetryCount,
    })
    .eq("id", jobId)
    .eq("updated_at", previous.updated_at)
    .eq("user_id", previous.user_id)
    .eq("status", LOCAL_CLAIMED_JOB_STATUS)
    .eq("retry_count", previousRetryCount)
    .is("backend_job_id", null)
    .not("upload_completed_at", "is", null)
    .is("payload_scrubbed_at", null)
    .select("id, file_count, retry_count, updated_at, user_id, intent_digest")
    .maybeSingle();
  if (recoveryError) {
    throw new SafeProcessFailure(SAFE_EDGE_ERRORS.processing_error);
  }
  if (!recovered) return null;
  const claimed = readClaimedJob(recovered);
  if (!claimed) throw new SafeProcessFailure(SAFE_EDGE_ERRORS.processing_error);
  return claimed;
}

/**
 * Persist the possibility of a backend create immediately before issuing it.
 * Preflight download/config failures therefore leave the counter at zero,
 * while a lost arm response fails conservatively because the CAS may have
 * committed even when this invocation cannot observe it.
 */
async function armBackendDispatchAttempt(
  supabase: ServiceClient,
  jobId: string,
  claim: ClaimedJob,
): Promise<ClaimedJob | null> {
  const nextCycle = nextDispatchCycle(claim.dispatchCycle);
  if (nextCycle === null) {
    throw new SafeProcessFailure(SAFE_EDGE_ERRORS.processing_error);
  }
  const { data, error } = await supabase.from("extract_jobs")
    .update({ retry_count: nextCycle })
    .eq("id", jobId)
    .eq("updated_at", claim.updatedAt)
    .eq("user_id", claim.userId)
    .eq("status", LOCAL_CLAIMED_JOB_STATUS)
    .eq("retry_count", claim.dispatchCycle)
    .is("backend_job_id", null)
    .not("upload_completed_at", "is", null)
    .is("payload_scrubbed_at", null)
    .select("id, file_count, retry_count, updated_at, user_id, intent_digest")
    .maybeSingle();
  if (error) throw new AmbiguousBackendDispatch();
  if (!data) return null;
  const armed = readClaimedJob(data);
  if (!armed || armed.dispatchCycle !== nextCycle) {
    throw new AmbiguousBackendDispatch();
  }
  return armed;
}

async function persistClaimFailure(
  supabase: ServiceClient,
  jobId: string,
  claim: ClaimedJob,
  publicError: EdgePublicError,
): Promise<boolean> {
  const failedAt = new Date().toISOString();
  const { data, error } = await supabase.from("extract_jobs").update({
    status: "failed",
    result: null,
    error_code: publicError.code,
    error_message: publicError.message,
    last_error: publicError.code,
    failed_at: failedAt,
    backend_terminal_at: failedAt,
  })
    .eq("id", jobId)
    .eq("updated_at", claim.updatedAt)
    .eq("user_id", claim.userId)
    .eq("status", LOCAL_CLAIMED_JOB_STATUS)
    .eq("retry_count", claim.dispatchCycle)
    .is("backend_job_id", null)
    .not("upload_completed_at", "is", null)
    .select("id")
    .maybeSingle();
  if (error) throw new SafeProcessFailure(SAFE_EDGE_ERRORS.processing_error);
  return data !== null;
}

async function persistClaimExpiredTombstone(
  supabase: ServiceClient,
  jobId: string,
  claim: ClaimedJob,
  tombstone: BackendResultExpiredEnvelope,
): Promise<boolean> {
  const observedAt = new Date().toISOString();
  const { data, error } = await supabase.from("extract_jobs").update({
    ...patchForExpiredBackendTombstone(tombstone, observedAt),
    backend_job_id: jobId,
    backend_dispatched_at: tombstone.terminal_at,
  })
    .eq("id", jobId)
    .eq("updated_at", claim.updatedAt)
    .eq("user_id", claim.userId)
    .eq("status", LOCAL_CLAIMED_JOB_STATUS)
    .eq("retry_count", claim.dispatchCycle)
    .is("backend_job_id", null)
    .not("upload_completed_at", "is", null)
    .select("id")
    .maybeSingle();
  if (error) throw new AmbiguousBackendDispatch();
  return data !== null;
}

async function releaseBackendDispatchArm(
  supabase: ServiceClient,
  jobId: string,
  claim: ClaimedJob,
): Promise<boolean> {
  if (claim.dispatchCycle <= 0) return false;
  const { data, error } = await supabase.from("extract_jobs")
    .update({ retry_count: claim.dispatchCycle - 1 })
    .eq("id", jobId)
    .eq("updated_at", claim.updatedAt)
    .eq("user_id", claim.userId)
    .eq("status", LOCAL_CLAIMED_JOB_STATUS)
    .eq("retry_count", claim.dispatchCycle)
    .is("backend_job_id", null)
    .not("upload_completed_at", "is", null)
    .is("payload_scrubbed_at", null)
    .select("id")
    .maybeSingle();
  if (error) throw new SafeProcessFailure(SAFE_EDGE_ERRORS.processing_error);
  return data !== null;
}

async function listStoredUploads(
  supabaseUrl: string,
  serviceRoleKey: string,
  jobId: string,
  fileCount: number,
  deadlineAt: number,
  signal: AbortSignal,
): Promise<string[]> {
  const listed = await fetchBoundedJson(
    `${supabaseUrl}/storage/v1/object/list/extract-uploads`,
    {
      method: "POST",
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        prefix: jobId,
        limit: fileCount + 1,
        offset: 0,
        sortBy: { column: "name", order: "asc" },
      }),
    },
    {
      deadlineAt,
      timeoutMs: EDGE_STORAGE_LIST_TIMEOUT_MS,
      maxResponseBytes: EDGE_MAX_STORAGE_LIST_BYTES,
      signal,
    },
  );
  if (!listed.ok) {
    throw new SafeProcessFailure(SAFE_EDGE_ERRORS.processing_error);
  }
  const parsed = readStoredUploadNames(listed.value, fileCount);
  if (!parsed.ok) {
    throw new SafeProcessFailure(SAFE_EDGE_ERRORS.processing_error);
  }
  return parsed.names;
}

async function downloadStoredUploads(
  supabaseUrl: string,
  serviceRoleKey: string,
  jobId: string,
  names: string[],
  deadlineAt: number,
  signal: AbortSignal,
): Promise<FormData> {
  const phaseController = new AbortController();
  const abortPhase = () => phaseController.abort();
  signal.addEventListener("abort", abortPhase, { once: true });
  const phaseBudget = boundedTimeoutMs(
    deadlineAt,
    EDGE_STORAGE_DOWNLOAD_PHASE_TIMEOUT_MS,
  );
  if (phaseBudget === 0) {
    signal.removeEventListener("abort", abortPhase);
    throw new SafeProcessFailure(SAFE_EDGE_ERRORS.processing_error);
  }
  const phaseTimeout = setTimeout(() => phaseController.abort(), phaseBudget);
  const downloaded: Array<{ name: string; bytes: Uint8Array; type: string }> =
    [];
  let totalBytes = 0;
  let formData: FormData | null = null;

  try {
    let offset = 0;
    while (offset < names.length) {
      const remainingBytes = EXTRACT_MAX_TOTAL_FILE_BYTES - totalBytes;
      if (remainingBytes <= 0) {
        throw new SafeProcessFailure(SAFE_EDGE_ERRORS.payload_too_large);
      }
      // Reserve a disjoint part of the aggregate budget for every concurrent
      // stream. This prevents a later batch from downloading beyond the cap
      // before the aggregate check runs.
      const fullFileSlots = Math.floor(remainingBytes / EXTRACT_MAX_FILE_BYTES);
      const batchSize = Math.min(
        EDGE_STORAGE_DOWNLOAD_CONCURRENCY,
        names.length - offset,
        Math.max(1, fullFileSlots),
      );
      const batch = names.slice(
        offset,
        offset + batchSize,
      );
      const perFileLimit = fullFileSlots > 0
        ? EXTRACT_MAX_FILE_BYTES
        : remainingBytes;
      const results = await Promise.all(batch.map(async (name) => {
        const response = await fetchBoundedBytes(
          `${supabaseUrl}/storage/v1/object/authenticated/extract-uploads/${
            encodeURIComponent(jobId)
          }/${encodeURIComponent(name)}`,
          {
            method: "GET",
            headers: {
              apikey: serviceRoleKey,
              Authorization: `Bearer ${serviceRoleKey}`,
            },
          },
          {
            deadlineAt,
            timeoutMs: EDGE_STORAGE_DOWNLOAD_TIMEOUT_MS,
            maxResponseBytes: perFileLimit,
            signal: phaseController.signal,
          },
        );
        if (!response.ok) {
          throw new SafeProcessFailure(SAFE_EDGE_ERRORS.processing_error);
        }
        return { name, bytes: response.bytes, type: response.contentType };
      }));
      downloaded.push(...results);
      totalBytes += results.reduce(
        (total, file) => total + file.bytes.byteLength,
        0,
      );
      if (totalBytes > EXTRACT_MAX_TOTAL_FILE_BYTES) {
        phaseController.abort();
        throw new SafeProcessFailure(SAFE_EDGE_ERRORS.payload_too_large);
      }
      offset += batch.length;
    }

    formData = new FormData();
    for (const file of downloaded) {
      if (phaseController.signal.aborted || signal.aborted) {
        throw new SafeProcessFailure(SAFE_EDGE_ERRORS.processing_error);
      }
      const originalName = file.name.replace(/^(0|[1-9][0-9]*)_/, "");
      const contentType = canonicalUploadContentType(originalName, file.type);
      if (!isBackendUploadContentType(contentType)) {
        throw new SafeProcessFailure(SAFE_EDGE_ERRORS.processing_error);
      }
      const blobBytes = new Uint8Array(file.bytes.byteLength);
      blobBytes.set(file.bytes);
      formData.append(
        "files",
        new Blob([blobBytes.buffer], {
          type: contentType,
        }),
        originalName,
      );
    }
  } finally {
    clearTimeout(phaseTimeout);
    signal.removeEventListener("abort", abortPhase);
  }
  if (!formData) {
    throw new SafeProcessFailure(SAFE_EDGE_ERRORS.processing_error);
  }
  return formData;
}

async function persistBackendDispatch(
  supabase: ServiceClient,
  localJobId: string,
  claim: ClaimedJob,
  envelope: BackendJobEnvelope,
): Promise<boolean> {
  const observedAt = new Date().toISOString();
  const patch = {
    ...patchForBackendEnvelope(envelope, observedAt),
    backend_job_id: envelope.job_id,
    backend_dispatched_at: observedAt,
  };
  const { data, error } = await supabase.from("extract_jobs")
    .update(patch)
    .eq("id", localJobId)
    .eq("updated_at", claim.updatedAt)
    .eq("user_id", claim.userId)
    .eq("status", LOCAL_CLAIMED_JOB_STATUS)
    .eq("retry_count", claim.dispatchCycle)
    .is("backend_job_id", null)
    .not("upload_completed_at", "is", null)
    .select("id")
    .maybeSingle();
  if (error) throw new AmbiguousBackendDispatch();
  return data !== null;
}

async function persistBackendDispatchWithinReserve(
  supabaseUrl: string,
  serviceRoleKey: string,
  jobId: string,
  claim: ClaimedJob,
  envelope: BackendJobEnvelope,
  deadlineAt: number,
): Promise<boolean> {
  const budgetMs = boundedTimeoutMs(
    deadlineAt,
    EDGE_PROCESS_FAILURE_PERSIST_RESERVE_MS,
  );
  if (budgetMs === 0) return false;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), budgetMs);
  try {
    return await persistBackendDispatch(
      serviceClient(
        supabaseUrl,
        serviceRoleKey,
        controller.signal,
        deadlineAt,
      ),
      jobId,
      claim,
      envelope,
    );
  } catch {
    console.error("Backend identity persistence failed");
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

async function persistDispatchFailureWithinReserve(
  supabaseUrl: string,
  serviceRoleKey: string,
  jobId: string,
  claim: ClaimedJob,
  publicError: EdgePublicError,
  deadlineAt: number,
): Promise<boolean> {
  const budgetMs = boundedTimeoutMs(
    deadlineAt,
    EDGE_PROCESS_FAILURE_PERSIST_RESERVE_MS,
  );
  if (budgetMs === 0) return false;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), budgetMs);
  try {
    return await persistClaimFailure(
      serviceClient(
        supabaseUrl,
        serviceRoleKey,
        controller.signal,
        deadlineAt,
      ),
      jobId,
      claim,
      publicError,
    );
  } catch {
    console.error("Pre-dispatch timeout persistence failed");
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

async function releaseBackendDispatchArmWithinReserve(
  supabaseUrl: string,
  serviceRoleKey: string,
  jobId: string,
  claim: ClaimedJob,
  deadlineAt: number,
): Promise<boolean> {
  const budgetMs = boundedTimeoutMs(
    deadlineAt,
    EDGE_PROCESS_FAILURE_PERSIST_RESERVE_MS,
  );
  if (budgetMs === 0) return false;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), budgetMs);
  try {
    return await releaseBackendDispatchArm(
      serviceClient(
        supabaseUrl,
        serviceRoleKey,
        controller.signal,
        deadlineAt,
      ),
      jobId,
      claim,
    );
  } catch {
    console.error("Backend dispatch re-arm persistence failed");
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

interface ReconcileSummary {
  selected: number;
  backendQueries: number;
  active: number;
  terminal: number;
  waiting: number;
  lost: number;
  invalid: number;
  workerError: boolean;
}

interface DispatchRecoverySummary {
  selected: number;
  nudged: number;
  ambiguous: number;
  workerError: boolean;
}

interface StaleStartSummary {
  expired: number;
  workerError: boolean;
}

async function expireStaleStarts(
  supabaseUrl: string,
  serviceRoleKey: string,
  deadlineAt: number,
  signal: AbortSignal,
): Promise<StaleStartSummary> {
  try {
    const supabase = serviceClient(
      supabaseUrl,
      serviceRoleKey,
      signal,
      deadlineAt,
    );
    const { data, error } = await supabase.rpc(
      "expire_stale_extract_job_starts",
      { p_limit: 8 },
    ).abortSignal(signal);
    if (error || !Number.isInteger(data) || (data as number) < 0) {
      return { expired: 0, workerError: true };
    }
    return { expired: data as number, workerError: false };
  } catch {
    return { expired: 0, workerError: true };
  }
}

async function runDispatchRecovery(
  supabaseUrl: string,
  serviceRoleKey: string,
  anonKey: string,
  internalSecret: string,
  deadlineAt: number,
  signal: AbortSignal,
): Promise<DispatchRecoverySummary> {
  const externalDeadlineAt = deadlineAt -
    EDGE_SCHEDULER_PERSIST_RESERVE_MS;
  const supabase = serviceClient(
    supabaseUrl,
    serviceRoleKey,
    signal,
    deadlineAt,
  );
  const summary: DispatchRecoverySummary = {
    selected: 0,
    nudged: 0,
    ambiguous: 0,
    workerError: false,
  };
  if (!anonKey || !internalSecret) return { ...summary, workerError: true };
  try {
    const now = Date.now();
    const recoveryBefore = new Date(
      now - EDGE_PROCESS_TOTAL_TIMEOUT_MS,
    ).toISOString();
    const queuedBefore = new Date(
      now - EDGE_START_TOTAL_TIMEOUT_MS,
    ).toISOString();
    const [processing, queued] = await Promise.all([
      supabase.from("extract_jobs")
        .select("id, updated_at")
        .eq("status", LOCAL_CLAIMED_JOB_STATUS)
        .is("backend_job_id", null)
        .not("user_id", "is", null)
        .not("upload_completed_at", "is", null)
        .is("payload_scrubbed_at", null)
        .gte("retry_count", 0)
        .lt("retry_count", EDGE_MAX_DISPATCH_CYCLES)
        .lte("updated_at", recoveryBefore)
        .order("updated_at", { ascending: true })
        .limit(EDGE_DISPATCH_RECOVERY_BATCH_SIZE),
      supabase.from("extract_jobs")
        .select("id, updated_at")
        .eq("status", "queued")
        .eq("retry_count", 0)
        .is("backend_job_id", null)
        .not("user_id", "is", null)
        .not("upload_completed_at", "is", null)
        .is("payload_scrubbed_at", null)
        .lte("updated_at", queuedBefore)
        .order("updated_at", { ascending: true })
        .limit(EDGE_DISPATCH_RECOVERY_BATCH_SIZE),
    ]);
    if (processing.error || queued.error) {
      return { ...summary, workerError: true };
    }
    const rows = [
      ...(Array.isArray(processing.data) ? processing.data : []),
      ...(Array.isArray(queued.data) ? queued.data : []),
    ];
    const candidates = rows.map((row) => {
      if (!row || typeof row !== "object" || Array.isArray(row)) return null;
      const record = row as Record<string, unknown>;
      return isLocalJobId(record.id) &&
          typeof record.updated_at === "string" &&
          Number.isFinite(Date.parse(record.updated_at))
        ? { id: record.id, updatedAt: record.updated_at }
        : null;
    });
    if (candidates.some((candidate) => candidate === null)) {
      return { ...summary, workerError: true };
    }
    const selected = candidates
      .filter((candidate): candidate is { id: string; updatedAt: string } =>
        candidate !== null
      )
      .sort((left, right) =>
        Date.parse(left.updatedAt) - Date.parse(right.updatedAt) ||
        left.id.localeCompare(right.id)
      )
      .slice(0, EDGE_DISPATCH_RECOVERY_BATCH_SIZE);
    // Schedule heavy download/create work in separate bounded Edge
    // invocations. The scheduler itself only sends small oldest-first nudges;
    // each downstream claim is protected by the job snapshot CAS.
    for (const candidate of selected) {
      if (
        signal.aborted ||
        remainingBudgetMs(externalDeadlineAt) <
          EDGE_DISPATCH_ATTEMPT_TIMEOUT_MS
      ) break;
      summary.selected += 1;
      const response = await fetchBoundedBytes(
        `${supabaseUrl}/functions/v1/extract-process`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${anonKey}`,
            apikey: anonKey,
            "X-Internal-Secret": internalSecret,
          },
          body: JSON.stringify({ job_id: candidate.id }),
        },
        {
          deadlineAt: externalDeadlineAt,
          timeoutMs: EDGE_DISPATCH_ATTEMPT_TIMEOUT_MS,
          maxResponseBytes: EDGE_MAX_DISPATCH_RESPONSE_BYTES,
          signal,
        },
      );
      if (response.ok) summary.nudged += 1;
      else summary.ambiguous += 1;

      // Rotate every selected snapshot after the bounded nudge. If the
      // downstream worker already claimed it, this updated_at CAS loses; if
      // the request failed or its detached work never began, the touch keeps
      // the same oldest row from starving all later pre-POST jobs.
      const { error: rotationError } = await supabase.from("extract_jobs")
        .update({ updated_at: new Date().toISOString() })
        .eq("id", candidate.id)
        .eq("updated_at", candidate.updatedAt)
        .in("status", ["queued", LOCAL_CLAIMED_JOB_STATUS])
        .is("backend_job_id", null)
        .not("user_id", "is", null)
        .not("upload_completed_at", "is", null)
        .is("payload_scrubbed_at", null)
        .gte("retry_count", 0)
        .lt("retry_count", EDGE_MAX_DISPATCH_CYCLES);
      if (rotationError) summary.workerError = true;
    }
    return summary;
  } catch {
    return { ...summary, workerError: true };
  }
}

async function runReconcileBatch(
  supabaseUrl: string,
  serviceRoleKey: string,
  outerDeadlineAt = Number.POSITIVE_INFINITY,
  outerSignal?: AbortSignal,
): Promise<ReconcileSummary> {
  const summary: ReconcileSummary = {
    selected: 0,
    backendQueries: 0,
    active: 0,
    terminal: 0,
    waiting: 0,
    lost: 0,
    invalid: 0,
    workerError: false,
  };
  const startedAt = Date.now();
  const deadlineAt = Math.min(
    outerDeadlineAt,
    startedAt + EDGE_RECONCILE_TOTAL_TIMEOUT_MS,
  );
  const externalDeadlineAt = deadlineAt -
    EDGE_RECONCILE_PERSIST_RESERVE_MS;
  const phaseBudgetMs = boundedTimeoutMs(
    deadlineAt,
    EDGE_RECONCILE_TOTAL_TIMEOUT_MS,
    startedAt,
  );
  if (phaseBudgetMs === 0 || outerSignal?.aborted) {
    return { ...summary, workerError: true };
  }
  const controller = new AbortController();
  const abortFromParent = () => controller.abort();
  outerSignal?.addEventListener("abort", abortFromParent, { once: true });
  const timeout = setTimeout(
    () => controller.abort(),
    phaseBudgetMs,
  );
  const supabase = serviceClient(
    supabaseUrl,
    serviceRoleKey,
    controller.signal,
    deadlineAt,
  );
  const config = backendConfig();

  try {
    const batch = await runClaimedReconcileBatch({
      now: () => Date.now(),
      claimFairCandidates: async (limit, signal) => {
        // The database atomically leases and rotates a fair per-owner batch.
        // Concurrent cron invocations cannot spend the same observation slot.
        const result = await supabase.rpc(
          "claim_extract_jobs_for_reconciliation",
          { p_limit: limit },
        ).abortSignal(signal);
        if (result.error || !Array.isArray(result.data)) {
          throw new Error("reconcile_claim_failed");
        }
        return result.data;
      },
      observe: async (job, observedAt, signal) => {
        if (!config || signal.aborted) {
          throw new Error("backend_config_unavailable");
        }
        return await reconcileActiveJob(job, {
          readBackendStatus: (scopedJob) =>
            requestBackendJobStatus({
              backendBaseUrl: config.baseUrl,
              apiKey: config.apiKey,
              job: scopedJob,
              deadlineAt: externalDeadlineAt,
              signal,
            }),
          compareAndSwap: (scopedJob, patch) =>
            compareAndSwapReconcilePatch(
              reconciliationClient(supabase),
              scopedJob,
              patch,
            ),
        }, { nowMs: observedAt, forceBackendCheck: true });
      },
    }, { externalDeadlineAt, signal: controller.signal });
    Object.assign(summary, batch);
  } catch {
    summary.workerError = true;
  } finally {
    clearTimeout(timeout);
    outerSignal?.removeEventListener("abort", abortFromParent);
  }
  console.info(
    `Extract reconcile worker selected=${summary.selected} backend_queries=${summary.backendQueries} active=${summary.active} terminal=${summary.terminal} waiting=${summary.waiting} lost=${summary.lost} invalid=${summary.invalid}`,
  );
  return summary;
}

function productionProcessDependencies(): ProcessHandlerDependencies {
  const runtime = (globalThis as typeof globalThis & {
    EdgeRuntime?: { waitUntil?: (promise: Promise<unknown>) => void };
  }).EdgeRuntime;
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ??
    Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? "";
  const internalSecret = Deno.env.get("EXTRACT_INTERNAL_SECRET") ?? "";
  const client = (context: ProcessOperationContext, persistence = false) =>
    serviceClient(
      supabaseUrl,
      serviceRoleKey,
      context.signal,
      persistence ? context.deadlineAt : context.workDeadlineAt,
    );
  const handleMaintenance = createMaintenanceHandler({
    clock: {
      now: () => Date.now(),
      monotonicNow: () => performance.now(),
    },
    setTimer: (callback, milliseconds) => setTimeout(callback, milliseconds),
    clearTimer: (timer) => clearTimeout(timer as number),
    configurationAvailable: () => Boolean(supabaseUrl && serviceRoleKey),
    runCleanup: async ({ deadlineAt, storageDeadlineAt, signal }) => {
      const persistenceClient = serviceClient(
        supabaseUrl,
        serviceRoleKey,
        signal,
        deadlineAt,
      );
      return await runCleanupWorker(
        serviceClient(
          supabaseUrl,
          serviceRoleKey,
          signal,
          storageDeadlineAt,
        ),
        { deadlineAt, signal, persistenceClient },
      );
    },
    expireStaleStarts: async ({ deadlineAt, signal }) =>
      await expireStaleStarts(
        supabaseUrl,
        serviceRoleKey,
        deadlineAt,
        signal,
      ),
    runReconciliation: async ({ deadlineAt, signal }) =>
      await runReconcileBatch(
        supabaseUrl,
        serviceRoleKey,
        deadlineAt,
        signal,
      ),
    runDispatchRecovery: async ({ deadlineAt, signal }) =>
      await runDispatchRecovery(
        supabaseUrl,
        serviceRoleKey,
        anonKey,
        internalSecret,
        deadlineAt,
        signal,
      ),
    recordRun: async (action, status, context) => {
      const { data, error } = await serviceClient(
        supabaseUrl,
        serviceRoleKey,
        context.signal,
        context.deadlineAt,
      ).rpc("record_extract_job_maintenance_run_v2", {
        p_action: action,
        p_status: status,
      });
      return !error && data === true;
    },
  });
  return {
    clock: {
      now: () => Date.now(),
      monotonicNow: () => performance.now(),
    },
    setTimer: (callback, milliseconds) => setTimeout(callback, milliseconds),
    clearTimer: (timer) => clearTimeout(timer as number),
    verifyInternalSecret: (presented) =>
      verifyInternalSecret(
        presented,
        Deno.env.get("EXTRACT_INTERNAL_SECRET"),
      ),
    readRequestBody: async (request, maximumBytes, deadlineAt, signal) => {
      const body = await readBoundedStream(
        request.body,
        maximumBytes,
        signal,
        deadlineAt,
      );
      return body.ok ? body.bytes : null;
    },
    database: {
      claim: async (jobId, context) =>
        await claimDispatchJob(client(context), jobId),
      arm: async (claim, context) =>
        await armBackendDispatchAttempt(
          client(context),
          claim.jobId,
          claim as ClaimedJob,
        ),
      persistAccepted: async (claim, envelope, context) =>
        await persistBackendDispatchWithinReserve(
          supabaseUrl,
          serviceRoleKey,
          claim.jobId,
          claim as ClaimedJob,
          envelope,
          context.deadlineAt,
        ),
      persistFailure: async (claim, publicError, context) =>
        await persistDispatchFailureWithinReserve(
          supabaseUrl,
          serviceRoleKey,
          claim.jobId,
          claim as ClaimedJob,
          publicError,
          context.deadlineAt,
        ),
      persistExpired: async (claim, tombstone, context) =>
        await persistClaimExpiredTombstone(
          client(context, true),
          claim.jobId,
          claim as ClaimedJob,
          tombstone,
        ),
      releaseRateLimit: async (claim, context) =>
        await releaseBackendDispatchArmWithinReserve(
          supabaseUrl,
          serviceRoleKey,
          claim.jobId,
          claim as ClaimedJob,
          context.deadlineAt,
        ),
    },
    storage: {
      prepareMultipart: async (claim, context) => {
        const names = await listStoredUploads(
          supabaseUrl,
          serviceRoleKey,
          claim.jobId,
          claim.fileCount,
          context.workDeadlineAt,
          context.signal,
        );
        return await downloadStoredUploads(
          supabaseUrl,
          serviceRoleKey,
          claim.jobId,
          names,
          context.workDeadlineAt,
          context.signal,
        );
      },
    },
    backendConfig,
    backendFetch: fetch,
    sleep: (milliseconds, signal) =>
      delayWithinDeadline(
        milliseconds,
        Date.now() + Math.max(0, milliseconds),
        signal,
      ),
    waitUntil: (promise) => {
      if (typeof runtime?.waitUntil === "function") runtime.waitUntil(promise);
      else void promise;
    },
    handleMaintenance,
  };
}

export const handleExtractProcess = createExtractProcessHandler(
  productionProcessDependencies(),
);

/**
 * Publishes the maintenance endpoint and the existing internal secret into
 * Vault so the server-side cron schedules can invoke this function without the
 * secret ever leaving the server. The value is read from the runtime
 * environment only; it is never logged and never rotated here.
 */
async function syncMaintenanceVault(): Promise<void> {
  const supabaseUrl = (Deno.env.get("SUPABASE_URL") ?? "").trim();
  const serviceRoleKey = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "")
    .trim();
  const internalSecret = (Deno.env.get("EXTRACT_INTERNAL_SECRET") ?? "").trim();
  if (!supabaseUrl || !serviceRoleKey || !internalSecret) return;
  try {
    const { data, error } = await createClient<Database>(
      supabaseUrl,
      serviceRoleKey,
    ).rpc("sync_extract_maintenance_vault", {
      p_url: `${
        supabaseUrl.replace(/\/+$/, "")
      }/functions/v1/extract-process`,
      p_secret: internalSecret,
    });
    if (error || data !== true) {
      console.warn("Maintenance vault sync did not complete");
    }
  } catch {
    console.warn("Maintenance vault sync failed");
  }
}

if (import.meta.main) {
  void syncMaintenanceVault();
  serve(handleExtractProcess);
}
