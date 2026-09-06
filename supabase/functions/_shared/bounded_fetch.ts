/**
 * Outbound fetch helpers with a real AbortSignal, an enclosing absolute
 * deadline and a streamed response-size limit. Error objects intentionally do
 * not retain URLs, response bodies or thrown exception text.
 */

import { boundedTimeoutMs } from "./job_contract.ts";

export type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export type BoundedFetchFailureKind =
  | "timeout"
  | "transport"
  | "http"
  | "too_large"
  | "invalid_json";

export type BoundedBytesResult =
  | {
    ok: true;
    status: number;
    statusText: string;
    headers: Headers;
    bytes: Uint8Array;
    contentType: string;
  }
  | {
    ok: false;
    kind: Exclude<BoundedFetchFailureKind, "invalid_json">;
    status?: number;
  };

export type BoundedJsonResult =
  | { ok: true; status: number; value: unknown }
  | { ok: false; kind: BoundedFetchFailureKind; status?: number };

export interface BoundedFetchOptions {
  deadlineAt: number;
  timeoutMs: number;
  maxResponseBytes: number;
  signal?: AbortSignal;
  fetcher?: FetchLike;
  /** Parse a bounded public error body while retaining its HTTP status. */
  readHttpErrorBody?: boolean;
}

export type BoundedStreamResult =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; kind: "timeout" | "too_large" };

function deadlineReached(
  deadlineAt: number,
  signal?: AbortSignal,
): boolean {
  return signal?.aborted === true || Date.now() >= deadlineAt;
}

/** Abort-aware retry backoff that cannot be scheduled across its deadline. */
export async function delayWithinDeadline(
  milliseconds: number,
  deadlineAt: number,
  signal: AbortSignal,
): Promise<boolean> {
  const timeoutMs = boundedTimeoutMs(deadlineAt, milliseconds);
  if (timeoutMs !== milliseconds || signal.aborted) return false;
  return await new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (completed: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      resolve(completed);
    };
    const onAbort = () => finish(false);
    const timer = setTimeout(() => finish(true), timeoutMs);
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
}

function discardBody(response: Response): void {
  try {
    void response.body?.cancel().catch(() => undefined);
  } catch {
    // Bodies are deliberately never parsed or logged on HTTP failures.
  }
}

/**
 * Consume an existing stream with a byte ceiling and an abort race. This is
 * used for inbound request bodies, whose producer is not controlled by fetch.
 */
export async function readBoundedStream(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
  signal: AbortSignal,
  deadlineAt = Number.POSITIVE_INFINITY,
): Promise<BoundedStreamResult> {
  const limit = Math.max(0, Math.floor(maxBytes));
  if (limit === 0 || deadlineReached(deadlineAt, signal)) {
    return { ok: false, kind: "timeout" };
  }
  if (!body) return { ok: true, bytes: new Uint8Array() };

  const reader = body.getReader();
  // One fixed ceiling-sized buffer avoids attacker-controlled per-chunk array
  // overhead (millions of one-byte chunks are still bounded by this allocation).
  let combined: Uint8Array | null = null;
  let totalBytes = 0;
  try {
    while (true) {
      let abortListener: (() => void) | undefined;
      const aborted = new Promise<{ aborted: true }>((resolve) => {
        abortListener = () => resolve({ aborted: true });
        signal.addEventListener("abort", abortListener, { once: true });
        if (signal.aborted) abortListener();
      });
      const next = await Promise.race([
        reader.read().then((value) => ({ aborted: false as const, value })),
        aborted,
      ]);
      if (abortListener) signal.removeEventListener("abort", abortListener);
      if (!("value" in next) || deadlineReached(deadlineAt, signal)) {
        void reader.cancel().catch(() => undefined);
        return { ok: false, kind: "timeout" };
      }
      if (next.value.done) break;
      const value = next.value.value;
      // Empty chunks must not grow the chunk list. The explicit deadline check
      // above also bounds a producer that emits arbitrarily many of them while
      // starving timer callbacks.
      if (!value || value.byteLength === 0) continue;
      const nextTotal = totalBytes + value.byteLength;
      if (nextTotal > limit) {
        void reader.cancel().catch(() => undefined);
        return { ok: false, kind: "too_large" };
      }
      combined ??= new Uint8Array(limit);
      combined.set(value, totalBytes);
      totalBytes = nextTotal;
      // Timers cannot pre-empt a synchronous typed-array copy. An explicit
      // clock check prevents buffered input from being reported as successful
      // after the enclosing deadline.
      if (deadlineReached(deadlineAt, signal)) {
        void reader.cancel().catch(() => undefined);
        return { ok: false, kind: "timeout" };
      }
    }
    const exact = combined?.slice(0, totalBytes) ?? new Uint8Array();
    if (deadlineReached(deadlineAt, signal)) {
      void reader.cancel().catch(() => undefined);
      return { ok: false, kind: "timeout" };
    }
    return { ok: true, bytes: exact };
  } catch {
    // A producer-side stream failure is still an incomplete body. Ask the
    // source to stop as well; cancellation is deliberately fire-and-forget so
    // an uncooperative producer cannot extend the enclosing deadline.
    void reader.cancel().catch(() => undefined);
    return { ok: false, kind: "timeout" };
  }
}

/** Fetch and consume a response within both an operation and total budget. */
export async function fetchBoundedBytes(
  input: RequestInfo | URL,
  init: RequestInit,
  options: BoundedFetchOptions,
): Promise<BoundedBytesResult> {
  const startedAt = Date.now();
  const timeoutMs = boundedTimeoutMs(
    options.deadlineAt,
    options.timeoutMs,
    startedAt,
  );
  const operationDeadlineAt = Math.min(
    options.deadlineAt,
    startedAt + timeoutMs,
  );
  const maxResponseBytes = Math.max(
    0,
    Math.floor(options.maxResponseBytes),
  );
  if (timeoutMs === 0 || maxResponseBytes === 0 || options.signal?.aborted) {
    return { ok: false, kind: "timeout" };
  }

  const controller = new AbortController();
  const abortFromParent = () => controller.abort();
  options.signal?.addEventListener("abort", abortFromParent, { once: true });
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await (options.fetcher ?? fetch)(input, {
      ...init,
      signal: controller.signal,
    });
    if (deadlineReached(operationDeadlineAt, controller.signal)) {
      controller.abort();
      discardBody(response);
      return { ok: false, kind: "timeout", status: response.status };
    }
    if (!response.ok && !options.readHttpErrorBody) {
      discardBody(response);
      return { ok: false, kind: "http", status: response.status };
    }

    const contentLength = response.headers.get("content-length");
    if (contentLength !== null) {
      const declaredLength = Number(contentLength);
      if (
        Number.isFinite(declaredLength) && declaredLength > maxResponseBytes
      ) {
        controller.abort();
        discardBody(response);
        return { ok: false, kind: "too_large", status: response.status };
      }
    }

    const body = await readBoundedStream(
      response.body,
      maxResponseBytes,
      controller.signal,
      operationDeadlineAt,
    );
    if (body.ok === false) {
      if (body.kind === "too_large") controller.abort();
      return { ok: false, kind: body.kind, status: response.status };
    }

    if (deadlineReached(operationDeadlineAt, controller.signal)) {
      controller.abort();
      return { ok: false, kind: "timeout", status: response.status };
    }

    const boundedResponse = {
      ok: true,
      status: response.status,
      statusText: response.statusText,
      headers: new Headers(response.headers),
      bytes: body.bytes,
      contentType: response.headers.get("content-type") ?? "",
    } as const;
    return deadlineReached(operationDeadlineAt, controller.signal)
      ? { ok: false, kind: "timeout", status: response.status }
      : boundedResponse;
  } catch {
    return {
      ok: false,
      kind: deadlineReached(operationDeadlineAt, controller.signal)
        ? "timeout"
        : "transport",
    };
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener("abort", abortFromParent);
  }
}

/**
 * Browser-compatible fetch adapter for SDK clients. It preserves the Response
 * surface while enforcing the same operation deadline and response byte cap.
 */
export function createBoundedResponseFetch(options: {
  deadlineAt: number;
  timeoutMs: number;
  maxResponseBytes: number;
  signal?: AbortSignal;
  fetcher?: FetchLike;
}): FetchLike {
  const underlyingFetch = options.fetcher ?? fetch;
  return async (input, init = {}) => {
    const startedAt = Date.now();
    const timeoutMs = boundedTimeoutMs(
      options.deadlineAt,
      options.timeoutMs,
      startedAt,
    );
    if (timeoutMs === 0) throw new Error("bounded_fetch_timeout");
    const operationDeadlineAt = Math.min(
      options.deadlineAt,
      startedAt + timeoutMs,
    );
    const initSignal = init.signal ?? undefined;
    const signal = options.signal && initSignal
      ? AbortSignal.any([options.signal, initSignal])
      : options.signal ?? initSignal;
    const result = await fetchBoundedBytes(input, init, {
      deadlineAt: operationDeadlineAt,
      timeoutMs,
      maxResponseBytes: options.maxResponseBytes,
      signal,
      fetcher: underlyingFetch,
      readHttpErrorBody: true,
    });
    if (result.ok === false) throw new Error(`bounded_fetch_${result.kind}`);
    if (deadlineReached(operationDeadlineAt, signal)) {
      throw new Error("bounded_fetch_timeout");
    }
    const responseHasNoBody = result.status === 101 || result.status === 204 ||
      result.status === 205 || result.status === 304;
    const responseBytes = new Uint8Array(result.bytes.byteLength);
    responseBytes.set(result.bytes);
    if (deadlineReached(operationDeadlineAt, signal)) {
      throw new Error("bounded_fetch_timeout");
    }
    const response = new Response(
      responseHasNoBody ? null : responseBytes.buffer,
      {
        status: result.status,
        statusText: result.statusText,
        headers: result.headers,
      },
    );
    if (deadlineReached(operationDeadlineAt, signal)) {
      void response.body?.cancel().catch(() => undefined);
      throw new Error("bounded_fetch_timeout");
    }
    return response;
  };
}

export async function fetchBoundedJson(
  input: RequestInfo | URL,
  init: RequestInit,
  options: BoundedFetchOptions,
): Promise<BoundedJsonResult> {
  const startedAt = Date.now();
  const timeoutMs = boundedTimeoutMs(
    options.deadlineAt,
    options.timeoutMs,
    startedAt,
  );
  if (timeoutMs === 0 || options.signal?.aborted) {
    return { ok: false, kind: "timeout" };
  }
  const operationDeadlineAt = Math.min(
    options.deadlineAt,
    startedAt + timeoutMs,
  );
  const result = await fetchBoundedBytes(input, init, {
    ...options,
    deadlineAt: operationDeadlineAt,
    timeoutMs,
  });
  if (result.ok === false) return result;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(result.bytes);
    if (deadlineReached(operationDeadlineAt, options.signal)) {
      return { ok: false, kind: "timeout", status: result.status };
    }
    const value: unknown = JSON.parse(text);
    return deadlineReached(operationDeadlineAt, options.signal)
      ? { ok: false, kind: "timeout", status: result.status }
      : { ok: true, status: result.status, value };
  } catch {
    return deadlineReached(operationDeadlineAt, options.signal)
      ? { ok: false, kind: "timeout", status: result.status }
      : { ok: false, kind: "invalid_json", status: result.status };
  }
}
