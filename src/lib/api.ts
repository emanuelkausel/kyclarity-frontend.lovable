import { supabase } from "@/integrations/supabase/client";
import { adaptExtraction } from "./extractionAdapter";
import type { CanonicalExtraction } from "./extractionAdapter";

export interface ExtractResult {
  model: CanonicalExtraction;
  requestId: string | null;
}

export interface ExtractError {
  code: string;
  message: string;
  requestId: string | null;
}

/** Phase updates emitted during async processing */
export type AnalysisPhase = "uploading" | "queued" | "processing" | "completed" | "failed";

/** Job status values of the closed backend contract. */
export type JobStatus =
  | "queued"
  | "processing"
  | "completed"
  | "failed"
  | "timed_out"
  | "interrupted";

export const TERMINAL_JOB_STATUSES: JobStatus[] = [
  "completed",
  "failed",
  "timed_out",
  "interrupted",
];

export const TRANSIENT_JOB_STATUSES: JobStatus[] = ["queued", "processing"];

export function isTerminalStatus(status: unknown): status is JobStatus {
  return typeof status === "string" && (TERMINAL_JOB_STATUSES as string[]).includes(status);
}

export function isTransientStatus(status: unknown): status is JobStatus {
  return typeof status === "string" && (TRANSIENT_JOB_STATUSES as string[]).includes(status);
}

/** Only these HTTP failures may be retried while polling. */
export function isRetryablePollStatus(httpStatus: number): boolean {
  if (httpStatus === 401 || httpStatus === 403 || httpStatus === 404) return false;
  if (httpStatus === 408 || httpStatus === 429) return true;
  return httpStatus >= 500;
}

const POLL_INTERVAL_MS = 3_000;
const MAX_POLL_DURATION_MS = 660_000; // 11 minutes
const INVALID_RESPONSE_MESSAGE = "Ungültige Antwortstruktur vom Backend.";
const INCOMPATIBLE_RESULT_MESSAGE =
  "Das Ergebnis entspricht nicht dem unterstützten Backend-Vertrag und kann nicht angezeigt werden.";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Public error surface of a job envelope: only `code` and `message`. */
export function readJobError(job: unknown): { code: string; message: string } | null {
  if (!isRecord(job)) return null;
  const candidates = [job.error, job.last_error];
  for (const candidate of candidates) {
    if (isRecord(candidate)) {
      const code = typeof candidate.code === "string" ? candidate.code : null;
      const message = typeof candidate.message === "string" ? candidate.message : null;
      if (code || message) {
        return { code: code ?? "processing_error", message: message ?? "" };
      }
    }
  }
  const code = typeof job.error_code === "string" ? job.error_code : null;
  const message = typeof job.error_message === "string" ? job.error_message : null;
  if (code || message) {
    return { code: code ?? "processing_error", message: message ?? "" };
  }
  return null;
}

export function defaultStatusMessage(status: JobStatus): string {
  switch (status) {
    case "timed_out":
      return "Die Analyse hat das Zeitlimit überschritten. Bitte erneut versuchen.";
    case "interrupted":
      return "Die Analyse wurde unterbrochen. Bitte erneut versuchen.";
    default:
      return "Die Analyse ist fehlgeschlagen. Bitte erneut versuchen.";
  }
}

/** Map a terminal non-completed job envelope to a user-facing error. */
export function buildTerminalError(
  status: JobStatus,
  job: unknown,
  requestId: string | null,
): ExtractError {
  const publicError = readJobError(job);
  const fallbackCode = status === "timed_out" ? "timeout" : status === "interrupted" ? "interrupted" : "processing_error";
  return {
    code: publicError?.code || fallbackCode,
    message: publicError?.message || defaultStatusMessage(status),
    requestId,
  };
}

/**
 * Validate + canonicalize a completed job result.
 * `incompatible_result` never appears as a success.
 */
export function readCompletedResult(
  rawResult: unknown,
  requestId: string | null,
): { ok: true; model: CanonicalExtraction } | { ok: false; error: ExtractError } {
  if (rawResult == null) {
    return {
      ok: false,
      error: { code: "invalid_response", message: INVALID_RESPONSE_MESSAGE, requestId },
    };
  }
  const adapted = adaptExtraction(rawResult);
  if (!adapted.ok) {
    return {
      ok: false,
      error: { code: "incompatible_result", message: INCOMPATIBLE_RESULT_MESSAGE, requestId },
    };
  }
  return { ok: true, model: adapted.model };
}

/**
 * Async job-based document extraction.
 *
 * 1. POST files to extract-start → get job_id
 * 2. Poll extract-status until a terminal status is reached
 * 3. Return the canonical model
 *
 * Logging never includes response bodies, results, file names, entities or evidence.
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
  } catch {
    console.error("[extractDocuments] upload network error");
    throw {
      code: "network_error",
      message: "Die Verbindung zum Backend ist fehlgeschlagen. Bitte erneut versuchen.",
      requestId: null,
    } as ExtractError;
  }

  if (!startResponse.ok) {
    let body: unknown = null;
    try { body = await startResponse.json(); } catch { /* ignore */ }
    const publicError = isRecord(body) && isRecord(body.error) ? body.error : null;
    throw {
      code: typeof publicError?.code === "string" ? publicError.code : `http_${startResponse.status}`,
      message:
        typeof publicError?.message === "string"
          ? publicError.message
          : `Upload fehlgeschlagen (Status ${startResponse.status})`,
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
        message: defaultStatusMessage("timed_out"),
        requestId: job_id,
      } as ExtractError;
    }

    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));

    const { data: { session: pollSession } } = await supabase.auth.getSession();
    const pollToken = pollSession?.access_token;
    if (!pollToken) {
      throw {
        code: "unauthorized",
        message: "Deine Sitzung ist abgelaufen. Bitte erneut anmelden.",
        requestId: job_id,
      } as ExtractError;
    }

    let statusResponse: Response;
    try {
      statusResponse = await fetch(
        `${supabaseUrl}/functions/v1/extract-status?job_id=${job_id}`,
        { headers: { apikey: supabaseKey, Authorization: `Bearer ${pollToken}` } },
      );
    } catch {
      // Transient network error during polling — keep trying
      console.warn("[extractDocuments] polling network error, retrying");
      continue;
    }

    if (!statusResponse.ok) {
      const httpStatus = statusResponse.status;
      await statusResponse.text().catch(() => "");
      if (!isRetryablePollStatus(httpStatus)) {
        throw {
          code:
            httpStatus === 401
              ? "unauthorized"
              : httpStatus === 403
                ? "forbidden"
                : httpStatus === 404
                  ? "not_found"
                  : `http_${httpStatus}`,
          message:
            httpStatus === 401
              ? "Deine Sitzung ist abgelaufen. Bitte erneut anmelden."
              : httpStatus === 403
                ? "Zugriff auf diese Analyse ist nicht erlaubt."
                : httpStatus === 404
                  ? "Die Analyse wurde nicht gefunden."
                  : `Die Statusabfrage ist fehlgeschlagen (Status ${httpStatus}).`,
          requestId: job_id,
        } as ExtractError;
      }
      console.warn(`[extractDocuments] poll http ${httpStatus}, retrying`);
      continue;
    }

    const job = await statusResponse.json();
    const status = isRecord(job) ? job.status : undefined;

    if (status === "completed") {
      const result = readCompletedResult(isRecord(job) ? job.result : null, job_id);
      if ("error" in result) {
        onPhaseChange?.("failed");
        console.error(`[extractDocuments] completed job rejected: ${result.error.code}`);
        throw result.error;
      }
      onPhaseChange?.("completed");
      return { model: result.model, requestId: job_id };
    }

    if (status === "failed" || status === "timed_out" || status === "interrupted") {
      onPhaseChange?.("failed");
      throw buildTerminalError(status, job, job_id);
    }

    if (status === "processing") {
      onPhaseChange?.("processing");
      continue;
    }

    if (status === "queued") {
      onPhaseChange?.("queued");
      continue;
    }

    console.warn("[extractDocuments] unexpected job status while polling");
  }
}

export function isExtractError(err: unknown): err is ExtractError {
  return typeof err === "object" && err !== null && "code" in err && "message" in err;
}
