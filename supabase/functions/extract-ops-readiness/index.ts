import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import {
  createClient,
  type SupabaseClient,
} from "https://esm.sh/@supabase/supabase-js@2.49.1";
import type { Database } from "../../../src/integrations/supabase/types.ts";
import { createBoundedResponseFetch } from "../_shared/bounded_fetch.ts";
import {
  EDGE_MAX_SUPABASE_CONTROL_RESPONSE_BYTES,
  EDGE_SUPABASE_IO_TIMEOUT_MS,
} from "../_shared/job_contract.ts";
import {
  createOpsReadinessHandler,
  type OpsReadinessContext,
} from "./handler.ts";

type ServiceClient = SupabaseClient<Database>;

function client(context: OpsReadinessContext): ServiceClient {
  return createClient<Database>(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    {
      global: {
        fetch: createBoundedResponseFetch({
          deadlineAt: context.deadlineAt,
          timeoutMs: EDGE_SUPABASE_IO_TIMEOUT_MS,
          maxResponseBytes: EDGE_MAX_SUPABASE_CONTROL_RESPONSE_BYTES,
          signal: context.signal,
        }),
      },
    },
  );
}

const handler = createOpsReadinessHandler({
  clock: { now: () => Date.now(), monotonicNow: () => performance.now() },
  setTimer: (callback, milliseconds) => setTimeout(callback, milliseconds),
  clearTimer: (timer) => clearTimeout(timer as number),
  authenticate: async (token, context) => {
    const { data, error } = await client(context).auth.getUser(token);
    return error || !data.user ? null : data.user.id;
  },
  authorizeAdmin: async (userId, context) => {
    const { data, error } = await client(context).rpc("has_role", {
      _user_id: userId,
      _role: "admin",
    });
    return !error && data === true;
  },
  readReadiness: async (context) => {
    const { data, error } = await client(context).rpc(
      "get_extract_job_ops_readiness_v2",
    );
    if (error || !Array.isArray(data) || data.length !== 1) {
      throw new Error("readiness_rpc_failed");
    }
    return data[0];
  },
});

serve(handler);
