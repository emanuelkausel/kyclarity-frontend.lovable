import {
  createExtractProcessHandler,
  type ProcessHandlerDependencies,
} from "./handler.ts";
import { createMaintenanceHandler } from "./maintenance.ts";
import { runClaimedReconcileBatch } from "./scheduler.ts";
import type { ReconcileOutcome } from "../_shared/reconciliation.ts";

const IDS = [
  "10000000-0000-4000-8000-000000000001",
  "10000000-0000-4000-8000-000000000002",
  "10000000-0000-4000-8000-000000000003",
  "10000000-0000-4000-8000-000000000004",
  "10000000-0000-4000-8000-000000000005",
  "10000000-0000-4000-8000-000000000006",
];
const OWNERS = [
  "20000000-0000-4000-8000-000000000001",
  "20000000-0000-4000-8000-000000000002",
  "20000000-0000-4000-8000-000000000003",
];

function assert(
  condition: unknown,
  message = "assertion failed",
): asserts condition {
  if (!condition) throw new Error(message);
}

function assertEquals(actual: unknown, expected: unknown): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `expected ${JSON.stringify(expected)}, received ${
        JSON.stringify(actual)
      }`,
    );
  }
}

function row(id: string, owner: string, now: number): Record<string, unknown> {
  return {
    id,
    status: "processing",
    result: null,
    error_message: null,
    error_code: null,
    created_at: new Date(now - 120_000).toISOString(),
    updated_at: new Date(now - 60_000).toISOString(),
    retry_count: 1,
    user_id: owner,
    client_request_id: id,
    upload_completed_at: new Date(now - 120_000).toISOString(),
    payload_scrubbed_at: null,
    backend_job_id: id,
    backend_dispatched_at: new Date(now - 120_000).toISOString(),
    backend_last_checked_at: null,
    backend_terminal_at: null,
    next_reconcile_at: new Date(now + 60_000).toISOString(),
  };
}

interface StatefulCandidate {
  id: string;
  owner: string;
  createdAt: number;
  dispatchedAt: number;
  nextReconcileAt: number | null;
  claims: number;
}

function sequencedId(sequence: number): string {
  return `10000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`;
}

function candidateSnapshot(
  candidate: StatefulCandidate,
  now: number,
): Record<string, unknown> {
  return {
    ...row(candidate.id, candidate.owner, now),
    created_at: new Date(candidate.createdAt).toISOString(),
    updated_at: new Date(candidate.dispatchedAt).toISOString(),
    upload_completed_at: new Date(candidate.dispatchedAt).toISOString(),
    backend_dispatched_at: new Date(candidate.dispatchedAt).toISOString(),
    next_reconcile_at: candidate.nextReconcileAt === null
      ? null
      : new Date(candidate.nextReconcileAt).toISOString(),
  };
}

Deno.test("stateful fair claims defeat continuous NULL-due churn without starvation", async () => {
  let now = Date.parse("2026-09-04T12:00:00.000Z");
  const oldOtherOwnerIds = [1, 2, 3, 4].map(sequencedId);
  const starveSentinelId = oldOtherOwnerIds.at(-1)!;
  const candidates: StatefulCandidate[] = oldOtherOwnerIds.map((id, index) => ({
    id,
    owner: OWNERS[1],
    createdAt: now - 900_000 + index,
    dispatchedAt: now - 600_000 + index,
    nextReconcileAt: now - 300_000 + index,
    claims: 0,
  }));
  const observed: string[] = [];
  let concurrent = 0;
  let maximumConcurrent = 0;
  let claimInvocation = 0;
  let temporaryPolls = 0;
  const maintenanceSummaries: unknown[] = [];
  const maintenancePhases: string[] = [];
  const recordedRuns: string[] = [];

  const dependencies: ProcessHandlerDependencies = {
    clock: { now: () => now, monotonicNow: () => now },
    setTimer: () => 1,
    clearTimer: () => undefined,
    verifyInternalSecret: () => true,
    readRequestBody: async (request) =>
      new Uint8Array(await request.arrayBuffer()),
    database: {
      claim: async () => null,
      arm: async () => null,
      persistAccepted: async () => false,
      persistFailure: async () => false,
      persistExpired: async () => false,
      releaseRateLimit: async () => false,
    },
    storage: { prepareMultipart: async () => new FormData() },
    backendConfig: () => null,
    backendFetch: async () => Response.json({}),
    sleep: async () => true,
    waitUntil: () => undefined,
    handleMaintenance: createMaintenanceHandler({
      clock: { now: () => now, monotonicNow: () => now },
      setTimer: () => 2,
      clearTimer: () => undefined,
      configurationAvailable: () => true,
      runCleanup: async () => {
        throw new Error("unexpected_cleanup");
      },
      expireStaleStarts: async () => {
        maintenancePhases.push("expire");
        return { expired: 0, workerError: false };
      },
      runReconciliation: async ({ deadlineAt, signal }) => {
        maintenancePhases.push("reconcile");
        const phaseStartedAt = now;
        const summary = await runClaimedReconcileBatch({
          now: () => now,
          claimFairCandidates: async (limit) => {
            assertEquals(limit, 3);
            // Model the migration's stateful atomic claim. Every scheduler run
            // receives three brand-new NULL-next_reconcile_at rows from one busy
            // owner. The older due rows of a different owner must still advance.
            const firstNewSequence = 100 + claimInvocation * 3;
            for (let offset = 0; offset < 3; offset++) {
              candidates.push({
                id: sequencedId(firstNewSequence + offset),
                owner: OWNERS[0],
                createdAt: now,
                dispatchedAt: now,
                nextReconcileAt: null,
                claims: 0,
              });
            }
            claimInvocation += 1;

            const eligible = candidates.filter((candidate) =>
              candidate.nextReconcileAt === null ||
              candidate.nextReconcileAt <= now
            );
            const dueAt = (candidate: StatefulCandidate) =>
              candidate.nextReconcileAt ?? candidate.dispatchedAt ??
                candidate.createdAt;
            const ownerRanks = new Map<string, number>();
            const ranked = eligible
              .slice()
              .sort((left, right) => {
                const ownerOrder = left.owner.localeCompare(right.owner);
                return ownerOrder || dueAt(left) - dueAt(right) ||
                  left.id.localeCompare(right.id);
              })
              .map((candidate) => {
                const ownerRank = (ownerRanks.get(candidate.owner) ?? 0) + 1;
                ownerRanks.set(candidate.owner, ownerRank);
                return { candidate, ownerRank, dueAt: dueAt(candidate) };
              })
              .sort((left, right) =>
                left.ownerRank - right.ownerRank ||
                left.dueAt - right.dueAt ||
                left.candidate.owner.localeCompare(right.candidate.owner) ||
                left.candidate.id.localeCompare(right.candidate.id)
              );
            const claimed = ranked.slice(0, limit).map(({ candidate }) => {
              candidate.nextReconcileAt = now + 60_000;
              candidate.claims += 1;
              return candidateSnapshot(candidate, now);
            });
            return claimed;
          },
          observe: async (job): Promise<ReconcileOutcome> => {
            concurrent += 1;
            maximumConcurrent = Math.max(maximumConcurrent, concurrent);
            observed.push(job.id);
            await Promise.resolve();
            concurrent -= 1;
            if (job.id === sequencedId(100)) temporaryPolls += 1;
            // A temporary backend failure is represented by the real
            // reconciliation contract as an active observation; the other two
            // members of its concurrently claimed batch still make progress.
            return { kind: "active", backendQueried: true };
          },
        }, {
          externalDeadlineAt: Math.min(deadlineAt, phaseStartedAt + 20_000),
          signal,
        });
        maintenanceSummaries.push(summary);
        return summary;
      },
      runDispatchRecovery: async () => {
        maintenancePhases.push("recover");
        return {
          selected: 0,
          nudged: 0,
          ambiguous: 0,
          workerError: false,
        };
      },
      recordRun: async (action, status) => {
        recordedRuns.push(`${action}:${status}`);
        return true;
      },
    }),
  };
  const handler = createExtractProcessHandler(dependencies);
  for (let invocation = 0; invocation < 4; invocation++) {
    const response = await handler(
      new Request("http://localhost/process", {
        method: "POST",
        headers: { "X-Internal-Secret": "secret" },
        body: JSON.stringify({ action: "reconcile" }),
      }),
    );
    assertEquals(response.status, 200);
    now += 60_000;
  }
  assert(
    observed.indexOf(starveSentinelId) >= 0 &&
      observed.indexOf(starveSentinelId) < 6,
    "the oldest due row from the quieter owner must progress by batch two",
  );
  assertEquals(
    oldOtherOwnerIds.map((id) =>
      candidates.find((candidate) => candidate.id === id)?.claims ?? 0
    ).every((claims) => claims >= 1),
    true,
  );
  assert(temporaryPolls >= 1, "the temporary-poll path must be exercised");
  assertEquals(maximumConcurrent, 3);
  assertEquals(
    maintenancePhases,
    Array.from(
      { length: 4 },
      () => ["expire", "reconcile", "recover"],
    ).flat(),
  );
  assertEquals(
    maintenanceSummaries.map((value) =>
      (value as { selected: number; active: number }).selected
    ),
    [3, 3, 3, 3],
  );
  assertEquals(recordedRuns, [
    "reconcile:success",
    "reconcile:success",
    "reconcile:success",
    "reconcile:success",
  ]);
  assertEquals(
    maintenanceSummaries.map((value) =>
      (value as { selected: number; active: number }).active
    ),
    [3, 3, 3, 3],
  );
});

Deno.test("reconcile handler starts no GET that cannot finish before reserve", async () => {
  let now = Date.now();
  let observations = 0;
  const handler = createExtractProcessHandler({
    clock: { now: () => now, monotonicNow: () => now },
    setTimer: () => 1,
    clearTimer: () => undefined,
    verifyInternalSecret: () => true,
    readRequestBody: async (request) =>
      new Uint8Array(await request.arrayBuffer()),
    database: {
      claim: async () => null,
      arm: async () => null,
      persistAccepted: async () => false,
      persistFailure: async () => false,
      persistExpired: async () => false,
      releaseRateLimit: async () => false,
    },
    storage: { prepareMultipart: async () => new FormData() },
    backendConfig: () => null,
    backendFetch: async () => Response.json({}),
    sleep: async () => true,
    waitUntil: () => undefined,
    handleMaintenance: createMaintenanceHandler({
      clock: { now: () => now, monotonicNow: () => now },
      setTimer: () => 2,
      clearTimer: () => undefined,
      configurationAvailable: () => true,
      runCleanup: async () => {
        throw new Error("unexpected_cleanup");
      },
      expireStaleStarts: async () => ({ expired: 0, workerError: false }),
      runReconciliation: async ({ deadlineAt, signal }) => {
        const phaseStartedAt = now;
        return await runClaimedReconcileBatch({
          now: () => now,
          claimFairCandidates: async () => {
            now = phaseStartedAt + 10_001;
            return [row(IDS[0], OWNERS[0], now)];
          },
          observe: async () => {
            observations += 1;
            return { kind: "active", backendQueried: true };
          },
        }, {
          externalDeadlineAt: Math.min(deadlineAt, phaseStartedAt + 20_000),
          signal,
        });
      },
      runDispatchRecovery: async () => ({
        selected: 0,
        nudged: 0,
        ambiguous: 0,
        workerError: false,
      }),
      recordRun: async () => true,
    }),
  });
  const response = await handler(
    new Request("http://localhost/process", {
      method: "POST",
      headers: { "X-Internal-Secret": "secret" },
      body: JSON.stringify({ action: "reconcile" }),
    }),
  );
  assertEquals(response.status, 200);
  const body = await response.json();
  assertEquals(body.reconciliation.selected, 0);
  assertEquals(observations, 0);
  assert(
    now < Date.now() + 30_000,
    "fake time must not leak a long-running poll into the test",
  );
});

Deno.test("cleanup handler never reports success after the 120-second deadline", async () => {
  let now = Date.parse("2026-09-04T12:00:00.000Z");
  let recorded = 0;
  const handler = createExtractProcessHandler({
    clock: { now: () => now, monotonicNow: () => now },
    setTimer: () => 1,
    clearTimer: () => undefined,
    verifyInternalSecret: () => true,
    readRequestBody: async (request) =>
      new Uint8Array(await request.arrayBuffer()),
    database: {
      claim: async () => null,
      arm: async () => null,
      persistAccepted: async () => false,
      persistFailure: async () => false,
      persistExpired: async () => false,
      releaseRateLimit: async () => false,
    },
    storage: { prepareMultipart: async () => new FormData() },
    backendConfig: () => null,
    backendFetch: async () => Response.json({}),
    sleep: async () => true,
    waitUntil: () => undefined,
    handleMaintenance: createMaintenanceHandler({
      clock: { now: () => now, monotonicNow: () => now },
      setTimer: () => 2,
      clearTimer: () => undefined,
      configurationAvailable: () => true,
      runCleanup: async () => {
        now += 120_001;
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
      },
      expireStaleStarts: async () => ({ expired: 0, workerError: false }),
      runReconciliation: async () => ({
        selected: 0,
        backendQueries: 0,
        active: 0,
        terminal: 0,
        waiting: 0,
        lost: 0,
        invalid: 0,
        workerError: false,
      }),
      runDispatchRecovery: async () => ({
        selected: 0,
        nudged: 0,
        ambiguous: 0,
        workerError: false,
      }),
      recordRun: async () => {
        recorded += 1;
        return true;
      },
    }),
  });
  const response = await handler(
    new Request("http://localhost/process", {
      method: "POST",
      headers: { "X-Internal-Secret": "secret" },
      body: JSON.stringify({ action: "cleanup" }),
    }),
  );
  assertEquals(response.status, 503);
  assertEquals(await response.json(), { accepted: false });
  assertEquals(recorded, 0);
});

Deno.test("maintenance fails closed before work when configuration is missing", async () => {
  let work = 0;
  const now = Date.parse("2026-09-04T12:00:00.000Z");
  const handler = createExtractProcessHandler({
    clock: { now: () => now, monotonicNow: () => now },
    setTimer: () => 1,
    clearTimer: () => undefined,
    verifyInternalSecret: () => true,
    readRequestBody: async (request) =>
      new Uint8Array(await request.arrayBuffer()),
    database: {
      claim: async () => null,
      arm: async () => null,
      persistAccepted: async () => false,
      persistFailure: async () => false,
      persistExpired: async () => false,
      releaseRateLimit: async () => false,
    },
    storage: { prepareMultipart: async () => new FormData() },
    backendConfig: () => null,
    backendFetch: async () => Response.json({}),
    sleep: async () => true,
    waitUntil: () => undefined,
    handleMaintenance: createMaintenanceHandler({
      clock: { now: () => now, monotonicNow: () => now },
      setTimer: () => 2,
      clearTimer: () => undefined,
      configurationAvailable: () => false,
      runCleanup: async () => {
        work += 1;
        throw new Error("unreachable");
      },
      expireStaleStarts: async () => {
        work += 1;
        return { expired: 0, workerError: false };
      },
      runReconciliation: async () => {
        work += 1;
        return {
          selected: 0,
          backendQueries: 0,
          active: 0,
          terminal: 0,
          waiting: 0,
          lost: 0,
          invalid: 0,
          workerError: false,
        };
      },
      runDispatchRecovery: async () => {
        work += 1;
        return {
          selected: 0,
          nudged: 0,
          ambiguous: 0,
          workerError: false,
        };
      },
      recordRun: async () => true,
    }),
  });
  const response = await handler(
    new Request("http://localhost/process", {
      method: "POST",
      headers: { "X-Internal-Secret": "secret" },
      body: JSON.stringify({ action: "reconcile" }),
    }),
  );
  assertEquals(response.status, 500);
  assertEquals(work, 0);
});
