import {
  createBoundedResponseFetch,
  delayWithinDeadline,
  fetchBoundedBytes,
  fetchBoundedJson,
  readBoundedStream,
} from "./bounded_fetch.ts";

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

Deno.test("bounded fetch aborts the real request signal at its deadline", async () => {
  let observedSignal: AbortSignal | undefined;
  const result = await fetchBoundedBytes(
    "https://synthetic.invalid/slow",
    {},
    {
      deadlineAt: Date.now() + 10,
      timeoutMs: 1_000,
      maxResponseBytes: 32,
      fetcher: (_input, init) => {
        observedSignal = init?.signal ?? undefined;
        return new Promise<Response>((_resolve, reject) => {
          observedSignal?.addEventListener(
            "abort",
            () => reject(new DOMException("aborted", "AbortError")),
            { once: true },
          );
        });
      },
    },
  );
  assert(observedSignal instanceof AbortSignal);
  assert(observedSignal.aborted);
  assertEquals(result, { ok: false, kind: "timeout" });
});

Deno.test("bounded fetch stops a chunked response at the byte ceiling", async () => {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array([1, 2, 3]));
      controller.enqueue(new Uint8Array([4, 5, 6]));
      controller.close();
    },
  });
  const result = await fetchBoundedBytes(
    "https://synthetic.invalid/large",
    {},
    {
      deadlineAt: Date.now() + 1_000,
      timeoutMs: 500,
      maxResponseBytes: 5,
      fetcher: async () => new Response(stream, { status: 200 }),
    },
  );
  assertEquals(result, { ok: false, kind: "too_large", status: 200 });
});

Deno.test("response-body reading remains inside the same abort deadline", async () => {
  let bodySignal: AbortSignal | undefined;
  const result = await fetchBoundedJson(
    "https://synthetic.invalid/slow-body",
    {},
    {
      deadlineAt: Date.now() + 10,
      timeoutMs: 1_000,
      maxResponseBytes: 64,
      fetcher: async (_input, init) => {
        bodySignal = init?.signal ?? undefined;
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("{"));
          },
        });
        return new Response(stream, { status: 200 });
      },
    },
  );
  assert(bodySignal?.aborted);
  assertEquals(result, { ok: false, kind: "timeout", status: 200 });
});

Deno.test("non-ok bodies are read only when requested and remain byte bounded", async () => {
  const result = await fetchBoundedJson(
    "https://synthetic.invalid/public-error",
    {},
    {
      deadlineAt: Date.now() + 1_000,
      timeoutMs: 500,
      maxResponseBytes: 5,
      readHttpErrorBody: true,
      fetcher: async () => new Response("123456", { status: 400 }),
    },
  );
  assertEquals(result, { ok: false, kind: "too_large", status: 400 });
});

Deno.test("bounded JSON rejects invalid JSON without exposing its body", async () => {
  const result = await fetchBoundedJson(
    "https://synthetic.invalid/json",
    {},
    {
      deadlineAt: Date.now() + 1_000,
      timeoutMs: 500,
      maxResponseBytes: 64,
      fetcher: async () =>
        new Response("SYNTHETIC_PRIVATE_CANARY", { status: 200 }),
    },
  );
  assertEquals(result, { ok: false, kind: "invalid_json", status: 200 });
  assert(!JSON.stringify(result).includes("SYNTHETIC_PRIVATE_CANARY"));
});

Deno.test("bounded SDK adapter aborts an in-flight response body", async () => {
  let observedSignal: AbortSignal | undefined;
  const boundedFetch = createBoundedResponseFetch({
    deadlineAt: Date.now() + 10,
    timeoutMs: 1_000,
    maxResponseBytes: 64,
    fetcher: async (_input, init) => {
      observedSignal = init?.signal ?? undefined;
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array([1]));
            observedSignal?.addEventListener(
              "abort",
              () => controller.error(new DOMException("aborted", "AbortError")),
              { once: true },
            );
          },
        }),
        { status: 200, headers: { "x-test": "preserved" } },
      );
    },
  });
  let rejected = false;
  try {
    await boundedFetch("https://synthetic.invalid/sdk");
  } catch {
    rejected = true;
  }
  assert(rejected);
  assert(observedSignal?.aborted);
});

Deno.test("inbound stream read races a stalled producer against its signal", async () => {
  let canceled = false;
  const stream = new ReadableStream<Uint8Array>({
    pull() {
      return new Promise<void>(() => undefined);
    },
    cancel() {
      canceled = true;
      return new Promise<void>(() => undefined);
    },
  });
  const result = await readBoundedStream(
    stream,
    64,
    AbortSignal.timeout(10),
  );
  assertEquals(result, { ok: false, kind: "timeout" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert(canceled, "stalled request producer was not canceled");
});

Deno.test("absolute clock bounds fast empty-chunk producers even when timers starve", async () => {
  let pulls = 0;
  let canceled = false;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulls += 1;
      if (pulls >= 10_000_000) controller.close();
      else controller.enqueue(new Uint8Array());
    },
    cancel() {
      canceled = true;
    },
  });
  const controller = new AbortController();
  const result = await readBoundedStream(
    stream,
    1,
    controller.signal,
    Date.now() + 2,
  );
  assertEquals(result, { ok: false, kind: "timeout" });
  await Promise.resolve();
  assert(canceled);
  assert(pulls < 10_000_000, "zero-byte stream escaped the clock bound");
});

Deno.test("buffered JSON cannot report success after its absolute deadline", async () => {
  const payload = JSON.stringify({ value: "x".repeat(2 * 1024 * 1024) });
  const result = await fetchBoundedJson(
    "https://synthetic.invalid/buffered-json",
    {},
    {
      deadlineAt: Date.now() + 1,
      timeoutMs: 1_000,
      maxResponseBytes: 3 * 1024 * 1024,
      fetcher: async () => new Response(payload, { status: 200 }),
    },
  );
  assert(!result.ok);
  assertEquals(result.kind, "timeout");
});

Deno.test("retry backoff resolves immediately when aborted in-flight", async () => {
  const controller = new AbortController();
  const startedAt = Date.now();
  const pending = delayWithinDeadline(
    1_000,
    startedAt + 2_000,
    controller.signal,
  );
  setTimeout(() => controller.abort(), 10);
  assertEquals(await pending, false);
  assert(Date.now() - startedAt < 500, "aborted backoff overshot its budget");
});
