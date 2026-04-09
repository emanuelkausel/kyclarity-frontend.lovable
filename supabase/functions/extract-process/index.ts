import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const BACKEND_TIMEOUT_MS = 540_000; // 9 minutes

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

  try {
    // Update status to processing
    await supabase.from("extract_jobs").update({ status: "processing" }).eq("id", jobId);

    // List files in storage
    const { data: fileList, error: listError } = await supabase.storage
      .from("extract-uploads")
      .list(jobId);

    if (listError || !fileList?.length) {
      throw new Error(`No files found in storage for job ${jobId}: ${listError?.message || "empty"}`);
    }

    // Download files and build FormData
    const formData = new FormData();
    for (const fileInfo of fileList) {
      // Skip .emptyFolderPlaceholder
      if (fileInfo.name.startsWith(".")) continue;

      const { data: fileData, error: dlError } = await supabase.storage
        .from("extract-uploads")
        .download(`${jobId}/${fileInfo.name}`);

      if (dlError || !fileData) {
        console.error(`Failed to download ${fileInfo.name}:`, dlError?.message);
        continue;
      }

      // Remove the index prefix (e.g., "0_document.pdf" → "document.pdf")
      const originalName = fileInfo.name.replace(/^\d+_/, "");
      formData.append("files", fileData, originalName);
    }

    // Call the KYClarity backend
    const apiKey = Deno.env.get("KYCLARITY_API_KEY")?.trim();
    const backendUrl = (Deno.env.get("KYCLARITY_BACKEND_URL") ?? Deno.env.get("BACKEND_URL"))?.trim();

    if (!apiKey || !backendUrl) {
      throw new Error("Missing backend configuration (API key or URL)");
    }

    const normalizedBase = backendUrl.replace(/\/+$/, "");
    const targetUrl = normalizedBase.endsWith("/extract") ? normalizedBase : `${normalizedBase}/extract`;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), BACKEND_TIMEOUT_MS);

    let backendResponse: Response;
    try {
      backendResponse = await fetch(targetUrl, {
        method: "POST",
        headers: {
          "X-API-Key": apiKey,
          Authorization: `Bearer ${apiKey}`,
        },
        body: formData,
        signal: controller.signal,
      });
    } catch (fetchError) {
      clearTimeout(timeoutId);
      if (fetchError instanceof DOMException && fetchError.name === "AbortError") {
        throw new Error("Backend processing timed out after 9 minutes");
      }
      throw fetchError;
    }
    clearTimeout(timeoutId);

    if (!backendResponse.ok) {
      const errorText = await backendResponse.text();
      throw new Error(`Backend returned ${backendResponse.status}: ${errorText.substring(0, 500)}`);
    }

    const result = await backendResponse.json();

    // Store result
    await supabase.from("extract_jobs").update({
      status: "completed",
      result,
    }).eq("id", jobId);

    console.log(`Job ${jobId} completed successfully`);

    // Clean up storage files
    try {
      const filePaths = fileList
        .filter((f) => !f.name.startsWith("."))
        .map((f) => `${jobId}/${f.name}`);
      if (filePaths.length > 0) {
        await supabase.storage.from("extract-uploads").remove(filePaths);
      }
    } catch (cleanupErr) {
      console.error("Storage cleanup error (non-fatal):", cleanupErr);
    }

    return new Response(
      JSON.stringify({ success: true }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown processing error";
    console.error(`extract-process error for job ${jobId}:`, message);

    await supabase.from("extract_jobs").update({
      status: "failed",
      error_code: "processing_error",
      error_message: message,
    }).eq("id", jobId);

    // Clean up storage
    try {
      const { data: fileList } = await supabase.storage.from("extract-uploads").list(jobId);
      if (fileList?.length) {
        const paths = fileList.filter((f) => !f.name.startsWith(".")).map((f) => `${jobId}/${f.name}`);
        if (paths.length > 0) await supabase.storage.from("extract-uploads").remove(paths);
      }
    } catch {
      // ignore cleanup errors
    }

    return new Response(
      JSON.stringify({ error: message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
