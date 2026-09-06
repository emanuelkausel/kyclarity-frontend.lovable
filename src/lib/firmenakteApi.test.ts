import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import corporateFixture from "../../tests/fixtures/current_contract/corporate.json";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(async () => ({
        data: { session: { access_token: "synthetic-session-token" } },
      })),
    },
  },
}));

import { checkFirmenakte, isRegistryEdgeError } from "./firmenakteApi";
import type { RegistryCheckInput } from "./firmenakteTypes";
import { supabase } from "@/integrations/supabase/client";
import { REGISTRY_CONTRACT_CURRENT } from "../../supabase/functions/_shared/registry_contract.ts";

const scopedInput: RegistryCheckInput = {
  registry_contract_version: REGISTRY_CONTRACT_CURRENT,
  company_name: "Synthetic Target Company",
  extracted_registration_number: "SYNTHETIC-REG-0001",
  lookup_registration_number: "619122z",
  legal_form: "Synthetic Company Form",
  address: "Synthetic Company Avenue 2, Test City",
  seat: "Test City",
  status: "active",
  managing_directors: ["Synthetic Managing Director"],
  requested_target_entity_id: "corporate-company-synthetic-target-1",
  requested_source_document_id: "document-synthetic-corporate-1",
};

function edgeResponse(response: unknown) {
  return new Response(JSON.stringify({ contract_version: "current-v2", response }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function errorResponse(status: number, body?: unknown): Response {
  return new Response(
    body === undefined ? null : typeof body === "string" ? body : JSON.stringify(body),
    { status, headers: { "Content-Type": "application/json" } },
  );
}

beforeEach(() => {
  vi.mocked(supabase.auth.getSession).mockResolvedValue({
    data: { session: { access_token: "synthetic-session-token" } },
  } as never);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("manual Firmenakte browser/Edge roundtrip", () => {
  it("sends directors and the exact active target/document scope and preserves the response", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      edgeResponse(corporateFixture.registry_check));
    vi.stubGlobal("fetch", fetchMock);

    const result = await checkFirmenakte(scopedInput);
    expect(result.matched_record?.managing_directors).toEqual([
      "Synthetic Managing Director",
    ]);
    expect(result.source_snapshot?.observations[0].evidence_locator?.field_path)
      .toBe("synthetic.company.registration_number");

    expect(fetchMock).toHaveBeenCalledOnce();
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(JSON.parse(init.body as string)).toEqual(scopedInput);
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("fails closed when the Edge response belongs to another active target", async () => {
    const wrongScope = structuredClone(corporateFixture.registry_check);
    wrongScope.target_entity_id = "synthetic-other-target";
    wrongScope.requested_target_entity_id = "synthetic-other-target";
    vi.stubGlobal("fetch", vi.fn(async () => edgeResponse(wrongScope)));

    await expect(checkFirmenakte(scopedInput)).rejects.toSatisfy(
      (error: unknown) => isRegistryEdgeError(error) && error.code === "invalid_response",
    );
  });

  it("rejects an unscoped response from a different request contract", async () => {
    const legacy = structuredClone(corporateFixture.registry_check) as Record<
      string,
      unknown
    >;
    for (const field of [
      "target_entity_id",
      "source_document_id",
      "requested_target_entity_id",
      "requested_source_document_id",
      "scope_binding_status",
    ]) delete legacy[field];
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      contract_version: "legacy-v1",
      response: legacy,
    }), { status: 200, headers: { "Content-Type": "application/json" } })));

    await expect(checkFirmenakte({
      ...scopedInput,
      requested_target_entity_id: null,
      requested_source_document_id: null,
    })).rejects.toSatisfy(
      (error: unknown) =>
        isRegistryEdgeError(error) && error.code === "invalid_response",
    );
  });

  it("never starts fetch when the target is aborted during session lookup", async () => {
    const pendingSession = deferred<{
      data: { session: { access_token: string } };
    }>();
    vi.mocked(supabase.auth.getSession).mockReturnValueOnce(pendingSession.promise as never);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const controller = new AbortController();

    const request = checkFirmenakte(scopedInput, controller.signal);
    controller.abort();
    pendingSession.resolve({
      data: { session: { access_token: "synthetic-late-session-token" } },
    });

    await expect(request).rejects.toSatisfy(
      (error: unknown) => isRegistryEdgeError(error) && error.code === "network_error",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("preserves the allowlisted 500 not_configured classification", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => errorResponse(500, {
      error: {
        code: "not_configured",
        message: "Registry check is not configured.",
        request_id: "synthetic-request-id",
      },
    })));

    await expect(checkFirmenakte(scopedInput)).rejects.toEqual({
      code: "not_configured",
      status: 500,
    });
  });

  it("maps an unknown 500 code to upstream_error without exposing its body", async () => {
    const secretCanary = "SYNTHETIC-RAW-DETAIL-MUST-NOT-ESCAPE";
    vi.stubGlobal("fetch", vi.fn(async () => errorResponse(500, {
      error: {
        code: "foreign_provider_exception",
        message: secretCanary,
        request_id: "synthetic-request-id",
      },
    })));

    const error = await checkFirmenakte(scopedInput).catch((caught: unknown) => caught);
    expect(error).toEqual({ code: "upstream_error", status: 500 });
    expect(JSON.stringify(error)).not.toContain(secretCanary);
    expect(isRegistryEdgeError(error)).toBe(true);
    expect(isRegistryEdgeError({ code: "foreign_provider_exception", status: 500 }))
      .toBe(false);
  });

  it("fails closed for malformed and status-inconsistent 500 bodies", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(errorResponse(500, "{not-json"))
      .mockResolvedValueOnce(errorResponse(500, {
        error: {
          code: "invalid_response",
          message: "Unexpected provider response.",
          request_id: "synthetic-request-id",
        },
      }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(checkFirmenakte(scopedInput)).rejects.toEqual({
      code: "upstream_error",
      status: 500,
    });
    await expect(checkFirmenakte(scopedInput)).rejects.toEqual({
      code: "upstream_error",
      status: 500,
    });
  });

  it.each([502, 503])("maps an empty %i response to upstream_error", async (status) => {
    vi.stubGlobal("fetch", vi.fn(async () => errorResponse(status)));

    await expect(checkFirmenakte(scopedInput)).rejects.toEqual({
      code: "upstream_error",
      status,
    });
  });

  it("accepts a known sanitized provider-response error but drops raw details", async () => {
    const secretCanary = "SYNTHETIC-PROVIDER-STACK-TRACE";
    vi.stubGlobal("fetch", vi.fn(async () => errorResponse(502, {
      error: {
        code: "invalid_response",
        message: "Unexpected provider response.",
        request_id: "synthetic-request-id",
        raw_details: secretCanary,
      },
    })));

    const error = await checkFirmenakte(scopedInput).catch((caught: unknown) => caught);
    expect(error).toEqual({ code: "invalid_response", status: 502 });
    expect(JSON.stringify(error)).not.toContain(secretCanary);
  });

  it("rejects an oversized not_configured body before trusting its code", async () => {
    const oversized = "SYNTHETIC-PADDING-".repeat(300);
    vi.stubGlobal("fetch", vi.fn(async () => errorResponse(500, {
      error: {
        code: "not_configured",
        message: oversized,
        request_id: "synthetic-request-id",
      },
    })));

    await expect(checkFirmenakte(scopedInput)).rejects.toEqual({
      code: "upstream_error",
      status: 500,
    });
  });

  it("keeps the caller abort wired through bounded response-body processing", async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const requestSignal = init?.signal as AbortSignal;
      const body = new ReadableStream<Uint8Array>({
        start(streamController) {
          requestSignal.addEventListener("abort", () => {
            streamController.error(new DOMException("aborted", "AbortError"));
          });
        },
      });
      return new Response(body, { status: 500 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const request = checkFirmenakte(scopedInput, controller.signal);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    const requestSignal = (fetchMock.mock.calls[0][1] as RequestInit).signal as AbortSignal;
    controller.abort();

    await expect(request).rejects.toEqual({ code: "upstream_error", status: 500 });
    expect(requestSignal.aborted).toBe(true);
  });

  it("does not await a hostile response stream's never-settling cancel", async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn(async () => new Response(
      new ReadableStream<Uint8Array>({
        pull: () => new Promise<void>(() => undefined),
        cancel: () => new Promise<void>(() => undefined),
      }),
      { status: 500 },
    ));
    vi.stubGlobal("fetch", fetchMock);

    const request = checkFirmenakte(scopedInput, controller.signal)
      .catch((error: unknown) => error);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    controller.abort();
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const outcome = await Promise.race([
      request,
      new Promise<"still-pending">((resolve) => {
        timeoutId = setTimeout(() => resolve("still-pending"), 500);
      }),
    ]);
    clearTimeout(timeoutId);

    expect(outcome).toEqual({ code: "upstream_error", status: 500 });
  });
});
