import { afterEach, describe, expect, it, vi } from "vitest";

import {
  attachJobToResumeReference,
  clearExtractJobResumeReference,
  clearMatchingExtractJobResumeReference,
  createExtractJobResumeReference,
  createUploadIntentDigest,
  EXTRACT_RESUME_MAX_AGE_MS,
  EXTRACT_RESUME_STORAGE_KEY,
  extractJobResumeStorageKey,
  isClientRequestId,
  markResumeRepostAuthorized,
  markResumeStartIssued,
  markResumeStatusUnknown,
  readExtractJobResumeReference,
  replaceExtractJobResumeReference,
  type ResumeStorage,
  uploadWireContentType,
  uploadWireFilename,
  writeExtractJobResumeReference,
} from "./extractJobResume";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const CLIENT_REQUEST_ID = "33333333-3333-4333-8333-333333333333";
const JOB_ID = "44444444-4444-4444-8444-444444444444";
const DIGEST = "ab".repeat(32);

class SharedMemoryStorage implements ResumeStorage {
  constructor(private readonly values = new Map<string, string>()) {}
  get length(): number {
    return this.values.size;
  }
  newTab(): SharedMemoryStorage {
    return new SharedMemoryStorage(this.values);
  }
  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null;
  }
  removeItem(key: string): void {
    this.values.delete(key);
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

class InterleavingStorage extends SharedMemoryStorage {
  private afterGet: (() => void) | null = null;

  afterNextGet(callback: () => void): void {
    this.afterGet = callback;
  }

  override getItem(key: string): string | null {
    const value = super.getItem(key);
    const callback = this.afterGet;
    this.afterGet = null;
    callback?.();
    return value;
  }
}

function createReference(now = Date.now()) {
  return createExtractJobResumeReference({
    userId: USER_A,
    clientRequestId: CLIENT_REQUEST_ID,
    jobId: JOB_ID,
    intentDigest: DIGEST,
    startedAt: now,
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("account-bound extraction resume storage", () => {
  it("accepts only canonical lowercase UUIDv4 request identifiers", () => {
    expect(isClientRequestId(CLIENT_REQUEST_ID)).toBe(true);
    expect(isClientRequestId("a3333333-3333-4333-8333-333333333333")).toBe(
      true,
    );
    expect(isClientRequestId("A3333333-3333-4333-8333-333333333333")).toBe(
      false,
    );
    expect(isClientRequestId("33333333-3333-1333-8333-333333333333")).toBe(
      false,
    );
  });

  it("survives reload and a new tab with only allowlisted technical metadata", () => {
    const firstTab = new SharedMemoryStorage();
    const reference = attachJobToResumeReference(createReference(), JOB_ID);
    expect(writeExtractJobResumeReference(reference, firstTab)).toBe(true);

    const reloaded = readExtractJobResumeReference(USER_A, firstTab);
    const secondTab = readExtractJobResumeReference(USER_A, firstTab.newTab());
    expect(reloaded).toEqual(reference);
    expect(secondTab).toEqual(reference);

    const serialized = firstTab.getItem(extractJobResumeStorageKey(reference))!;
    expect(Object.keys(JSON.parse(serialized))).toEqual([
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
    expect(serialized).not.toContain("synthetic-secret.pdf");
    expect(serialized).not.toContain("SYNTHETIC_DOCUMENT_CONTENT");
    expect(serialized).not.toContain("access_token");
    expect(serialized).not.toContain("refresh_token");
  });

  it("makes a foreign reference unusable without letting a stale tab delete it", () => {
    const storage = new SharedMemoryStorage();
    const reference = createReference();
    expect(writeExtractJobResumeReference(reference, storage)).toBe(true);
    expect(readExtractJobResumeReference(USER_B, storage)).toBeNull();
    expect(storage.getItem(extractJobResumeStorageKey(reference))).not
      .toBeNull();
  });

  it("removes malformed records but retains a non-terminal past deadline", () => {
    const storage = new SharedMemoryStorage();
    storage.setItem(EXTRACT_RESUME_STORAGE_KEY, "{not-json");
    expect(readExtractJobResumeReference(USER_A, storage)).toBeNull();
    expect(storage.getItem(EXTRACT_RESUME_STORAGE_KEY)).toBeNull();

    const now = Date.now();
    const malformed = createReference(now - 2_000);
    storage.setItem(
      extractJobResumeStorageKey(malformed),
      JSON.stringify({
        ...malformed,
        observationDeadlineAt: malformed.startedAt,
      }),
    );
    expect(readExtractJobResumeReference(USER_A, storage, now)).toBeNull();
    expect(storage.getItem(extractJobResumeStorageKey(malformed))).toBeNull();

    const unknown = markResumeStatusUnknown(attachJobToResumeReference(
      createExtractJobResumeReference({
        userId: USER_A,
        clientRequestId: CLIENT_REQUEST_ID,
        jobId: JOB_ID,
        intentDigest: DIGEST,
        startedAt: now - 2_000,
        observationWindowMs: 1_000,
      }),
      JOB_ID,
    ));
    storage.setItem(
      extractJobResumeStorageKey(unknown),
      JSON.stringify(unknown),
    );
    expect(readExtractJobResumeReference(USER_A, storage, now)).toEqual(
      unknown,
    );
  });

  it("keeps a past observation deadline only after it became status_unknown", () => {
    const storage = new SharedMemoryStorage();
    const now = Date.now();
    const reference = markResumeStatusUnknown(attachJobToResumeReference(
      createExtractJobResumeReference({
        userId: USER_A,
        clientRequestId: CLIENT_REQUEST_ID,
        jobId: JOB_ID,
        intentDigest: DIGEST,
        startedAt: now - 5_000,
        observationWindowMs: 1_000,
      }),
      JOB_ID,
    ));
    expect(writeExtractJobResumeReference(reference, storage, now)).toBe(true);
    expect(readExtractJobResumeReference(USER_A, storage, now)).toEqual(
      reference,
    );
  });

  it("expires the technical reference before backend tombstones can be reused", () => {
    const storage = new SharedMemoryStorage();
    const startedAt = Date.now() - EXTRACT_RESUME_MAX_AGE_MS;
    const reference = createReference(startedAt);
    storage.setItem(
      extractJobResumeStorageKey(reference),
      JSON.stringify(reference),
    );
    expect(readExtractJobResumeReference(USER_A, storage, Date.now())).toBeNull();
    expect(storage.getItem(extractJobResumeStorageKey(reference))).toBeNull();
  });

  it("clears terminal references idempotently", () => {
    const storage = new SharedMemoryStorage();
    expect(writeExtractJobResumeReference(createReference(), storage)).toBe(
      true,
    );
    clearExtractJobResumeReference(storage);
    clearExtractJobResumeReference(storage);
    expect(storage.length).toBe(0);
  });

  it("isolates stale tab mutations from a newer attempt", () => {
    const storage = new InterleavingStorage();
    const stale = attachJobToResumeReference(
      createReference(Date.now() - 1_000),
      JOB_ID,
    );
    const current = attachJobToResumeReference(
      createExtractJobResumeReference({
        userId: USER_A,
        clientRequestId: "55555555-5555-4555-8555-555555555555",
        jobId: "66666666-6666-4666-8666-666666666666",
        intentDigest: "cd".repeat(32),
        startedAt: Date.now(),
      }),
      "66666666-6666-4666-8666-666666666666",
    );
    expect(writeExtractJobResumeReference(stale, storage)).toBe(true);
    storage.afterNextGet(() => {
      expect(writeExtractJobResumeReference(current, storage)).toBe(true);
    });

    expect(clearMatchingExtractJobResumeReference(stale, storage)).toBe(
      "updated",
    );
    expect(readExtractJobResumeReference(USER_A, storage)).toEqual(current);
    expect(storage.getItem(extractJobResumeStorageKey(current))).not.toBeNull();

    expect(writeExtractJobResumeReference(stale, storage)).toBe(true);
    storage.afterNextGet(() => {
      expect(writeExtractJobResumeReference(current, storage)).toBe(true);
    });
    expect(replaceExtractJobResumeReference(
      stale,
      markResumeStatusUnknown(stale),
      storage,
    )).toBe("updated");
    expect(readExtractJobResumeReference(USER_A, storage)).toEqual(current);
    expect(storage.getItem(extractJobResumeStorageKey(current))).not.toBeNull();
  });

  it("hashes the exact ordered upload intent but persists no manifest", async () => {
    expect(
      await createUploadIntentDigest([
        new File(["alpha"], "synthetic-a.txt", { type: "text/plain" }),
        new File(["beta"], "synthetic-b.txt", { type: "text/plain" }),
      ]),
    ).toBe("5135a247b794a817cd40cf9d70bad1c9836cb7b4710fe9b10439521342c2a1fb");

    const files = [
      new File(["alpha"], "synthetic-a.pdf", { type: "APPLICATION/PDF" }),
      new File(["beta"], "synthetic-b.txt", { type: "text/plain" }),
    ];
    const digest = await createUploadIntentDigest(files);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(await createUploadIntentDigest(files)).toBe(digest);
    expect(await createUploadIntentDigest([...files].reverse())).not.toBe(
      digest,
    );
    expect(
      await createUploadIntentDigest([
        new File(["alpha"], "renamed.pdf", { type: "APPLICATION/PDF" }),
        files[1],
      ]),
    ).not.toBe(digest);

    const storage = new SharedMemoryStorage();
    const reference = createExtractJobResumeReference({
      userId: USER_A,
      clientRequestId: CLIENT_REQUEST_ID,
      jobId: JOB_ID,
      intentDigest: digest,
    });
    expect(writeExtractJobResumeReference(reference, storage)).toBe(true);
    const serialized = storage.getItem(extractJobResumeStorageKey(reference))!;
    expect(serialized).not.toContain("synthetic-a.pdf");
    expect(serialized).not.toContain("alpha");
  });

  it("consumes a 404 replay authorization exactly once across tabs", () => {
    const storage = new SharedMemoryStorage();
    const pending = createReference();
    const authorized = markResumeRepostAuthorized(pending);
    expect(writeExtractJobResumeReference(authorized, storage)).toBe(true);

    const firstIssued = markResumeStartIssued(authorized, authorized.startedAt + 1);
    expect(replaceExtractJobResumeReference(authorized, firstIssued, storage))
      .toBe("updated");
    const secondIssued = markResumeStartIssued(authorized, authorized.startedAt + 2);
    expect(replaceExtractJobResumeReference(authorized, secondIssued, storage))
      .toBe("superseded");
    expect(readExtractJobResumeReference(USER_A, storage)).toEqual(firstIssued);
  });

  it("maps a typeless file to the backend MIME before hashing", async () => {
    const typeless = new File(["synthetic"], "synthetic.pdf");
    const wireTyped = new File(["synthetic"], "synthetic.pdf", {
      type: "application/octet-stream",
    });
    expect(uploadWireContentType(typeless)).toBe("application/pdf");
    expect(await createUploadIntentDigest([typeless]))
      .toBe(await createUploadIntentDigest([wireTyped]));
  });

  it("canonicalizes backend-visible filenames without losing long extensions", () => {
    expect(uploadWireFilename(new File(["x"], 'quo"te.pdf'))).toBe(
      "quo_te.pdf",
    );
    expect(uploadWireFilename(new File(["x"], "line\nfeed.pdf"))).toBe(
      "line_feed.pdf",
    );
    expect(uploadWireFilename(new File(["x"], "semi;colon.pdf"))).toBe(
      "semi_colon.pdf",
    );
    expect(uploadWireFilename(new File(["x"], "percent%name.pdf"))).toBe(
      "percent_name.pdf",
    );
    const longName = uploadWireFilename(
      new File(["x"], `${"a".repeat(180)}.pdf`),
    );
    expect(longName).toHaveLength(180);
    expect(longName.endsWith(".pdf")).toBe(true);
  });
});
