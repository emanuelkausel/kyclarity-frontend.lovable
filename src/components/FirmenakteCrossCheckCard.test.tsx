import { Profiler, type ReactNode } from "react";
import {
  act,
  create,
  type ReactTestInstance,
  type ReactTestRenderer,
} from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import corporateFixture from "../../tests/fixtures/current_contract/corporate.json";
import { REGISTRY_CONTRACT_CURRENT } from "../../supabase/functions/_shared/registry_contract.ts";
import { normalizeEmbeddedRegistryCheck } from "@/lib/firmenakte";
import type { RegistryCheckInput, RegistryCheckResponse } from "@/lib/firmenakteTypes";
import { createFirmenakteRequestFingerprint } from "@/lib/firmenakteRequestIdentity";

vi.mock("framer-motion", () => ({
  motion: {
    div: ({ children }: { children?: ReactNode }) => children,
  },
}));

vi.mock("@/contexts/LanguageContext", () => ({
  useLanguage: () => ({ language: "en" }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(async () => ({
        data: { session: { access_token: "synthetic-session-token" } },
      })),
    },
  },
}));

import { FirmenakteCrossCheckCard } from "./FirmenakteCrossCheckCard";
import { AutomaticFirmenakteCard } from "./AutomaticFirmenakteCard";
import { supabase } from "@/integrations/supabase/client";

const fixtureRegistryCheck = normalizeEmbeddedRegistryCheck(corporateFixture.registry_check);
if (!fixtureRegistryCheck) throw new Error("synthetic registry fixture is invalid");

const baseTarget: RegistryCheckInput = {
  registry_contract_version: REGISTRY_CONTRACT_CURRENT,
  company_name: "Synthetic Target Company",
  extracted_registration_number: "619122z",
  lookup_registration_number: "619122z",
  legal_form: "Synthetic Company Form",
  address: "Synthetic Company Avenue 2, Test City",
  seat: "Test City",
  status: "active",
  managing_directors: ["Synthetic Managing Director"],
  requested_target_entity_id: "corporate-company-synthetic-target-1",
  requested_source_document_id: "document-synthetic-corporate-1",
};

function requestKey(target: RegistryCheckInput): string {
  return createFirmenakteRequestFingerprint({
    extractionContract: "current",
    targetScopeId: baseTarget.requested_target_entity_id!,
    sourceDocumentId: baseTarget.requested_source_document_id!,
    input: target,
  });
}

function registryResponseWithDistinctTimestamps(): RegistryCheckResponse {
  if (!fixtureRegistryCheck.source_snapshot) {
    throw new Error("synthetic registry fixture has no source snapshot");
  }
  return {
    ...structuredClone(fixtureRegistryCheck),
    source_snapshot: {
      ...structuredClone(fixtureRegistryCheck.source_snapshot),
      effective_at: "2031-01-02T03:04:05Z",
      retrieved_at: "2042-01-02T03:04:05Z",
    },
  };
}

function edgeSuccess(response: RegistryCheckResponse = fixtureRegistryCheck): Response {
  return new Response(JSON.stringify({
    contract_version: REGISTRY_CONTRACT_CURRENT,
    response,
  }), {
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

function textOf(value: unknown): string {
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map(textOf).join(" ");
  if (value && typeof value === "object" && "children" in value) {
    return textOf((value as { children?: unknown }).children);
  }
  return "";
}

function renderedText(renderer: ReactTestRenderer): string {
  return textOf(renderer.toJSON());
}

function findButton(renderer: ReactTestRenderer): ReactTestInstance {
  return renderer.root.findByType("button");
}

function companyInput(renderer: ReactTestRenderer): ReactTestInstance {
  return renderer.root.findAllByType("input")
    .find((input) => input.props.id === "fa-company")!;
}

function registrationInput(renderer: ReactTestRenderer): ReactTestInstance {
  return renderer.root.findAllByType("input")
    .find((input) => input.props.id === "fa-extracted-number")!;
}

function lookupInput(renderer: ReactTestRenderer): ReactTestInstance {
  return renderer.root.findAllByType("input")
    .find((input) => input.props.id === "fa-lookup-number")!;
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

describe("manual Firmenakte React lifecycle", () => {
  it.each(["", "synthetic-invalid-fn", "123456"])(
    "does not run with invalid or empty Austrian FN %j",
    async (registrationNumber) => {
      const fetchMock = vi.fn();
      const getSessionMock = vi.mocked(supabase.auth.getSession);
      getSessionMock.mockClear();
      vi.stubGlobal("fetch", fetchMock);
      const target = {
        ...baseTarget,
        extracted_registration_number: registrationNumber,
        lookup_registration_number: registrationNumber,
      };
      let renderer!: ReactTestRenderer;

      await act(async () => {
        renderer = create(
          <FirmenakteCrossCheckCard target={target} resetKey={requestKey(target)} />,
        );
      });

      expect(lookupInput(renderer).props.value).toBe(registrationNumber);
      expect(lookupInput(renderer).props["aria-invalid"]).toBe(true);
      expect(lookupInput(renderer).props["aria-describedby"])
        .toBe("fa-lookup-number-error");
      expect(renderedText(renderer)).toContain(
        "A valid Austrian registration number including its check letter is required.",
      );
      expect(findButton(renderer).props.disabled).toBe(true);
      await act(async () => {
        await findButton(renderer).props.onClick();
      });
      expect(getSessionMock).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
      renderer.unmount();
    },
  );

  it.each([
    {
      change: "company name",
      next: { ...baseTarget, company_name: "Synthetic Renamed Company" },
    },
    {
      change: "registration number",
      next: {
        ...baseTarget,
        extracted_registration_number: "123456a",
        lookup_registration_number: "123456a",
      },
    },
    {
      change: "managing directors",
      next: {
        ...baseTarget,
        managing_directors: ["Synthetic New Director", "Synthetic Second Director"],
      },
    },
  ])("hides completed state immediately when the $change changes at the same scope", async ({ next }) => {
    const fetchMock = vi.fn(async () => edgeSuccess());
    vi.stubGlobal("fetch", fetchMock);
    let renderer!: ReactTestRenderer;

    await act(async () => {
      renderer = create(
        <FirmenakteCrossCheckCard target={baseTarget} resetKey={requestKey(baseTarget)} />,
      );
    });
    await act(async () => {
      await findButton(renderer).props.onClick();
    });
    expect(renderedText(renderer)).toContain("Observed by Firmenakte");
    expect(renderedText(renderer)).toContain("Check again");
    expect(requestKey(next)).not.toBe(requestKey(baseTarget));

    await act(async () => {
      renderer.update(
        // Even a stale caller key must not defeat the Card's prop identity.
        <FirmenakteCrossCheckCard target={next} resetKey={requestKey(baseTarget)} />,
      );
    });

    expect(renderedText(renderer)).not.toContain("Observed by Firmenakte");
    expect(renderedText(renderer)).toContain("Run cross-check");
    expect(companyInput(renderer).props.value).toBe(next.company_name);
    expect(registrationInput(renderer).props.value).toBe(
      next.extracted_registration_number,
    );
    expect(fetchMock).toHaveBeenCalledOnce();
    renderer.unmount();
  });

  it("aborts and rejects a delayed stale response after a material rerender", async () => {
    const oldFetch = deferred<Response>();
    const fetchMock = vi.fn((_input: RequestInfo | URL, _init?: RequestInit) =>
      oldFetch.promise);
    vi.stubGlobal("fetch", fetchMock);
    let renderer!: ReactTestRenderer;
    let oldRun!: Promise<void>;
    let commitCount = 0;
    const profiledCard = (target: RegistryCheckInput) => (
      <Profiler id="firmenakte-card" onRender={() => commitCount += 1}>
        <FirmenakteCrossCheckCard target={target} resetKey={requestKey(target)} />
      </Profiler>
    );

    await act(async () => {
      renderer = create(profiledCard(baseTarget));
    });
    act(() => {
      oldRun = findButton(renderer).props.onClick();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenCalledOnce();

    const next = { ...baseTarget, company_name: "Synthetic New Subject" };
    await act(async () => {
      renderer.update(profiledCard(next));
    });
    const oldSignal = (fetchMock.mock.calls[0][1] as RequestInit).signal as AbortSignal;
    expect(oldSignal.aborted).toBe(true);
    expect(renderedText(renderer)).toContain("Run cross-check");
    const commitsAfterSubjectChange = commitCount;

    await act(async () => {
      // Deliberately emulate a transport that resolves despite AbortSignal.
      oldFetch.resolve(edgeSuccess());
      await oldRun;
    });
    expect(renderedText(renderer)).not.toContain("Observed by Firmenakte");
    expect(renderedText(renderer)).not.toContain("Connection failed");
    expect(renderedText(renderer)).toContain("Run cross-check");
    expect(commitCount).toBe(commitsAfterSubjectChange);
    renderer.unmount();
  });

  it("aborts during session lookup so a stale request never reaches fetch", async () => {
    const session = deferred<{
      data: { session: { access_token: string } };
    }>();
    vi.mocked(supabase.auth.getSession).mockReturnValueOnce(session.promise as never);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    let renderer!: ReactTestRenderer;
    let oldRun!: Promise<void>;

    await act(async () => {
      renderer = create(
        <FirmenakteCrossCheckCard target={baseTarget} resetKey={requestKey(baseTarget)} />,
      );
    });
    act(() => {
      oldRun = findButton(renderer).props.onClick();
    });
    expect(supabase.auth.getSession).toHaveBeenCalledOnce();

    const next = {
      ...baseTarget,
      managing_directors: ["Synthetic Replacement Director"],
    };
    await act(async () => {
      renderer.update(
        <FirmenakteCrossCheckCard target={next} resetKey={requestKey(next)} />,
      );
    });
    await act(async () => {
      session.resolve({
        data: { session: { access_token: "synthetic-late-session-token" } },
      });
      await oldRun;
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(renderedText(renderer)).not.toContain("Connection failed");
    expect(renderedText(renderer)).toContain("Run cross-check");
    renderer.unmount();
  });

  it("renders the specific local not-configured message from a safe Edge error", async () => {
    const secretCanary = "SYNTHETIC-EDGE-DETAIL-MUST-STAY-HIDDEN";
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      error: {
        code: "not_configured",
        message: secretCanary,
        request_id: "synthetic-request-id",
      },
    }), { status: 500 })));
    let renderer!: ReactTestRenderer;

    await act(async () => {
      renderer = create(
        <FirmenakteCrossCheckCard target={baseTarget} resetKey={requestKey(baseTarget)} />,
      );
    });
    await act(async () => {
      await findButton(renderer).props.onClick();
    });

    expect(renderedText(renderer)).toContain("Not configured.");
    expect(renderedText(renderer)).not.toContain(secretCanary);
    renderer.unmount();
  });

  it("shows the provider effective timestamp instead of the technical retrieval time", async () => {
    const response = registryResponseWithDistinctTimestamps();
    vi.stubGlobal("fetch", vi.fn(async () => edgeSuccess(response)));
    let renderer!: ReactTestRenderer;

    await act(async () => {
      renderer = create(
        <FirmenakteCrossCheckCard target={baseTarget} resetKey={requestKey(baseTarget)} />,
      );
    });
    await act(async () => {
      await findButton(renderer).props.onClick();
    });

    expect(renderedText(renderer)).toContain("2031");
    expect(renderedText(renderer)).not.toContain("2042");
    renderer.unmount();
  });
});

describe("automatic Firmenakte provenance", () => {
  it("shows effective time and accurately describes bounded result storage", async () => {
    const response = {
      ...registryResponseWithDistinctTimestamps(),
      automatic_verification_attempted: true,
      provider_request_count: 1,
    };
    let renderer!: ReactTestRenderer;

    await act(async () => {
      renderer = create(<AutomaticFirmenakteCard data={response} />);
    });

    const text = renderedText(renderer);
    expect(text).toContain("2031");
    expect(text).not.toContain("2042");
    expect(text).toContain(
      "Results are stored briefly and only to provide this processing result",
    );
    expect(text).toContain("Target-scoped Firmenakte cross-check");
    expect(text).toContain("for the selected target");
    expect(text).toContain(
      "Ownership, UBOs, and the correctness of the document were not checked",
    );
    expect(text).not.toContain("remains valid");
    expect(text).not.toContain("Verified company data");
    expect(text).not.toContain("Company identity uniquely confirmed");
    expect(text).not.toContain("Automatic Firmenakte verification");
    renderer.unmount();
  });
});
