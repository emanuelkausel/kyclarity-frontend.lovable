import { supabase } from "@/integrations/supabase/client";
import { normalizeRegistryResponse } from "./firmenakte";
import type {
  RegistryCheckInput,
  RegistryCheckResponse,
  RegistryEdgeError,
  RegistryEdgeErrorCode,
} from "./firmenakteTypes";

export function isRegistryEdgeError(err: unknown): err is RegistryEdgeError {
  return typeof err === "object" && err !== null && "code" in err && "status" in err;
}

function fail(code: RegistryEdgeErrorCode, status: number): RegistryEdgeError {
  return { code, status };
}

const REQUEST_TIMEOUT_MS = 60_000;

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

  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token;
  if (!token) throw fail("unauthorized", 401);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort);

  let response: Response;
  try {
    response = await fetch(`${supabaseUrl}/functions/v1/registry-check`, {
      method: "POST",
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        company_name: input.company_name ?? null,
        extracted_registration_number: input.extracted_registration_number ?? null,
        lookup_registration_number: input.lookup_registration_number ?? null,
        legal_form: input.legal_form ?? null,
        address: input.address ?? null,
        seat: input.seat ?? null,
        status: input.status ?? null,
      }),

      signal: controller.signal,
    });
  } catch {
    throw fail("network_error", 0);
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", onAbort);
  }

  if (!response.ok) {
    const status = response.status;
    const code: RegistryEdgeErrorCode =
      status === 401 ? "unauthorized"
        : status === 403 ? "access_denied"
          : status === 422 || status === 400 ? "invalid_input"
            : status === 429 ? "rate_limited"
              : status === 504 ? "timeout"
                : "upstream_error";
    throw fail(code, status);
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw fail("invalid_response", response.status);
  }

  const normalized = normalizeRegistryResponse(payload);
  if (!normalized) throw fail("invalid_response", response.status);
  return normalized;
}
