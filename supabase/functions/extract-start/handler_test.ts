// Test gateways intentionally use async-shaped fakes even when a scenario can
// settle immediately; this keeps every exercised boundary promise-based.
// deno-lint-ignore-file require-await
import {
  createExtractStartHandler,
  type ExtractStartClock,
  type ExtractStartHandlerDependencies,
} from "./handler.ts";
import { SAFE_EDGE_ERRORS } from "../_shared/job_contract.ts";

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

const CLIENT_REQUEST_ID = "11111111-1111-4111-8111-111111111111";
const JOB_ID = "22222222-2222-4222-8222-222222222222";
const LEASE_TOKEN = "44444444-4444-4444-8444-444444444444";
const LETTERED_JOB_ID = "abcdefab-cdef-4abc-8def-abcdefabcdef";
const DIGEST = "a".repeat(64);

class FakeClock implements ExtractStartClock {
  value = 0;
  monotonicValue = 0;
  readonly events: string[] = [];
  #sequence = 0;
  #timers = new Map<number, { dueAt: number; callback: () => void }>();

  now(): number {
    this.events.push("clock.now");
    return this.value;
  }

  monotonicNow(): number {
    return this.monotonicValue;
  }

  setTimeout(callback: () => void, milliseconds: number): number {
    const id = ++this.#sequence;
    this.#timers.set(id, { dueAt: this.value + milliseconds, callback });
    this.events.push(`timer:${milliseconds}`);
    return id;
  }

  clearTimeout(handle: unknown): void {
    this.#timers.delete(handle as number);
  }

  advance(milliseconds: number): void {
    const target = this.value + milliseconds;
    this.monotonicValue += milliseconds;
    while (true) {
      const next = [...this.#timers.entries()]
        .filter(([, timer]) => timer.dueAt <= target)
        .sort((left, right) => left[1].dueAt - right[1].dueAt)[0];
      if (!next) break;
      this.#timers.delete(next[0]);
      this.value = next[1].dueAt;
      next[1].callback();
    }
    this.value = target;
  }

  advanceMonotonic(milliseconds: number): void {
    this.monotonicValue += milliseconds;
  }
}

function uploadForm(): FormData {
  const form = new FormData();
  form.append(
    "files",
    new File(["synthetic"], "synthetic.pdf", { type: "application/pdf" }),
  );
  return form;
}

function startRequest(jobId = JOB_ID): Request {
  const form = uploadForm();
  return new Request("https://edge.example.test/extract-start", {
    method: "POST",
    headers: {
      Authorization: "Bearer test-token",
      "X-Job-ID": jobId,
      "X-Client-Request-ID": CLIENT_REQUEST_ID,
      "X-Upload-Intent-Digest": DIGEST,
    },
    body: form,
  });
}

async function responseBody(
  response: Response,
): Promise<Record<string, unknown>> {
  return await response.json() as Record<string, unknown>;
}

function baseDependencies(
  clock: FakeClock,
  events: string[],
  overrides: Partial<ExtractStartHandlerDependencies> = {},
): ExtractStartHandlerDependencies {
  const dependencies: ExtractStartHandlerDependencies = {
    clock,
    limits: { totalTimeoutMs: 120, persistenceReserveMs: 10 },
    dispatchConfig: {
      url: "https://edge.example.test/functions/v1/extract-process",
      anonKey: "anon-key",
      internalSecret: "internal-secret",
    },
    sleep: async () => false,
    waitUntil: () => events.push("waitUntil"),
    readMultipart: async () => {
      events.push("body");
      const formData = uploadForm();
      return { ok: true, formData, byteLength: 9 };
    },
    digestUpload: async () => {
      events.push("digest");
      return DIGEST;
    },
    auth: {
      async authenticate() {
        events.push("auth");
        return { userId: "test-user" };
      },
    },
    database: {
      async readConsentTypes() {
        events.push("consent");
        return {
          ok: true,
          consentTypes: [
            "upload_data_responsibility",
            "upload_ai_acknowledgement",
          ],
        };
      },
      async reserveStart(input) {
        events.push(`reserve:${input.proposedJobId}`);
        return {
          admitted: true,
          jobId: input.proposedJobId,
          created: true,
          intentMatches: true,
          uploadCompleted: false,
          uploadLeaseToken: LEASE_TOKEN,
          retryAfterSeconds: null,
        };
      },
      async completeUpload(input) {
        events.push(`complete:${input.jobId}`);
        return true;
      },
      async markStartFailure() {
        events.push("mark-failure");
        return "updated";
      },
    },
    storage: {
      async upload(input) {
        events.push(`storage:${input.path}`);
        return true;
      },
    },
    transport: {
      async dispatch(input) {
        events.push(`dispatch:${input.jobId}`);
        return { ok: true };
      },
    },
    cleanup: {
      async run() {
        events.push("cleanup");
      },
    },
  };
  return {
    ...dependencies,
    ...overrides,
    auth: overrides.auth ?? dependencies.auth,
    database: overrides.database ?? dependencies.database,
    storage: overrides.storage ?? dependencies.storage,
    transport: overrides.transport ?? dependencies.transport,
    cleanup: overrides.cleanup ?? dependencies.cleanup,
    dispatchConfig: overrides.dispatchConfig ?? dependencies.dispatchConfig,
  };
}

Deno.test("start handler's first statement anchors one absolute deadline across all phases", async () => {
  const clock = new FakeClock();
  const events: string[] = [];
  const contexts: Array<[string, number]> = [];
  const defaults = baseDependencies(clock, events);
  const dependencies = baseDependencies(clock, events, {
    auth: {
      async authenticate(_token, operation) {
        contexts.push(["auth", operation.deadlineAt]);
        events.push("auth");
        clock.advance(10);
        return { userId: "test-user" };
      },
    },
    database: {
      async readConsentTypes(_input, operation) {
        contexts.push(["consent", operation.deadlineAt]);
        events.push("consent");
        clock.advance(10);
        return {
          ok: true,
          consentTypes: [
            "upload_data_responsibility",
            "upload_ai_acknowledgement",
          ],
        };
      },
      async reserveStart(input, operation) {
        contexts.push(["reserve", operation.deadlineAt]);
        events.push(`reserve:${input.proposedJobId}`);
        clock.advance(5);
        return {
          admitted: true,
          jobId: input.proposedJobId,
          created: true,
          intentMatches: true,
          uploadCompleted: false,
          uploadLeaseToken: LEASE_TOKEN,
          retryAfterSeconds: null,
        };
      },
      async completeUpload(input, operation) {
        contexts.push(["complete", operation.deadlineAt]);
        events.push(`complete:${input.jobId}`);
        clock.advance(9);
        return true;
      },
      markStartFailure: defaults.database.markStartFailure,
    },
    storage: {
      async upload(input, operation) {
        contexts.push(["storage", operation.deadlineAt]);
        events.push(`storage:${input.path}`);
        clock.advance(14);
        return true;
      },
    },
    readMultipart: async (_request, _signal, _maximum, deadlineAt) => {
      contexts.push(["body", deadlineAt]);
      events.push("body");
      clock.advance(50);
      return { ok: true, formData: uploadForm(), byteLength: 9 };
    },
    digestUpload: async (_files, _signal, deadlineAt) => {
      contexts.push(["digest", deadlineAt]);
      events.push("digest");
      clock.advance(20);
      return DIGEST;
    },
  });

  const response = await createExtractStartHandler(dependencies)(
    startRequest(),
  );

  assertEquals(response.status, 202);
  assertEquals(await responseBody(response), {
    job_id: JOB_ID,
    client_request_id: CLIENT_REQUEST_ID,
    protocol_version: "v2",
  });
  assertEquals(clock.events[0], "clock.now");
  assertEquals(contexts, [
    ["auth", 110],
    ["consent", 110],
    ["body", 110],
    ["digest", 110],
    ["reserve", 110],
    ["storage", 110],
    ["complete", 120],
  ]);
  assertEquals(clock.value, 118);
  assert(!events.some((event) => event.startsWith("dispatch:")));
});

Deno.test("deadline abort stops the chain before any later dependency starts", async () => {
  const clock = new FakeClock();
  const events: string[] = [];
  const defaults = baseDependencies(clock, events);
  const dependencies = baseDependencies(clock, events, {
    auth: {
      async authenticate(_token, operation) {
        assertEquals(operation.deadlineAt, 110);
        events.push("auth");
        clock.advance(111);
        assert(operation.signal.aborted);
        return { userId: "test-user" };
      },
    },
    database: defaults.database,
  });

  const response = await createExtractStartHandler(dependencies)(
    startRequest(),
  );

  assertEquals(response.status, 408);
  assertEquals(events, ["auth"]);
  assertEquals(clock.value, 111);
});

Deno.test("browser-owned job UUID is durable before dispatch and reused after a lost 202", async () => {
  const clock = new FakeClock();
  const events: string[] = [];
  let persisted: {
    jobId: string;
    clientRequestId: string;
    intentDigest: string;
    uploadCompleted: boolean;
  } | null = null;
  const defaults = baseDependencies(clock, events);
  const dependencies = baseDependencies(clock, events, {
    database: {
      readConsentTypes: defaults.database.readConsentTypes,
      async reserveStart(input) {
        events.push(`reserve:${input.proposedJobId}`);
        if (!persisted) {
          persisted = {
            jobId: input.proposedJobId,
            clientRequestId: input.clientRequestId,
            intentDigest: input.intentDigest,
            uploadCompleted: false,
          };
          return {
            admitted: true,
            jobId: persisted.jobId,
            created: true,
            intentMatches: true,
            uploadCompleted: false,
            uploadLeaseToken: LEASE_TOKEN,
            retryAfterSeconds: null,
          };
        }
        assertEquals(input.clientRequestId, persisted.clientRequestId);
        assertEquals(input.intentDigest, persisted.intentDigest);
        return {
          admitted: true,
          jobId: persisted.jobId,
          created: false,
          intentMatches: true,
          uploadCompleted: persisted.uploadCompleted,
          uploadLeaseToken: null,
          retryAfterSeconds: null,
        };
      },
      async completeUpload(input) {
        assert(persisted);
        assertEquals(input.jobId, persisted.jobId);
        persisted.uploadCompleted = true;
        events.push(`complete:${input.jobId}`);
        return true;
      },
      markStartFailure: defaults.database.markStartFailure,
    },
    transport: {
      async dispatch(input) {
        assert(persisted);
        assertEquals(input.jobId, persisted.jobId);
        events.push(`dispatch:${input.jobId}`);
        // Simulates an accepted process invocation whose 202 was lost.
        return { ok: false, kind: "timeout" };
      },
    },
  });
  const handler = createExtractStartHandler(dependencies);

  const first = await handler(startRequest());
  const firstBody = await responseBody(first);
  const second = await handler(startRequest());
  const secondBody = await responseBody(second);

  assertEquals(first.status, 202);
  assertEquals(second.status, 202);
  assertEquals(firstBody, {
    job_id: JOB_ID,
    client_request_id: CLIENT_REQUEST_ID,
    protocol_version: "v2",
  });
  assertEquals(secondBody, firstBody);
  assertEquals(
    events.filter((event) => event.startsWith("storage:")).length,
    1,
  );
  assertEquals(
    events.filter((event) => event.startsWith("dispatch:")).length,
    1,
  );
  assert(
    events.indexOf(`reserve:${JOB_ID}`) < events.indexOf(`dispatch:${JOB_ID}`),
  );
  assertEquals(
    events.filter((event) => event === `reserve:${JOB_ID}`).length,
    2,
  );
});

Deno.test("parallel duplicate starts have one upload/dispatch winner and one stable public ID", async () => {
  const clock = new FakeClock();
  const events: string[] = [];
  let releaseReservations!: () => void;
  const bothAtReservation = new Promise<void>((resolve) => {
    releaseReservations = resolve;
  });
  let arrivals = 0;
  let winner: string | null = null;
  const defaults = baseDependencies(clock, events);
  const dependencies = baseDependencies(clock, events, {
    database: {
      readConsentTypes: defaults.database.readConsentTypes,
      async reserveStart(input) {
        arrivals += 1;
        if (arrivals === 2) releaseReservations();
        await bothAtReservation;
        if (!winner) {
          winner = input.proposedJobId;
          return {
            admitted: true,
            jobId: winner,
            created: true,
            intentMatches: true,
            uploadCompleted: false,
            uploadLeaseToken: LEASE_TOKEN,
            retryAfterSeconds: null,
          };
        }
        return {
          admitted: true,
          jobId: winner,
          created: false,
          intentMatches: true,
          uploadCompleted: false,
          uploadLeaseToken: null,
          retryAfterSeconds: null,
        };
      },
      completeUpload: defaults.database.completeUpload,
      markStartFailure: defaults.database.markStartFailure,
    },
  });
  const handler = createExtractStartHandler(dependencies);

  const [left, right] = await Promise.all([
    handler(startRequest()),
    handler(startRequest()),
  ]);
  const leftBody = await responseBody(left);
  const rightBody = await responseBody(right);

  assertEquals([left.status, right.status].sort(), [202, 503]);
  assertEquals(leftBody.job_id, winner);
  assertEquals(rightBody.job_id, winner);
  assertEquals(
    events.filter((event) => event.startsWith("storage:")).length,
    1,
  );
  assertEquals(
    events.filter((event) => event.startsWith("dispatch:")).length,
    1,
  );
});

Deno.test("atomic admission denial returns only a sanitized 429 before Storage", async () => {
  const clock = new FakeClock();
  const events: string[] = [];
  const defaults = baseDependencies(clock, events);
  const dependencies = baseDependencies(clock, events, {
    database: {
      readConsentTypes: defaults.database.readConsentTypes,
      async reserveStart() {
        events.push("capacity-denied");
        return {
          admitted: false,
          jobId: null,
          created: false,
          intentMatches: true,
          uploadCompleted: false,
          uploadLeaseToken: null,
          retryAfterSeconds: 60,
        };
      },
      completeUpload: defaults.database.completeUpload,
      markStartFailure: defaults.database.markStartFailure,
    },
  });

  const response = await createExtractStartHandler(dependencies)(
    startRequest(),
  );
  const body = await responseBody(response);

  assertEquals(response.status, 429);
  assertEquals(response.headers.get("Retry-After"), "60");
  assertEquals(
    response.headers.get("Access-Control-Expose-Headers"),
    "Retry-After",
  );
  assertEquals(body, {
    error: {
      code: "rate_limited",
      message: "The analysis service is at capacity. Please try again later.",
    },
  });
  assertEquals(
    events.filter((event) => event.startsWith("storage:")).length,
    0,
  );
  assertEquals(
    events.filter((event) => event.startsWith("dispatch:")).length,
    0,
  );
  assert(!JSON.stringify(body).includes(JOB_ID));
});

Deno.test("proposed backend caller ID rejects UUIDv1 and uppercase before reservation", async () => {
  for (
    const invalidJobId of [
      "22222222-2222-1222-8222-222222222222",
      LETTERED_JOB_ID.toUpperCase(),
    ]
  ) {
    const clock = new FakeClock();
    const events: string[] = [];
    const dependencies = baseDependencies(clock, events);

    const response = await createExtractStartHandler(dependencies)(
      startRequest(invalidJobId),
    );

    assertEquals(response.status, 400);
    assert(!events.some((event) => event.startsWith("reserve:")));
    assert(!events.some((event) => event.startsWith("storage:")));
    assert(!events.some((event) => event.startsWith("dispatch:")));
  }
});

Deno.test("start requires the browser-owned X-Job-ID before reservation", async () => {
  const clock = new FakeClock();
  const events: string[] = [];
  const request = startRequest();
  request.headers.delete("X-Job-ID");
  const response = await createExtractStartHandler(
    baseDependencies(clock, events),
  )(request);
  assertEquals(response.status, 400);
  assert(!events.some((event) => event.startsWith("reserve:")));
  assert(!events.some((event) => event.startsWith("storage:")));
  assert(!events.some((event) => event.startsWith("dispatch:")));
});

Deno.test("persistence timeout cannot start dispatch or failure cleanup afterward", async () => {
  const clock = new FakeClock();
  const events: string[] = [];
  const defaults = baseDependencies(clock, events);
  const dependencies = baseDependencies(clock, events, {
    storage: {
      async upload(input) {
        events.push(`storage:${input.path}`);
        clock.advance(109);
        return true;
      },
    },
    database: {
      readConsentTypes: defaults.database.readConsentTypes,
      reserveStart: defaults.database.reserveStart,
      async completeUpload(input, operation) {
        events.push(`complete:${input.jobId}`);
        assertEquals(operation.deadlineAt, 120);
        clock.advance(12);
        assert(operation.signal.aborted);
        return true;
      },
      markStartFailure: defaults.database.markStartFailure,
    },
  });

  const response = await createExtractStartHandler(dependencies)(
    startRequest(),
  );

  assertEquals(response.status, 503);
  assertEquals(clock.value, 121);
  assert(!events.some((event) => event.startsWith("dispatch:")));
  assert(!events.includes("mark-failure"));
  assert(!events.includes("cleanup"));
});

Deno.test("a dispatch await crossing only the monotonic total deadline cannot return 202", async () => {
  const clock = new FakeClock();
  const events: string[] = [];
  const dependencies = baseDependencies(clock, events, {
    transport: {
      async dispatch(input) {
        events.push(`dispatch:${input.jobId}`);
        // Simulate a wall-clock rollback/freeze while elapsed monotonic time
        // crosses both the work and total handler budgets.
        clock.advanceMonotonic(121);
        return { ok: true };
      },
    },
  });

  const response = await createExtractStartHandler(dependencies)(
    startRequest(),
  );

  assertEquals(response.status, 503);
  assertEquals(await responseBody(response), {
    error: SAFE_EDGE_ERRORS.processing_error,
    job_id: JOB_ID,
    client_request_id: CLIENT_REQUEST_ID,
  });
  assertEquals(clock.value, 0);
  assertEquals(clock.monotonicValue, 121);
});

Deno.test("failure persistence crossing the final deadline cannot fall back to accepted", async () => {
  const clock = new FakeClock();
  const events: string[] = [];
  const defaults = baseDependencies(clock, events);
  const dependencies = baseDependencies(clock, events, {
    transport: {
      async dispatch(input) {
        events.push(`dispatch:${input.jobId}`);
        return { ok: false, kind: "http", status: 400 };
      },
    },
    database: {
      readConsentTypes: defaults.database.readConsentTypes,
      reserveStart: defaults.database.reserveStart,
      completeUpload: defaults.database.completeUpload,
      async markStartFailure() {
        events.push("mark-failure");
        clock.advanceMonotonic(121);
        return "error";
      },
    },
  });

  const response = await createExtractStartHandler(dependencies)(
    startRequest(),
  );

  assertEquals(response.status, 503);
  assertEquals(await responseBody(response), {
    error: SAFE_EDGE_ERRORS.processing_error,
    job_id: JOB_ID,
    client_request_id: CLIENT_REQUEST_ID,
  });
  assert(events.includes("mark-failure"));
  assert(!events.includes("cleanup"));
});

Deno.test("start handler logs never expose UUID or digest canaries", async () => {
  const captured: string[] = [];
  const original = {
    log: console.log,
    warn: console.warn,
    error: console.error,
  };
  const capture = (...values: unknown[]) => {
    captured.push(values.map((value) => String(value)).join(" "));
  };
  console.log = capture;
  console.warn = capture;
  console.error = capture;
  try {
    const successClock = new FakeClock();
    const success = await createExtractStartHandler(
      baseDependencies(successClock, []),
    )(startRequest());
    assertEquals(success.status, 202);

    const rejectedClock = new FakeClock();
    const rejectedEvents: string[] = [];
    const rejected = await createExtractStartHandler(
      baseDependencies(rejectedClock, rejectedEvents, {
        transport: {
          async dispatch() {
            return { ok: false, kind: "http", status: 400 };
          },
        },
      }),
    )(startRequest());
    assertEquals(rejected.status, 502);
  } finally {
    console.log = original.log;
    console.warn = original.warn;
    console.error = original.error;
  }

  const serialized = captured.join("\n");
  for (
    const canary of [
      JOB_ID,
      CLIENT_REQUEST_ID,
      LEASE_TOKEN,
      DIGEST,
      "test-user",
    ]
  ) {
    assert(!serialized.includes(canary), `log leaked canary: ${canary}`);
  }
});
