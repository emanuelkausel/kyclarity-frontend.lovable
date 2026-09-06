import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import {
  createClient,
  type SupabaseClient,
} from "https://esm.sh/@supabase/supabase-js@2.49.1";
import type { Database } from "../../../src/integrations/supabase/types.ts";
import { parseJobPayloadRetention } from "../_shared/authz.ts";
import {
  createBoundedResponseFetch,
  fetchBoundedBytes,
} from "../_shared/bounded_fetch.ts";
import {
  EDGE_INTERNAL_REQUEST_TIMEOUT_MS,
  EDGE_MAX_DISPATCH_RESPONSE_BYTES,
  EDGE_MAX_SUPABASE_STATUS_RESPONSE_BYTES,
  EDGE_SUPABASE_IO_TIMEOUT_MS,
  isRecord,
  normalizeBackendBaseUrl,
} from "../_shared/job_contract.ts";
import {
  compareAndSwapReconcilePatch,
  RECONCILE_JOB_SELECT,
  type ReconcileDatabaseClient,
  type ReconcileDatabaseQuery,
} from "../_shared/reconciliation.ts";
import {
  createExtractStatusHandler,
  type StatusHandlerDependencies,
  type StatusOperationContext,
  type StatusReference,
} from "./handler.ts";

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
        maxResponseBytes: EDGE_MAX_SUPABASE_STATUS_RESPONSE_BYTES,
        signal,
      }),
    },
  });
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

async function readJob(
  supabase: ServiceClient,
  reference: StatusReference,
  userId: string,
): Promise<Record<string, unknown> | null> {
  const query = reference.jobId
    ? supabase.from("extract_jobs")
      .select(RECONCILE_JOB_SELECT)
      .eq("user_id", userId)
      .eq("id", reference.jobId)
    : supabase.from("extract_jobs")
      .select("id, status, user_id, upload_completed_at, payload_scrubbed_at")
      .eq("user_id", userId)
      .eq("client_request_id", reference.clientRequestId!);
  const { data, error } = await query.single();
  if (error) {
    if (error.code === "PGRST116") return null;
    throw new Error("status_read_failed");
  }
  return isRecord(data) ? data : null;
}

async function payloadIsRetained(
  supabase: ServiceClient,
  jobId: string,
): Promise<boolean> {
  const { data, error } = await supabase.rpc(
    "is_extract_job_payload_retained",
    { p_job_id: jobId },
  );
  const retained = parseJobPayloadRetention(data);
  if (error || retained === null) throw new Error("retention_read_failed");
  return retained;
}

async function nudgeDispatchRecovery(
  supabaseUrl: string,
  jobId: string,
  deadlineAt: number,
  signal: AbortSignal,
): Promise<void> {
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ??
    Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? "";
  const internalSecret = Deno.env.get("EXTRACT_INTERNAL_SECRET") ?? "";
  if (!anonKey || !internalSecret) return;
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
      body: JSON.stringify({ job_id: jobId }),
    },
    {
      deadlineAt,
      timeoutMs: EDGE_INTERNAL_REQUEST_TIMEOUT_MS,
      maxResponseBytes: EDGE_MAX_DISPATCH_RESPONSE_BYTES,
      signal,
    },
  );
  if (!response.ok) {
    // A lost internal response may still hide an accepted same-ID invocation.
    console.warn("extract-status dispatch recovery outcome is ambiguous");
  }
}

function productionStatusDependencies(): StatusHandlerDependencies {
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const client = (context: StatusOperationContext) =>
    serviceClient(
      supabaseUrl,
      serviceRoleKey,
      context.signal,
      context.deadlineAt,
    );
  return {
    clock: {
      now: () => Date.now(),
      monotonicNow: () => performance.now(),
    },
    setTimer: (callback, milliseconds) => setTimeout(callback, milliseconds),
    clearTimer: (timer) => clearTimeout(timer as number),
    database: {
      authenticate: async (token, context) => {
        const { data, error } = await client(context).auth.getUser(token);
        return error || !data?.user ? null : data.user.id;
      },
      readJob: async (reference, userId, context) =>
        await readJob(client(context), reference, userId),
      payloadIsRetained: async (jobId, context) =>
        await payloadIsRetained(client(context), jobId),
      compareAndSwap: async (job, patch, context) =>
        await compareAndSwapReconcilePatch(
          reconciliationClient(client(context)),
          job,
          patch,
        ),
    },
    backendConfig: () => {
      const apiKey = Deno.env.get("KYCLARITY_API_KEY")?.trim() ?? "";
      const baseUrl = normalizeBackendBaseUrl(
        Deno.env.get("KYCLARITY_BACKEND_URL") ?? Deno.env.get("BACKEND_URL"),
      );
      return apiKey && baseUrl ? { apiKey, baseUrl } : null;
    },
    backendFetch: fetch,
    nudgeDispatchRecovery: async (jobId, context) =>
      await nudgeDispatchRecovery(
        supabaseUrl,
        jobId,
        context.externalDeadlineAt,
        context.signal,
      ),
  };
}

export const handleExtractStatus = createExtractStatusHandler(
  productionStatusDependencies(),
);

if (import.meta.main) serve(handleExtractStatus);
