import {
  cleanupCapacityHasMissedCycleReserve,
  COMPLETED_RESULT_RETENTION_MS,
  deriveAdmissionCapacity,
  EDGE_ADMISSION_GLOBAL_LIMIT,
  EDGE_ADMISSION_PER_USER_LIMIT,
  EDGE_ADMISSION_RETRY_AFTER_SECONDS,
  EDGE_CLIENT_REPLAY_WINDOW_MS,
  IDEMPOTENCY_TOMBSTONE_TTL_MS,
  MINIMUM_TOMBSTONE_TTL_MS,
  REQUIRED_OBSERVATIONS_PER_JOB,
  RESERVED_MISSED_CLEANUP_CYCLES,
  RESERVED_MISSED_RECONCILE_CYCLES,
  RESERVED_PERSISTENCE_CYCLES,
} from "./capacity_contract.ts";
import {
  BROWSER_POLL_TIMEOUT_MS,
  EDGE_CLEANUP_BATCH_SIZE,
  EDGE_CLEANUP_SCHEDULER_CADENCE_MS,
  EDGE_RECONCILE_BATCH_SIZE,
  EDGE_RECONCILE_SCHEDULER_CADENCE_MS,
  EDGE_START_TOTAL_TIMEOUT_MS,
} from "./job_contract.ts";

function assert(
  condition: unknown,
  message = "assertion failed",
): asserts condition {
  if (!condition) throw new Error(message);
}

function assertEquals(actual: unknown, expected: unknown): void {
  if (actual !== expected) {
    throw new Error(`expected ${String(expected)}, received ${String(actual)}`);
  }
}

Deno.test("admission capacity provides two fair sweeps plus missed-cycle reserve", () => {
  const capacity = deriveAdmissionCapacity();
  assertEquals(COMPLETED_RESULT_RETENTION_MS, 900_000);
  assertEquals(EDGE_RECONCILE_SCHEDULER_CADENCE_MS, 60_000);
  assertEquals(EDGE_RECONCILE_BATCH_SIZE, 3);
  assertEquals(capacity.nominalCycles, 15);
  assertEquals(RESERVED_MISSED_RECONCILE_CYCLES, 1);
  assertEquals(RESERVED_PERSISTENCE_CYCLES, 2);
  assertEquals(REQUIRED_OBSERVATIONS_PER_JOB, 2);
  assertEquals(capacity.usableCycles, 12);
  assertEquals(capacity.cyclesPerSweep, 6);
  assertEquals(EDGE_ADMISSION_GLOBAL_LIMIT, 18);
  assertEquals(EDGE_ADMISSION_PER_USER_LIMIT, 6);
  assertEquals(EDGE_ADMISSION_RETRY_AFTER_SECONDS, 60);
  assert(
    capacity.cyclesPerSweep * REQUIRED_OBSERVATIONS_PER_JOB +
        RESERVED_MISSED_RECONCILE_CYCLES + RESERVED_PERSISTENCE_CYCLES <=
      capacity.nominalCycles,
  );
});

Deno.test("two-hour tombstone exceeds the entire rounded replay window and reserve", () => {
  assert(
    BROWSER_POLL_TIMEOUT_MS + EDGE_START_TOTAL_TIMEOUT_MS <=
      EDGE_CLIENT_REPLAY_WINDOW_MS,
    "rounded replay window must contain start plus all browser observations",
  );
  assertEquals(MINIMUM_TOMBSTONE_TTL_MS, 4_200_000);
  assertEquals(IDEMPOTENCY_TOMBSTONE_TTL_MS, 7_200_000);
  assert(IDEMPOTENCY_TOMBSTONE_TTL_MS > MINIMUM_TOMBSTONE_TTL_MS);
});

Deno.test("cleanup drains current arrivals plus one entirely missed cycle", () => {
  assertEquals(EDGE_CLEANUP_SCHEDULER_CADENCE_MS, 60_000);
  assertEquals(RESERVED_MISSED_CLEANUP_CYCLES, 1);
  assertEquals(EDGE_CLEANUP_BATCH_SIZE, 6);
  assert(cleanupCapacityHasMissedCycleReserve());
});

Deno.test("capacity derivation rejects invalid and insufficient windows", () => {
  for (const args of [[0, 60_000, 3], [900_000, 0, 3], [900_000, 60_000, 0]]) {
    let threw = false;
    try {
      deriveAdmissionCapacity(...args as [number, number, number]);
    } catch {
      threw = true;
    }
    assert(threw);
  }
  let insufficient = false;
  try {
    deriveAdmissionCapacity(3 * 60_000, 60_000, 3);
  } catch {
    insufficient = true;
  }
  assert(insufficient);
});
