/** Fair bounded reconciliation-batch orchestration shared by production/tests. */

import {
  EDGE_BACKEND_STATUS_TIMEOUT_MS,
  EDGE_RECONCILE_BATCH_SIZE,
} from "../_shared/job_contract.ts";
import {
  type ActiveJobSnapshot,
  readActiveJobSnapshot,
  type ReconcileOutcome,
} from "../_shared/reconciliation.ts";

export interface ReconcileSchedulerSummary {
  selected: number;
  backendQueries: number;
  active: number;
  terminal: number;
  waiting: number;
  lost: number;
  invalid: number;
  workerError: boolean;
}

export interface ReconcileSchedulerDependencies {
  now(): number;
  claimFairCandidates(
    limit: number,
    signal: AbortSignal,
  ): Promise<unknown[]>;
  observe(
    job: ActiveJobSnapshot,
    observedAt: number,
    signal: AbortSignal,
  ): Promise<ReconcileOutcome>;
}

export function emptyReconcileSchedulerSummary(): ReconcileSchedulerSummary {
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
}

/**
 * Claims once, then observes the at-most-three fair candidates concurrently.
 * No backend operation starts unless its full 10-second bound fits before the
 * caller's persistence reserve.
 */
export async function runClaimedReconcileBatch(
  dependencies: ReconcileSchedulerDependencies,
  input: { externalDeadlineAt: number; signal: AbortSignal },
): Promise<ReconcileSchedulerSummary> {
  const summary = emptyReconcileSchedulerSummary();
  try {
    if (
      input.signal.aborted ||
      input.externalDeadlineAt - dependencies.now() <
        EDGE_BACKEND_STATUS_TIMEOUT_MS
    ) return { ...summary, workerError: true };

    const rows = await dependencies.claimFairCandidates(
      EDGE_RECONCILE_BATCH_SIZE,
      input.signal,
    );
    const boundedRows = rows.slice(0, EDGE_RECONCILE_BATCH_SIZE);
    await Promise.all(boundedRows.map(async (row) => {
      const parsed = readActiveJobSnapshot(row);
      if (!parsed.ok) {
        summary.invalid += 1;
        return;
      }
      if (
        input.signal.aborted ||
        input.externalDeadlineAt - dependencies.now() <
          EDGE_BACKEND_STATUS_TIMEOUT_MS
      ) return;
      summary.selected += 1;
      try {
        const outcome = await dependencies.observe(
          parsed.job,
          dependencies.now(),
          input.signal,
        );
        if (outcome.backendQueried) summary.backendQueries += 1;
        summary[outcome.kind] += 1;
      } catch {
        summary.workerError = true;
      }
    }));
    return summary;
  } catch {
    return { ...summary, workerError: true };
  }
}
