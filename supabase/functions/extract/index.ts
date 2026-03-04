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
    return new Response("Missing KYCLARITY_API_KEY", { status: 500, headers: corsHeaders });
  }
  if (!backendUrl) {
    return new Response("Missing KYCLARITY_BACKEND_URL/BACKEND_URL", { status: 500, headers: corsHeaders });
  }

  try {
    const body = await req.arrayBuffer();
    const contentType = req.headers.get("content-type") || "";
    const normalizedBase = backendUrl.replace(/\/+$/, "");
    const targetUrl = normalizedBase.endsWith("/extract") ? normalizedBase : `${normalizedBase}/extract`;

    console.log("DEBUG targetUrl:", targetUrl);
    console.log("DEBUG apiKey length:", apiKey.length, "first4:", apiKey.substring(0, 4), "last4:", apiKey.substring(apiKey.length - 4));
    console.log("DEBUG contentType:", contentType);
    console.log("DEBUG body size:", body.byteLength);

    const backendResponse = await fetch(targetUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "X-API-Key": apiKey,
        apikey: apiKey,
        ...(contentType ? { "Content-Type": contentType } : {}),
      },
      body,
    });

    const responseBody = await backendResponse.text();
    console.log("DEBUG backend status:", backendResponse.status);
    console.log("DEBUG backend response (first 500):", responseBody.substring(0, 500));

    if (backendResponse.status === 401) {
      const backendRequestId = backendResponse.headers.get("x-request-id") || "n/a";
      return new Response(
        JSON.stringify({
          error: `Backend API-Key fehlt oder ungueltig (Server-Konfiguration). request-id: ${backendRequestId}`,
        }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } },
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
    return new Response(
      JSON.stringify({ error: "Verbindung zum Backend fehlgeschlagen. Bitte spaeter erneut versuchen." }),
      { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
