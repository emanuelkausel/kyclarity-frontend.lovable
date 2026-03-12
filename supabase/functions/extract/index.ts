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

  const apiKey = Deno.env.get("KYCLARITY_API_KEY")?.trim();
  const backendUrl = (Deno.env.get("KYCLARITY_BACKEND_URL") ?? Deno.env.get("BACKEND_URL"))?.trim();

  if (!apiKey) {
    return new Response(
      JSON.stringify({ error: { code: "server_misconfigured", message: "Missing API key configuration", request_id: "" } }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
  if (!backendUrl) {
    return new Response(
      JSON.stringify({ error: { code: "server_misconfigured", message: "Missing backend URL configuration", request_id: "" } }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }

  try {
    const body = await req.arrayBuffer();
    const contentType = req.headers.get("content-type") || "";
    const normalizedBase = backendUrl.replace(/\/+$/, "");
    const targetUrl = normalizedBase.endsWith("/extract") ? normalizedBase : `${normalizedBase}/extract`;

    const backendResponse = await fetch(targetUrl, {
      method: "POST",
      headers: {
        "X-API-Key": apiKey,
        Authorization: `Bearer ${apiKey}`,
        ...(contentType ? { "Content-Type": contentType } : {}),
      },
      body,
    });

    const responseBody = await backendResponse.text();

    // Forward X-Request-ID from backend
    const requestId = backendResponse.headers.get("X-Request-ID") || "";

    const responseHeaders: Record<string, string> = {
      ...corsHeaders,
      "Content-Type": backendResponse.headers.get("Content-Type") || "application/json",
    };
    if (requestId) {
      responseHeaders["X-Request-ID"] = requestId;
    }

    return new Response(responseBody, {
      status: backendResponse.status,
      headers: responseHeaders,
    });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : "Unknown proxy error";
    console.error("Proxy error:", errorMessage);
    return new Response(
      JSON.stringify({ error: { code: "proxy_error", message: "Connection to backend failed. Please try again later.", request_id: "" } }),
      { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
