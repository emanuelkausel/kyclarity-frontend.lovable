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
    const supabase = createClient(supabaseUrl, serviceRoleKey);

    const formData = await req.formData();
    const files = formData.getAll("files") as File[];

    if (!files.length) {
      return new Response(
        JSON.stringify({ error: { code: "no_files", message: "No files provided" } }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // Create job record — the DB trigger will fire pg_net to extract-process
    const { data: job, error: jobError } = await supabase
      .from("extract_jobs")
      .insert({ file_count: files.length, status: "queued" })
      .select("id")
      .single();

    if (jobError || !job) {
      console.error("Failed to create job:", jobError?.message);
      throw new Error(`Failed to create job: ${jobError?.message}`);
    }

    // Upload files to storage
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const filePath = `${job.id}/${i}_${file.name}`;
      const { error: uploadError } = await supabase.storage
        .from("extract-uploads")
        .upload(filePath, file, { contentType: file.type });

      if (uploadError) {
        console.error("Failed to upload file:", uploadError.message);
        // Clean up job on failure
        await supabase.from("extract_jobs").update({
          status: "failed",
          error_code: "upload_failed",
          error_message: `File upload failed: ${uploadError.message}`,
        }).eq("id", job.id);
        throw new Error(`Failed to upload file: ${uploadError.message}`);
      }
    }

    console.log(`Job ${job.id} created with ${files.length} file(s). Trigger will start processing.`);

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
