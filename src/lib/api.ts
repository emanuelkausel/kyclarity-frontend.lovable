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

/**
 * Calls the extract edge function with multipart/form-data.
 * Files are sent under the field name "files".
 */
export async function extractDocuments(files: File[]): Promise<ExtractResult> {
  const formData = new FormData();
  files.forEach((file) => formData.append("files", file));

  const { data, error } = await supabase.functions.invoke("extract", {
    body: formData,
  });

  if (error) {
    // Try to parse structured error from the response
    const errorBody = typeof error === "object" && "message" in error ? error.message : String(error);

    // Check for structured error format { error: { code, message, request_id } }
    let structured: ApiErrorResponse | null = null;
    try {
      if (typeof error === "object" && "context" in error) {
        const ctx = (error as any).context;
        if (ctx?.body) {
          const parsed = typeof ctx.body === "string" ? JSON.parse(ctx.body) : ctx.body;
          if (parsed?.error?.code) {
            structured = parsed as ApiErrorResponse;
          }
        }
      }
    } catch {
      // ignore parse errors
    }

    if (structured) {
      const err: ExtractError = {
        code: structured.error.code,
        message: structured.error.message,
        requestId: structured.error.request_id || null,
      };
      throw err;
    }

    // Fallback: generic error
    const err: ExtractError = {
      code: errorBody.includes("401") || errorBody.includes("API-Key") ? "unauthorized" : "request_failed",
      message: errorBody,
      requestId: null,
    };
    throw err;
  }

  // Validate response shape
  if (!data || !Array.isArray(data.entities) || !Array.isArray(data.relationships)) {
    throw {
      code: "invalid_response",
      message: "Invalid response structure from backend",
      requestId: null,
    } as ExtractError;
  }

  return {
    data: data as ExtractResponse,
    requestId: null, // Edge functions don't forward response headers to the client
  };
}

export function isExtractError(err: unknown): err is ExtractError {
  return typeof err === "object" && err !== null && "code" in err && "message" in err;
}
