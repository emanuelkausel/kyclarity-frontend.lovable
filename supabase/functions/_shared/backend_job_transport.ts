/**
 * Strict transport adapter for the caller-owned backend job identity.
 *
 * The backend persists the UUID/digest binding beyond result retention.  A
 * 410 is therefore an authoritative terminal observation, while a 404 means
 * the UUID has never been reserved and may be submitted again safely.
 */

import { fetchBoundedJson, type FetchLike } from "./bounded_fetch.ts";
import {
  type BackendJobEnvelope,
  COMPLETED_RESULT_RETENTION_MS,
  EDGE_BACKEND_STATUS_TIMEOUT_MS,
  EDGE_CREATE_ATTEMPT_TIMEOUT_MS,
  EDGE_MAX_BACKEND_STATUS_BYTES,
  EDGE_MAX_CREATE_RESPONSE_BYTES,
  isLocalJobId,
  isRecord,
  JOB_PROTOCOL_VERSION,
  JOB_TOMBSTONE_RETENTION_MS,
  NON_COMPLETED_RESULT_RETENTION_MS,
  readBackendJobEnvelope,
  readTimestampMs,
  type TerminalBackendJobStatus,
} from "./job_contract.ts";

const INTENT_DIGEST_PATTERN = /^[0-9a-f]{64}$/;
const EXPIRED_ERROR_FIELDS = new Set([
  "code",
  "message",
  "request_id",
  "retryable",
]);
const EXPIRED_ENVELOPE_FIELDS = new Set([
  "job_id",
  "request_id",
  "status",
  "terminal_at",
  "result_expires_at",
  "tombstone_expires_at",
  "protocol_version",
  "error",
]);
const CONFLICT_ERROR_FIELDS = new Set(["code", "message", "request_id"]);
const CONFLICT_ENVELOPE_FIELDS = new Set(["error"]);

export const BACKEND_RESULT_EXPIRED = {
  code: "job_result_expired",
  message: "The job result is no longer available.",
} as const;

export const BACKEND_IDEMPOTENCY_CONFLICT = {
  code: "idempotency_conflict",
  message: "The job identity is already bound to a different upload intent.",
} as const;

export interface BackendTransportConfig {
  baseUrl: string;
  apiKey: string;
}

export interface BackendResultExpiredEnvelope {
  job_id: string;
  request_id: string;
  status: TerminalBackendJobStatus;
  terminal_at: string;
  result_expires_at: string;
  tombstone_expires_at: string;
  protocol_version: typeof JOB_PROTOCOL_VERSION;
  error: {
    code: typeof BACKEND_RESULT_EXPIRED.code;
    message: typeof BACKEND_RESULT_EXPIRED.message;
    request_id: string;
    retryable: false;
  };
}

export type DeterministicBackendRead =
  | { kind: "envelope"; envelope: BackendJobEnvelope }
  | { kind: "never_created" }
  | { kind: "result_expired"; tombstone: BackendResultExpiredEnvelope }
  | { kind: "transient" };

export type DeterministicBackendCreate =
  | { kind: "envelope"; envelope: BackendJobEnvelope }
  | { kind: "result_expired"; tombstone: BackendResultExpiredEnvelope }
  | { kind: "idempotency_conflict" }
  | { kind: "rate_limited"; retryAfter: string | null }
  | { kind: "rejected"; status: number }
  | { kind: "ambiguous" };

function hasOnlyKeys(
  value: Record<string, unknown>,
  keys: ReadonlySet<string>,
): boolean {
  return Object.keys(value).every((key) => keys.has(key));
}

export function isBackendResultExpiredEnvelope(
  value: unknown,
  expectedJobId: string,
): value is BackendResultExpiredEnvelope {
  if (
    !isRecord(value) || !hasOnlyKeys(value, EXPIRED_ENVELOPE_FIELDS) ||
    value.job_id !== expectedJobId || value.request_id !== expectedJobId ||
    !isRecord(value.error) ||
    !hasOnlyKeys(value.error, EXPIRED_ERROR_FIELDS)
  ) return false;
  if (
    value.protocol_version !== JOB_PROTOCOL_VERSION ||
    !(value.status === "completed" || value.status === "failed" ||
      value.status === "timed_out" || value.status === "interrupted")
  ) return false;
  if (
    value.error.code !== BACKEND_RESULT_EXPIRED.code ||
    value.error.message !== BACKEND_RESULT_EXPIRED.message ||
    value.error.request_id !== expectedJobId || value.error.retryable !== false
  ) return false;
  const terminalAt = readTimestampMs(value.terminal_at);
  const resultExpiresAt = readTimestampMs(value.result_expires_at);
  const tombstoneExpiresAt = readTimestampMs(value.tombstone_expires_at);
  if (
    terminalAt === null || resultExpiresAt === null ||
    tombstoneExpiresAt === null
  ) return false;
  const resultRetentionMs = value.status === "completed"
    ? COMPLETED_RESULT_RETENTION_MS
    : NON_COMPLETED_RESULT_RETENTION_MS;
  return resultExpiresAt === terminalAt + resultRetentionMs &&
    tombstoneExpiresAt === terminalAt + JOB_TOMBSTONE_RETENTION_MS;
}

export function isBackendIdempotencyConflictEnvelope(
  value: unknown,
  expectedRequestId?: string,
): boolean {
  if (
    !isRecord(value) || !hasOnlyKeys(value, CONFLICT_ENVELOPE_FIELDS) ||
    !isRecord(value.error) ||
    !hasOnlyKeys(value.error, CONFLICT_ERROR_FIELDS)
  ) return false;
  return value.error.code === BACKEND_IDEMPOTENCY_CONFLICT.code &&
    value.error.message === BACKEND_IDEMPOTENCY_CONFLICT.message &&
    isLocalJobId(value.error.request_id) &&
    (expectedRequestId === undefined ||
      value.error.request_id === expectedRequestId);
}

function sanitizedRetryAfter(value: string | null): string | null {
  if (value === null) return null;
  const trimmed = value.trim();
  if (!/^(?:0|[1-9][0-9]{0,3})$/.test(trimmed)) return null;
  const seconds = Number(trimmed);
  return seconds >= 1 && seconds <= 3600 ? String(seconds) : null;
}

export async function readDeterministicBackendJob(input: {
  config: BackendTransportConfig;
  jobId: string;
  deadlineAt: number;
  signal?: AbortSignal;
  fetcher?: FetchLike;
}): Promise<DeterministicBackendRead> {
  const response = await fetchBoundedJson(
    `${input.config.baseUrl}/v2/jobs/${encodeURIComponent(input.jobId)}`,
    {
      method: "GET",
      headers: {
        "X-API-Key": input.config.apiKey,
        Authorization: `Bearer ${input.config.apiKey}`,
        "X-Request-ID": input.jobId,
      },
    },
    {
      deadlineAt: input.deadlineAt,
      timeoutMs: EDGE_BACKEND_STATUS_TIMEOUT_MS,
      maxResponseBytes: EDGE_MAX_BACKEND_STATUS_BYTES,
      signal: input.signal,
      fetcher: input.fetcher,
      readHttpErrorBody: true,
    },
  );
  if (!response.ok) return { kind: "transient" };
  if (response.status === 404) return { kind: "never_created" };
  if (response.status === 410) {
    return isBackendResultExpiredEnvelope(response.value, input.jobId)
      ? { kind: "result_expired", tombstone: response.value }
      : { kind: "transient" };
  }
  if (response.status < 200 || response.status > 299) {
    return { kind: "transient" };
  }
  const parsed = readBackendJobEnvelope(
    response.value,
    input.jobId,
    input.jobId,
  );
  return parsed.ok
    ? { kind: "envelope", envelope: parsed.envelope }
    : { kind: "transient" };
}

export async function createDeterministicBackendJob(input: {
  config: BackendTransportConfig;
  jobId: string;
  intentDigest: string;
  body: FormData;
  deadlineAt: number;
  signal?: AbortSignal;
  fetcher?: FetchLike;
}): Promise<DeterministicBackendCreate> {
  if (
    !isLocalJobId(input.jobId) ||
    !INTENT_DIGEST_PATTERN.test(input.intentDigest)
  ) {
    return { kind: "rejected", status: 400 };
  }
  const response = await fetchBoundedJson(
    `${input.config.baseUrl}/v2/jobs`,
    {
      method: "POST",
      headers: {
        "X-API-Key": input.config.apiKey,
        Authorization: `Bearer ${input.config.apiKey}`,
        "X-Request-ID": input.jobId,
        "X-Job-ID": input.jobId,
        "X-Upload-Intent-Digest": input.intentDigest,
      },
      body: input.body,
    },
    {
      deadlineAt: input.deadlineAt,
      timeoutMs: EDGE_CREATE_ATTEMPT_TIMEOUT_MS,
      maxResponseBytes: EDGE_MAX_CREATE_RESPONSE_BYTES,
      signal: input.signal,
      fetcher: input.fetcher,
      readHttpErrorBody: true,
    },
  );
  if (!response.ok) return { kind: "ambiguous" };
  if (response.status === 410) {
    return isBackendResultExpiredEnvelope(response.value, input.jobId)
      ? { kind: "result_expired", tombstone: response.value }
      : { kind: "ambiguous" };
  }
  if (response.status === 409) {
    return isBackendIdempotencyConflictEnvelope(response.value, input.jobId)
      ? { kind: "idempotency_conflict" }
      : { kind: "rejected", status: 409 };
  }
  if (response.status === 429) {
    return {
      kind: "rate_limited",
      retryAfter: sanitizedRetryAfter(
        isRecord(response.value) &&
          typeof response.value.retry_after === "string"
          ? response.value.retry_after
          : null,
      ),
    };
  }
  if (response.status < 200 || response.status > 299) {
    return response.status === 408 || response.status >= 500
      ? { kind: "ambiguous" }
      : { kind: "rejected", status: response.status };
  }
  const parsed = readBackendJobEnvelope(
    response.value,
    input.jobId,
    input.jobId,
  );
  return parsed.ok
    ? { kind: "envelope", envelope: parsed.envelope }
    : { kind: "ambiguous" };
}
