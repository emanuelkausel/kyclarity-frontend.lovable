/**
 * Bounded, retryable cleanup worker for extraction uploads and retained jobs.
 *
 * The database owns eligibility, leases and retention. This module only
 * deletes objects below a claimed job UUID prefix and acknowledges the lease.
 * It never stores or logs object names, result payloads or provider errors.
 */

import type { Database } from "../../../src/integrations/supabase/types.ts";
import {
  boundedTimeoutMs,
  EDGE_CLEANUP_BATCH_SIZE,
  EDGE_CLEANUP_PERSIST_RESERVE_MS,
  EDGE_CLEANUP_TOTAL_TIMEOUT_MS,
} from "./job_contract.ts";

export const CLEANUP_BUCKET = "extract-uploads";
export const CLEANUP_BATCH_SIZE = EDGE_CLEANUP_BATCH_SIZE;
export const CLEANUP_LIST_PAGE_SIZE = 100;
export const CLEANUP_MAX_OBJECTS_PER_LEASE = 400;
export const CLEANUP_MAX_PREFIX_DEPTH = 4;
export const CLEANUP_MAX_LIST_CALLS_PER_LEASE = 12;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const CLEANUP_FAILURE_CODES = [
  "storage_list_failed",
  "storage_delete_failed",
  "storage_verify_failed",
  "storage_entry_invalid",
  "completion_write_failed",
] as const;

export type CleanupFailureCode = (typeof CLEANUP_FAILURE_CODES)[number];
export type CleanupCompletionDecision = "completed" | "stale" | "lost";

type CleanupRpcName =
  | "claim_extract_job_cleanup"
  | "complete_extract_job_storage_cleanup"
  | "fail_extract_job_storage_cleanup"
  | "purge_retained_extract_jobs";
type CleanupRpcDefinition<Name extends CleanupRpcName> =
  Database["public"]["Functions"][Name];
type CleanupRpcArgs<Name extends CleanupRpcName> = CleanupRpcDefinition<
  Name
>["Args"];
type CleanupRpcReturns<Name extends CleanupRpcName> = CleanupRpcDefinition<
  Name
>["Returns"];

interface CleanupRpcResponse<Name extends CleanupRpcName> {
  data: CleanupRpcReturns<Name> | null;
  error: unknown;
}

interface CleanupRpcQuery<Name extends CleanupRpcName>
  extends PromiseLike<CleanupRpcResponse<Name>> {
  abortSignal(signal: AbortSignal): CleanupRpcQuery<Name>;
}

interface CleanupStorageBucket {
  list(
    prefix: string,
    options: {
      limit: number;
      offset: number;
      sortBy: { column: "name"; order: "asc" };
    },
  ): PromiseLike<{ data: StorageEntry[] | null; error: unknown }>;
  remove(
    paths: string[],
  ): PromiseLike<{ data?: StorageEntry[] | null; error: unknown }>;
}

/** Narrow structural surface used from the service-role Supabase client. */
export interface CleanupSupabaseClient {
  rpc<Name extends CleanupRpcName>(
    name: Name,
    args: CleanupRpcArgs<Name>,
  ): CleanupRpcQuery<Name>;
  storage: {
    from(bucket: string): CleanupStorageBucket;
  };
}

export interface CleanupLease {
  jobId: string;
  leaseToken: string;
  jobUpdatedAt: string;
  attemptCount: number;
  ownerless: boolean;
}

export interface StorageEntry {
  name?: unknown;
  /** Supabase returns null for a virtual folder and a UUID for an object. */
  id?: unknown;
  metadata?: unknown;
}

export interface CleanupGateway {
  claim(input: {
    workerId: string;
    preferredJobId: string | null;
    limit: number;
  }, signal: AbortSignal): Promise<CleanupLease[]>;
  list(
    prefix: string,
    limit: number,
    offset: number,
    signal: AbortSignal,
  ): Promise<StorageEntry[]>;
  remove(paths: string[], signal: AbortSignal): Promise<boolean>;
  complete(
    lease: CleanupLease,
    signal: AbortSignal,
  ): Promise<CleanupCompletionDecision>;
  fail(
    lease: CleanupLease,
    code: CleanupFailureCode,
    signal: AbortSignal,
  ): Promise<boolean>;
  purge(limit: number, signal: AbortSignal): Promise<number>;
}

export interface CleanupSummary {
  claimed: number;
  completed: number;
  alreadyAbsent: number;
  failed: number;
  stale: number;
  lost: number;
  purged: number;
  workerError: boolean;
}

type StorageCleanupResult =
  | { ok: true; alreadyAbsent: boolean }
  | { ok: false; code: CleanupFailureCode };

function emptySummary(): CleanupSummary {
  return {
    claimed: 0,
    completed: 0,
    alreadyAbsent: 0,
    failed: 0,
    stale: 0,
    lost: 0,
    purged: 0,
    workerError: false,
  };
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

function isTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 64) return false;
  return Number.isFinite(Date.parse(value));
}

function containsAsciiControlCharacter(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0);
    if (codePoint !== undefined && (codePoint <= 0x1f || codePoint === 0x7f)) {
      return true;
    }
  }
  return false;
}

/** A listed name must remain one path segment below the already validated prefix. */
export function isSafeStorageEntryName(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 255 &&
    value !== "." &&
    value !== ".." &&
    !value.includes("/") &&
    !value.includes("\\") &&
    !containsAsciiControlCharacter(value)
  );
}

export function parseCleanupLeases(value: unknown): CleanupLease[] {
  if (!Array.isArray(value)) throw new Error("invalid_cleanup_claim");
  return value.map((candidate) => {
    if (
      candidate == null || typeof candidate !== "object" ||
      Array.isArray(candidate)
    ) {
      throw new Error("invalid_cleanup_claim");
    }
    const row = candidate as Record<string, unknown>;
    if (
      !isUuid(row.job_id) ||
      !isUuid(row.lease_token) ||
      !isTimestamp(row.job_updated_at) ||
      !Number.isInteger(row.attempt_count) ||
      (row.attempt_count as number) < 1 ||
      typeof row.ownerless !== "boolean"
    ) {
      throw new Error("invalid_cleanup_claim");
    }
    return {
      jobId: row.job_id,
      leaseToken: row.lease_token,
      jobUpdatedAt: row.job_updated_at,
      attemptCount: row.attempt_count as number,
      ownerless: row.ownerless,
    };
  });
}

async function enumerateObjectPaths(
  gateway: CleanupGateway,
  rootPrefix: string,
  signal: AbortSignal,
): Promise<
  { ok: true; paths: string[] } | { ok: false; code: CleanupFailureCode }
> {
  const pending: Array<{ prefix: string; depth: number }> = [{
    prefix: rootPrefix,
    depth: 0,
  }];
  const visited = new Set<string>();
  const paths: string[] = [];
  let listCalls = 0;

  while (pending.length > 0) {
    if (signal.aborted) return { ok: false, code: "storage_list_failed" };
    const current = pending.shift()!;
    if (visited.has(current.prefix)) {
      return { ok: false, code: "storage_entry_invalid" };
    }
    visited.add(current.prefix);

    for (let offset = 0;; offset += CLEANUP_LIST_PAGE_SIZE) {
      listCalls += 1;
      if (listCalls > CLEANUP_MAX_LIST_CALLS_PER_LEASE || signal.aborted) {
        return { ok: false, code: "storage_entry_invalid" };
      }
      let entries: StorageEntry[];
      try {
        entries = await gateway.list(
          current.prefix,
          CLEANUP_LIST_PAGE_SIZE,
          offset,
          signal,
        );
      } catch {
        return { ok: false, code: "storage_list_failed" };
      }
      if (!Array.isArray(entries)) {
        return { ok: false, code: "storage_list_failed" };
      }

      for (const entry of entries) {
        if (
          entry == null || typeof entry !== "object" ||
          !isSafeStorageEntryName(entry.name)
        ) {
          return { ok: false, code: "storage_entry_invalid" };
        }
        const path = `${current.prefix}/${entry.name}`;
        // A null id is the documented folder marker. Missing ids in historical
        // list responses are treated as objects, never guessed to be folders.
        if (entry.id === null) {
          if (current.depth >= CLEANUP_MAX_PREFIX_DEPTH) {
            return { ok: false, code: "storage_entry_invalid" };
          }
          pending.push({ prefix: path, depth: current.depth + 1 });
        } else {
          paths.push(path);
          if (paths.length > CLEANUP_MAX_OBJECTS_PER_LEASE) {
            return { ok: false, code: "storage_entry_invalid" };
          }
        }
      }

      if (entries.length < CLEANUP_LIST_PAGE_SIZE) break;
    }
  }

  return { ok: true, paths };
}

async function cleanupStoragePrefix(
  gateway: CleanupGateway,
  jobId: string,
  signal: AbortSignal,
): Promise<StorageCleanupResult> {
  const initial = await enumerateObjectPaths(gateway, jobId, signal);
  if (initial.ok === false) return initial;
  if (initial.paths.length === 0) return { ok: true, alreadyAbsent: true };

  for (
    let offset = 0;
    offset < initial.paths.length;
    offset += CLEANUP_LIST_PAGE_SIZE
  ) {
    if (signal.aborted) {
      return { ok: false, code: "storage_delete_failed" };
    }
    try {
      if (
        !await gateway.remove(
          initial.paths.slice(offset, offset + CLEANUP_LIST_PAGE_SIZE),
          signal,
        )
      ) {
        return { ok: false, code: "storage_delete_failed" };
      }
    } catch {
      return { ok: false, code: "storage_delete_failed" };
    }
  }

  const remaining = await enumerateObjectPaths(gateway, jobId, signal);
  if (remaining.ok === false) {
    return { ok: false, code: "storage_verify_failed" };
  }
  if (remaining.paths.length > 0) {
    return { ok: false, code: "storage_verify_failed" };
  }
  return { ok: true, alreadyAbsent: false };
}

/**
 * Execute one bounded queue batch. Database CAS decisions remain authoritative;
 * a stale lease never deletes or rewrites the job row.
 */
export async function executeCleanupBatch(
  gateway: CleanupGateway,
  input: {
    workerId: string;
    preferredJobId?: string | null;
    limit?: number;
    deadlineAt?: number;
    signal?: AbortSignal;
  },
): Promise<CleanupSummary> {
  const summary = emptySummary();
  const deadlineAt = Math.min(
    input.deadlineAt ?? Number.POSITIVE_INFINITY,
    Date.now() + EDGE_CLEANUP_TOTAL_TIMEOUT_MS,
  );
  const timeoutMs = boundedTimeoutMs(
    deadlineAt,
    EDGE_CLEANUP_TOTAL_TIMEOUT_MS,
  );
  if (timeoutMs === 0 || input.signal?.aborted) {
    return { ...summary, workerError: true };
  }
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = input.signal
    ? AbortSignal.any([input.signal, timeoutSignal])
    : timeoutSignal;
  const externalDeadlineAt = deadlineAt - EDGE_CLEANUP_PERSIST_RESERVE_MS;
  const externalTimeoutMs = boundedTimeoutMs(
    externalDeadlineAt,
    EDGE_CLEANUP_TOTAL_TIMEOUT_MS - EDGE_CLEANUP_PERSIST_RESERVE_MS,
  );
  if (externalTimeoutMs === 0) {
    return { ...summary, workerError: true };
  }
  const externalTimeoutSignal = AbortSignal.timeout(externalTimeoutMs);
  const externalSignal = AbortSignal.any([signal, externalTimeoutSignal]);
  const limit = Math.max(
    1,
    Math.min(16, Math.trunc(input.limit ?? CLEANUP_BATCH_SIZE)),
  );
  if (!isUuid(input.workerId)) return { ...summary, workerError: true };
  if (input.preferredJobId != null && !isUuid(input.preferredJobId)) {
    return { ...summary, workerError: true };
  }

  const purgeDuePayloads = async (
    operationSignal: AbortSignal,
  ): Promise<void> => {
    if (operationSignal.aborted) {
      summary.workerError = true;
      return;
    }
    try {
      summary.purged += await gateway.purge(limit * 4, operationSignal);
    } catch {
      summary.workerError = true;
    }
  };

  // Enforce database payload TTLs before any Storage call can block this
  // worker. A second pass below observes completed Storage leases immediately.
  await purgeDuePayloads(externalSignal);

  let leases: CleanupLease[];
  try {
    leases = await gateway.claim(
      {
        workerId: input.workerId,
        preferredJobId: input.preferredJobId ?? null,
        limit,
      },
      externalSignal,
    );
  } catch {
    return { ...summary, workerError: true };
  }
  summary.claimed = leases.length;

  for (const lease of leases) {
    if (signal.aborted || externalSignal.aborted) {
      summary.workerError = true;
      break;
    }
    const storageResult = await cleanupStoragePrefix(
      gateway,
      lease.jobId,
      externalSignal,
    );
    if (storageResult.ok === false) {
      summary.failed += 1;
      try {
        await gateway.fail(lease, storageResult.code, signal);
      } catch {
        summary.workerError = true;
      }
      continue;
    }

    let decision: CleanupCompletionDecision;
    try {
      decision = await gateway.complete(lease, signal);
    } catch {
      summary.failed += 1;
      summary.workerError = true;
      try {
        await gateway.fail(lease, "completion_write_failed", signal);
      } catch {
        // The bounded database lease will expire and make this retryable.
      }
      continue;
    }
    if (decision === "completed") {
      summary.completed += 1;
      if (storageResult.alreadyAbsent) summary.alreadyAbsent += 1;
    } else if (decision === "stale") {
      summary.stale += 1;
    } else {
      summary.lost += 1;
    }
  }

  if (leases.length > 0) await purgeDuePayloads(signal);
  return summary;
}

export function createSupabaseCleanupGateway(
  supabase: CleanupSupabaseClient,
  persistenceSupabase: CleanupSupabaseClient = supabase,
): CleanupGateway {
  return {
    async claim({ workerId, preferredJobId, limit }, signal) {
      if (signal.aborted) throw new Error("cleanup_aborted");
      const { data, error } = await persistenceSupabase.rpc(
        "claim_extract_job_cleanup",
        {
          p_worker_id: workerId,
          // The generated type omits the nullable variant; the SQL default is
          // NULL, so an absent key and an explicit NULL are equivalent.
          ...(preferredJobId ? { p_preferred_job_id: preferredJobId } : {}),
          p_limit: limit,
        },
      ).abortSignal(signal);
      if (error) throw new Error("cleanup_claim_failed");
      return parseCleanupLeases(data ?? []);
    },
    async list(prefix, limit, offset, signal) {
      if (signal.aborted) throw new Error("cleanup_aborted");
      const { data, error } = await supabase.storage.from(CLEANUP_BUCKET).list(
        prefix,
        {
          limit,
          offset,
          sortBy: { column: "name", order: "asc" },
        },
      );
      if (error || !Array.isArray(data)) throw new Error("storage_list_failed");
      return data;
    },
    async remove(paths, signal) {
      if (signal.aborted) throw new Error("cleanup_aborted");
      const { error } = await supabase.storage.from(CLEANUP_BUCKET).remove(
        paths,
      );
      return !error;
    },
    async complete(lease, signal) {
      if (signal.aborted) throw new Error("cleanup_aborted");
      const { data, error } = await persistenceSupabase.rpc(
        "complete_extract_job_storage_cleanup",
        {
          p_job_id: lease.jobId,
          p_lease_token: lease.leaseToken,
          p_job_updated_at: lease.jobUpdatedAt,
        },
      ).abortSignal(signal);
      if (
        error || typeof data !== "string" ||
        !["completed", "stale", "lost"].includes(data)
      ) {
        throw new Error("cleanup_completion_failed");
      }
      return data as CleanupCompletionDecision;
    },
    async fail(lease, code, signal) {
      if (signal.aborted) throw new Error("cleanup_aborted");
      const { data, error } = await persistenceSupabase.rpc(
        "fail_extract_job_storage_cleanup",
        {
          p_job_id: lease.jobId,
          p_lease_token: lease.leaseToken,
          p_error_code: code,
        },
      ).abortSignal(signal);
      if (error || typeof data !== "boolean") {
        throw new Error("cleanup_failure_write_failed");
      }
      return data;
    },
    async purge(limit, signal) {
      if (signal.aborted) throw new Error("cleanup_aborted");
      const { data, error } = await persistenceSupabase.rpc(
        "purge_retained_extract_jobs",
        {
          p_limit: limit,
        },
      ).abortSignal(signal);
      if (
        error || typeof data !== "number" || !Number.isInteger(data) || data < 0
      ) {
        throw new Error("cleanup_purge_failed");
      }
      return data;
    },
  };
}

export async function runCleanupWorker(
  supabase: CleanupSupabaseClient,
  options: {
    preferredJobId?: string | null;
    limit?: number;
    deadlineAt?: number;
    signal?: AbortSignal;
    persistenceClient?: CleanupSupabaseClient;
  } = {},
): Promise<CleanupSummary> {
  const summary = await executeCleanupBatch(
    createSupabaseCleanupGateway(supabase, options.persistenceClient),
    {
      workerId: crypto.randomUUID(),
      preferredJobId: options.preferredJobId,
      limit: options.limit,
      deadlineAt: options.deadlineAt,
      signal: options.signal,
    },
  );
  if (summary.workerError) {
    console.error("Extract cleanup worker encountered a bounded error");
  }
  if (summary.claimed > 0 || summary.purged > 0) {
    console.info(
      `Extract cleanup worker claimed=${summary.claimed} completed=${summary.completed} ` +
        `already_absent=${summary.alreadyAbsent} failed=${summary.failed} ` +
        `stale=${summary.stale} lost=${summary.lost} purged=${summary.purged}`,
    );
  }
  return summary;
}
