import { supabase } from "@/integrations/supabase/client";
import { normalizeRegistryEdgeResponse } from "./firmenakte";
import { buildRegistryEdgeRequestPayload } from "./firmenakteRequestIdentity";
import { readBoundedStream } from "../../supabase/functions/_shared/bounded_fetch";
import type {
  RegistryCheckInput,
  RegistryCheckResponse,
  RegistryEdgeError,
  RegistryEdgeErrorCode,
} from "./firmenakteTypes";

export function isRegistryEdgeError(err: unknown): err is RegistryEdgeError {
  if (typeof err !== "object" || err === null) return false;
  const candidate = err as Record<string, unknown>;
  return isRegistryEdgeErrorCode(candidate.code) &&
    typeof candidate.status === "number" && Number.isFinite(candidate.status);
}

function fail(code: RegistryEdgeErrorCode, status: number): RegistryEdgeError {
  return { code, status };
}

const REQUEST_TIMEOUT_MS = 60_000;
const MAX_EDGE_ERROR_BODY_BYTES = 4_096;
const MAX_EDGE_SUCCESS_BODY_BYTES = 2_000_000;

const REGISTRY_EDGE_ERROR_CODES: ReadonlySet<RegistryEdgeErrorCode> = new Set([
  "unauthorized",
  "invalid_input",
  "rate_limited",
  "access_denied",
  "upstream_error",
  "timeout",
  "network_error",
  "invalid_response",
  "not_configured",
]);

const EDGE_BODY_STATUS_BY_CODE: Partial<
  Record<RegistryEdgeErrorCode, ReadonlySet<number>>
> = {
  unauthorized: new Set([401]),
  access_denied: new Set([403]),
  invalid_input: new Set([400, 422]),
  rate_limited: new Set([429]),
  timeout: new Set([504]),
  not_configured: new Set([500]),
  upstream_error: new Set([502]),
  invalid_response: new Set([502]),
};

function isRegistryEdgeErrorCode(value: unknown): value is RegistryEdgeErrorCode {
  return typeof value === "string" &&
    REGISTRY_EDGE_ERROR_CODES.has(value as RegistryEdgeErrorCode);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Read only the closed local error code emitted by our Edge function. Messages,
 * request IDs and any unexpected fields are deliberately discarded, and a
 * code is trusted only when it agrees with the endpoint's HTTP contract.
 */
async function readBoundedResponseText(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
): Promise<string | null> {
  const declaredLength = response.headers.get("Content-Length");
  if (declaredLength !== null) {
    const parsedLength = Number(declaredLength);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      void response.body?.cancel().catch(() => undefined);
      return null;
    }
  }
  if (!response.body) return "";
  const body = await readBoundedStream(response.body, maxBytes, signal);
  if (body.ok === false) return null;
  return new TextDecoder().decode(body.bytes);
}

async function readBoundedJson(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
): Promise<unknown | null> {
  const text = await readBoundedResponseText(response, maxBytes, signal);
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

async function readSafeEdgeErrorCode(
  response: Response,
  signal: AbortSignal,
): Promise<RegistryEdgeErrorCode | null> {
  const payload = await readBoundedJson(
    response,
    MAX_EDGE_ERROR_BODY_BYTES,
    signal,
  );

  if (!isRecord(payload) || !isRecord(payload.error)) return null;
  const code = payload.error.code;
  if (!isRegistryEdgeErrorCode(code) || code === "network_error") return null;
  return EDGE_BODY_STATUS_BY_CODE[code]?.has(response.status) ? code : null;
}

function errorCodeForStatus(status: number): RegistryEdgeErrorCode {
  return status === 401 ? "unauthorized"
    : status === 403 ? "access_denied"
      : status === 422 || status === 400 ? "invalid_input"
        : status === 429 ? "rate_limited"
          : status === 504 ? "timeout"
            : "upstream_error";
}

/**
 * Calls the authenticated `registry-check` edge function.
 * Results live in component state only — nothing is persisted or logged.
 */
export async function checkFirmenakte(
  input: RegistryCheckInput,
  signal?: AbortSignal,
): Promise<RegistryCheckResponse> {
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
  const supabaseKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort);
  // addEventListener does not replay an abort that happened before
  // registration. Register before the asynchronous session lookup and mirror
  // the current state immediately so an obsolete target can never reach fetch.
  if (signal?.aborted) controller.abort();

  let token: string | undefined;
  try {
    const { data: { session } } = await supabase.auth.getSession();
    token = session?.access_token;
  } catch {
    signal?.removeEventListener("abort", onAbort);
    throw fail("network_error", 0);
  }
  if (controller.signal.aborted) {
    signal?.removeEventListener("abort", onAbort);
    throw fail("network_error", 0);
  }
  if (!token) {
    signal?.removeEventListener("abort", onAbort);
    throw fail("unauthorized", 401);
  }

  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    let response: Response;
    try {
      response = await fetch(`${supabaseUrl}/functions/v1/registry-check`, {
        method: "POST",
        headers: {
          apikey: supabaseKey,
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(buildRegistryEdgeRequestPayload(input)),
        signal: controller.signal,
      });
    } catch {
      throw fail("network_error", 0);
    }

    if (!response.ok) {
      const status = response.status;
      // Inspect the sanitized Edge envelope before generic status mapping so the
      // intentional 500/not_configured state remains distinguishable. Unknown,
      // malformed or status-inconsistent bodies fail closed to the status map.
      const code = await readSafeEdgeErrorCode(response, controller.signal) ??
        errorCodeForStatus(status);
      throw fail(code, status);
    }

    const payload = await readBoundedJson(
      response,
      MAX_EDGE_SUCCESS_BODY_BYTES,
      controller.signal,
    );
    if (payload === null) throw fail("invalid_response", response.status);

    const normalized = normalizeRegistryEdgeResponse(payload, {
      requested_target_entity_id: input.requested_target_entity_id ?? null,
      requested_source_document_id: input.requested_source_document_id ?? null,
    }, input.registry_contract_version);
    if (!normalized) throw fail("invalid_response", response.status);
    return normalized;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", onAbort);
  }
}
