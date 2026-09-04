import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { authorizeJobAccess, parseBearerToken } from "../_shared/authz.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

// Stale job threshold: 10 minutes
const STALE_THRESHOLD_MS = 600_000;

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const url = new URL(req.url);
  const jobId = url.searchParams.get("job_id");

  if (!jobId) {
    return new Response(
      JSON.stringify({ error: "Missing job_id parameter" }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(supabaseUrl, serviceRoleKey);

  // --- Authenticate caller via user JWT ---
  const token = parseBearerToken(req.headers.get("Authorization"));
  if (!token) {
    return new Response(
      JSON.stringify({ error: "Unauthorized" }),
      { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
  const { data: userData, error: userErr } = await supabase.auth.getUser(token);
  if (userErr || !userData?.user) {
    return new Response(
      JSON.stringify({ error: "Unauthorized" }),
      { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
  const userId = userData.user.id;

  const { data: job, error } = await supabase
    .from("extract_jobs")
    .select("id, status, result, error_message, error_code, created_at, updated_at, user_id")
    .eq("id", jobId)
    .single();

  // Ownership check — never leak another user's KYC results (generic 404)
  if (authorizeJobAccess(job, userId) !== "ok") {
    return new Response(
      JSON.stringify({ error: "Job not found" }),
      { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }

  if (error || !job) {
    return new Response(
      JSON.stringify({ error: "Job not found" }),
      { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }

  // Detect stale jobs — `timed_out` is a distinct terminal status
  if (job.status === "queued" || job.status === "processing") {
    const createdAt = new Date(job.created_at).getTime();
    if (Date.now() - createdAt > STALE_THRESHOLD_MS) {
      const staleUpdate = {
        status: "timed_out",
        error_code: "timeout",
        error_message: "Die Analyse hat das Zeitlimit überschritten. Bitte erneut versuchen.",
      };
      await supabase.from("extract_jobs").update(staleUpdate).eq("id", jobId);
      Object.assign(job, staleUpdate);
    }
  }

  const { user_id: _ownerId, last_error: _internalError, ...jobResponse } =
    job as Record<string, unknown>;

  // Public error surface: `code` + `message` only. The stored result payload is
  // forwarded field-faithfully — no domain normalization happens here.
  if (typeof jobResponse.error_code === "string" || typeof jobResponse.error_message === "string") {
    jobResponse.error = {
      code: typeof jobResponse.error_code === "string" ? jobResponse.error_code : "processing_error",
      message: typeof jobResponse.error_message === "string" ? jobResponse.error_message : "",
    };
  }

  return new Response(
    JSON.stringify(jobResponse),
    { headers: { ...corsHeaders, "Content-Type": "application/json" } },
  );
});
