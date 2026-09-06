import { afterEach, describe, expect, it, vi } from "vitest";

import corporateFixture from "../../tests/fixtures/current_contract/corporate.json";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getSession: vi.fn() } },
}));

import { readCompletedResult } from "./api";
import {
  IncompatibleResultError,
  validateExtraction,
} from "./validation";

const JOB_ID = "11111111-1111-4111-8111-111111111111";
const SECRET_CANARY = "SYNTHETIC_SECRET_CANARY_MUST_NEVER_ESCAPE";

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

describe("public extraction trust boundaries", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("canonicalizes an API result and the same JSON import identically", () => {
    const payload = clone(corporateFixture);
    const viaApi = readCompletedResult(payload, JOB_ID);
    if (!("model" in viaApi)) throw new Error("expected completed API result");

    const viaJsonImport = validateExtraction(JSON.parse(JSON.stringify(payload)));

    expect(viaJsonImport).toEqual(viaApi.model);
  });

  it("throws IncompatibleResultError at the JSON-import boundary", () => {
    let thrown: unknown;
    try {
      validateExtraction({
        document_result_type: "corporate",
        private_payload: SECRET_CANARY,
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(IncompatibleResultError);
    expect((thrown as IncompatibleResultError).code).toBe("incompatible_result");
    expect((thrown as Error).message).not.toContain(SECRET_CANARY);
  });

  it("rejects a completed job with no result", () => {
    expect(readCompletedResult(null, JOB_ID)).toEqual({
      ok: false,
      error: {
        code: "invalid_response",
        message: "Ungültige Antwortstruktur vom Backend.",
        requestId: JOB_ID,
      },
    });
  });

  it("rejects an invalid completed result without exposing its payload", () => {
    const result = readCompletedResult({
      document_result_type: "corporate",
      private_payload: SECRET_CANARY,
    }, JOB_ID);

    expect(result).toEqual({
      ok: false,
      error: {
        code: "incompatible_result",
        message:
          "Das gespeicherte Ergebnis ist nicht mehr kompatibel. Bitte starte die Verarbeitung der Dokumente erneut.",
        requestId: JOB_ID,
      },
    });
    expect(JSON.stringify(result)).not.toContain(SECRET_CANARY);
  });

  it("never writes rejected payload values to console output", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const payload = {
      document_result_type: "corporate",
      private_payload: SECRET_CANARY,
    };

    const completed = readCompletedResult(payload, JOB_ID);
    let importError: unknown;
    try {
      validateExtraction(payload);
    } catch (error) {
      importError = error;
    }

    const logged = [...errorSpy.mock.calls, ...warnSpy.mock.calls, ...logSpy.mock.calls]
      .flat()
      .map((value) => typeof value === "string" ? value : JSON.stringify(value))
      .join(" ");

    expect(completed).toHaveProperty("error.code", "incompatible_result");
    expect(importError).toBeInstanceOf(IncompatibleResultError);
    expect(logged).not.toContain(SECRET_CANARY);
    expect(JSON.stringify(completed)).not.toContain(SECRET_CANARY);
    expect(JSON.stringify(importError)).not.toContain(SECRET_CANARY);
  });
});
