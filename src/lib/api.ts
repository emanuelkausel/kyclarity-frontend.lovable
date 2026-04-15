import type { ExtractResponse } from "./types";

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
    startResponse = await fetch(`${supabaseUrl}/functions/v1/extract-start`, {
      method: "POST",
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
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
      statusResponse = await fetch(
        `${supabaseUrl}/functions/v1/extract-status?job_id=${job_id}`,
        { headers: { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}` } },
      );
    } catch {
      // Transient network error during polling — keep trying
      console.warn("[extractDocuments] Polling network error, retrying…");
      continue;
    }

    if (!statusResponse.ok) {
      // Transient server error — keep trying
      console.warn(`[extractDocuments] Poll returned ${statusResponse.status}, retrying…`);
      await statusResponse.text(); // consume body
      continue;
    }

    const job = await statusResponse.json();

    if (job.status === "completed") {
      onPhaseChange?.("completed");

      // job.result may be a parsed object or a JSON string from the DB
      let rawResult = job.result;
      if (typeof rawResult === "string") {
        try {
          rawResult = JSON.parse(rawResult);
        } catch {
          // not valid JSON string
        }
      }

      const data = rawResult as ExtractResponse;
      if (!data || typeof data !== "object") {
        throw {
          code: "invalid_response",
          message: "Ungültige Antwortstruktur vom Backend.",
          requestId: job_id,
        } as ExtractError;
      }

      // Validate based on document_result_type
      const drt = data.document_result_type;
      const hasCorporate = !!data.corporate_result || (Array.isArray(data.entities) && data.entities.length > 0);
      const hasIdentity = !!data.identity_result;
      const hasOther = !!data.other_result;

      console.debug("[extractDocuments] Completed job result:", {
        document_result_type: drt,
        hasCorporate,
        hasIdentity,
        hasOther,
        topLevelKeys: Object.keys(data),
      });

      const isValid =
        (drt === "corporate" && hasCorporate) ||
        (drt === "identity" && hasIdentity) ||
        (drt === "other" && hasOther) ||
        (drt === "mixed" && (hasCorporate || hasIdentity || hasOther)) ||
        // Legacy fallback: no document_result_type but has entities/relationships
        (!drt && Array.isArray(data.entities) && Array.isArray(data.relationships));

      if (!isValid) {
        console.error("[extractDocuments] Validation failed. Full result:", JSON.stringify(data).slice(0, 2000));
        throw {
          code: "invalid_response",
          message: "Ungültige Antwortstruktur vom Backend.",
          requestId: job_id,
        } as ExtractError;
      }

      // Ensure arrays exist for downstream consumers
      if (!Array.isArray(data.entities)) data.entities = [];
      if (!Array.isArray(data.relationships)) data.relationships = [];
      if (!data.ubo_analysis) data.ubo_analysis = { ubo_list: [], chains: [], notes: [], unresolved_ambiguities: [] };

      return { data, requestId: job_id };
    }

    if (job.status === "failed") {
      onPhaseChange?.("failed");
      throw {
        code: job.error_code || "processing_error",
        message: job.error_message || "Die Analyse ist fehlgeschlagen. Bitte erneut versuchen.",
        requestId: job_id,
      } as ExtractError;
    }

    // Update phase for UI
    if (job.status === "processing") {
      onPhaseChange?.("processing");
    }
  }
}

export function isExtractError(err: unknown): err is ExtractError {
  return typeof err === "object" && err !== null && "code" in err && "message" in err;
}
