import {
  CLEANUP_BATCH_SIZE,
  CLEANUP_MAX_LIST_CALLS_PER_LEASE,
  CLEANUP_MAX_OBJECTS_PER_LEASE,
  type CleanupFailureCode,
  type CleanupGateway,
  type CleanupLease,
  executeCleanupBatch,
  isSafeStorageEntryName,
  parseCleanupLeases,
} from "./cleanup.ts";
import { EDGE_CLEANUP_PERSIST_RESERVE_MS } from "./job_contract.ts";
import type {
  Database,
  Tables,
  TablesInsert,
  TablesUpdate,
} from "../../../src/integrations/supabase/types.ts";

type Equal<Left, Right> = (<Value>() => Value extends Left ? 1 : 2) extends
  (<Value>() => Value extends Right ? 1 : 2)
  ? (<Value>() => Value extends Right ? 1 : 2) extends
    (<Value>() => Value extends Left ? 1 : 2) ? true
  : false
  : false;
type Assert<Type extends true> = Type;

type ExpectedCleanupQueueRow = {
  created_at: string;
  job_id: string;
  purge_after: string;
  reason: string;
  storage_attempt_count: number;
  storage_completed_at: string | null;
  storage_job_updated_at: string | null;
  storage_last_error_code: string | null;
  storage_lease_expires_at: string | null;
  storage_lease_owner: string | null;
  storage_lease_token: string | null;
  storage_next_attempt_at: string;
  storage_state: string;
  tombstone_purge_after: string;
  updated_at: string;
};

type ExpectedCleanupQueueInsert = {
  created_at?: string;
  job_id: string;
  purge_after: string;
  reason: string;
  storage_attempt_count?: number;
  storage_completed_at?: string | null;
  storage_job_updated_at?: string | null;
  storage_last_error_code?: string | null;
  storage_lease_expires_at?: string | null;
  storage_lease_owner?: string | null;
  storage_lease_token?: string | null;
  storage_next_attempt_at?: string;
  storage_state?: string;
  tombstone_purge_after: string;
  updated_at?: string;
};

type ExpectedCleanupQueueUpdate = Partial<ExpectedCleanupQueueRow>;
type CleanupFunctions = Database["public"]["Functions"];
type ExtractJobMigrationFields = Pick<
  Tables<"extract_jobs">,
  | "backend_dispatched_at"
  | "backend_job_id"
  | "backend_last_checked_at"
  | "backend_terminal_at"
  | "payload_scrubbed_at"
  | "user_id"
>;

type _CleanupQueueRowMatchesMigration = Assert<
  Equal<Tables<"extract_job_cleanup_queue">, ExpectedCleanupQueueRow>
>;
type _CleanupQueueInsertMatchesMigration = Assert<
  Equal<TablesInsert<"extract_job_cleanup_queue">, ExpectedCleanupQueueInsert>
>;
type _CleanupQueueUpdateMatchesMigration = Assert<
  Equal<TablesUpdate<"extract_job_cleanup_queue">, ExpectedCleanupQueueUpdate>
>;
type _CleanupQueueRelationshipMatchesMigration = Assert<
  Equal<
    Database["public"]["Tables"]["extract_job_cleanup_queue"]["Relationships"],
    []
  >
>;
type _ExtractJobFieldsMatchMigration = Assert<
  Equal<
    ExtractJobMigrationFields,
    {
      backend_dispatched_at: string | null;
      backend_job_id: string | null;
      backend_last_checked_at: string | null;
      backend_terminal_at: string | null;
      payload_scrubbed_at: string | null;
      user_id: string | null;
    }
  >
>;
type _ClaimArgsMatchMigration = Assert<
  Equal<
    CleanupFunctions["claim_extract_job_cleanup"]["Args"],
    {
      p_limit?: number;
      p_preferred_job_id?: string | null;
      p_worker_id: string;
    }
  >
>;
type _ClaimResultMatchesMigration = Assert<
  Equal<
    CleanupFunctions["claim_extract_job_cleanup"]["Returns"],
    {
      attempt_count: number;
      job_id: string;
      job_updated_at: string;
      lease_token: string;
      ownerless: boolean;
    }[]
  >
>;
type _CompleteRpcMatchesMigration = Assert<
  Equal<
    CleanupFunctions["complete_extract_job_storage_cleanup"],
    {
      Args: {
        p_job_id: string;
        p_job_updated_at: string;
        p_lease_token: string;
      };
      Returns: string;
    }
  >
>;
type _FailRpcMatchesMigration = Assert<
  Equal<
    CleanupFunctions["fail_extract_job_storage_cleanup"],
    {
      Args: {
        p_error_code: string;
        p_job_id: string;
        p_lease_token: string;
      };
      Returns: boolean;
    }
  >
>;
type _PurgeRpcMatchesMigration = Assert<
  Equal<
    CleanupFunctions["purge_retained_extract_jobs"],
    { Args: { p_limit?: number }; Returns: number }
  >
>;
type _RetentionRpcMatchesMigration = Assert<
  Equal<
    CleanupFunctions["is_extract_job_payload_retained"],
    { Args: { p_job_id: string }; Returns: boolean }
  >
>;

function assertEquals(actual: unknown, expected: unknown): void {
  const actualJson = JSON.stringify(actual);
  const expectedJson = JSON.stringify(expected);
  if (actualJson !== expectedJson) {
    throw new Error(`expected ${expectedJson}, received ${actualJson}`);
  }
}

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

const WORKER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const JOB_A = "11111111-1111-4111-8111-111111111111";
const JOB_B = "22222222-2222-4222-8222-222222222222";
const LEASE_A = "33333333-3333-4333-8333-333333333333";
const LEASE_B = "44444444-4444-4444-8444-444444444444";
const UPDATED_AT = "2026-09-04T12:00:00.000Z";

function lease(
  jobId = JOB_A,
  leaseToken = LEASE_A,
  ownerless = true,
  attemptCount = 1,
): CleanupLease {
  return {
    jobId,
    leaseToken,
    jobUpdatedAt: UPDATED_AT,
    attemptCount,
    ownerless,
  };
}

function gateway(overrides: Partial<CleanupGateway> = {}): CleanupGateway {
  return {
    claim: async () => [],
    list: async () => [],
    remove: async () => true,
    complete: async () => "completed",
    fail: async () => true,
    purge: async () => 0,
    ...overrides,
  };
}

Deno.test("generated Supabase types expose the cleanup table and every cleanup RPC", () => {
  const cleanupRpcNames: Array<keyof CleanupFunctions> = [
    "claim_extract_job_cleanup",
    "complete_extract_job_storage_cleanup",
    "fail_extract_job_storage_cleanup",
    "is_extract_job_payload_retained",
    "purge_retained_extract_jobs",
  ];
  assertEquals(cleanupRpcNames.length, 5);
});

Deno.test("cleanup work has a small, explicit batch and enumeration ceiling", () => {
  assertEquals(CLEANUP_BATCH_SIZE, 6);
  assertEquals(CLEANUP_MAX_OBJECTS_PER_LEASE, 400);
  assertEquals(CLEANUP_MAX_LIST_CALLS_PER_LEASE, 12);
});

Deno.test("an already-aborted cleanup deadline performs no external I/O", async () => {
  const controller = new AbortController();
  controller.abort();
  let calls = 0;
  const result = await executeCleanupBatch(
    gateway({
      purge: async () => {
        calls += 1;
        return 0;
      },
      claim: async () => {
        calls += 1;
        return [];
      },
    }),
    { workerId: WORKER_ID, signal: controller.signal },
  );
  assertEquals(calls, 0);
  assertEquals(result.workerError, true);
});

Deno.test("cleanup aborts delayed in-flight storage I/O at its deadline", async () => {
  const observedSignals: AbortSignal[] = [];
  let listCalls = 0;
  let failureWrites = 0;
  const startedAt = Date.now();
  const result = await executeCleanupBatch(
    gateway({
      claim: async () => [lease()],
      list: (_prefix, _limit, _offset, signal) => {
        listCalls += 1;
        observedSignals.push(signal);
        return new Promise((_resolve, reject) => {
          signal.addEventListener(
            "abort",
            () => reject(new Error("synthetic_abort")),
            { once: true },
          );
        });
      },
      fail: async (_lease, _code, signal) => {
        assert(!signal.aborted, "persistence reserve was already exhausted");
        failureWrites += 1;
        return true;
      },
    }),
    {
      workerId: WORKER_ID,
      deadlineAt: Date.now() + EDGE_CLEANUP_PERSIST_RESERVE_MS + 15,
    },
  );
  assertEquals(listCalls, 1);
  assert(observedSignals[0]?.aborted === true, "cleanup signal did not abort");
  assert(Date.now() - startedAt < 500, "cleanup exceeded its work deadline");
  assertEquals(failureWrites, 1);
  assertEquals(result.failed, 1);
  assertEquals(result.workerError, false);
});

Deno.test("folder fanout cannot exceed the per-lease list-call budget", async () => {
  let listCalls = 0;
  let failure: CleanupFailureCode | null = null;
  const folders = Array.from({ length: 100 }, (_, index) => ({
    name: `folder-${index}`,
    id: null,
  }));
  const result = await executeCleanupBatch(
    gateway({
      claim: async () => [lease()],
      list: async (prefix, _limit, offset) => {
        listCalls += 1;
        return prefix === JOB_A && offset === 0 ? folders : [];
      },
      fail: async (_claimed, code) => {
        failure = code;
        return true;
      },
    }),
    { workerId: WORKER_ID },
  );
  assertEquals(listCalls, CLEANUP_MAX_LIST_CALLS_PER_LEASE);
  assertEquals(result.failed, 1);
  assertEquals(failure, "storage_entry_invalid");
});

Deno.test("cleanup claims preserve ownerless versus attributable state without payloads", () => {
  const parsed = parseCleanupLeases([
    {
      job_id: JOB_A,
      lease_token: LEASE_A,
      job_updated_at: UPDATED_AT,
      attempt_count: 1,
      ownerless: true,
    },
    {
      job_id: JOB_B,
      lease_token: LEASE_B,
      job_updated_at: UPDATED_AT,
      attempt_count: 2,
      ownerless: false,
    },
  ]);
  assertEquals(parsed, [lease(), lease(JOB_B, LEASE_B, false, 2)]);
  assertEquals(Object.keys(parsed[0]).sort(), [
    "attemptCount",
    "jobId",
    "jobUpdatedAt",
    "leaseToken",
    "ownerless",
  ]);
});

Deno.test("already absent storage completes idempotently without a delete call", async () => {
  let removeCalls = 0;
  let completed: CleanupLease | null = null;
  const result = await executeCleanupBatch(
    gateway({
      claim: async () => [lease()],
      list: async () => [],
      remove: async () => {
        removeCalls += 1;
        return true;
      },
      complete: async (claimed) => {
        completed = claimed;
        return "completed";
      },
    }),
    { workerId: WORKER_ID },
  );

  assertEquals(removeCalls, 0);
  assertEquals(completed, lease());
  assertEquals(result, {
    claimed: 1,
    completed: 1,
    alreadyAbsent: 1,
    failed: 0,
    stale: 0,
    lost: 0,
    purged: 0,
    workerError: false,
  });
});

Deno.test("due database payloads are purged before Storage work and rechecked after completion", async () => {
  const events: string[] = [];
  let purgeCalls = 0;
  const result = await executeCleanupBatch(
    gateway({
      purge: async () => {
        purgeCalls += 1;
        events.push(`purge-${purgeCalls}`);
        return purgeCalls;
      },
      claim: async () => {
        events.push("claim");
        return [lease()];
      },
      list: async () => {
        events.push("storage-list");
        return [];
      },
      complete: async () => {
        events.push("complete");
        return "completed";
      },
    }),
    { workerId: WORKER_ID },
  );

  assertEquals(events, [
    "purge-1",
    "claim",
    "storage-list",
    "complete",
    "purge-2",
  ]);
  assertEquals(result.purged, 3);
  assertEquals(result.completed, 1);
  assertEquals(result.workerError, false);
});

Deno.test("delete failure is persisted and the next queue claim retries successfully", async () => {
  let run = 0;
  let objectPresent = true;
  const failures: CleanupFailureCode[] = [];
  let successfulCompletions = 0;
  const fake = gateway({
    claim: async () => {
      run += 1;
      if (run === 1) return [lease(JOB_A, LEASE_A, true, 1)];
      if (run === 2) return [lease(JOB_A, LEASE_B, true, 2)];
      return [];
    },
    list: async () =>
      objectPresent ? [{ name: "0_synthetic.txt", id: "object-1" }] : [],
    remove: async () => {
      if (run === 1) return false;
      objectPresent = false;
      return true;
    },
    fail: async (_claimed, code) => {
      failures.push(code);
      return true;
    },
    complete: async () => {
      successfulCompletions += 1;
      return "completed";
    },
  });

  const first = await executeCleanupBatch(fake, { workerId: WORKER_ID });
  const second = await executeCleanupBatch(fake, { workerId: WORKER_ID });
  assertEquals(first.failed, 1);
  assertEquals(first.completed, 0);
  assertEquals(failures, ["storage_delete_failed"]);
  assertEquals(second.completed, 1);
  assertEquals(second.alreadyAbsent, 0);
  assertEquals(successfulCompletions, 1);
  assertEquals(objectPresent, false);
});

Deno.test("stale job CAS never acknowledges an obsolete cleanup snapshot", async () => {
  let failedWrites = 0;
  const result = await executeCleanupBatch(
    gateway({
      claim: async () => [lease()],
      list: async () => [],
      complete: async () => "stale",
      fail: async () => {
        failedWrites += 1;
        return true;
      },
    }),
    { workerId: WORKER_ID },
  );

  assertEquals(result.stale, 1);
  assertEquals(result.completed, 0);
  assertEquals(failedWrites, 0);
});

Deno.test("duplicate worker execution cannot delete an already completed lease twice", async () => {
  let claimCalls = 0;
  let objectPresent = true;
  let removeCalls = 0;
  let completeCalls = 0;
  const fake = gateway({
    claim: async () => {
      claimCalls += 1;
      return claimCalls === 1 ? [lease()] : [];
    },
    list: async () =>
      objectPresent ? [{ name: "0_synthetic.txt", id: "object-1" }] : [],
    remove: async () => {
      removeCalls += 1;
      objectPresent = false;
      return true;
    },
    complete: async () => {
      completeCalls += 1;
      return "completed";
    },
  });

  const first = await executeCleanupBatch(fake, { workerId: WORKER_ID });
  const second = await executeCleanupBatch(fake, { workerId: WORKER_ID });
  assertEquals(first.completed, 1);
  assertEquals(second.claimed, 0);
  assertEquals(removeCalls, 1);
  assertEquals(completeCalls, 1);
});

Deno.test("storage paths remain below the claimed UUID and unsafe entries fail closed", async () => {
  assert(
    isSafeStorageEntryName(".hidden-synthetic"),
    "hidden objects must be removable",
  );
  assertEquals(isSafeStorageEntryName("../escape"), false);
  assertEquals(isSafeStorageEntryName("nested/object"), false);
  assertEquals(isSafeStorageEntryName("bad\nname"), false);
  for (let codePoint = 0; codePoint <= 0x1f; codePoint += 1) {
    assertEquals(
      isSafeStorageEntryName(`bad${String.fromCodePoint(codePoint)}name`),
      false,
    );
  }
  assertEquals(
    isSafeStorageEntryName(`bad${String.fromCodePoint(0x7f)}name`),
    false,
  );

  let removeCalls = 0;
  let failure: CleanupFailureCode | null = null;
  const result = await executeCleanupBatch(
    gateway({
      claim: async () => [lease()],
      list: async () => [{ name: "../escape", id: "object-1" }],
      remove: async () => {
        removeCalls += 1;
        return true;
      },
      fail: async (_claimed, code) => {
        failure = code;
        return true;
      },
    }),
    { workerId: WORKER_ID },
  );

  assertEquals(result.failed, 1);
  assertEquals(failure, "storage_entry_invalid");
  assertEquals(removeCalls, 0);
});
