/** Authenticated, admin-only projection of the service-role readiness RPC. */

import { isRecord, JOB_PROTOCOL_VERSION } from "../_shared/job_contract.ts";

const TOTAL_TIMEOUT_MS = 10_000;
const READINESS_FIELDS = new Set([
  "protocol_version",
  "predeploy_ready",
  "operational_ready",
  "cron_configured",
  "cron_active",
  "vault_configured",
  "reconcile_last_status",
  "reconcile_last_success_age_seconds",
  "cleanup_last_status",
  "cleanup_last_success_age_seconds",
  "cleanup_backlog_count",
  "cleanup_backlog_bucket",
]);
const RUN_STATUSES = new Set(["never", "success", "worker_error"]);
const BACKLOG_BUCKETS = new Set([
  "empty",
  "within_batch",
  "elevated",
  "critical",
]);

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

export interface OpsReadiness {
  protocol_version: typeof JOB_PROTOCOL_VERSION;
  predeploy_ready: boolean;
  operational_ready: boolean;
  cron_configured: boolean;
  cron_active: boolean;
  vault_configured: boolean;
  reconcile_last_status: "never" | "success" | "worker_error";
  reconcile_last_success_age_seconds: number | null;
  cleanup_last_status: "never" | "success" | "worker_error";
  cleanup_last_success_age_seconds: number | null;
  cleanup_backlog_count: number;
  cleanup_backlog_bucket:
    | "empty"
    | "within_batch"
    | "elevated"
    | "critical";
}

export interface OpsReadinessContext {
  deadlineAt: number;
  signal: AbortSignal;
  startedAt: number;
  startedMonotonicAt: number;
}

export interface OpsReadinessDependencies {
  clock: { now(): number; monotonicNow(): number };
  setTimer(callback: () => void, milliseconds: number): unknown;
  clearTimer(timer: unknown): void;
  authenticate(
    token: string,
    context: OpsReadinessContext,
  ): Promise<string | null>;
  authorizeAdmin(
    userId: string,
    context: OpsReadinessContext,
  ): Promise<boolean>;
  readReadiness(context: OpsReadinessContext): Promise<unknown>;
}

function json(body: unknown, status: number): Response {
  return Response.json(body, {
    status,
    headers: { ...corsHeaders, "X-Content-Type-Options": "nosniff" },
  });
}

function bearer(value: string | null): string | null {
  return /^Bearer ([^\s]{1,8192})$/.exec(value ?? "")?.[1] ?? null;
}

function safeAge(value: unknown): value is number | null {
  return value === null ||
    (typeof value === "number" && Number.isSafeInteger(value) && value >= 0);
}

export function readOpsReadiness(value: unknown): OpsReadiness | null {
  if (
    !isRecord(value) ||
    Object.keys(value).length !== READINESS_FIELDS.size ||
    !Object.keys(value).every((key) => READINESS_FIELDS.has(key)) ||
    value.protocol_version !== JOB_PROTOCOL_VERSION ||
    typeof value.predeploy_ready !== "boolean" ||
    typeof value.operational_ready !== "boolean" ||
    typeof value.cron_configured !== "boolean" ||
    typeof value.cron_active !== "boolean" ||
    typeof value.vault_configured !== "boolean" ||
    !RUN_STATUSES.has(String(value.reconcile_last_status)) ||
    !safeAge(value.reconcile_last_success_age_seconds) ||
    !RUN_STATUSES.has(String(value.cleanup_last_status)) ||
    !safeAge(value.cleanup_last_success_age_seconds) ||
    typeof value.cleanup_backlog_count !== "number" ||
    !Number.isSafeInteger(value.cleanup_backlog_count) ||
    value.cleanup_backlog_count < 0 ||
    !BACKLOG_BUCKETS.has(String(value.cleanup_backlog_bucket))
  ) return null;
  const expectedPredeploy = value.cron_configured && value.cron_active &&
    value.vault_configured;
  const expectedOperational = expectedPredeploy &&
    value.reconcile_last_status === "success" &&
    value.cleanup_last_status === "success" &&
    value.reconcile_last_success_age_seconds !== null &&
    value.reconcile_last_success_age_seconds <= 180 &&
    value.cleanup_last_success_age_seconds !== null &&
    value.cleanup_last_success_age_seconds <= 180 &&
    value.cleanup_backlog_count <= 18;
  const expectedBucket = value.cleanup_backlog_count === 0
    ? "empty"
    : value.cleanup_backlog_count <= 6
    ? "within_batch"
    : value.cleanup_backlog_count <= 18
    ? "elevated"
    : "critical";
  if (
    value.predeploy_ready !== expectedPredeploy ||
    value.operational_ready !== expectedOperational ||
    value.cleanup_backlog_bucket !== expectedBucket ||
    (value.reconcile_last_status === "never" &&
      value.reconcile_last_success_age_seconds !== null) ||
    (value.cleanup_last_status === "never" &&
      value.cleanup_last_success_age_seconds !== null)
  ) return null;
  return value as unknown as OpsReadiness;
}

function withinBudget(
  dependencies: OpsReadinessDependencies,
  context: OpsReadinessContext,
): boolean {
  return !context.signal.aborted &&
    dependencies.clock.now() < context.deadlineAt &&
    dependencies.clock.monotonicNow() - context.startedMonotonicAt <
      TOTAL_TIMEOUT_MS;
}

export function createOpsReadinessHandler(
  dependencies: OpsReadinessDependencies,
): (request: Request) => Promise<Response> {
  return async (request) => {
    const startedAt = dependencies.clock.now();
    const startedMonotonicAt = dependencies.clock.monotonicNow();
    const controller = new AbortController();
    const abort = () => controller.abort();
    request.signal.addEventListener("abort", abort, { once: true });
    const timer = dependencies.setTimer(abort, TOTAL_TIMEOUT_MS);
    const context = {
      deadlineAt: startedAt + TOTAL_TIMEOUT_MS,
      signal: controller.signal,
      startedAt,
      startedMonotonicAt,
    };
    try {
      if (request.method === "OPTIONS") {
        return new Response(null, { headers: corsHeaders });
      }
      if (request.method !== "GET") {
        return json({ error: { code: "method_not_allowed" } }, 405);
      }
      const token = bearer(request.headers.get("Authorization"));
      if (!token) return json({ error: { code: "unauthorized" } }, 401);
      const userId = await dependencies.authenticate(token, context);
      if (!withinBudget(dependencies, context)) {
        return json({ error: { code: "readiness_unavailable" } }, 503);
      }
      if (!userId) return json({ error: { code: "unauthorized" } }, 401);
      const isAdmin = await dependencies.authorizeAdmin(userId, context);
      if (!withinBudget(dependencies, context)) {
        return json({ error: { code: "readiness_unavailable" } }, 503);
      }
      if (!isAdmin) return json({ error: { code: "forbidden" } }, 403);
      const readiness = readOpsReadiness(
        await dependencies.readReadiness(context),
      );
      if (!withinBudget(dependencies, context)) {
        return json({ error: { code: "readiness_unavailable" } }, 503);
      }
      return readiness
        ? json(readiness, 200)
        : json({ error: { code: "readiness_unavailable" } }, 503);
    } catch {
      return json({ error: { code: "readiness_unavailable" } }, 503);
    } finally {
      dependencies.clearTimer(timer);
      request.signal.removeEventListener("abort", abort);
    }
  };
}
