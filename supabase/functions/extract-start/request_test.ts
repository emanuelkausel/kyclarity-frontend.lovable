import {
  computeUploadIntentDigest,
  hasClosingMultipartBoundary,
  parseClientRequestId,
  parseUploadIntentDigest,
  preflightBoundedMultipartRequest,
  readBoundedMultipartRequest,
  readStartReservation,
  uploadWireContentType,
  uploadWireFilename,
} from "./request.ts";

function assert(
  condition: unknown,
  message = "assertion failed",
): asserts condition {
  if (!condition) throw new Error(message);
}

function assertEquals(actual: unknown, expected: unknown): void {
  const actualJson = JSON.stringify(actual);
  const expectedJson = JSON.stringify(expected);
  if (actualJson !== expectedJson) {
    throw new Error(`expected ${expectedJson}, received ${actualJson}`);
  }
}

function assertNotEquals(actual: unknown, expected: unknown): void {
  if (JSON.stringify(actual) === JSON.stringify(expected)) {
    throw new Error(`did not expect ${JSON.stringify(expected)}`);
  }
}

const REQUEST_ID = "11111111-1111-4111-8111-111111111111";
const LETTERED_REQUEST_ID = "abcdefab-cdef-4abc-8def-abcdefabcdef";
const LEASE_TOKEN = "22222222-2222-4222-8222-222222222222";

function multipartRequest(
  bytes: Uint8Array,
  boundary: string,
  contentLength?: string,
): Request {
  const headers = new Headers({
    "Content-Type": `multipart/form-data; boundary=${boundary}`,
  });
  if (contentLength !== undefined) headers.set("Content-Length", contentLength);
  return new Request("https://edge.example.test/extract-start", {
    method: "POST",
    headers,
    body: bytes.slice().buffer,
  });
}

async function encodedForm(
  files: Array<{ name: string; type: string; contents: string }>,
): Promise<{ bytes: Uint8Array; contentType: string }> {
  const form = new FormData();
  for (const file of files) {
    form.append(
      "files",
      new File([file.contents], file.name, { type: file.type }),
    );
  }
  const request = new Request("https://edge.example.test/extract-start", {
    method: "POST",
    body: form,
  });
  return {
    bytes: new Uint8Array(await request.arrayBuffer()),
    contentType: request.headers.get("content-type")!,
  };
}

Deno.test("idempotency headers accept only canonical v4 UUID and lowercase digest", () => {
  assertEquals(parseClientRequestId(REQUEST_ID), REQUEST_ID);
  assertEquals(parseClientRequestId(LETTERED_REQUEST_ID), LETTERED_REQUEST_ID);
  assertEquals(parseClientRequestId(LETTERED_REQUEST_ID.toUpperCase()), null);
  assertEquals(
    parseClientRequestId("11111111-1111-1111-8111-111111111111"),
    null,
  );
  assertEquals(parseClientRequestId("../other"), null);
  assertEquals(parseUploadIntentDigest("a".repeat(64)), "a".repeat(64));
  assertEquals(parseUploadIntentDigest("A".repeat(64)), null);
  assertEquals(parseUploadIntentDigest("a".repeat(63)), null);
});

Deno.test("bounded multipart accepts missing Content-Length and an exact body", async () => {
  const encoded = await encodedForm([
    { name: "synthetic.txt", type: "text/plain", contents: "synthetic" },
  ]);
  const withoutLength = new Request(
    "https://edge.example.test/extract-start",
    {
      method: "POST",
      headers: { "Content-Type": encoded.contentType },
      body: encoded.bytes.slice().buffer,
    },
  );
  const result = await readBoundedMultipartRequest(
    withoutLength,
    new AbortController().signal,
    encoded.bytes.byteLength,
  );
  assert(result.ok);
  assertEquals(result.byteLength, encoded.bytes.byteLength);
  assertEquals(result.formData.getAll("files").length, 1);
});

Deno.test("bounded multipart rejects dishonest and oversized Content-Length", async () => {
  const boundary = "bounded-test";
  const bytes = new TextEncoder().encode(`--${boundary}--\r\n`);
  const tooSmall = await readBoundedMultipartRequest(
    multipartRequest(bytes, boundary, String(bytes.byteLength - 1)),
    new AbortController().signal,
    bytes.byteLength,
  );
  assertEquals(tooSmall, { ok: false, kind: "length_mismatch" });

  const tooLarge = await readBoundedMultipartRequest(
    multipartRequest(bytes, boundary, String(bytes.byteLength + 1)),
    new AbortController().signal,
    bytes.byteLength,
  );
  assertEquals(tooLarge, { ok: false, kind: "payload_too_large" });

  const invalid = multipartRequest(bytes, boundary, "01");
  assertEquals(
    preflightBoundedMultipartRequest(invalid, bytes.byteLength),
    "invalid_content_length",
  );
});

Deno.test("chunked body above the hard limit is rejected and cancelled", async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array([1, 2, 3]));
      controller.enqueue(new Uint8Array([4, 5, 6]));
    },
    cancel() {
      cancelled = true;
    },
  });
  const request = new Request("https://edge.example.test/extract-start", {
    method: "POST",
    headers: { "Content-Type": "multipart/form-data; boundary=bounded-test" },
    body,
  });
  const result = await readBoundedMultipartRequest(
    request,
    new AbortController().signal,
    5,
  );
  assertEquals(result, { ok: false, kind: "payload_too_large" });
  await Promise.resolve();
  assert(cancelled);
});

Deno.test("body read aborts and cancels when an upload stops mid-stream", async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("--bounded-test\r\n"));
    },
    cancel() {
      cancelled = true;
    },
  });
  const controller = new AbortController();
  const pending = readBoundedMultipartRequest(
    new Request("https://edge.example.test/extract-start", {
      method: "POST",
      headers: {
        "Content-Type": "multipart/form-data; boundary=bounded-test",
      },
      body,
    }),
    controller.signal,
    1024,
  );
  controller.abort();
  assertEquals(await pending, { ok: false, kind: "timeout" });
  await Promise.resolve();
  assert(cancelled);
});

Deno.test("truncated and malformed multipart bodies fail closed", async () => {
  const boundary = "bounded-test";
  const truncated = new TextEncoder().encode(
    `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="synthetic.txt"\r\n\r\npartial`,
  );
  assert(!hasClosingMultipartBoundary(truncated, boundary));
  assertEquals(
    await readBoundedMultipartRequest(
      multipartRequest(truncated, boundary),
      new AbortController().signal,
      1024,
    ),
    { ok: false, kind: "malformed_multipart" },
  );
  const malformed = new TextEncoder().encode(`not multipart--${boundary}--`);
  const parsed = await readBoundedMultipartRequest(
    multipartRequest(malformed, boundary),
    new AbortController().signal,
    1024,
  );
  assert(!parsed.ok);
  assertEquals(parsed.kind, "malformed_multipart");
});

Deno.test("the exact configured byte boundary remains admissible", async () => {
  const boundary = "b";
  const bytes = new TextEncoder().encode(`--${boundary}--`);
  const result = await readBoundedMultipartRequest(
    multipartRequest(bytes, boundary, String(bytes.byteLength)),
    new AbortController().signal,
    bytes.byteLength,
  );
  // The byte ceiling accepts the stream. The handler later rejects the valid
  // but empty form with its closed no_files error.
  assert(result.ok);
  assertEquals(result.byteLength, bytes.byteLength);
  assertEquals(result.formData.getAll("files"), []);
});

Deno.test("buffered multipart parsing cannot report success after its absolute deadline", async () => {
  const encoded = await encodedForm([{
    name: "synthetic.txt",
    type: "text/plain",
    contents: "x".repeat(4 * 1024 * 1024),
  }]);
  const request = new Request("https://edge.example.test/extract-start", {
    method: "POST",
    headers: { "Content-Type": encoded.contentType },
    body: encoded.bytes.slice().buffer,
  });
  const result = await readBoundedMultipartRequest(
    request,
    new AbortController().signal,
    encoded.bytes.byteLength,
    Date.now() + 1,
  );
  assertEquals(result, { ok: false, kind: "timeout" });
});

Deno.test("intent digest binds order, names, types, sizes and bytes without storing them", async () => {
  const original = [
    new File(["alpha"], "synthetic-a.txt", { type: "text/plain" }),
    new File(["beta"], "synthetic-b.txt", { type: "text/plain" }),
  ];
  const same = [
    new File(["alpha"], "synthetic-a.txt", { type: "TEXT/PLAIN" }),
    new File(["beta"], "synthetic-b.txt", { type: "text/plain" }),
  ];
  const renamed = [
    new File(["alpha"], "other.txt", { type: "text/plain" }),
    original[1],
  ];
  const reordered = [original[1], original[0]];
  const changed = [
    new File(["alphb"], "synthetic-a.txt", { type: "text/plain" }),
    original[1],
  ];
  const digest = await computeUploadIntentDigest(original);
  assert(digest && /^[0-9a-f]{64}$/.test(digest));
  assertEquals(
    digest,
    "5135a247b794a817cd40cf9d70bad1c9836cb7b4710fe9b10439521342c2a1fb",
  );
  assertEquals(await computeUploadIntentDigest(same), digest);
  assertNotEquals(await computeUploadIntentDigest(renamed), digest);
  assertNotEquals(await computeUploadIntentDigest(reordered), digest);
  assertNotEquals(await computeUploadIntentDigest(changed), digest);
});

Deno.test("typeless and multipart-normalized files share the backend MIME digest", async () => {
  const original = new File(["synthetic"], "synthetic.pdf");
  assertEquals(uploadWireContentType(original), "application/pdf");
  const encoded = new FormData();
  encoded.append("files", original, uploadWireFilename(original));
  const request = new Request("https://example.invalid/upload", {
    method: "POST",
    body: encoded,
  });
  const parsed = await readBoundedMultipartRequest(
    request,
    new AbortController().signal,
  );
  assert(parsed.ok);
  const wireFile = parsed.formData.get("files");
  assert(wireFile instanceof File);
  assertEquals(wireFile.type, "application/octet-stream");
  assertEquals(wireFile.name, "synthetic.pdf");
  assertEquals(uploadWireContentType(wireFile), "application/pdf");
  assertEquals(
    await computeUploadIntentDigest([original]),
    await computeUploadIntentDigest([wireFile]),
  );
});

Deno.test("multipart roundtrip preserves the one canonical backend filename", async () => {
  const originals = [
    new File(["quote"], 'quo"te.pdf'),
    new File(["line"], "line\nfeed.pdf"),
    new File(["semi"], "semi;colon.pdf"),
    new File(["percent"], "percent%name.pdf"),
    new File(["long"], `${"a".repeat(180)}.pdf`),
  ];
  const expectedNames = [
    "quo_te.pdf",
    "line_feed.pdf",
    "semi_colon.pdf",
    "percent_name.pdf",
    `${"a".repeat(176)}.pdf`,
  ];
  assertEquals(originals.map(uploadWireFilename), expectedNames);
  assertEquals(expectedNames.at(-1)?.length, 180);

  const encoded = new FormData();
  originals.forEach((file) =>
    encoded.append("files", file, uploadWireFilename(file))
  );
  const parsed = await readBoundedMultipartRequest(
    new Request("https://example.invalid/upload", {
      method: "POST",
      body: encoded,
    }),
    new AbortController().signal,
  );
  assert(parsed.ok);
  const wireFiles = parsed.formData.getAll("files");
  assert(wireFiles.every((file) => file instanceof File));
  assertEquals(
    wireFiles.map((file) => (file as File).name),
    expectedNames,
  );
  assertEquals(
    await computeUploadIntentDigest(originals),
    await computeUploadIntentDigest(wireFiles as File[]),
  );
});

Deno.test("reservation result parser is closed", () => {
  assertEquals(
    readStartReservation([{
      job_id: REQUEST_ID,
      created: true,
      intent_matches: true,
      upload_completed: false,
      upload_lease_token: LEASE_TOKEN,
      admitted: true,
      retry_after_seconds: null,
    }]),
    {
      admitted: true,
      jobId: REQUEST_ID,
      created: true,
      intentMatches: true,
      uploadCompleted: false,
      uploadLeaseToken: LEASE_TOKEN,
      retryAfterSeconds: null,
    },
  );
  assertEquals(
    readStartReservation([{
      job_id: null,
      created: false,
      intent_matches: true,
      upload_completed: false,
      upload_lease_token: null,
      admitted: false,
      retry_after_seconds: 60,
    }]),
    {
      admitted: false,
      jobId: null,
      created: false,
      intentMatches: true,
      uploadCompleted: false,
      uploadLeaseToken: null,
      retryAfterSeconds: 60,
    },
  );
  assertEquals(readStartReservation([]), null);
  assertEquals(readStartReservation([{ job_id: REQUEST_ID }]), null);
  assertEquals(
    readStartReservation([{
      job_id: REQUEST_ID,
      created: true,
      intent_matches: true,
      upload_completed: false,
      upload_lease_token: LEASE_TOKEN,
      admitted: true,
      retry_after_seconds: null,
      extra: "private",
    }]),
    null,
  );
  assertEquals(
    readStartReservation([{
      job_id: REQUEST_ID,
      created: false,
      intent_matches: true,
      upload_completed: false,
      upload_lease_token: null,
      admitted: true,
      retry_after_seconds: null,
    }]),
    {
      admitted: true,
      jobId: REQUEST_ID,
      created: false,
      intentMatches: true,
      uploadCompleted: false,
      uploadLeaseToken: null,
      retryAfterSeconds: null,
    },
  );
  assertEquals(
    readStartReservation([{
      job_id: REQUEST_ID,
      created: true,
      intent_matches: true,
      upload_completed: false,
      upload_lease_token: null,
      admitted: true,
      retry_after_seconds: null,
    }]),
    null,
  );
  assertEquals(
    readStartReservation([{
      job_id: REQUEST_ID,
      created: false,
      intent_matches: true,
      upload_completed: true,
      upload_lease_token: LEASE_TOKEN,
      admitted: true,
      retry_after_seconds: null,
    }]),
    null,
  );
  assertEquals(
    readStartReservation([{
      job_id: REQUEST_ID,
      created: false,
      intent_matches: true,
      upload_completed: false,
      upload_lease_token: "not-a-lease",
      admitted: true,
      retry_after_seconds: null,
    }]),
    null,
  );
  for (const retryAfter of [null, 0, 59, 61, "60"]) {
    assertEquals(
      readStartReservation([{
        job_id: null,
        created: false,
        intent_matches: true,
        upload_completed: false,
        upload_lease_token: null,
        admitted: false,
        retry_after_seconds: retryAfter,
      }]),
      null,
    );
  }
  for (
    const nonCanonicalJobId of [
      "11111111-1111-1111-8111-111111111111",
      LETTERED_REQUEST_ID.toUpperCase(),
    ]
  ) {
    assertEquals(
      readStartReservation([{
        job_id: nonCanonicalJobId,
        created: true,
        intent_matches: true,
        upload_completed: false,
        upload_lease_token: LEASE_TOKEN,
        admitted: true,
        retry_after_seconds: null,
      }]),
      null,
    );
  }
});
