import { parseBearerToken } from "../_shared/authz.ts";
import {
  type BoundedJsonResult,
  fetchBoundedJson,
  type FetchLike,
  readBoundedStream,
} from "../_shared/bounded_fetch.ts";
import { boundedTimeoutMs } from "../_shared/job_contract.ts";
import {
  buildVersionedUpstreamBody,
  resolveRegistryContractVersion,
  validateUpstreamResponse,
} from "./request.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

// This complete handler budget starts before method dispatch. It stays below
// the browser's 60-second request guard and leaves a 100-second margin below
// Supabase Free's 150-second wall-clock limit for transport and cold start.
export const REGISTRY_TOTAL_TIMEOUT_MS = 50_000;
export const REGISTRY_AUTH_TIMEOUT_MS = 8_000;
export const REGISTRY_REQUEST_BODY_TIMEOUT_MS = 5_000;
export const REGISTRY_UPSTREAM_TIMEOUT_MS = 40_000;
export const REGISTRY_MAX_REQUEST_BODY_BYTES = 8_192;
export const REGISTRY_MAX_AUTH_RESPONSE_BYTES = 256 * 1024;
export const REGISTRY_MAX_UPSTREAM_RESPONSE_BYTES = 2_000_000;

interface RegistryCheckLimits {
  totalTimeoutMs: number;
  authTimeoutMs: number;
  requestBodyTimeoutMs: number;
  upstreamTimeoutMs: number;
  maxRequestBodyBytes: number;
  maxAuthResponseBytes: number;
  maxUpstreamResponseBytes: number;
}

export interface RegistryCheckHandlerDependencies {
  fetcher?: FetchLike;
  getEnv?: (name: string) => string | undefined;
  requestId?: () => string;
  /** Test-only overrides remain capped by the production total budget. */
  limits?: Partial<RegistryCheckLimits>;
}

const defaultLimits: RegistryCheckLimits = {
  totalTimeoutMs: REGISTRY_TOTAL_TIMEOUT_MS,
  authTimeoutMs: REGISTRY_AUTH_TIMEOUT_MS,
  requestBodyTimeoutMs: REGISTRY_REQUEST_BODY_TIMEOUT_MS,
  upstreamTimeoutMs: REGISTRY_UPSTREAM_TIMEOUT_MS,
  maxRequestBodyBytes: REGISTRY_MAX_REQUEST_BODY_BYTES,
  maxAuthResponseBytes: REGISTRY_MAX_AUTH_RESPONSE_BYTES,
  maxUpstreamResponseBytes: REGISTRY_MAX_UPSTREAM_RESPONSE_BYTES,
};

function positiveInteger(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

function resolveLimits(
  overrides: Partial<RegistryCheckLimits> | undefined,
): RegistryCheckLimits {
  const requestedTotal = positiveInteger(
    overrides?.totalTimeoutMs ?? defaultLimits.totalTimeoutMs,
    defaultLimits.totalTimeoutMs,
  );
  const totalTimeoutMs = Math.min(REGISTRY_TOTAL_TIMEOUT_MS, requestedTotal);
  return {
    totalTimeoutMs,
    authTimeoutMs: Math.min(
      totalTimeoutMs,
      positiveInteger(
        overrides?.authTimeoutMs ?? defaultLimits.authTimeoutMs,
        defaultLimits.authTimeoutMs,
      ),
    ),
    requestBodyTimeoutMs: Math.min(
      totalTimeoutMs,
      positiveInteger(
        overrides?.requestBodyTimeoutMs ??
          defaultLimits.requestBodyTimeoutMs,
        defaultLimits.requestBodyTimeoutMs,
      ),
    ),
    upstreamTimeoutMs: Math.min(
      totalTimeoutMs,
      positiveInteger(
        overrides?.upstreamTimeoutMs ?? defaultLimits.upstreamTimeoutMs,
        defaultLimits.upstreamTimeoutMs,
      ),
    ),
    maxRequestBodyBytes: positiveInteger(
      overrides?.maxRequestBodyBytes ?? defaultLimits.maxRequestBodyBytes,
      defaultLimits.maxRequestBodyBytes,
    ),
    maxAuthResponseBytes: positiveInteger(
      overrides?.maxAuthResponseBytes ?? defaultLimits.maxAuthResponseBytes,
      defaultLimits.maxAuthResponseBytes,
    ),
    maxUpstreamResponseBytes: positiveInteger(
      overrides?.maxUpstreamResponseBytes ??
        defaultLimits.maxUpstreamResponseBytes,
      defaultLimits.maxUpstreamResponseBytes,
    ),
  };
}

function json(body: unknown, status: number, requestId: string): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
      "X-Content-Type-Options": "nosniff",
      "X-Request-ID": requestId,
    },
  });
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

function errorResponse(
  code: string,
  status: number,
  requestId: string,
): Response {
  return json(
    { error: { code, message: safeMessage(code), request_id: requestId } },
    status,
    requestId,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasAuthenticatedUser(value: unknown): boolean {
  return isRecord(value) && typeof value.id === "string" &&
    value.id.length > 0 && value.id.length <= 128;
}

function deadlineExpired(
  deadlineAt: number,
  signal: AbortSignal,
): boolean {
  return signal.aborted || Date.now() >= deadlineAt;
}

function declaredBodyIsTooLargeOrInvalid(
  value: string | null,
  maximum: number,
): boolean {
  if (value === null) return false;
  if (!/^\d+$/.test(value)) return true;
  const parsed = Number(value);
  return !Number.isSafeInteger(parsed) || parsed > maximum;
}

interface Phase {
  signal: AbortSignal;
  deadlineAt: number;
  finish: () => void;
}

/** Start one operation inside the existing absolute handler deadline. */
function beginPhase(
  parentSignal: AbortSignal,
  deadlineAt: number,
  maximumMs: number,
): Phase {
  const phaseStartedAt = Date.now();
  const controller = new AbortController();
  const abortFromParent = () => controller.abort();
  parentSignal.addEventListener("abort", abortFromParent, { once: true });
  const timeoutMs = boundedTimeoutMs(deadlineAt, maximumMs, phaseStartedAt);
  const phaseDeadlineAt = Math.min(
    deadlineAt,
    phaseStartedAt + timeoutMs,
  );
  const timeout = timeoutMs > 0
    ? setTimeout(() => controller.abort(), timeoutMs)
    : undefined;
  if (parentSignal.aborted || timeoutMs === 0) controller.abort();
  let finished = false;
  return {
    signal: controller.signal,
    deadlineAt: phaseDeadlineAt,
    finish: () => {
      if (finished) return;
      finished = true;
      if (timeout !== undefined) clearTimeout(timeout);
      parentSignal.removeEventListener("abort", abortFromParent);
    },
  };
}

async function fetchJsonPhase(
  input: RequestInfo | URL,
  init: RequestInit,
  options: {
    parentSignal: AbortSignal;
    deadlineAt: number;
    timeoutMs: number;
    maxResponseBytes: number;
    fetcher: FetchLike;
  },
): Promise<BoundedJsonResult> {
  const phase = beginPhase(
    options.parentSignal,
    options.deadlineAt,
    options.timeoutMs,
  );
  try {
    // The enclosing phase is intentionally cleared only after the bounded
    // body has been consumed and JSON.parse has returned.
    return await fetchBoundedJson(input, init, {
      deadlineAt: phase.deadlineAt,
      timeoutMs: options.timeoutMs,
      maxResponseBytes: options.maxResponseBytes,
      signal: phase.signal,
      fetcher: options.fetcher,
    });
  } finally {
    phase.finish();
  }
}

function mapUpstreamFailure(
  result: Exclude<BoundedJsonResult, { ok: true }>,
  requestId: string,
): Response {
  if (result.kind === "timeout") {
    return errorResponse("timeout", 504, requestId);
  }
  if (result.kind === "http") {
    if (result.status === 401) {
      return errorResponse("unauthorized", 401, requestId);
    }
    if (result.status === 403) {
      return errorResponse("access_denied", 403, requestId);
    }
    if (result.status === 422) {
      return errorResponse("invalid_input", 422, requestId);
    }
    if (result.status === 429) {
      return errorResponse("rate_limited", 429, requestId);
    }
    console.error(
      "registry-check upstream returned an error status",
      requestId,
    );
    return errorResponse("upstream_error", 502, requestId);
  }
  if (result.kind === "transport") {
    console.error("registry-check upstream connection failed");
    return errorResponse("upstream_error", 502, requestId);
  }
  return errorResponse("invalid_response", 502, requestId);
}

export function createRegistryCheckHandler(
  dependencies: RegistryCheckHandlerDependencies = {},
): (request: Request) => Promise<Response> {
  const fetcher = dependencies.fetcher ?? fetch;
  const getEnv = dependencies.getEnv ?? ((name) => Deno.env.get(name));
  const makeRequestId = dependencies.requestId ?? (() => crypto.randomUUID());
  const limits = resolveLimits(dependencies.limits);

  return async (req: Request): Promise<Response> => {
    // The absolute deadline is the first executable handler statement. Every
    // network/body phase below consumes this same budget.
    const deadlineAt = Date.now() + limits.totalTimeoutMs;
    const totalController = new AbortController();
    const abortFromRequest = () => totalController.abort();
    req.signal.addEventListener("abort", abortFromRequest, { once: true });
    const totalTimeout = setTimeout(
      () => totalController.abort(),
      limits.totalTimeoutMs,
    );
    if (req.signal.aborted) totalController.abort();
    const requestId = makeRequestId();

    try {
      if (req.method === "OPTIONS") {
        return new Response(null, { headers: corsHeaders });
      }
      if (req.method !== "POST") {
        return errorResponse("method_not_allowed", 405, requestId);
      }

      const token = parseBearerToken(req.headers.get("Authorization"));
      if (!token) return errorResponse("unauthorized", 401, requestId);

      const supabaseUrl = getEnv("SUPABASE_URL")?.trim();
      const serviceRoleKey = getEnv("SUPABASE_SERVICE_ROLE_KEY")?.trim();
      if (!supabaseUrl || !serviceRoleKey) {
        console.error(
          "registry-check authentication is not configured",
          requestId,
        );
        return errorResponse("upstream_error", 502, requestId);
      }

      // Direct Auth HTTP keeps the credential check, response consumption and
      // JSON parsing on a single real AbortSignal and hard byte ceiling.
      const auth = await fetchJsonPhase(
        `${supabaseUrl.replace(/\/+$/, "")}/auth/v1/user`,
        {
          method: "GET",
          headers: {
            apikey: serviceRoleKey,
            Authorization: `Bearer ${token}`,
          },
        },
        {
          parentSignal: totalController.signal,
          deadlineAt,
          timeoutMs: limits.authTimeoutMs,
          maxResponseBytes: limits.maxAuthResponseBytes,
          fetcher,
        },
      );
      if (auth.ok === false) {
        if (auth.kind === "timeout") {
          return errorResponse("timeout", 504, requestId);
        }
        if (
          auth.kind === "http" &&
          (auth.status === 401 || auth.status === 403)
        ) {
          return errorResponse("unauthorized", 401, requestId);
        }
        console.error("registry-check authentication failed");
        return errorResponse("upstream_error", 502, requestId);
      }
      if (!hasAuthenticatedUser(auth.value)) {
        return errorResponse("unauthorized", 401, requestId);
      }

      // Configuration stays behind authentication, preserving the existing
      // no-configuration-information-leak boundary.
      const apiKey = getEnv("KYCLARITY_API_KEY")?.trim();
      const backendUrl =
        (getEnv("KYCLARITY_BACKEND_URL") ?? getEnv("BACKEND_URL"))?.trim();
      const contractVersion = resolveRegistryContractVersion(
        getEnv("KYCLARITY_REGISTRY_CONTRACT_VERSION"),
      );
      if (!apiKey || !backendUrl || !contractVersion) {
        return errorResponse("not_configured", 500, requestId);
      }

      if (
        declaredBodyIsTooLargeOrInvalid(
          req.headers.get("content-length"),
          limits.maxRequestBodyBytes,
        )
      ) {
        void req.body?.cancel().catch(() => undefined);
        return errorResponse("invalid_input", 400, requestId);
      }

      const bodyPhase = beginPhase(
        totalController.signal,
        deadlineAt,
        limits.requestBodyTimeoutMs,
      );
      let parsed: unknown;
      try {
        const requestBody = await readBoundedStream(
          req.body,
          limits.maxRequestBodyBytes,
          bodyPhase.signal,
          bodyPhase.deadlineAt,
        );
        if (requestBody.ok === false) {
          return requestBody.kind === "too_large"
            ? errorResponse("invalid_input", 400, requestId)
            : errorResponse("timeout", 504, requestId);
        }
        const rawBody = new TextDecoder("utf-8", { fatal: true }).decode(
          requestBody.bytes,
        );
        if (deadlineExpired(bodyPhase.deadlineAt, bodyPhase.signal)) {
          return errorResponse("timeout", 504, requestId);
        }
        parsed = JSON.parse(rawBody || "{}");
        if (deadlineExpired(bodyPhase.deadlineAt, bodyPhase.signal)) {
          return errorResponse("timeout", 504, requestId);
        }
      } catch {
        return deadlineExpired(bodyPhase.deadlineAt, bodyPhase.signal)
          ? errorResponse("timeout", 504, requestId)
          : errorResponse("invalid_input", 400, requestId);
      } finally {
        // The body phase includes stream consumption, UTF-8 decoding and JSON
        // parsing; its timer is never cleared after headers/bytes alone.
        bodyPhase.finish();
      }
      if (deadlineExpired(deadlineAt, totalController.signal)) {
        return errorResponse("timeout", 504, requestId);
      }
      if (!isRecord(parsed)) {
        return errorResponse("invalid_input", 400, requestId);
      }

      const built = buildVersionedUpstreamBody(parsed, contractVersion);
      if (!built.ok) {
        return built.code === "not_configured"
          ? errorResponse("not_configured", 500, requestId)
          : errorResponse("invalid_input", 400, requestId);
      }

      const base = backendUrl.replace(/\/+$/, "");
      const targetUrl = base.endsWith("/registry/at/check")
        ? base
        : `${base}/registry/at/check`;
      const upstreamPhase = beginPhase(
        totalController.signal,
        deadlineAt,
        limits.upstreamTimeoutMs,
      );
      try {
        const upstream = await fetchBoundedJson(
          targetUrl,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-API-Key": apiKey,
            },
            body: JSON.stringify(built.body),
          },
          {
            deadlineAt: upstreamPhase.deadlineAt,
            timeoutMs: limits.upstreamTimeoutMs,
            maxResponseBytes: limits.maxUpstreamResponseBytes,
            signal: upstreamPhase.signal,
            fetcher,
          },
        );
        if (upstream.ok === false) {
          return mapUpstreamFailure(upstream, requestId);
        }
        if (
          deadlineExpired(upstreamPhase.deadlineAt, upstreamPhase.signal) ||
          deadlineExpired(deadlineAt, totalController.signal)
        ) {
          return errorResponse("timeout", 504, requestId);
        }

        // Keep the upstream phase timer armed through both JSON.parse inside
        // fetchBoundedJson and the closed contract/schema validation here.
        const safe = validateUpstreamResponse(
          upstream.value,
          contractVersion,
          built.scope,
        );
        if (!safe) return errorResponse("invalid_response", 502, requestId);
        if (
          deadlineExpired(upstreamPhase.deadlineAt, upstreamPhase.signal) ||
          deadlineExpired(deadlineAt, totalController.signal)
        ) {
          return errorResponse("timeout", 504, requestId);
        }
        const response = json(safe, 200, requestId);
        return deadlineExpired(
            upstreamPhase.deadlineAt,
            upstreamPhase.signal,
          ) ||
            deadlineExpired(deadlineAt, totalController.signal)
          ? errorResponse("timeout", 504, requestId)
          : response;
      } finally {
        upstreamPhase.finish();
      }
    } catch {
      console.error("registry-check unexpected failure");
      return deadlineExpired(deadlineAt, totalController.signal)
        ? errorResponse("timeout", 504, requestId)
        : errorResponse("upstream_error", 502, requestId);
    } finally {
      clearTimeout(totalTimeout);
      req.signal.removeEventListener("abort", abortFromRequest);
    }
  };
}

export const handleRegistryCheck = createRegistryCheckHandler();
