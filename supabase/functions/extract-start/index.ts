import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import {
  createClient,
  type SupabaseClient,
} from "https://esm.sh/@supabase/supabase-js@2.49.1";
import type { Database } from "../../../src/integrations/supabase/types.ts";
import {
  createBoundedResponseFetch,
  fetchBoundedBytes,
} from "../_shared/bounded_fetch.ts";
import { runCleanupWorker } from "../_shared/cleanup.ts";
import {
  EDGE_MAX_DISPATCH_RESPONSE_BYTES,
  EDGE_MAX_SUPABASE_CONTROL_RESPONSE_BYTES,
  EDGE_SUPABASE_IO_TIMEOUT_MS,
} from "../_shared/job_contract.ts";
import {
  createExtractStartHandler,
  type ExtractStartHandlerDependencies,
  type ExtractStartOperation,
} from "./handler.ts";
import { readStartReservation } from "./request.ts";

type ServiceClient = SupabaseClient<Database>;

function configured(name: string): string {
  return (Deno.env.get(name) ?? "").trim();
}

function createProductionDependencies(): ExtractStartHandlerDependencies {
  const supabaseUrl = configured("SUPABASE_URL");
  const serviceRoleKey = configured("SUPABASE_SERVICE_ROLE_KEY");
  const anonKey = configured("SUPABASE_ANON_KEY") ||
    configured("SUPABASE_PUBLISHABLE_KEY");
  const internalSecret = configured("EXTRACT_INTERNAL_SECRET");
  const clients = new WeakMap<AbortSignal, ServiceClient>();

  const clientFor = (operation: ExtractStartOperation): ServiceClient => {
    const existing = clients.get(operation.signal);
    if (existing) return existing;
    const client = createClient<Database>(supabaseUrl, serviceRoleKey, {
      global: {
        fetch: createBoundedResponseFetch({
          deadlineAt: operation.deadlineAt,
          timeoutMs: EDGE_SUPABASE_IO_TIMEOUT_MS,
          maxResponseBytes: EDGE_MAX_SUPABASE_CONTROL_RESPONSE_BYTES,
          signal: operation.signal,
        }),
      },
    });
    clients.set(operation.signal, client);
    return client;
  };

  return {
    dispatchConfig: {
      url: supabaseUrl
        ? `${supabaseUrl.replace(/\/+$/, "")}/functions/v1/extract-process`
        : "",
      anonKey,
      internalSecret,
      ready: Boolean(
        supabaseUrl && serviceRoleKey && anonKey && internalSecret,
      ),
    },
    waitUntil: (promise) => {
      const runtime = (globalThis as {
        EdgeRuntime?: { waitUntil?: (value: Promise<unknown>) => void };
      }).EdgeRuntime;
      runtime?.waitUntil?.(promise);
    },
    auth: {
      async authenticate(bearerToken, operation) {
        if (!supabaseUrl || !serviceRoleKey || operation.signal.aborted) {
          return { userId: null };
        }
        const { data, error } = await clientFor(operation).auth.getUser(
          bearerToken,
        );
        return {
          userId: error || operation.signal.aborted
            ? null
            : data?.user?.id ?? null,
        };
      },
    },
    database: {
      async readConsentTypes(input, operation) {
        if (operation.signal.aborted) {
          return { ok: false, consentTypes: [] };
        }
        const { data, error } = await clientFor(operation)
          .from("user_consents")
          .select("consent_type")
          .eq("user_id", input.userId)
          .eq("version", input.version)
          .eq("accepted", true)
          .gte("accepted_at", input.acceptedAfter)
          .in("consent_type", [
            "upload_data_responsibility",
            "upload_ai_acknowledgement",
          ]);
        return {
          ok: !error && !operation.signal.aborted,
          consentTypes: (data ?? []).flatMap((consent) =>
            typeof consent.consent_type === "string"
              ? [consent.consent_type]
              : []
          ),
        };
      },
      async reserveStart(input, operation) {
        if (operation.signal.aborted) return null;
        // Generated Database types are updated with the migration. Keeping the
        // argument in a named value also lets the Edge and migration land in
        // either order while retaining the caller-defined UUID on the wire.
        const reservationArgs = {
          p_job_id: input.proposedJobId,
          p_user_id: input.userId,
          p_client_request_id: input.clientRequestId,
          p_intent_digest: input.intentDigest,
          p_file_count: input.fileCount,
        };
        const { data, error } = await clientFor(operation).rpc(
          "reserve_extract_job_start",
          reservationArgs,
        );
        return error || operation.signal.aborted
          ? null
          : readStartReservation(data);
      },
      async completeUpload(input, operation) {
        if (operation.signal.aborted) return false;
        const { data, error } = await clientFor(operation).rpc(
          "complete_extract_job_upload",
          {
            p_job_id: input.jobId,
            p_user_id: input.userId,
            p_client_request_id: input.clientRequestId,
            p_intent_digest: input.intentDigest,
            p_upload_lease_token: input.uploadLeaseToken,
          },
        );
        return !error && data === true && !operation.signal.aborted;
      },
      async markStartFailure(input, operation) {
        if (operation.signal.aborted) return "error";
        try {
          const { data, error } = await clientFor(operation)
            .from("extract_jobs")
            .update({
              status: "failed",
              result: null,
              error_code: input.publicError.code,
              error_message: input.publicError.message,
              last_error: input.publicError.code,
              failed_at: input.failedAt,
              backend_terminal_at: input.failedAt,
            })
            .eq("id", input.jobId)
            .eq("user_id", input.userId)
            .eq("client_request_id", input.clientRequestId)
            .eq("intent_digest", input.intentDigest)
            .eq("status", "queued")
            .eq("retry_count", 0)
            .not("upload_completed_at", "is", null)
            .not("start_dispatch_claimed_at", "is", null)
            .is("backend_job_id", null)
            .select("id")
            .maybeSingle();
          if (error || operation.signal.aborted) {
            console.error(
              "Start failure persistence failed",
            );
            return "error";
          }
          return data ? "updated" : "not_queued";
        } catch {
          console.error("Start failure persistence failed");
          return "error";
        }
      },
    },
    storage: {
      async upload(input, operation) {
        if (operation.signal.aborted) return false;
        const { error } = await clientFor(operation).storage
          .from("extract-uploads")
          .upload(input.path, input.file, {
            contentType: input.contentType,
            upsert: true,
          });
        return !error && !operation.signal.aborted;
      },
    },
    transport: {
      async dispatch(input, operation) {
        const result = await fetchBoundedBytes(
          input.url,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${input.anonKey}`,
              apikey: input.anonKey,
              "X-Internal-Secret": input.internalSecret,
            },
            body: JSON.stringify({ job_id: input.jobId }),
          },
          {
            deadlineAt: operation.deadlineAt,
            timeoutMs: input.timeoutMs,
            maxResponseBytes: EDGE_MAX_DISPATCH_RESPONSE_BYTES,
            signal: operation.signal,
          },
        );
        return result.ok
          ? { ok: true }
          : { ok: false, kind: result.kind, status: result.status };
      },
    },
    cleanup: {
      async run(preferredJobId, workOperation, persistenceOperation) {
        if (
          workOperation.signal.aborted || persistenceOperation.signal.aborted
        ) {
          return;
        }
        await runCleanupWorker(clientFor(workOperation), {
          preferredJobId,
          deadlineAt: persistenceOperation.deadlineAt,
          signal: persistenceOperation.signal,
          persistenceClient: clientFor(persistenceOperation),
        });
      },
    },
  };
}

export const handleExtractStart = createExtractStartHandler(
  createProductionDependencies(),
);

serve(handleExtractStart);
