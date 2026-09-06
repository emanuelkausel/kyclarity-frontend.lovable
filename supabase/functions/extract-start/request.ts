import { readBoundedStream } from "../_shared/bounded_fetch.ts";
import {
  canonicalUploadContentType,
  canonicalUploadFilename,
  EXTRACT_MAX_MULTIPART_REQUEST_BYTES,
  isLocalJobId,
} from "../_shared/job_contract.ts";

export const CLIENT_REQUEST_ID_HEADER = "X-Client-Request-ID";
export const JOB_ID_HEADER = "X-Job-ID";
export const UPLOAD_INTENT_DIGEST_HEADER = "X-Upload-Intent-Digest";

const CLIENT_REQUEST_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const INTENT_DIGEST_PATTERN = /^[0-9a-f]{64}$/;
const MAX_CONTENT_TYPE_BYTES = 256;
const MAX_MULTIPART_BOUNDARY_BYTES = 70;
const MULTIPART_BOUNDARY_PATTERN = /^[0-9A-Za-z'()+_,./:=?-]+$/;

export type MultipartReadFailure =
  | "invalid_content_length"
  | "payload_too_large"
  | "length_mismatch"
  | "invalid_content_type"
  | "timeout"
  | "malformed_multipart";

export type MultipartReadResult =
  | { ok: true; formData: FormData; byteLength: number }
  | { ok: false; kind: MultipartReadFailure };

export function parseClientRequestId(value: string | null): string | null {
  return value !== null && CLIENT_REQUEST_ID_PATTERN.test(value) ? value : null;
}

export function parseUploadIntentDigest(value: string | null): string | null {
  return value !== null && INTENT_DIGEST_PATTERN.test(value) ? value : null;
}

function parseDeclaredLength(value: string | null): number | null | "invalid" {
  if (value === null) return null;
  if (!/^(0|[1-9][0-9]*)$/.test(value)) return "invalid";
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : "invalid";
}

function multipartBoundary(contentType: string | null): string | null {
  if (
    !contentType || new TextEncoder().encode(contentType).byteLength >
      MAX_CONTENT_TYPE_BYTES
  ) return null;
  const match =
    /^multipart\/form-data\s*;\s*boundary=(?:"([^"\r\n]+)"|([^;\s\r\n]+))\s*$/i
      .exec(contentType);
  const boundary = match?.[1] ?? match?.[2] ?? "";
  if (
    boundary.length === 0 ||
    new TextEncoder().encode(boundary).byteLength >
      MAX_MULTIPART_BOUNDARY_BYTES ||
    !MULTIPART_BOUNDARY_PATTERN.test(boundary)
  ) return null;
  return boundary;
}

function cancelRequestBody(request: Request): void {
  try {
    void request.body?.cancel().catch(() => undefined);
  } catch {
    // Cancellation is best effort; no bytes are retained or logged.
  }
}

/** Header-only rejection used before authentication or any body consumption. */
export function preflightBoundedMultipartRequest(
  request: Request,
  maxBytes = EXTRACT_MAX_MULTIPART_REQUEST_BYTES,
): MultipartReadFailure | null {
  const declaredLength = parseDeclaredLength(
    request.headers.get("content-length"),
  );
  if (declaredLength === "invalid") {
    cancelRequestBody(request);
    return "invalid_content_length";
  }
  if (declaredLength !== null && declaredLength > maxBytes) {
    cancelRequestBody(request);
    return "payload_too_large";
  }
  if (!multipartBoundary(request.headers.get("content-type"))) {
    cancelRequestBody(request);
    return "invalid_content_type";
  }
  return null;
}

function endsWithBytes(body: Uint8Array, suffix: Uint8Array): boolean {
  if (body.byteLength < suffix.byteLength) return false;
  const offset = body.byteLength - suffix.byteLength;
  for (let index = 0; index < suffix.byteLength; index++) {
    if (body[offset + index] !== suffix[index]) return false;
  }
  return true;
}

/**
 * A complete MIME multipart body must contain its closing delimiter. Requiring
 * it at the end (with at most the standard final CRLF) rejects truncated
 * uploads before the platform parser gets a chance to accept a partial form.
 */
export function hasClosingMultipartBoundary(
  body: Uint8Array,
  boundary: string,
): boolean {
  const encoder = new TextEncoder();
  const closing = encoder.encode(`--${boundary}--`);
  const closingWithCrlf = encoder.encode(`--${boundary}--\r\n`);
  return endsWithBytes(body, closing) || endsWithBytes(body, closingWithCrlf);
}

/**
 * Read the entire inbound upload under one hard byte/deadline boundary before
 * invoking FormData parsing. No Request.formData/text/json/arrayBuffer call is
 * made against the untrusted network stream.
 */
export async function readBoundedMultipartRequest(
  request: Request,
  signal: AbortSignal,
  maxBytes = EXTRACT_MAX_MULTIPART_REQUEST_BYTES,
  deadlineAt = Number.POSITIVE_INFINITY,
): Promise<MultipartReadResult> {
  const deadlineReached = () => signal.aborted || Date.now() >= deadlineAt;
  if (deadlineReached()) return { ok: false, kind: "timeout" };
  const preflightFailure = preflightBoundedMultipartRequest(request, maxBytes);
  if (preflightFailure) return { ok: false, kind: preflightFailure };

  const declaredLength = parseDeclaredLength(
    request.headers.get("content-length"),
  );
  const boundary = multipartBoundary(request.headers.get("content-type"))!;

  const body = await readBoundedStream(
    request.body,
    maxBytes,
    signal,
    deadlineAt,
  );
  if (!body.ok) {
    return {
      ok: false,
      kind: body.kind === "too_large" ? "payload_too_large" : "timeout",
    };
  }
  if (declaredLength !== null && declaredLength !== body.bytes.byteLength) {
    return { ok: false, kind: "length_mismatch" };
  }
  if (!hasClosingMultipartBoundary(body.bytes, boundary)) {
    return { ok: false, kind: "malformed_multipart" };
  }
  if (deadlineReached()) return { ok: false, kind: "timeout" };

  try {
    const copy = new Uint8Array(body.bytes.byteLength);
    copy.set(body.bytes);
    // Native FormData parsing and typed-array copies can starve timer
    // callbacks, so each synchronous/native CPU boundary also checks the
    // absolute clock directly.
    if (deadlineReached()) return { ok: false, kind: "timeout" };
    const formData = await new Response(copy.buffer, {
      headers: {
        "Content-Type": request.headers.get("content-type")!,
        "Content-Length": String(copy.byteLength),
      },
    }).formData();
    if (deadlineReached()) return { ok: false, kind: "timeout" };
    return { ok: true, formData, byteLength: copy.byteLength };
  } catch {
    return deadlineReached()
      ? { ok: false, kind: "timeout" }
      : { ok: false, kind: "malformed_multipart" };
  }
}

function toHex(bytes: ArrayBuffer): string {
  return Array.from(
    new Uint8Array(bytes),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
}

async function sha256Hex(bytes: BufferSource): Promise<string> {
  return toHex(await crypto.subtle.digest("SHA-256", bytes));
}

/** Canonical MIME the Edge stores and forwards to the pinned backend. */
export function uploadWireContentType(file: File): string {
  return canonicalUploadContentType(file.name, file.type);
}

/** Canonical backend-visible filename shared with the browser transport. */
export function uploadWireFilename(file: File): string {
  return canonicalUploadFilename(file.name);
}

/**
 * Deterministic upload intent. Only the final digest is persisted. Names and
 * document bytes are used transiently so a replay cannot silently change any
 * backend-visible input while reusing an idempotency key.
 */
export async function computeUploadIntentDigest(
  files: readonly File[],
  signal?: AbortSignal,
  deadlineAt = Number.POSITIVE_INFINITY,
): Promise<string | null> {
  const deadlineReached = () =>
    signal?.aborted === true || Date.now() >= deadlineAt;
  const manifest: Array<{
    index: number;
    name: string;
    size: number;
    type: string;
    sha256: string;
  }> = [];
  for (let index = 0; index < files.length; index++) {
    if (deadlineReached()) return null;
    const file = files[index];
    const bytes = await file.arrayBuffer();
    if (deadlineReached()) return null;
    const fileDigest = await sha256Hex(bytes);
    if (deadlineReached()) return null;
    manifest.push({
      index,
      name: uploadWireFilename(file),
      size: file.size,
      type: uploadWireContentType(file),
      sha256: fileDigest,
    });
  }
  if (deadlineReached()) return null;
  const canonical = JSON.stringify({ version: 1, files: manifest });
  if (deadlineReached()) return null;
  const digest = await sha256Hex(new TextEncoder().encode(canonical));
  return deadlineReached() ? null : digest;
}

export interface AdmittedStartReservation {
  admitted: true;
  jobId: string;
  created: boolean;
  intentMatches: boolean;
  uploadCompleted: boolean;
  uploadLeaseToken: string | null;
  retryAfterSeconds: null;
}

export interface RejectedStartReservation {
  admitted: false;
  jobId: null;
  created: false;
  intentMatches: true;
  uploadCompleted: false;
  uploadLeaseToken: null;
  retryAfterSeconds: 60;
}

export type StartReservation =
  | AdmittedStartReservation
  | RejectedStartReservation;

export function readStartReservation(value: unknown): StartReservation | null {
  if (!Array.isArray(value) || value.length !== 1) return null;
  const row = value[0];
  if (!row || typeof row !== "object" || Array.isArray(row)) return null;
  const record = row as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  if (
    JSON.stringify(keys) !== JSON.stringify([
        "admitted",
        "created",
        "intent_matches",
        "job_id",
        "retry_after_seconds",
        "upload_completed",
        "upload_lease_token",
      ]) ||
    typeof record.admitted !== "boolean" ||
    typeof record.created !== "boolean" ||
    typeof record.intent_matches !== "boolean" ||
    typeof record.upload_completed !== "boolean" ||
    (record.upload_lease_token !== null &&
      !isLocalJobId(record.upload_lease_token))
  ) return null;

  if (!record.admitted) {
    if (
      record.job_id !== null || record.created !== false ||
      record.intent_matches !== true || record.upload_completed !== false ||
      record.upload_lease_token !== null || record.retry_after_seconds !== 60
    ) return null;
    return {
      admitted: false,
      jobId: null,
      created: false,
      intentMatches: true,
      uploadCompleted: false,
      uploadLeaseToken: null,
      retryAfterSeconds: 60,
    };
  }

  if (
    typeof record.job_id !== "string" ||
    parseClientRequestId(record.job_id) === null ||
    record.retry_after_seconds !== null ||
    (record.upload_lease_token !== null &&
      (!record.intent_matches || record.upload_completed)) ||
    (record.created &&
      (!record.intent_matches || record.upload_completed ||
        record.upload_lease_token === null))
  ) return null;
  return {
    admitted: true,
    jobId: record.job_id,
    created: record.created,
    intentMatches: record.intent_matches,
    uploadCompleted: record.upload_completed,
    uploadLeaseToken: record.upload_lease_token,
    retryAfterSeconds: null,
  };
}
