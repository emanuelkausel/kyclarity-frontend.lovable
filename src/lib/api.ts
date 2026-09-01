import type { ExtractResponse } from "./types";
import { supabase } from "@/integrations/supabase/client";

export interface ExtractResult {
  data: ExtractResponse;
  requestId: string | null;
}

export interface ExtractError {
  code: string;
  message: string;
  requestId: string | null;
}

/** Phase updates emitted during async processing */
export type AnalysisPhase = "uploading" | "queued" | "processing" | "completed" | "failed";

const POLL_INTERVAL_MS = 3_000;
const MAX_POLL_DURATION_MS = 660_000; // 11 minutes
const INVALID_RESPONSE_MESSAGE = "Ungültige Antwortstruktur vom Backend.";

type ExtractionPayloadValidation =
  | { valid: true; data: ExtractResponse }
  | { valid: false; reason: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function previewValue(value: unknown): string {
  if (typeof value === "string") {
    return value.slice(0, 500);
  }

  try {
    return JSON.stringify(value).slice(0, 500);
  } catch {
    return String(value).slice(0, 500);
  }
}

function validateCompletedPayload(rawPayload: unknown): ExtractionPayloadValidation {
  let parsedPayload = rawPayload;

  if (typeof parsedPayload === "string") {
    try {
      parsedPayload = JSON.parse(parsedPayload);
    } catch {
      return { valid: false, reason: "result is a string but not valid JSON" };
    }
  }

  if (!isRecord(parsedPayload)) {
    return { valid: false, reason: "completed job is missing an object result payload" };
  }

  const data = parsedPayload as ExtractResponse & Record<string, unknown>;
  const documentResultType = data.document_result_type;
  const hasCorporate = isRecord(data.corporate_result);
  const hasIdentity = isRecord(data.identity_result);
  const hasOther = isRecord(data.other_result);
  const hasLegacyGraph = Array.isArray(data.entities) && Array.isArray(data.relationships);

  let invalidReason: string | null = null;

  switch (documentResultType) {
    case "corporate":
      if (!hasCorporate) invalidReason = 'document_result_type "corporate" requires corporate_result';
      break;
    case "identity":
      if (!hasIdentity) invalidReason = 'document_result_type "identity" requires identity_result';
      break;
    case "other":
      if (!hasOther) invalidReason = 'document_result_type "other" requires other_result';
      break;
    case "mixed":
      if (!hasCorporate && !hasIdentity && !hasOther) {
        invalidReason = 'document_result_type "mixed" requires at least one sub-result';
      }
      break;
    case undefined:
      if (!hasLegacyGraph) {
        invalidReason = "missing document_result_type and legacy entities/relationships arrays";
      }
      break;
    default:
      invalidReason = `unsupported document_result_type "${String(documentResultType)}"`;
      break;
  }

  if (invalidReason) {
    return { valid: false, reason: invalidReason };
  }

  if (!Array.isArray(data.entities)) data.entities = [];
  if (!Array.isArray(data.relationships)) data.relationships = [];
  if (!data.ubo_analysis) {
    data.ubo_analysis = { ubo_list: [], chains: [], notes: [], unresolved_ambiguities: [] };
  }

  return { valid: true, data };
}

/**
 * Async job-based document extraction.
 *
 * 1. POST files to extract-start → get job_id
 * 2. Poll extract-status until completed or failed
 * 3. Return result
 */
export async function extractDocuments(
  files: File[],
  onPhaseChange?: (phase: AnalysisPhase) => void,
): Promise<ExtractResult> {
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
  const supabaseKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

  // --- Step 1: Start the job ---
  onPhaseChange?.("uploading");

  const formData = new FormData();
  files.forEach((file) => formData.append("files", file));

  let startResponse: Response;
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const userToken = session?.access_token;
    startResponse = await fetch(`${supabaseUrl}/functions/v1/extract-start`, {
      method: "POST",
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${userToken ?? supabaseKey}`,
      },
      body: formData,
    });
  } catch (fetchError) {
    const rawMessage = fetchError instanceof Error ? fetchError.message : String(fetchError);
    console.error("[extractDocuments] Upload network error:", rawMessage);
    throw {
      code: "network_error",
      message: "Die Verbindung zum Backend ist fehlgeschlagen. Bitte erneut versuchen.",
      requestId: null,
    } as ExtractError;
  }

  if (!startResponse.ok) {
    let body: any = null;
    try { body = await startResponse.json(); } catch { /* ignore */ }
    throw {
      code: body?.error?.code || `http_${startResponse.status}`,
      message: body?.error?.message || `Upload fehlgeschlagen (Status ${startResponse.status})`,
      requestId: null,
    } as ExtractError;
  }

  const { job_id } = await startResponse.json();
  if (!job_id) {
    throw { code: "invalid_response", message: "Keine Job-ID vom Server erhalten.", requestId: null } as ExtractError;
  }

  // --- Step 2: Poll for results ---
  onPhaseChange?.("queued");
  const pollStart = Date.now();

  while (true) {
    if (Date.now() - pollStart > MAX_POLL_DURATION_MS) {
      throw {
        code: "timeout",
        message: "Die Analyse hat das Zeitlimit überschritten. Bitte erneut versuchen.",
        requestId: job_id,
      } as ExtractError;
    }

    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));

    let statusResponse: Response;
    try {
      const { data: { session: pollSession } } = await supabase.auth.getSession();
      const pollToken = pollSession?.access_token;
      if (!pollToken) {
        throw {
          code: "unauthorized",
          message: "Deine Sitzung ist abgelaufen. Bitte erneut anmelden.",
          requestId: job_id,
        } as ExtractError;
      }
      statusResponse = await fetch(
        `${supabaseUrl}/functions/v1/extract-status?job_id=${job_id}`,
        { headers: { apikey: supabaseKey, Authorization: `Bearer ${pollToken}` } },
      );
    } catch {
      // Transient network error during polling — keep trying
      console.warn("[extractDocuments] Polling network error, retrying…");
      continue;
    }

    if (!statusResponse.ok) {
      // Transient server error — keep trying
      console.warn(`[extractDocuments] Poll returned ${statusResponse.status}, retrying…`);
      await statusResponse.text();
      continue;
    }

    const job = await statusResponse.json();
    const status = isRecord(job) ? job.status : undefined;

    if (status === "completed") {
      onPhaseChange?.("completed");

      if (!(isRecord(job) && "result" in job) || job.result == null) {
        console.error("[extractDocuments] Completed job missing result payload:", {
          jobKeys: isRecord(job) ? Object.keys(job) : [],
          jobPreview: previewValue(job),
        });
        throw {
          code: "invalid_response",
          message: INVALID_RESPONSE_MESSAGE,
          requestId: job_id,
        } as ExtractError;
      }

      const validation = validateCompletedPayload(job.result);
      if (!validation.valid) {
        const failureReason = "reason" in validation ? validation.reason : "unknown invalid payload";
        console.error("[extractDocuments] Invalid completed job result:", {
          reason: failureReason,
          jobKeys: Object.keys(job),
          resultPreview: previewValue(job.result),
        });
        throw {
          code: "invalid_response",
          message: INVALID_RESPONSE_MESSAGE,
          requestId: job_id,
        } as ExtractError;
      }

      return { data: validation.data, requestId: job_id };
    }

    if (status === "failed" || status === "timed_out") {
      onPhaseChange?.("failed");
      throw {
        code: isRecord(job) && typeof job.error_code === "string"
          ? job.error_code
          : status === "timed_out"
            ? "timeout"
            : "processing_error",
        message: isRecord(job) && typeof job.error_message === "string"
          ? job.error_message
          : status === "timed_out"
            ? "Die Analyse hat das Zeitlimit überschritten. Bitte erneut versuchen."
            : "Die Analyse ist fehlgeschlagen. Bitte erneut versuchen.",
        requestId: job_id,
      } as ExtractError;
    }

    if (status === "processing") {
      onPhaseChange?.("processing");
      continue;
    }

    if (status === "queued") {
      onPhaseChange?.("queued");
      continue;
    }

    console.warn("[extractDocuments] Unexpected job envelope while polling:", previewValue(job));
  }
}

export function isExtractError(err: unknown): err is ExtractError {
  return typeof err === "object" && err !== null && "code" in err && "message" in err;
}
