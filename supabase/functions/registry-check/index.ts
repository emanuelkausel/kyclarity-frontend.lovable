import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const BACKEND_TIMEOUT_MS = 60_000;
const MAX_BODY_BYTES = 8_192;
const MAX_FIELD_LENGTH = 300;
// deno-lint-ignore no-control-regex
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

type InputField = "company_name" | "registration_number" | "legal_form" | "address" | "seat" | "status";
const INPUT_FIELDS: InputField[] = [
  "company_name",
  "registration_number",
  "legal_form",
  "address",
  "seat",
  "status",
];

function json(body: unknown, status: number, requestId: string): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "X-Request-ID": requestId },
  });
}

function errorResponse(code: string, status: number, requestId: string): Response {
  return json({ error: { code, message: safeMessage(code), request_id: requestId } }, status, requestId);
}

function safeMessage(code: string): string {
  switch (code) {
    case "unauthorized":
      return "Authentication required.";
    case "invalid_input":
      return "The submitted company data is invalid.";
    case "rate_limited":
      return "Rate limit reached. Please try again later.";
    case "access_denied":
      return "Access denied.";
    case "timeout":
      return "The registry check timed out.";
    case "not_configured":
      return "Registry check is not configured.";
    default:
      return "The registry check could not be completed.";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type SanitizeResult = { ok: true; value: string | null } | { ok: false };

function sanitize(value: unknown): SanitizeResult {
  if (value == null) return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false };
  const trimmed = value.trim();
  if (!trimmed) return { ok: true, value: null };
  if (trimmed.length > MAX_FIELD_LENGTH) return { ok: false };
  if (CONTROL_CHARS.test(trimmed)) return { ok: false };
  if (/[<>]/.test(trimmed)) return { ok: false };
  return { ok: true, value: trimmed };
}

function sanitizeRegistrationNumber(value: string | null): string | null | false {
  if (!value) return null;
  const cleaned = value.replace(/^fn\s*/i, "").replace(/\s+/g, "");
  if (!/^\d{1,9}[a-zA-Z]$/.test(cleaned)) return false;
  return `${Number(cleaned.slice(0, -1))}${cleaned.slice(-1).toLowerCase()}`;
}

serve(async (req) => {
  const requestId = crypto.randomUUID();

  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return errorResponse("method_not_allowed", 405, requestId);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const admin = createClient(supabaseUrl, serviceRoleKey);

    // --- Authenticate the browser session (JWT terminates here) ---
    const authHeader = req.headers.get("Authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!token) return errorResponse("unauthorized", 401, requestId);

    const { data: userData, error: userErr } = await admin.auth.getUser(token);
    if (userErr || !userData?.user) return errorResponse("unauthorized", 401, requestId);

    // --- Server-side secrets ---
    const apiKey = Deno.env.get("KYCLARITY_API_KEY")?.trim();
    const backendUrl = (Deno.env.get("KYCLARITY_BACKEND_URL") ?? Deno.env.get("BACKEND_URL"))?.trim();
    if (!apiKey || !backendUrl) return errorResponse("not_configured", 500, requestId);

    // --- Parse and allowlist the request body ---
    const rawBody = await req.text();
    if (rawBody.length > MAX_BODY_BYTES) return errorResponse("invalid_input", 400, requestId);

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody || "{}");
    } catch {
      return errorResponse("invalid_input", 400, requestId);
    }
    if (!isRecord(parsed)) return errorResponse("invalid_input", 400, requestId);

    const clean: Record<InputField, string | null> = {
      company_name: null,
      registration_number: null,
      legal_form: null,
      address: null,
      seat: null,
      status: null,
    };
    for (const field of INPUT_FIELDS) {
      const result = sanitize(parsed[field]);
      if (!result.ok) return errorResponse("invalid_input", 400, requestId);
      clean[field] = result.value;
    }

    const registrationNumber = sanitizeRegistrationNumber(clean.registration_number);
    if (registrationNumber === false) return errorResponse("invalid_input", 400, requestId);
    if (!clean.company_name && !registrationNumber) {
      return errorResponse("invalid_input", 400, requestId);
    }

    const upstreamBody = {
      company: {
        company_name: clean.company_name,
        registration_number: registrationNumber,
        legal_form: clean.legal_form,
        address: clean.address,
        seat: clean.seat,
        status: clean.status,
        managing_directors: [] as string[],
      },
    };

    const base = backendUrl.replace(/\/+$/, "");
    const targetUrl = base.endsWith("/registry/at/check") ? base : `${base}/registry/at/check`;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), BACKEND_TIMEOUT_MS);

    let upstream: Response;
    try {
      upstream = await fetch(targetUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-API-Key": apiKey,
        },
        body: JSON.stringify(upstreamBody),
        signal: controller.signal,
      });
    } catch (fetchError) {
      clearTimeout(timeoutId);
      if (fetchError instanceof DOMException && fetchError.name === "AbortError") {
        return errorResponse("timeout", 504, requestId);
      }
      console.error("registry-check upstream connection failed", requestId);
      return errorResponse("upstream_error", 502, requestId);
    }
    clearTimeout(timeoutId);

    // Forward endpoint-level statuses without exposing upstream bodies.
    if (upstream.status === 401) return errorResponse("unauthorized", 401, requestId);
    if (upstream.status === 403) return errorResponse("access_denied", 403, requestId);
    if (upstream.status === 422) return errorResponse("invalid_input", 422, requestId);
    if (upstream.status === 429) return errorResponse("rate_limited", 429, requestId);
    if (!upstream.ok) {
      console.error("registry-check upstream error status", upstream.status, requestId);
      return errorResponse("upstream_error", 502, requestId);
    }

    let payload: unknown;
    try {
      payload = await upstream.json();
    } catch {
      return errorResponse("invalid_response", 502, requestId);
    }
    if (!isRecord(payload) || typeof payload.registry_check_available !== "boolean") {
      return errorResponse("invalid_response", 502, requestId);
    }

    // Allowlist only the documented envelope fields.
    const safe = {
      overall_status: payload.overall_status ?? "insufficient_data",
      confidence_score: typeof payload.confidence_score === "number" ? payload.confidence_score : 0,
      registry_check_available: payload.registry_check_available,
      matched_record: payload.matched_record ?? null,
      field_comparisons: Array.isArray(payload.field_comparisons) ? payload.field_comparisons : [],
      suggested_enrichments: isRecord(payload.suggested_enrichments) ? payload.suggested_enrichments : {},
      notes: Array.isArray(payload.notes) ? payload.notes : [],
      source_snapshot: payload.source_snapshot ?? null,
      contradictions: Array.isArray(payload.contradictions) ? payload.contradictions : [],
    };

    return json(safe, 200, requestId);
  } catch {
    console.error("registry-check unexpected failure", requestId);
    return errorResponse("upstream_error", 502, requestId);
  }
});
