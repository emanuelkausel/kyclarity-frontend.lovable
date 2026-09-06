/** Bounded cleanup/reconciliation orchestration with injectable worker ports. */

import type { CleanupSummary } from "../_shared/cleanup.ts";
import {
  boundedTimeoutMs,
  EDGE_CLEANUP_PERSIST_RESERVE_MS,
  EDGE_CLEANUP_TOTAL_TIMEOUT_MS,
  EDGE_PROCESS_TOTAL_TIMEOUT_MS,
  EDGE_SCHEDULER_TOTAL_TIMEOUT_MS,
  SAFE_EDGE_ERRORS,
} from "../_shared/job_contract.ts";
import type {
  ProcessHandlerDependencies,
  ProcessOperationContext,
} from "./handler.ts";
import type { ReconcileSchedulerSummary } from "./scheduler.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-internal-secret, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

export interface StaleStartSummary {
  expired: number;
  workerError: boolean;
}

export interface DispatchRecoverySummary {
  selected: number;
  nudged: number;
  ambiguous: number;
  workerError: boolean;
}

export interface MaintenancePhaseContext {
  deadlineAt: number;
  signal: AbortSignal;
}

export interface CleanupMaintenancePhaseContext
  extends MaintenancePhaseContext {
  storageDeadlineAt: number;
}

export interface MaintenanceHandlerDependencies {
  clock: { now(): number; monotonicNow(): number };
  setTimer(callback: () => void, milliseconds: number): unknown;
  clearTimer(timer: unknown): void;
  configurationAvailable(): boolean;
  runCleanup(
    context: CleanupMaintenancePhaseContext,
  ): Promise<CleanupSummary>;
  expireStaleStarts(
    context: MaintenancePhaseContext,
  ): Promise<StaleStartSummary>;
  runReconciliation(
    context: MaintenancePhaseContext,
  ): Promise<ReconcileSchedulerSummary>;
  runDispatchRecovery(
    context: MaintenancePhaseContext,
  ): Promise<DispatchRecoverySummary>;
  recordRun(
    action: "cleanup" | "reconcile",
    status: "success" | "worker_error",
    context: MaintenancePhaseContext,
  ): Promise<boolean>;
}

type MaintenanceHandler = NonNullable<
  ProcessHandlerDependencies["handleMaintenance"]
>;

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function withinMaintenanceBudget(
  dependencies: MaintenanceHandlerDependencies,
  context: ProcessOperationContext,
  signal: AbortSignal,
  deadlineAt: number,
  totalTimeoutMs: number,
): boolean {
  return !context.signal.aborted && !signal.aborted &&
    dependencies.clock.now() < deadlineAt &&
    dependencies.clock.monotonicNow() - context.startedMonotonicAt <
      totalTimeoutMs;
}

async function recordMaintenanceRun(
  dependencies: MaintenanceHandlerDependencies,
  context: ProcessOperationContext,
  action: "cleanup" | "reconcile",
  status: "success" | "worker_error",
): Promise<boolean> {
  if (
    context.signal.aborted || dependencies.clock.now() >= context.deadlineAt ||
    dependencies.clock.monotonicNow() - context.startedMonotonicAt >=
      EDGE_PROCESS_TOTAL_TIMEOUT_MS
  ) return false;
  try {
    const recorded = await dependencies.recordRun(action, status, {
      deadlineAt: context.deadlineAt,
      signal: context.signal,
    });
    return recorded && !context.signal.aborted &&
      dependencies.clock.now() < context.deadlineAt &&
      dependencies.clock.monotonicNow() - context.startedMonotonicAt <
        EDGE_PROCESS_TOTAL_TIMEOUT_MS;
  } catch {
    return false;
  }
}

/**
 * Coordinate the production maintenance phases while keeping all database,
 * storage and backend effects behind narrow injected ports.
 */
export function createMaintenanceHandler(
  dependencies: MaintenanceHandlerDependencies,
): MaintenanceHandler {
  return async (
    action: "cleanup" | "reconcile",
    request: Request,
    context: ProcessOperationContext,
  ): Promise<Response> => {
    if (!dependencies.configurationAvailable()) {
      return json({ error: SAFE_EDGE_ERRORS.processing_error }, 500);
    }

    if (action === "cleanup") {
      const controller = new AbortController();
      const abortFromRequest = () => controller.abort();
      const abortFromContext = () => controller.abort();
      request.signal.addEventListener("abort", abortFromRequest, {
        once: true,
      });
      context.signal.addEventListener("abort", abortFromContext, {
        once: true,
      });
      if (request.signal.aborted || context.signal.aborted) controller.abort();
      const deadlineAt = Math.min(
        context.workDeadlineAt,
        dependencies.clock.now() + EDGE_CLEANUP_TOTAL_TIMEOUT_MS,
      );
      const budgetMs = boundedTimeoutMs(
        deadlineAt,
        EDGE_CLEANUP_TOTAL_TIMEOUT_MS,
        dependencies.clock.now(),
      );
      if (budgetMs === 0) {
        request.signal.removeEventListener("abort", abortFromRequest);
        context.signal.removeEventListener("abort", abortFromContext);
        return json({ accepted: false }, 503);
      }
      const timeout = dependencies.setTimer(
        () => controller.abort(),
        budgetMs,
      );
      try {
        const cleanup = await dependencies.runCleanup({
          deadlineAt,
          storageDeadlineAt: deadlineAt - EDGE_CLEANUP_PERSIST_RESERVE_MS,
          signal: controller.signal,
        });
        if (
          !withinMaintenanceBudget(
            dependencies,
            context,
            controller.signal,
            deadlineAt,
            EDGE_CLEANUP_TOTAL_TIMEOUT_MS,
          )
        ) return json({ accepted: false }, 503);
        const workerStatus = cleanup.workerError
          ? "worker_error" as const
          : "success" as const;
        if (
          !await recordMaintenanceRun(
            dependencies,
            context,
            "cleanup",
            workerStatus,
          )
        ) return json({ accepted: false }, 503);
        return json({
          accepted: !cleanup.workerError,
          cleanup: {
            claimed: cleanup.claimed,
            completed: cleanup.completed,
            already_absent: cleanup.alreadyAbsent,
            failed: cleanup.failed,
            stale: cleanup.stale,
            lost: cleanup.lost,
            purged: cleanup.purged,
          },
        }, cleanup.workerError ? 503 : 200);
      } finally {
        dependencies.clearTimer(timeout);
        request.signal.removeEventListener("abort", abortFromRequest);
        context.signal.removeEventListener("abort", abortFromContext);
      }
    }

    const controller = new AbortController();
    const abortFromRequest = () => controller.abort();
    const abortFromContext = () => controller.abort();
    request.signal.addEventListener("abort", abortFromRequest, { once: true });
    context.signal.addEventListener("abort", abortFromContext, { once: true });
    if (request.signal.aborted || context.signal.aborted) controller.abort();
    const deadlineAt = context.workDeadlineAt;
    const budgetMs = boundedTimeoutMs(
      deadlineAt,
      EDGE_SCHEDULER_TOTAL_TIMEOUT_MS,
      dependencies.clock.now(),
    );
    if (budgetMs === 0) {
      request.signal.removeEventListener("abort", abortFromRequest);
      context.signal.removeEventListener("abort", abortFromContext);
      return json({ accepted: false }, 503);
    }
    const timeout = dependencies.setTimer(
      () => controller.abort(),
      budgetMs,
    );
    try {
      const phaseContext = { deadlineAt, signal: controller.signal };
      const staleStarts = await dependencies.expireStaleStarts(phaseContext);
      if (
        !withinMaintenanceBudget(
          dependencies,
          context,
          controller.signal,
          deadlineAt,
          EDGE_SCHEDULER_TOTAL_TIMEOUT_MS,
        )
      ) return json({ accepted: false }, 503);
      const reconciliation = await dependencies.runReconciliation(phaseContext);
      if (
        !withinMaintenanceBudget(
          dependencies,
          context,
          controller.signal,
          deadlineAt,
          EDGE_SCHEDULER_TOTAL_TIMEOUT_MS,
        )
      ) return json({ accepted: false }, 503);
      const dispatchRecovery = await dependencies.runDispatchRecovery(
        phaseContext,
      );
      if (
        !withinMaintenanceBudget(
          dependencies,
          context,
          controller.signal,
          deadlineAt,
          EDGE_SCHEDULER_TOTAL_TIMEOUT_MS,
        )
      ) return json({ accepted: false }, 503);
      const workerError = staleStarts.workerError ||
        reconciliation.workerError || dispatchRecovery.workerError;
      if (
        !await recordMaintenanceRun(
          dependencies,
          context,
          "reconcile",
          workerError ? "worker_error" : "success",
        )
      ) return json({ accepted: false }, 503);
      return json(
        {
          accepted: !workerError,
          staleStarts,
          reconciliation,
          dispatchRecovery,
        },
        workerError ? 503 : 200,
      );
    } finally {
      dependencies.clearTimer(timeout);
      request.signal.removeEventListener("abort", abortFromRequest);
      context.signal.removeEventListener("abort", abortFromContext);
    }
  };
}
