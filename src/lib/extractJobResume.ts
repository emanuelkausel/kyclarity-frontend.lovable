import {
  BROWSER_POLL_TIMEOUT_MS,
  canonicalUploadContentType,
  canonicalUploadFilename,
  JOB_TOMBSTONE_RETENTION_MS,
} from "../../supabase/functions/_shared/job_contract";

/**
 * Only opaque technical identifiers and timestamps are stored. In particular,
 * this record must never grow file names, payloads, extracted entities, error
 * details, or credentials.
 */
export interface ExtractJobResumeReference {
  version: 2;
  userId: string;
  clientRequestId: string;
  intentDigest: string;
  jobId: string;
  startedAt: number;
  startAttempt: number;
  startAttemptedAt: number;
  observationDeadlineAt: number;
  state:
    | "starting"
    | "start_retry_required"
    | "repost_authorized"
    | "polling"
    | "status_unknown";
}

export interface ResumeStorage {
  readonly length: number;
  getItem(key: string): string | null;
  key(index: number): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const LEGACY_EXTRACT_RESUME_STORAGE_KEY = "kyclarity.extract-job.resume.v1";
export const EXTRACT_RESUME_STORAGE_KEY = "kyclarity.extract-job.resume.v2";
export const EXTRACT_RESUME_VERSION = 2 as const;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1_000;
export const EXTRACT_RESUME_MAX_AGE_MS = BROWSER_POLL_TIMEOUT_MS + 150_000 +
  JOB_TOMBSTONE_RETENTION_MS;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeRemove(storage: ResumeStorage, key: string): void {
  try {
    storage.removeItem(key);
  } catch {
    // Clearing is best-effort when the browser has disabled storage entirely.
  }
}

export function extractJobResumeStorageKey(
  reference: Pick<ExtractJobResumeReference, "userId" | "clientRequestId">,
): string {
  return `${EXTRACT_RESUME_STORAGE_KEY}:${reference.userId}:${reference.clientRequestId}`;
}

function storageKeys(storage: ResumeStorage): string[] | null {
  try {
    const keys: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key !== null) keys.push(key);
    }
    return keys;
  } catch {
    return null;
  }
}

export function browserResumeStorage(): ResumeStorage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function isClientRequestId(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

export function createClientRequestId(): string {
  const value = globalThis.crypto?.randomUUID?.();
  if (!isClientRequestId(value)) {
    throw new Error("secure_random_unavailable");
  }
  return value;
}

export function isExtractJobResumeReference(
  value: unknown,
  now = Date.now(),
): value is ExtractJobResumeReference {
  if (!isRecord(value)) return false;
  const allowedFields = new Set([
    "version",
    "userId",
    "clientRequestId",
    "intentDigest",
    "jobId",
    "startedAt",
    "startAttempt",
    "startAttemptedAt",
    "observationDeadlineAt",
    "state",
  ]);
  if (!Object.keys(value).every((key) => allowedFields.has(key))) return false;
  if (
    value.version !== EXTRACT_RESUME_VERSION ||
    !isClientRequestId(value.userId) ||
    !isClientRequestId(value.clientRequestId) ||
    !isClientRequestId(value.jobId) ||
    typeof value.intentDigest !== "string" ||
    !SHA256_PATTERN.test(value.intentDigest) ||
    typeof value.startedAt !== "number" ||
    !Number.isSafeInteger(value.startedAt) ||
    typeof value.startAttempt !== "number" ||
    !Number.isSafeInteger(value.startAttempt) || value.startAttempt < 1 ||
    value.startAttempt > 32 ||
    typeof value.startAttemptedAt !== "number" ||
    !Number.isSafeInteger(value.startAttemptedAt) ||
    typeof value.observationDeadlineAt !== "number" ||
    !Number.isSafeInteger(value.observationDeadlineAt) ||
    ![
      "starting",
      "start_retry_required",
      "repost_authorized",
      "polling",
      "status_unknown",
    ].includes(String(value.state))
  ) {
    return false;
  }
  if (
    value.startedAt > now + MAX_CLOCK_SKEW_MS ||
    now >= value.startedAt + EXTRACT_RESUME_MAX_AGE_MS ||
    value.startAttemptedAt < value.startedAt ||
    value.startAttemptedAt > now + MAX_CLOCK_SKEW_MS ||
    value.observationDeadlineAt <= value.startedAt ||
    value.observationDeadlineAt - value.startedAt >
      BROWSER_POLL_TIMEOUT_MS + 150_000
  ) {
    return false;
  }
  return true;
}

export function readExtractJobResumeReference(
  userId: string,
  storage: ResumeStorage | null = browserResumeStorage(),
  now = Date.now(),
): ExtractJobResumeReference | null {
  if (!storage || !isClientRequestId(userId)) return null;
  const keys = storageKeys(storage);
  if (!keys) return null;
  let selected: ExtractJobResumeReference | null = null;
  for (const key of keys) {
    if (
      key === LEGACY_EXTRACT_RESUME_STORAGE_KEY ||
      key.startsWith(`${LEGACY_EXTRACT_RESUME_STORAGE_KEY}:`) ||
      key === EXTRACT_RESUME_STORAGE_KEY
    ) {
      // The pre-v1-development singleton was never released; discard it so it
      // cannot defeat the per-attempt cross-tab isolation.
      safeRemove(storage, key);
      continue;
    }
    if (!key.startsWith(`${EXTRACT_RESUME_STORAGE_KEY}:`)) continue;
    try {
      const raw = storage.getItem(key);
      const parsed: unknown = raw === null ? null : JSON.parse(raw);
      if (
        !isExtractJobResumeReference(parsed, now) ||
        extractJobResumeStorageKey(parsed) !== key
      ) {
        safeRemove(storage, key);
        continue;
      }
      if (parsed.userId !== userId) continue;
      if (
        !selected || parsed.startedAt > selected.startedAt ||
        (parsed.startedAt === selected.startedAt &&
          parsed.clientRequestId > selected.clientRequestId)
      ) selected = parsed;
    } catch {
      safeRemove(storage, key);
    }
  }
  return selected;
}

export function writeExtractJobResumeReference(
  reference: ExtractJobResumeReference,
  storage: ResumeStorage | null = browserResumeStorage(),
  now = Date.now(),
): boolean {
  if (!storage || !isExtractJobResumeReference(reference, now)) return false;
  try {
    const key = extractJobResumeStorageKey(reference);
    storage.setItem(key, JSON.stringify(reference));
    // Verify the exact record before any upload request is allowed to leave.
    return storage.getItem(key) === JSON.stringify(reference);
  } catch {
    return false;
  }
}

export type ResumeMutationResult =
  | "updated"
  | "current"
  | "superseded"
  | "unavailable";

function sameAttempt(
  left: ExtractJobResumeReference,
  right: ExtractJobResumeReference,
): boolean {
  return left.version === right.version &&
    left.userId === right.userId &&
    left.clientRequestId === right.clientRequestId &&
    left.intentDigest === right.intentDigest && left.jobId === right.jobId;
}

function readStoredValue(
  storage: ResumeStorage,
  reference: ExtractJobResumeReference,
): { raw: string | null; reference: ExtractJobResumeReference | null } | null {
  try {
    const raw = storage.getItem(extractJobResumeStorageKey(reference));
    if (raw === null) return { raw, reference: null };
    const parsed: unknown = JSON.parse(raw);
    return {
      raw,
      reference: isExtractJobResumeReference(parsed) ? parsed : null,
    };
  } catch {
    return null;
  }
}

function setAndVerify(
  storage: ResumeStorage,
  reference: ExtractJobResumeReference,
): ResumeMutationResult {
  const serialized = JSON.stringify(reference);
  const key = extractJobResumeStorageKey(reference);
  try {
    storage.setItem(key, serialized);
    return storage.getItem(key) === serialized ? "updated" : "superseded";
  } catch {
    return "unavailable";
  }
}

/** Create a new active attempt without overwriting one for the same user. */
export function createExtractJobResumeReferenceIfAvailable(
  reference: ExtractJobResumeReference,
  storage: ResumeStorage | null = browserResumeStorage(),
): ResumeMutationResult {
  if (!storage || !isExtractJobResumeReference(reference)) return "unavailable";
  const active = readExtractJobResumeReference(reference.userId, storage);
  if (active && sameAttempt(active, reference)) return "current";
  if (active) return "superseded";
  return setAndVerify(storage, reference);
}

/** Compare-and-replace: a stale observer can never overwrite another attempt. */
export function replaceExtractJobResumeReference(
  expected: ExtractJobResumeReference,
  next: ExtractJobResumeReference,
  storage: ResumeStorage | null = browserResumeStorage(),
): ResumeMutationResult {
  if (
    !storage || !isExtractJobResumeReference(expected) ||
    !isExtractJobResumeReference(next) || !sameAttempt(expected, next)
  ) return "unavailable";
  const current = readStoredValue(storage, expected);
  if (!current) return "unavailable";
  if (!current.reference || !sameAttempt(current.reference, expected)) {
    return "superseded";
  }
  if (JSON.stringify(current.reference) !== JSON.stringify(expected)) {
    return JSON.stringify(current.reference) === JSON.stringify(next)
      ? "current"
      : "superseded";
  }
  if (JSON.stringify(current.reference) === JSON.stringify(next)) {
    return "current";
  }
  // Never regress an already-unknown observation back to an ordinary polling
  // marker merely because another tab attached the same job later.
  if (
    current.reference.state === "status_unknown" && next.state === "polling"
  ) {
    return "current";
  }
  return setAndVerify(storage, next);
}

/** Compare-and-clear: terminal Job A cannot remove a newer Job B reference. */
export function clearMatchingExtractJobResumeReference(
  expected: ExtractJobResumeReference,
  storage: ResumeStorage | null = browserResumeStorage(),
): ResumeMutationResult {
  if (!storage) return "unavailable";
  const current = readStoredValue(storage, expected);
  if (!current) return "unavailable";
  if (
    !current.reference || !sameAttempt(current.reference, expected) ||
    current.reference.jobId !== expected.jobId
  ) return "superseded";
  try {
    const key = extractJobResumeStorageKey(expected);
    storage.removeItem(key);
    return storage.getItem(key) === null ? "updated" : "superseded";
  } catch {
    return "unavailable";
  }
}

export function clearExtractJobResumeReference(
  storage: ResumeStorage | null = browserResumeStorage(),
): void {
  if (!storage) return;
  const keys = storageKeys(storage);
  if (!keys) return;
  for (const key of keys) {
    if (
      key === EXTRACT_RESUME_STORAGE_KEY ||
      key.startsWith(`${EXTRACT_RESUME_STORAGE_KEY}:`) ||
      key === LEGACY_EXTRACT_RESUME_STORAGE_KEY ||
      key.startsWith(`${LEGACY_EXTRACT_RESUME_STORAGE_KEY}:`)
    ) {
      safeRemove(storage, key);
    }
  }
}

export function createExtractJobResumeReference(input: {
  userId: string;
  clientRequestId: string;
  jobId: string;
  intentDigest: string;
  startedAt?: number;
  observationWindowMs?: number;
}): ExtractJobResumeReference {
  const startedAt = input.startedAt ?? Date.now();
  const observationDeadlineAt = startedAt +
    (input.observationWindowMs ?? BROWSER_POLL_TIMEOUT_MS);
  const reference: ExtractJobResumeReference = {
    version: EXTRACT_RESUME_VERSION,
    userId: input.userId,
    clientRequestId: input.clientRequestId,
    intentDigest: input.intentDigest,
    jobId: input.jobId,
    startedAt,
    startAttempt: 1,
    startAttemptedAt: startedAt,
    observationDeadlineAt,
    state: "starting",
  };
  if (!isExtractJobResumeReference(reference, startedAt)) {
    throw new Error("invalid_resume_reference");
  }
  return reference;
}

export function attachJobToResumeReference(
  reference: ExtractJobResumeReference,
  jobId: string,
): ExtractJobResumeReference {
  if (!isClientRequestId(jobId) || jobId !== reference.jobId) {
    throw new Error("invalid_job_id");
  }
  return { ...reference, jobId, state: "polling" };
}

export function markResumeStatusUnknown(
  reference: ExtractJobResumeReference,
): ExtractJobResumeReference {
  return { ...reference, state: "status_unknown" };
}

export function markResumeStartRetryRequired(
  reference: ExtractJobResumeReference,
): ExtractJobResumeReference {
  return { ...reference, state: "start_retry_required" };
}

/** A true owner-bound 404 observed after the prior POST window permits replay. */
export function markResumeRepostAuthorized(
  reference: ExtractJobResumeReference,
): ExtractJobResumeReference {
  if (
    reference.state !== "starting" &&
    reference.state !== "start_retry_required"
  ) throw new Error("repost_not_pending");
  return { ...reference, state: "repost_authorized" };
}

/** Consume one replay authorization before issuing bytes on the network. */
export function markResumeStartIssued(
  reference: ExtractJobResumeReference,
  attemptedAt = Date.now(),
): ExtractJobResumeReference {
  if (reference.state !== "repost_authorized") {
    throw new Error("repost_not_authorized");
  }
  return {
    ...reference,
    state: "starting",
    startAttempt: reference.startAttempt + 1,
    startAttemptedAt: attemptedAt,
  };
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

async function sha256Hex(bytes: BufferSource): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return bytesToHex(new Uint8Array(digest));
}

/** Matches the canonical MIME the Edge forwards to the pinned backend. */
export function uploadWireContentType(file: File): string {
  return canonicalUploadContentType(file.name, file.type);
}

/** Matches the canonical backend-visible filename used by the Edge. */
export function uploadWireFilename(file: File): string {
  return canonicalUploadFilename(file.name);
}

/**
 * Deterministic ordered upload intent. The in-memory canonical manifest binds
 * names and file bytes, but both are reduced to one final SHA-256 value before
 * anything is persisted.
 */
export async function createUploadIntentDigest(files: File[]): Promise<string> {
  const manifest: Array<{
    index: number;
    name: string;
    size: number;
    type: string;
    sha256: string;
  }> = [];
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    manifest.push({
      index,
      name: uploadWireFilename(file),
      size: file.size,
      type: uploadWireContentType(file),
      sha256: await sha256Hex(await file.arrayBuffer()),
    });
  }
  return sha256Hex(new TextEncoder().encode(JSON.stringify({
    version: 1,
    files: manifest,
  })));
}
