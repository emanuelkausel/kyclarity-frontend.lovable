/**
 * Pure authorization helpers shared by the extract-* edge functions.
 * Kept side-effect free so they can be unit tested deterministically.
 */

const MAX_BEARER_TOKEN_LENGTH = 4096;
const BEARER_HEADER_PATTERN = /^Bearer +([A-Za-z0-9\-._~+/]+=*)$/i;

/**
 * Extract exactly one RFC 6750-style bearer credential.
 *
 * Do not trim or remove an optional prefix: accepting `Basic`, comma-joined
 * credentials, control characters or surrounding whitespace makes proxy
 * interpretation ambiguous. The token remains opaque to this layer and is
 * verified by Supabase Auth.
 */
export function parseBearerToken(authHeader: string | null): string | null {
  if (!authHeader || authHeader.length > MAX_BEARER_TOKEN_LENGTH + 16) {
    return null;
  }
  const match = BEARER_HEADER_PATTERN.exec(authHeader);
  if (!match) return null;
  const token = match[1];
  return token.length <= MAX_BEARER_TOKEN_LENGTH ? token : null;
}

export type JobAccessDecision = "ok" | "not_found";

/**
 * Decides whether an authenticated user may read a job.
 * Unknown jobs and jobs owned by someone else (including legacy ownerless jobs)
 * both resolve to "not_found" so existence is never leaked.
 */
export function authorizeJobAccess(
  job: { user_id?: string | null } | null | undefined,
  userId: string,
): JobAccessDecision {
  if (!job) return "not_found";
  if (!job.user_id) return "not_found";
  return job.user_id === userId ? "ok" : "not_found";
}

/**
 * A retained operational row may outlive its sensitive payload while Storage
 * deletion is being retried. Any non-null marker fails closed so malformed
 * database projections cannot accidentally expose an intentionally expired job.
 */
export function isJobPayloadScrubbed(
  job: { payload_scrubbed_at?: unknown } | null | undefined,
): boolean {
  return job?.payload_scrubbed_at != null;
}

/** Parse the closed boolean result of the service-role retention RPC. */
export function parseJobPayloadRetention(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

/**
 * Builds the extract_jobs insert payload. The owner is taken exclusively from the
 * validated session; any client-supplied fields are ignored by construction.
 */
export function buildJobInsert(userId: string, fileCount: number) {
  return { file_count: fileCount, status: "queued", user_id: userId };
}

/** Constant-time-ish comparison for the internal service secret. Fails closed. */
export function verifyInternalSecret(
  provided: string | null,
  expected: string | undefined | null,
): boolean {
  if (!expected || expected.length === 0) return false;
  if (!provided || provided.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}
