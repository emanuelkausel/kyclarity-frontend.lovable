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

    const formData = await req.formData();
    const files = formData.getAll("files") as File[];

    if (!files.length) {
      return new Response(
        JSON.stringify({ error: { code: "no_files", message: "No files provided" } }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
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
      const filePath = `${job.id}/${i}_${file.name}`;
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

    // Directly invoke extract-process AFTER files are uploaded (don't rely on DB trigger)
    const processUrl = `${supabaseUrl}/functions/v1/extract-process`;
    try {
      const processResponse = await fetch(processUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${anonKey}`,
          "apikey": anonKey,
        },
        body: JSON.stringify({ job_id: job.id }),
      });

      if (!processResponse.ok) {
        const errText = await processResponse.text();
        console.error(`extract-process invocation failed (${processResponse.status}):`, errText);
        // Don't fail the job creation — extract-process may still run via other means
      } else {
        console.log(`extract-process invoked successfully for job ${job.id}`);
      }
    } catch (invokeErr) {
      console.error("Failed to invoke extract-process:", invokeErr);
      // Non-fatal: the job is created and files are uploaded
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
