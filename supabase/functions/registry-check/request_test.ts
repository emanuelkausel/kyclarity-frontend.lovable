import corporateFixture from "../../../tests/fixtures/current_contract/corporate.json" with {
  type: "json",
};
import currentRequestFixture from "../../../tests/fixtures/registry_contract/current_manual_request.json" with {
  type: "json",
};
import {
  parseRegistryEdgeSuccess,
  REGISTRY_CONTRACT_CURRENT,
  REGISTRY_CONTRACT_LEGACY,
} from "../_shared/registry_contract.ts";
import type { FetchLike } from "../_shared/bounded_fetch.ts";
import {
  createRegistryCheckHandler,
  REGISTRY_TOTAL_TIMEOUT_MS,
  type RegistryCheckHandlerDependencies,
} from "./handler.ts";
import {
  buildUpstreamBody,
  buildVersionedUpstreamBody,
  resolveRegistryContractVersion,
  sanitizeLookupNumber,
  validateUpstreamResponse,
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

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function isTestRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function backendValidatedCurrent(): Record<string, unknown> {
  return clone(corporateFixture.registry_check) as Record<string, unknown>;
}

function legacyFromValidatedCurrent(): Record<string, unknown> {
  const value = backendValidatedCurrent();
  for (
    const key of [
      "target_entity_id",
      "source_document_id",
      "requested_target_entity_id",
      "requested_source_document_id",
      "scope_binding_status",
    ]
  ) delete value[key];
  return value;
}

const scope = {
  requested_target_entity_id: "corporate-company-synthetic-target-1",
  requested_source_document_id: "document-synthetic-corporate-1",
};

Deno.test("browser contract discriminator is required, exact and stripped upstream", () => {
  const accepted = buildVersionedUpstreamBody({
    registry_contract_version: REGISTRY_CONTRACT_CURRENT,
    company_name: "Synthetic Version-Bound Company",
    requested_target_entity_id: scope.requested_target_entity_id,
    requested_source_document_id: scope.requested_source_document_id,
  }, REGISTRY_CONTRACT_CURRENT);
  assert(accepted.ok);
  assertEquals(accepted.contractVersion, REGISTRY_CONTRACT_CURRENT);
  assertEquals(
    Object.hasOwn(
      accepted.body as unknown as Record<string, unknown>,
      "registry_contract_version",
    ),
    false,
  );

  assertEquals(
    buildVersionedUpstreamBody({
      company_name: "Synthetic Missing Discriminator",
    }, REGISTRY_CONTRACT_CURRENT),
    { ok: false, code: "invalid_input", reason: "invalid_field" },
  );
  assertEquals(
    buildVersionedUpstreamBody({
      registry_contract_version: "future-v9",
      company_name: "Synthetic Unknown Discriminator",
    }, REGISTRY_CONTRACT_CURRENT),
    { ok: false, code: "invalid_input", reason: "invalid_field" },
  );
  assertEquals(
    buildVersionedUpstreamBody({
      registry_contract_version: REGISTRY_CONTRACT_LEGACY,
      company_name: "Synthetic Configuration Mismatch",
    }, REGISTRY_CONTRACT_CURRENT),
    { ok: false, code: "not_configured", reason: "contract_mismatch" },
  );
});

Deno.test("Current request preserves every public company and scope field", () => {
  const fixture = currentRequestFixture;
  const result = buildUpstreamBody({
    company_name: fixture.company.company_name,
    extracted_registration_number: fixture.company.registration_number,
    lookup_registration_number: fixture.lookup_registration_number,
    legal_form: fixture.company.legal_form,
    address: fixture.company.address,
    seat: fixture.company.seat,
    status: fixture.company.status,
    managing_directors: fixture.company.managing_directors,
    requested_target_entity_id: fixture.requested_target_entity_id,
    requested_source_document_id: fixture.requested_source_document_id,
  }, REGISTRY_CONTRACT_CURRENT);
  assert(result.ok);
  assertEquals(result.body, {
    lookup_registration_number: "619122z",
    company: {
      company_name: "Synthetic Target Company",
      registration_number: "SYNTHETIC-REG-0001",
      legal_form: "Synthetic Company Form",
      address: "Synthetic Company Avenue 2, Test City",
      seat: "Test City",
      status: "active",
      managing_directors: ["Synthetic Managing Director"],
    },
    target_entity_id: scope.requested_target_entity_id,
    source_document_id: scope.requested_source_document_id,
    requested_target_entity_id: scope.requested_target_entity_id,
    requested_source_document_id: scope.requested_source_document_id,
  });
});

Deno.test("Legacy mode is explicit and never sends unknown scope fields", () => {
  assertEquals(
    resolveRegistryContractVersion("legacy-v1"),
    REGISTRY_CONTRACT_LEGACY,
  );
  assertEquals(resolveRegistryContractVersion("unsupported"), null);
  const result = buildUpstreamBody({
    company_name: "Synthetic Legacy Company",
    managing_directors: ["Synthetic Legacy Director"],
  }, REGISTRY_CONTRACT_LEGACY);
  assert(result.ok);
  assertEquals(Object.keys(result.body).sort(), [
    "company",
    "lookup_registration_number",
  ]);
  assertEquals(result.body.company.managing_directors, [
    "Synthetic Legacy Director",
  ]);
  assertEquals(result.scope, {
    requested_target_entity_id: null,
    requested_source_document_id: null,
  });

  assertEquals(
    buildUpstreamBody({
      company_name: "Synthetic Legacy Company",
      ...scope,
    }, REGISTRY_CONTRACT_LEGACY),
    {
      ok: false,
      code: "invalid_input",
      reason: "invalid_field",
    },
  );
});

Deno.test("request mapping rejects unknown fields and exact backend length violations", () => {
  assertEquals(
    buildUpstreamBody({
      company_name: "Synthetic Company",
      injected_field: "x",
    }, REGISTRY_CONTRACT_CURRENT),
    { ok: false, code: "invalid_input", reason: "invalid_field" },
  );
  assertEquals(
    buildUpstreamBody(
      { company_name: "x".repeat(301) },
      REGISTRY_CONTRACT_CURRENT,
    ),
    { ok: false, code: "invalid_input", reason: "invalid_field" },
  );
  assertEquals(
    buildUpstreamBody(
      { company_name: "Synthetic", legal_form: "x".repeat(81) },
      REGISTRY_CONTRACT_CURRENT,
    ),
    { ok: false, code: "invalid_input", reason: "invalid_field" },
  );
  // Pydantic max_length counts code points, not UTF-16 code units.
  const unicodeCompany = "𐐀".repeat(300);
  const unicodeResult = buildUpstreamBody(
    { company_name: unicodeCompany },
    REGISTRY_CONTRACT_CURRENT,
  );
  assert(unicodeResult.ok);
  assertEquals(unicodeResult.body.company.company_name, unicodeCompany);
  assert(!Object.hasOwn(unicodeResult.body.company, "managing_directors"));
  assertEquals(
    buildUpstreamBody(
      { company_name: "Synthetic", managing_directors: null },
      REGISTRY_CONTRACT_CURRENT,
    ),
    { ok: false, code: "invalid_input", reason: "invalid_field" },
  );
});

Deno.test("lookup normalization never rewrites extracted evidence", () => {
  const result = buildUpstreamBody({
    company_name: "Synthetic Company",
    extracted_registration_number: "FN 006191 22",
    lookup_registration_number: "006191z",
  }, REGISTRY_CONTRACT_CURRENT);
  assert(result.ok);
  assertEquals(result.body.company.registration_number, "FN 006191 22");
  assertEquals(result.body.lookup_registration_number, "6191z");
  assertEquals(sanitizeLookupNumber("0000000001a"), "1a");
  assertEquals(sanitizeLookupNumber("000a"), false);
  assertEquals(sanitizeLookupNumber("12 345a"), false);
  assertEquals(sanitizeLookupNumber(`${" ".repeat(63)}1a`), false);
  assertEquals(sanitizeLookupNumber("6191222"), false);
});

Deno.test("document scope is sent only when supplied by the active selection", () => {
  const ambiguousDocuments = buildUpstreamBody({
    company_name: "Synthetic Company",
    requested_target_entity_id: "synthetic-target-scope-a",
    requested_source_document_id: null,
  }, REGISTRY_CONTRACT_CURRENT);
  assert(ambiguousDocuments.ok);
  assertEquals(ambiguousDocuments.scope, {
    requested_target_entity_id: "synthetic-target-scope-a",
    requested_source_document_id: null,
  });
  assertEquals(
    (ambiguousDocuments.body as unknown as Record<string, unknown>)
      .requested_source_document_id,
    null,
  );
});

Deno.test("Pydantic-validated Current roundtrip preserves nested public data", () => {
  const parsed = validateUpstreamResponse(
    backendValidatedCurrent(),
    REGISTRY_CONTRACT_CURRENT,
    scope,
  );
  assert(parsed?.contract_version === REGISTRY_CONTRACT_CURRENT);
  assertEquals(parsed.response.matched_record?.managing_directors, [
    "Synthetic Managing Director",
  ]);
  assertEquals(parsed.response.source_snapshot?.observations.length, 1);
  assertEquals(
    parsed.response.source_snapshot?.observations[0].metadata?.jurisdiction,
    "XY",
  );
  assertEquals(parsed.response.contradictions[0].observation_references, [
    "synthetic-registry-observation-1",
  ]);
});

Deno.test("wrong target or document scope is quarantined", () => {
  const wrongTarget = backendValidatedCurrent();
  wrongTarget.target_entity_id = "synthetic-target-scope-b";
  wrongTarget.requested_target_entity_id = "synthetic-target-scope-b";
  assertEquals(
    validateUpstreamResponse(wrongTarget, REGISTRY_CONTRACT_CURRENT, scope),
    null,
  );

  const wrongDocument = backendValidatedCurrent();
  wrongDocument.source_document_id = "document-synthetic-other";
  wrongDocument.requested_source_document_id = "document-synthetic-other";
  assertEquals(
    validateUpstreamResponse(wrongDocument, REGISTRY_CONTRACT_CURRENT, scope),
    null,
  );
});

Deno.test("both unverified and server_bound exact Current scope are accepted", () => {
  const unverified = backendValidatedCurrent();
  unverified.scope_binding_status = "unverified";
  assert(
    validateUpstreamResponse(unverified, REGISTRY_CONTRACT_CURRENT, scope),
  );
  assert(
    validateUpstreamResponse(
      backendValidatedCurrent(),
      REGISTRY_CONTRACT_CURRENT,
      scope,
    ),
  );
});

Deno.test("partial scope and boolean/request-count divergence fail closed", () => {
  const partial = backendValidatedCurrent();
  delete partial.requested_source_document_id;
  assertEquals(
    validateUpstreamResponse(partial, REGISTRY_CONTRACT_CURRENT, scope),
    null,
  );

  const falseZero = backendValidatedCurrent();
  falseZero.provider_request_count = 1;
  falseZero.automatic_verification_attempted = false;
  assertEquals(
    validateUpstreamResponse(falseZero, REGISTRY_CONTRACT_CURRENT, scope),
    null,
  );

  const trueZero = backendValidatedCurrent();
  trueZero.provider_request_count = 0;
  trueZero.automatic_verification_attempted = true;
  assertEquals(
    validateUpstreamResponse(trueZero, REGISTRY_CONTRACT_CURRENT, scope),
    null,
  );
});

Deno.test("matched_record and source_snapshot are closed strict objects", () => {
  const extraMatched = backendValidatedCurrent();
  (extraMatched.matched_record as Record<string, unknown>).provider_secret =
    "must-not-cross";
  assertEquals(
    validateUpstreamResponse(extraMatched, REGISTRY_CONTRACT_CURRENT, scope),
    null,
  );

  const droppedObservations = backendValidatedCurrent();
  delete (droppedObservations.source_snapshot as Record<string, unknown>)
    .observations;
  assertEquals(
    validateUpstreamResponse(
      droppedObservations,
      REGISTRY_CONTRACT_CURRENT,
      scope,
    ),
    null,
  );
});

Deno.test("Pydantic-materialized FactLayer may be empty or partial", () => {
  const emptyAndPartial = backendValidatedCurrent();
  emptyAndPartial.extracted_facts = {};
  emptyAndPartial.registry_observations = {
    company_name: "Synthetic Target Company",
  };
  emptyAndPartial.resolved_verified_facts = {};
  assert(
    validateUpstreamResponse(emptyAndPartial, REGISTRY_CONTRACT_CURRENT, scope),
  );

  const preMaterializedNull = backendValidatedCurrent();
  preMaterializedNull.resolved_verified_facts = { registration_number: null };
  assertEquals(
    validateUpstreamResponse(
      preMaterializedNull,
      REGISTRY_CONTRACT_CURRENT,
      scope,
    ),
    null,
  );
});

Deno.test("Pydantic-materialized datetimes accept Z, offset and naive forms only with real dates", () => {
  for (
    const retrievedAt of [
      "2026-01-02T03:04:05Z",
      "2026-01-02T04:34:05+01:30",
      "2026-01-02T03:04:05",
      "2026-01-02T03:04:05.100000Z",
    ]
  ) {
    const response = backendValidatedCurrent();
    (response.source_snapshot as Record<string, unknown>).retrieved_at =
      retrievedAt;
    assert(
      validateUpstreamResponse(response, REGISTRY_CONTRACT_CURRENT, scope),
      retrievedAt,
    );
  }

  // Pydantic accepts date-only input but model_dump(mode="json") materializes
  // it as midnight with a T separator. A date-only backend wire value is not a
  // materialized RegistryCheckResult and therefore fails this boundary.
  for (const retrievedAt of ["2026-01-02", "2026-02-30T03:04:05Z"]) {
    const response = backendValidatedCurrent();
    (response.source_snapshot as Record<string, unknown>).retrieved_at =
      retrievedAt;
    assertEquals(
      validateUpstreamResponse(response, REGISTRY_CONTRACT_CURRENT, scope),
      null,
    );
  }
});

Deno.test("Legacy response is accepted only for an unscoped legacy request", () => {
  const legacy = legacyFromValidatedCurrent();
  assertEquals(
    validateUpstreamResponse(legacy, REGISTRY_CONTRACT_LEGACY, scope),
    null,
  );
  const unscoped = {
    requested_target_entity_id: null,
    requested_source_document_id: null,
  };
  const parsed = validateUpstreamResponse(
    legacy,
    REGISTRY_CONTRACT_LEGACY,
    unscoped,
  );
  assertEquals(parsed?.contract_version, REGISTRY_CONTRACT_LEGACY);

  assertEquals(
    parseRegistryEdgeSuccess({
      contract_version: REGISTRY_CONTRACT_LEGACY,
      response: legacy,
    }, scope),
    null,
  );
  assertEquals(
    validateUpstreamResponse(legacy, REGISTRY_CONTRACT_LEGACY, {
      requested_target_entity_id: "",
      requested_source_document_id: null,
    }),
    null,
  );

  // The immediately preceding schema exposed these fields but did not yet
  // impose Current's mechanical relationship between them.
  legacy.automatic_verification_attempted = false;
  legacy.provider_request_count = 1;
  assert(validateUpstreamResponse(legacy, REGISTRY_CONTRACT_LEGACY, unscoped));
});

const HANDLER_ENV: Readonly<Record<string, string>> = {
  SUPABASE_URL: "https://synthetic-project.invalid",
  SUPABASE_SERVICE_ROLE_KEY: "synthetic-service-role-key",
  KYCLARITY_API_KEY: "synthetic-backend-key",
  KYCLARITY_BACKEND_URL: "https://synthetic-backend.invalid",
  KYCLARITY_REGISTRY_CONTRACT_VERSION: REGISTRY_CONTRACT_CURRENT,
};
const HANDLER_REQUEST_ID = "synthetic-registry-request-id";
const PRIVATE_CANARY = "SYNTHETIC_PRIVATE_REGISTRY_CANARY";

function inputBody(): string {
  return JSON.stringify({
    registry_contract_version: REGISTRY_CONTRACT_CURRENT,
    company_name: currentRequestFixture.company.company_name,
    requested_target_entity_id: scope.requested_target_entity_id,
    requested_source_document_id: scope.requested_source_document_id,
  });
}

function registryRequest(
  body: BodyInit | null = inputBody(),
  options: { signal?: AbortSignal; contentLength?: string } = {},
): Request {
  const headers = new Headers({
    Authorization: "Bearer synthetic.browser.token",
    "Content-Type": "application/json",
  });
  if (options.contentLength !== undefined) {
    headers.set("Content-Length", options.contentLength);
  }
  return new Request("https://synthetic-edge.invalid/registry-check", {
    method: "POST",
    headers,
    body,
    signal: options.signal,
  });
}

function requestUrl(input: RequestInfo | URL): string {
  return input instanceof Request ? input.url : String(input);
}

function authResponse(): Response {
  return new Response(
    JSON.stringify({
      id: "11111111-1111-1111-1111-111111111111",
    }),
    {
      status: 200,
      headers: { "Content-Type": "application/json" },
    },
  );
}

function successfulFetcher(
  upstream: (init?: RequestInit) => Response | Promise<Response>,
): FetchLike {
  return (input, init) =>
    requestUrl(input).endsWith("/auth/v1/user")
      ? Promise.resolve(authResponse())
      : Promise.resolve(upstream(init));
}

function testHandler(
  fetcher: FetchLike,
  limits: RegistryCheckHandlerDependencies["limits"] = {},
) {
  return createRegistryCheckHandler({
    fetcher,
    getEnv: (name) => HANDLER_ENV[name],
    requestId: () => HANDLER_REQUEST_ID,
    limits,
  });
}

async function assertPublicError(
  response: Response,
  status: number,
  code: string,
): Promise<string> {
  assertEquals(response.status, status);
  const text = await response.text();
  const payload = JSON.parse(text) as Record<string, unknown>;
  assert(isTestRecord(payload.error));
  assertEquals(payload.error.code, code);
  assertEquals(Object.keys(payload.error).sort(), [
    "code",
    "message",
    "request_id",
  ]);
  assertEquals(payload.error.request_id, HANDLER_REQUEST_ID);
  return text;
}

Deno.test("registry handler production budget begins at entry and is below 120 seconds", () => {
  assert(REGISTRY_TOTAL_TIMEOUT_MS <= 120_000);
  assertEquals(REGISTRY_TOTAL_TIMEOUT_MS, 50_000);
});

Deno.test("registry authentication uses a real abort deadline", async () => {
  let authSignal: AbortSignal | undefined;
  const fetcher: FetchLike = (input, init) => {
    assert(requestUrl(input).endsWith("/auth/v1/user"));
    authSignal = init?.signal ?? undefined;
    return new Promise<Response>((_resolve, reject) => {
      const rejectOnAbort = () =>
        reject(new DOMException(PRIVATE_CANARY, "AbortError"));
      authSignal?.addEventListener("abort", rejectOnAbort, { once: true });
      if (authSignal?.aborted) rejectOnAbort();
    });
  };
  const response = await testHandler(fetcher, {
    totalTimeoutMs: 100,
    authTimeoutMs: 20,
  })(registryRequest());
  const publicBody = await assertPublicError(response, 504, "timeout");
  assert(authSignal?.aborted, "auth request was not aborted");
  assert(!publicBody.includes(PRIVATE_CANARY));
});

Deno.test("registry request rejects an oversized chunked stream and cancels it", async () => {
  let canceled = false;
  let upstreamCalls = 0;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array([1, 2, 3, 4]));
      controller.enqueue(new Uint8Array([5, 6, 7, 8, 9]));
    },
    cancel() {
      canceled = true;
    },
  });
  const fetcher = successfulFetcher(() => {
    upstreamCalls++;
    return new Response("{}", { status: 200 });
  });
  const response = await testHandler(fetcher, {
    totalTimeoutMs: 100,
    requestBodyTimeoutMs: 50,
    maxRequestBodyBytes: 8,
  })(registryRequest(stream));
  await assertPublicError(response, 400, "invalid_input");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert(canceled, "oversized request stream was not canceled");
  assertEquals(upstreamCalls, 0);
});

Deno.test("registry request rejects declared oversize and cancels its body", async () => {
  let canceled = false;
  const stream = new ReadableStream<Uint8Array>({
    pull() {
      return new Promise<void>(() => undefined);
    },
    cancel() {
      canceled = true;
    },
  });
  const response = await testHandler(
    successfulFetcher(() => {
      throw new Error("upstream must not run");
    }),
    {
      maxRequestBodyBytes: 8,
    },
  )(registryRequest(stream, { contentLength: "9" }));
  await assertPublicError(response, 400, "invalid_input");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert(canceled, "declared oversize body was not canceled");
});

Deno.test("registry upstream headers cannot escape the body deadline", async () => {
  let upstreamSignal: AbortSignal | undefined;
  let canceled = false;
  const fetcher = successfulFetcher((init) => {
    upstreamSignal = init?.signal ?? undefined;
    return new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("{"));
        },
        cancel() {
          canceled = true;
        },
      }),
      { status: 200 },
    );
  });
  const response = await testHandler(fetcher, {
    totalTimeoutMs: 100,
    upstreamTimeoutMs: 20,
  })(registryRequest());
  await assertPublicError(response, 504, "timeout");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert(upstreamSignal?.aborted, "upstream body signal was not aborted");
  assert(canceled, "hanging upstream body was not canceled");
});

Deno.test("registry upstream body has a hard streamed byte ceiling", async () => {
  let canceled = false;
  const fetcher = successfulFetcher(() =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(20));
          controller.enqueue(new Uint8Array(20));
        },
        cancel() {
          canceled = true;
        },
      }),
      { status: 200 },
    )
  );
  const response = await testHandler(fetcher, {
    totalTimeoutMs: 100,
    upstreamTimeoutMs: 50,
    maxUpstreamResponseBytes: 32,
  })(registryRequest());
  await assertPublicError(response, 502, "invalid_response");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert(canceled, "oversized upstream stream was not canceled");
});

Deno.test("request abort during upstream JSON consumption is sanitized", async () => {
  const requestController = new AbortController();
  let upstreamSignal: AbortSignal | undefined;
  const fetcher = successfulFetcher((init) => {
    upstreamSignal = init?.signal ?? undefined;
    const response = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            new TextEncoder().encode(`{"private":"${PRIVATE_CANARY}`),
          );
        },
      }),
      { status: 200 },
    );
    setTimeout(() => requestController.abort(), 10);
    return response;
  });
  const response = await testHandler(fetcher, {
    totalTimeoutMs: 200,
    upstreamTimeoutMs: 100,
  })(registryRequest(inputBody(), { signal: requestController.signal }));
  const publicBody = await assertPublicError(response, 504, "timeout");
  assert(upstreamSignal?.aborted);
  assert(!publicBody.includes(PRIVATE_CANARY));
});

Deno.test("malformed upstream JSON and private transport errors never cross the boundary", async () => {
  const originalError = console.error;
  const logArguments: unknown[][] = [];
  console.error = (...arguments_: unknown[]) => logArguments.push(arguments_);
  try {
    const malformed = await testHandler(
      successfulFetcher(() =>
        new Response(`{"private":"${PRIVATE_CANARY}`, { status: 200 })
      ),
    )(registryRequest());
    const malformedBody = await assertPublicError(
      malformed,
      502,
      "invalid_response",
    );
    assert(!malformedBody.includes(PRIVATE_CANARY));

    const transport = await testHandler(successfulFetcher(() => {
      throw new Error(PRIVATE_CANARY);
    }))(registryRequest());
    const transportBody = await assertPublicError(
      transport,
      502,
      "upstream_error",
    );
    assert(!transportBody.includes(PRIVATE_CANARY));
    assert(!JSON.stringify(logArguments).includes(PRIVATE_CANARY));
    assert(!JSON.stringify(logArguments).includes(HANDLER_REQUEST_ID));
  } finally {
    console.error = originalError;
  }
});

Deno.test("authenticated missing backend configuration preserves not_configured", async () => {
  let upstreamCalls = 0;
  const handler = createRegistryCheckHandler({
    fetcher: successfulFetcher(() => {
      upstreamCalls++;
      return new Response("{}", { status: 200 });
    }),
    getEnv: (name) =>
      name === "KYCLARITY_API_KEY" ? undefined : HANDLER_ENV[name],
    requestId: () => HANDLER_REQUEST_ID,
  });
  const response = await handler(registryRequest());
  await assertPublicError(response, 500, "not_configured");
  assertEquals(upstreamCalls, 0);
});

Deno.test("registry phase timer covers body parsing and is cleared after success", async () => {
  const bytes = new TextEncoder().encode(
    JSON.stringify(backendValidatedCurrent()),
  );
  let upstreamSignal: AbortSignal | undefined;
  let liveWhileReading = false;
  const fetcher = successfulFetcher((init) => {
    upstreamSignal = init?.signal ?? undefined;
    return new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          setTimeout(() => {
            liveWhileReading = upstreamSignal?.aborted === false;
            controller.enqueue(bytes);
            controller.close();
          }, 15);
        },
      }),
      { status: 200 },
    );
  });
  const response = await testHandler(fetcher, {
    totalTimeoutMs: 200,
    upstreamTimeoutMs: 60,
  })(registryRequest());
  assertEquals(response.status, 200);
  assert(liveWhileReading, "phase signal expired before body completion");
  await new Promise((resolve) => setTimeout(resolve, 70));
  assert(
    upstreamSignal?.aborted === false,
    "completed phase timer was not cleared",
  );
});

Deno.test("registry phases share one absolute handler deadline", async () => {
  const startedAt = Date.now();
  let authSignal: AbortSignal | undefined;
  let upstreamSignal: AbortSignal | undefined;
  let upstreamStartedAt = 0;
  let upstreamAbortedAt = 0;
  const fetcher: FetchLike = async (input, init) => {
    if (requestUrl(input).endsWith("/auth/v1/user")) {
      authSignal = init?.signal ?? undefined;
      await new Promise((resolve) => setTimeout(resolve, 250));
      return authResponse();
    }
    upstreamStartedAt = Date.now();
    upstreamSignal = init?.signal ?? undefined;
    return await new Promise<Response>((_resolve, reject) => {
      const rejectOnAbort = () => {
        upstreamAbortedAt = Date.now();
        reject(new DOMException("aborted", "AbortError"));
      };
      upstreamSignal?.addEventListener("abort", rejectOnAbort, { once: true });
      if (upstreamSignal?.aborted) rejectOnAbort();
    });
  };
  const response = await testHandler(fetcher, {
    totalTimeoutMs: 400,
    authTimeoutMs: 300,
    upstreamTimeoutMs: 350,
  })(registryRequest());
  const elapsedMs = Date.now() - startedAt;
  const upstreamLifetimeMs = upstreamAbortedAt - upstreamStartedAt;
  await assertPublicError(response, 504, "timeout");
  assert(authSignal instanceof AbortSignal);
  assert(upstreamSignal?.aborted);
  assert(
    upstreamLifetimeMs > 0 && upstreamLifetimeMs < 260,
    `upstream phase received a fresh deadline (${upstreamLifetimeMs}ms)`,
  );
  assert(
    elapsedMs < 520,
    `phase reset the absolute handler deadline (${elapsedMs}ms)`,
  );
});
