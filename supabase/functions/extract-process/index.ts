import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

/** How long to poll the backend before giving up (8 minutes). */
const POLL_TIMEOUT_MS = 480_000;
/** Interval between status polls. */
const POLL_INTERVAL_MS = 4_000;
/** Timeout for individual HTTP requests (upload / poll). */
const HTTP_TIMEOUT_MS = 30_000;

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(supabaseUrl, serviceRoleKey);

  let jobId: string;
  try {
    const body = await req.json();
    jobId = body.job_id;
  } catch {
    return new Response(
      JSON.stringify({ error: "Invalid request body" }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }

  if (!jobId) {
    return new Response(
      JSON.stringify({ error: "Missing job_id" }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }

  // Return 202 immediately; do the real work in the background via waitUntil.
  const processingPromise = processJob(supabase, jobId);

  // @ts-ignore — EdgeRuntime.waitUntil keeps the isolate alive after response
  if (typeof EdgeRuntime !== "undefined" && EdgeRuntime.waitUntil) {
    EdgeRuntime.waitUntil(processingPromise);
  }

  return new Response(
    JSON.stringify({ accepted: true, job_id: jobId }),
    { status: 202, headers: { ...corsHeaders, "Content-Type": "application/json" } },
  );
});

// ---------------------------------------------------------------------------
// Background processing
// ---------------------------------------------------------------------------

async function processJob(supabase: any, jobId: string) {
  try {
    // Mark as processing
    await supabase.from("extract_jobs").update({ status: "processing" }).eq("id", jobId);

    // 1. Download files from storage
    const { data: fileList, error: listError } = await supabase.storage
      .from("extract-uploads")
      .list(jobId);

    if (listError || !fileList?.length) {
      throw new Error(`No files found in storage for job ${jobId}: ${listError?.message || "empty"}`);
    }

    const formData = new FormData();
    for (const fileInfo of fileList) {
      if (fileInfo.name.startsWith(".")) continue;

      const { data: fileData, error: dlError } = await supabase.storage
        .from("extract-uploads")
        .download(`${jobId}/${fileInfo.name}`);

      if (dlError || !fileData) {
        console.error(`Failed to download ${fileInfo.name}:`, dlError?.message);
        continue;
      }

      const originalName = fileInfo.name.replace(/^\d+_/, "");
      formData.append("files", fileData, originalName);
    }

    // 2. POST /jobs on the KYClarity backend → get backend_job_id
    const apiKey = Deno.env.get("KYCLARITY_API_KEY")?.trim();
    const backendUrl = (Deno.env.get("KYCLARITY_BACKEND_URL") ?? Deno.env.get("BACKEND_URL"))?.trim();

    if (!apiKey || !backendUrl) {
      throw new Error("Missing backend configuration (API key or URL)");
    }

    const normalizedBase = backendUrl.replace(/\/+$/, "");
    const jobsUrl = `${normalizedBase}/jobs`;

    const createController = new AbortController();
    const createTimeout = setTimeout(() => createController.abort(), HTTP_TIMEOUT_MS);

    let createResponse: Response;
    try {
      createResponse = await fetch(jobsUrl, {
        method: "POST",
        headers: {
          "X-API-Key": apiKey,
          Authorization: `Bearer ${apiKey}`,
        },
        body: formData,
        signal: createController.signal,
      });
    } catch (fetchError) {
      clearTimeout(createTimeout);
      if (fetchError instanceof DOMException && fetchError.name === "AbortError") {
        throw new Error("Backend job creation timed out");
      }
      throw fetchError;
    }
    clearTimeout(createTimeout);

    const createResponseText = await createResponse.text();
    console.log(`Job ${jobId}: POST /jobs → status=${createResponse.status}, url=${jobsUrl}, body=${createResponseText.substring(0, 500)}`);

    if (!createResponse.ok) {
      throw new Error(`Backend POST /jobs returned ${createResponse.status}: ${createResponseText.substring(0, 500)}`);
    }

    let createResult: any;
    try {
      createResult = JSON.parse(createResponseText);
    } catch {
      throw new Error(`Backend POST /jobs returned non-JSON: ${createResponseText.substring(0, 200)}`);
    }

    const backendJobId = createResult.job_id;
    if (!backendJobId) {
      throw new Error(`Backend did not return a job_id. Response keys: ${Object.keys(createResult).join(", ")}, body: ${createResponseText.substring(0, 300)}`);
    }

    // 3. Poll GET /jobs/{backend_job_id} until terminal state
    const pollUrl = `${normalizedBase}/jobs/${backendJobId}`;
    console.log(`Job ${jobId}: backend job created → ${backendJobId}, polling at ${pollUrl}`);
    const pollStart = Date.now();

    while (true) {
      if (Date.now() - pollStart > POLL_TIMEOUT_MS) {
        throw new Error(`Backend job ${backendJobId} did not complete within ${POLL_TIMEOUT_MS / 1000}s`);
      }

      await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));

      let statusResponse: Response;
      try {
        const pollController = new AbortController();
        const pollTimeout = setTimeout(() => pollController.abort(), HTTP_TIMEOUT_MS);
        statusResponse = await fetch(pollUrl, {
          headers: {
            "X-API-Key": apiKey,
            Authorization: `Bearer ${apiKey}`,
          },
          signal: pollController.signal,
        });
        clearTimeout(pollTimeout);
      } catch {
        console.warn(`Job ${jobId}: poll network error, retrying…`);
        continue;
      }

      if (!statusResponse.ok) {
        console.warn(`Job ${jobId}: poll returned ${statusResponse.status}, retrying…`);
        await statusResponse.text();
        continue;
      }

      const backendJob = await statusResponse.json();
      const status = backendJob.status;

      if (status === "completed") {
        const result = backendJob.result;
        if (!result || !Array.isArray(result.entities) || !Array.isArray(result.relationships)) {
          throw new Error("Backend returned completed but with invalid result structure");
        }

        await supabase.from("extract_jobs").update({
          status: "completed",
          result,
        }).eq("id", jobId);

        console.log(`Job ${jobId} completed successfully`);
        break;
      }

      if (status === "failed" || status === "timed_out") {
        const lastError = backendJob.last_error;
        const errorMessage = typeof lastError === "object" && lastError?.details
          ? lastError.details
          : (backendJob.error_message || "Backend processing failed");

        await supabase.from("extract_jobs").update({
          status: "failed",
          error_code: lastError?.type || "processing_error",
          error_message: errorMessage,
          last_error: typeof lastError === "object" ? JSON.stringify(lastError) : errorMessage,
          failed_at: new Date().toISOString(),
        }).eq("id", jobId);

        console.error(`Job ${jobId} failed: ${errorMessage}`);
        break;
      }

      // Still processing — update our timestamp so stale detection doesn't trigger
      await supabase.from("extract_jobs").update({
        status: status === "queued" ? "queued" : "processing",
      }).eq("id", jobId);
    }

    // Clean up storage
    cleanupStorage(supabase, jobId, fileList);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown processing error";
    console.error(`extract-process error for job ${jobId}:`, message);

    await supabase.from("extract_jobs").update({
      status: "failed",
      error_code: "processing_error",
      error_message: message,
      last_error: message,
      failed_at: new Date().toISOString(),
    }).eq("id", jobId);

    // Clean up storage on failure too
    try {
      const { data: fileList } = await supabase.storage.from("extract-uploads").list(jobId);
      if (fileList?.length) {
        cleanupStorage(supabase, jobId, fileList);
      }
    } catch {
      // ignore
    }
  }
}

async function cleanupStorage(supabase: any, jobId: string, fileList: any[]) {
  try {
    const paths = fileList
      .filter((f: any) => !f.name.startsWith("."))
      .map((f: any) => `${jobId}/${f.name}`);
    if (paths.length > 0) {
      await supabase.storage.from("extract-uploads").remove(paths);
    }
  } catch (err) {
    console.error("Storage cleanup error (non-fatal):", err);
  }
}
