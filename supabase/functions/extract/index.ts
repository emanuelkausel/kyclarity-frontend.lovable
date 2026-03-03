import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const apiKey = Deno.env.get("KYCLARITY_API_KEY");
  const backendUrl = Deno.env.get("KYCLARITY_BACKEND_URL") ?? Deno.env.get("BACKEND_URL");

  if (!apiKey || !backendUrl) {
    return new Response(
      JSON.stringify({ error: "Backend API-Key oder URL nicht konfiguriert (Server-Konfiguration)" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  try {
    // Forward the request body (multipart form data) as-is
    const body = await req.arrayBuffer();
    const contentType = req.headers.get("content-type") || "";
    const normalizedBase = backendUrl.replace(/\/+$/, "");
    const targetUrl = normalizedBase.endsWith("/extract") ? normalizedBase : `${normalizedBase}/extract`;

    const backendResponse = await fetch(targetUrl, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "X-API-Key": apiKey,
        ...(contentType ? { "Content-Type": contentType } : {}),
      },
      body,
    });

    const responseBody = await backendResponse.text();

    if (backendResponse.status === 401) {
      return new Response(
        JSON.stringify({ error: "Backend API-Key fehlt oder ungültig (Server-Konfiguration)" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    return new Response(responseBody, {
      status: backendResponse.status,
      headers: {
        ...corsHeaders,
        "Content-Type": backendResponse.headers.get("Content-Type") || "application/json",
      },
    });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : "Unknown proxy error";
    console.error("Proxy error:", errorMessage);
      JSON.stringify({ error: "Verbindung zum Backend fehlgeschlagen. Bitte später erneut versuchen." }),
      { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
