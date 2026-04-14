import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY") || "";
    const supabase = createClient(supabaseUrl, serviceRoleKey);

    const ALLOWED_MIME_TYPES = new Set([
      "application/pdf",
      "text/plain",
      "text/csv",
      "application/json",
      "text/markdown",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/tiff",
      "image/bmp",
    ]);
    const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
    const MAX_FILE_COUNT = 10;

    const formData = await req.formData();
    const files = formData.getAll("files") as File[];

    if (!files.length) {
      return new Response(
        JSON.stringify({ error: { code: "no_files", message: "No files provided" } }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    if (files.length > MAX_FILE_COUNT) {
      return new Response(
        JSON.stringify({ error: { code: "too_many_files", message: `Maximum ${MAX_FILE_COUNT} files allowed` } }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    for (const file of files) {
      if (file.size > MAX_FILE_BYTES) {
        return new Response(
          JSON.stringify({ error: { code: "file_too_large", message: `File "${file.name}" exceeds 10 MB limit` } }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
      if (file.type && !ALLOWED_MIME_TYPES.has(file.type)) {
        return new Response(
          JSON.stringify({ error: { code: "invalid_file_type", message: `File type "${file.type}" is not allowed` } }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
    }

    // Create job record
    const { data: job, error: jobError } = await supabase
      .from("extract_jobs")
      .insert({ file_count: files.length, status: "queued" })
      .select("id")
      .single();

    if (jobError || !job) {
      console.error("Failed to create job:", jobError?.message);
      throw new Error(`Failed to create job: ${jobError?.message}`);
    }

    // Upload files to storage FIRST
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      // Sanitize filename: replace non-ASCII and spaces with underscores, then collapse
      const safeName = file.name
        .replace(/[^\x20-\x7E]/g, '_')
        .replace(/\s+/g, '_')
        .replace(/_+/g, '_');
      const filePath = `${job.id}/${i}_${safeName}`;
      const { error: uploadError } = await supabase.storage
        .from("extract-uploads")
        .upload(filePath, file, { contentType: file.type });

      if (uploadError) {
        console.error("Failed to upload file:", uploadError.message);
        await supabase.from("extract_jobs").update({
          status: "failed",
          error_code: "upload_failed",
          error_message: `File upload failed: ${uploadError.message}`,
        }).eq("id", job.id);
        throw new Error(`Failed to upload file: ${uploadError.message}`);
      }
    }

    console.log(`Job ${job.id} created with ${files.length} file(s). Files uploaded, triggering processing...`);

    // Fire-and-forget: invoke extract-process AFTER files are uploaded
    // Do NOT await — extract-process runs for minutes; we return immediately
    const processUrl = `${supabaseUrl}/functions/v1/extract-process`;
    const fireAndForget = fetch(processUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${anonKey}`,
        "apikey": anonKey,
      },
      body: JSON.stringify({ job_id: job.id }),
    }).then((res) => {
      if (!res.ok) console.error(`extract-process returned ${res.status} for job ${job.id}`);
      else console.log(`extract-process accepted job ${job.id}`);
    }).catch((err) => {
      console.error("Failed to invoke extract-process:", err);
    });

    // Keep edge function alive until the fire-and-forget fetch completes its handshake
    // @ts-ignore — EdgeRuntime.waitUntil is available in Supabase Edge Functions
    if (typeof EdgeRuntime !== "undefined" && EdgeRuntime.waitUntil) {
      EdgeRuntime.waitUntil(fireAndForget);
    }

    return new Response(
      JSON.stringify({ job_id: job.id }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    console.error("extract-start error:", message);
    return new Response(
      JSON.stringify({ error: { code: "start_failed", message } }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
