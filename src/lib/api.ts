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

// Supabase functions.invoke has no configurable timeout.
// For long-running extraction, use a direct fetch with AbortController.
const EXTRACT_TIMEOUT_MS = 180_000; // 3 minutes client-side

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
  const timeoutId = setTimeout(() => controller.abort(), EXTRACT_TIMEOUT_MS);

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
        message: "Request timed out. The document may be too complex — try with fewer pages.",
        requestId: null,
      } as ExtractError;
    }
    throw {
      code: "network_error",
      message: fetchError instanceof Error ? fetchError.message : "Network request failed",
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

    throw {
      code: response.status === 401 ? "unauthorized" : `http_${response.status}`,
      message: `Request failed with status ${response.status}`,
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
