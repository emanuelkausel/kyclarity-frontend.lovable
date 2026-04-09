import { supabase } from "@/integrations/supabase/client";
import type { ExtractResponse, ApiErrorResponse } from "./types";

export interface ExtractResult {
  data: ExtractResponse;
  requestId: string | null;
}

export interface ExtractError {
  code: string;
  message: string;
  requestId: string | null;
}

// Dynamic timeout based on total file size.
// Base: 3 min, +30s per MB, capped at 10 min.
function getTimeoutMs(files: File[]): number {
  const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
  const totalMB = totalBytes / (1024 * 1024);
  const timeoutMs = 180_000 + totalMB * 30_000;
  return Math.min(timeoutMs, 600_000);
}

/**
 * Calls the extract edge function with multipart/form-data.
 * Uses direct fetch instead of supabase.functions.invoke to control timeout.
 */
export async function extractDocuments(files: File[]): Promise<ExtractResult> {
  const formData = new FormData();
  files.forEach((file) => formData.append("files", file));

  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
  const supabaseKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  const url = `${supabaseUrl}/functions/v1/extract`;

  const controller = new AbortController();
  const timeoutMs = getTimeoutMs(files);
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
      },
      body: formData,
      signal: controller.signal,
    });
  } catch (fetchError) {
    clearTimeout(timeoutId);
    if (fetchError instanceof DOMException && fetchError.name === "AbortError") {
      throw {
        code: "timeout",
        message: "Die Analyse dauert länger als erwartet oder der Proxy hat die Verbindung abgebrochen. Bitte erneut versuchen; die Backend-Analyse kann bei gescannten PDFs länger dauern.",
        requestId: null,
      } as ExtractError;
    }
    // Provide a clear message instead of generic "Failed to fetch"
    const rawMessage = fetchError instanceof Error ? fetchError.message : String(fetchError);
    console.error("[extractDocuments] Network error:", rawMessage);
    throw {
      code: "network_error",
      message: "Die Verbindung zum Backend ist fehlgeschlagen. Bitte erneut versuchen; die Backend-Analyse kann bei gescannten PDFs länger dauern.",
      requestId: null,
    } as ExtractError;
  }
  clearTimeout(timeoutId);

  const requestId = response.headers.get("X-Request-ID") || null;

  if (!response.ok) {
    let structured: ApiErrorResponse | null = null;
    try {
      const body = await response.json();
      if (body?.error?.code) {
        structured = body as ApiErrorResponse;
      }
    } catch {
      // ignore parse errors
    }

    if (structured) {
      throw {
        code: structured.error.code,
        message: structured.error.message,
        requestId: structured.error.request_id || requestId,
      } as ExtractError;
    }

    // Provide user-friendly messages for common proxy/timeout HTTP errors
    const isProxyTimeout = response.status === 502 || response.status === 503 || response.status === 504;
    const userMessage = isProxyTimeout
      ? "Die Analyse dauert länger als erwartet oder der Proxy hat die Verbindung abgebrochen. Bitte erneut versuchen; die Backend-Analyse kann bei gescannten PDFs länger dauern."
      : response.status === 401
        ? "Unauthorized – bitte API-Key prüfen."
        : `Request fehlgeschlagen (Status ${response.status})`;
    console.error(`[extractDocuments] HTTP error ${response.status}`);
    throw {
      code: isProxyTimeout ? "proxy_timeout" : response.status === 401 ? "unauthorized" : `http_${response.status}`,
      message: userMessage,
      requestId,
    } as ExtractError;
  }

  let data: any;
  try {
    data = await response.json();
  } catch {
    throw {
      code: "invalid_response",
      message: "Failed to parse response JSON",
      requestId,
    } as ExtractError;
  }

  if (!data || !Array.isArray(data.entities) || !Array.isArray(data.relationships)) {
    throw {
      code: "invalid_response",
      message: "Invalid response structure from backend",
      requestId,
    } as ExtractError;
  }

  return {
    data: data as ExtractResponse,
    requestId,
  };
}

export function isExtractError(err: unknown): err is ExtractError {
  return typeof err === "object" && err !== null && "code" in err && "message" in err;
}
