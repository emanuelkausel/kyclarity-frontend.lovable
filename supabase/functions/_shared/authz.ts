/**
 * Pure authorization helpers shared by the extract-* edge functions.
 * Kept side-effect free so they can be unit tested deterministically.
 */

/** Extracts the bearer token from an Authorization header. Returns null when absent. */
export function parseBearerToken(authHeader: string | null): string | null {
  const token = (authHeader || "").replace(/^Bearer\s+/i, "").trim();
  return token.length > 0 ? token : null;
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
