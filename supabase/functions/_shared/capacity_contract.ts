import {
  EDGE_CLEANUP_BATCH_SIZE,
  EDGE_CLEANUP_SCHEDULER_CADENCE_MS,
  EDGE_RECONCILE_BATCH_SIZE,
  EDGE_RECONCILE_SCHEDULER_CADENCE_MS,
} from "./job_contract.ts";

/** Backend completed-result retention is intentionally unchanged. */
export const COMPLETED_RESULT_RETENTION_MS = 15 * 60_000;
/** One complete cron invocation may be absent without consuming capacity. */
export const RESERVED_MISSED_RECONCILE_CYCLES = 1;
/** Every job gets a second pass if its first bounded observation is transient. */
export const REQUIRED_OBSERVATIONS_PER_JOB = 2;
/** Keep two final cycles for persistence and clock-boundary scheduling. */
export const RESERVED_PERSISTENCE_CYCLES = 2;
/** Cleanup may lose one complete invocation and catch up on the next one. */
export const RESERVED_MISSED_CLEANUP_CYCLES = 1;

export interface AdmissionCapacity {
  nominalCycles: number;
  usableCycles: number;
  cyclesPerSweep: number;
  globalLimit: number;
}

/**
 * Derive observable load from measured scheduler work, never from demand.
 * With the production constants this is: 15 nominal cycles - 1 missed - 2
 * persistence cycles = 12; two observations require two six-cycle sweeps;
 * 6 cycles * 3 jobs = 18 globally observable jobs.
 */
export function deriveAdmissionCapacity(
  retentionMs = COMPLETED_RESULT_RETENTION_MS,
  cadenceMs = EDGE_RECONCILE_SCHEDULER_CADENCE_MS,
  batchSize = EDGE_RECONCILE_BATCH_SIZE,
): AdmissionCapacity {
  if (
    !Number.isSafeInteger(retentionMs) || retentionMs <= 0 ||
    !Number.isSafeInteger(cadenceMs) || cadenceMs <= 0 ||
    !Number.isSafeInteger(batchSize) || batchSize <= 0
  ) throw new Error("invalid_capacity_contract");

  const nominalCycles = Math.floor(retentionMs / cadenceMs);
  const usableCycles = nominalCycles - RESERVED_MISSED_RECONCILE_CYCLES -
    RESERVED_PERSISTENCE_CYCLES;
  const cyclesPerSweep = Math.floor(
    usableCycles / REQUIRED_OBSERVATIONS_PER_JOB,
  );
  if (cyclesPerSweep < 1) throw new Error("insufficient_capacity_window");
  return {
    nominalCycles,
    usableCycles,
    cyclesPerSweep,
    globalLimit: cyclesPerSweep * batchSize,
  };
}

export const EDGE_ADMISSION_GLOBAL_LIMIT = deriveAdmissionCapacity()
  .globalLimit;
// Two batches per owner allow useful parallel work while bounding any one
// account to one third of the globally observable set.
export const EDGE_ADMISSION_PER_USER_LIMIT = EDGE_RECONCILE_BATCH_SIZE * 2;
export const EDGE_ADMISSION_RETRY_AFTER_SECONDS =
  EDGE_RECONCILE_SCHEDULER_CADENCE_MS / 1_000;

export function cleanupCapacityHasMissedCycleReserve(): boolean {
  return EDGE_CLEANUP_SCHEDULER_CADENCE_MS <=
      EDGE_RECONCILE_SCHEDULER_CADENCE_MS &&
    EDGE_CLEANUP_BATCH_SIZE >=
      EDGE_RECONCILE_BATCH_SIZE * (RESERVED_MISSED_CLEANUP_CYCLES + 1);
}

// The actual browser/start observation window is below 55 minutes. Round it
// upward, then reserve another 15 minutes for delayed persistence/clock skew.
export const EDGE_CLIENT_REPLAY_WINDOW_MS = 55 * 60_000;
export const TOMBSTONE_OPERATIONAL_RESERVE_MS = 15 * 60_000;
export const MINIMUM_TOMBSTONE_TTL_MS = EDGE_CLIENT_REPLAY_WINDOW_MS +
  TOMBSTONE_OPERATIONAL_RESERVE_MS;
export const IDEMPOTENCY_TOMBSTONE_TTL_MS = 2 * 60 * 60_000;
