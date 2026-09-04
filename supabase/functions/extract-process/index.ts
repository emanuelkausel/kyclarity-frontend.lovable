import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { verifyInternalSecret } from "../_shared/authz.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-internal-secret, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

/** How long to poll the backend before giving up (8 minutes). */
const POLL_TIMEOUT_MS = 480_000;
/** Interval between status polls. */
const POLL_INTERVAL_MS = 4_000;
/** Timeout for individual HTTP requests (upload / poll). */
const HTTP_TIMEOUT_MS = 30_000;

type CompletedResultValidation =
  | { valid: true; payload: Record<string, unknown> }
  | { valid: false; reason: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateCompletedResult(rawResult: unknown): CompletedResultValidation {
  let parsedResult = rawResult;

  if (typeof parsedResult === "string") {
    try {
      parsedResult = JSON.parse(parsedResult);
    } catch {
      return { valid: false, reason: "result is a string but not valid JSON" };
    }
  }

  if (!isRecord(parsedResult)) {
    return { valid: false, reason: "completed job is missing an object result payload" };
  }

  const payload = parsedResult as Record<string, unknown>;
  const documentResultType = payload.document_result_type;
  const hasCorporate = isRecord(payload.corporate_result);
  const hasIdentity = isRecord(payload.identity_result);
  const hasOther = isRecord(payload.other_result);
  const hasLegacyGraph = Array.isArray(payload.entities) && Array.isArray(payload.relationships);

  switch (documentResultType) {
    case "corporate":
      if (!hasCorporate) {
        return { valid: false, reason: 'document_result_type "corporate" requires corporate_result' };
      }
      return { valid: true, payload };
    case "identity":
      if (!hasIdentity) {
        return { valid: false, reason: 'document_result_type "identity" requires identity_result' };
      }
      return { valid: true, payload };
    case "other":
      if (!hasOther) {
        return { valid: false, reason: 'document_result_type "other" requires other_result' };
      }
      return { valid: true, payload };
    case "mixed": {
      const componentCount = [hasCorporate, hasIdentity, hasOther].filter(Boolean).length;
      if (componentCount < 2) {
        return { valid: false, reason: 'document_result_type "mixed" requires at least two sub-results' };
      }
      return { valid: true, payload };
    }
    case undefined:
      if (!hasLegacyGraph) {
        return { valid: false, reason: "missing document_result_type and legacy entities/relationships arrays" };
      }
      return { valid: true, payload };
    default:
      return { valid: false, reason: `unsupported document_result_type "${String(documentResultType)}"` };
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(supabaseUrl, serviceRoleKey);

  let jobId: string;
  // --- Internal service-to-service authentication ---
  if (!verifyInternalSecret(req.headers.get("X-Internal-Secret"), Deno.env.get("EXTRACT_INTERNAL_SECRET"))) {
    return new Response(
      JSON.stringify({ error: "Unauthorized" }),
      { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }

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
    console.log(`Job ${jobId}: POST /jobs → status=${createResponse.status}`);

    if (!createResponse.ok) {
      throw new Error(`Backend POST /jobs returned ${createResponse.status}`);
    }

    let createResult: any;
    try {
      createResult = JSON.parse(createResponseText);
    } catch {
      throw new Error("Backend POST /jobs returned a non-JSON response");
    }

    const backendJobId = createResult.job_id;
    if (!backendJobId) {
      throw new Error("Backend did not return a job_id");
    }

    // 3. Poll GET /jobs/{backend_job_id} until terminal state
    const pollUrl = `${normalizedBase}/jobs/${backendJobId}`;
    console.log(`Job ${jobId}: backend job created, polling started`);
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
      const status = isRecord(backendJob) ? backendJob.status : undefined;

      if (status === "completed") {
        const validation = validateCompletedResult(isRecord(backendJob) ? backendJob.result : undefined);
        if (!validation.valid) {
          console.error(`Job ${jobId}: incompatible_result (${validation.reason})`);
          await supabase.from("extract_jobs").update({
            status: "failed",
            error_code: "incompatible_result",
            error_message:
              "Das Ergebnis entspricht nicht dem unterstützten Backend-Vertrag.",
            last_error: `incompatible_result: ${validation.reason}`,
            failed_at: new Date().toISOString(),
          }).eq("id", jobId);
          break;
        }

        await supabase.from("extract_jobs").update({
          status: "completed",
          result: validation.payload,
        }).eq("id", jobId);

        console.log(`Job ${jobId} completed successfully`);
        break;
      }

      if (status === "failed" || status === "timed_out" || status === "interrupted") {
        // Public error surface: only `code` and `message`. Internal `details`
        // are never promoted to a user-facing message.
        const lastError = isRecord(backendJob) ? backendJob.last_error : undefined;
        const publicCode = isRecord(lastError) && typeof lastError.code === "string"
          ? lastError.code
          : isRecord(lastError) && typeof lastError.type === "string"
            ? lastError.type
            : status === "timed_out"
              ? "timeout"
              : status === "interrupted"
                ? "interrupted"
                : "processing_error";
        const publicMessage = isRecord(lastError) && typeof lastError.message === "string"
          ? lastError.message
          : status === "timed_out"
            ? "Die Analyse hat das Zeitlimit überschritten. Bitte erneut versuchen."
            : status === "interrupted"
              ? "Die Analyse wurde unterbrochen. Bitte erneut versuchen."
              : "Die Analyse ist fehlgeschlagen. Bitte erneut versuchen.";

        await supabase.from("extract_jobs").update({
          status,
          error_code: publicCode,
          error_message: publicMessage,
          last_error: publicCode,
          failed_at: new Date().toISOString(),
        }).eq("id", jobId);

        console.error(`Job ${jobId} terminal status=${status}, code=${publicCode}`);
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
