import { describe, it, expect, vi, afterEach } from "vitest";
import { adaptExtraction } from "./extractionAdapter";
import type { CanonicalExtraction } from "./extractionAdapter";
import { validateExtraction, IncompatibleResultError } from "./validation";
import {
  getDashboardMetrics,
  getTargetOptions,
  hasMultipleTargets,
  selectTarget,
  getActiveCorporateView,
} from "./extractionSelectors";
import {
  buildTerminalError,
  isRetryablePollStatus,
  isTerminalStatus,
  isTransientStatus,
  readCompletedResult,
  readJobError,
} from "./api";

/* --------------------------- synthetic fixtures --------------------------- */

const CANARY = "CANARY_SENTINEL_VALUE_0001";

const entity = (id: string, name: string) => ({
  id,
  type: "company",
  name,
  canonical_name: name.toLowerCase(),
  jurisdiction: "AT",
  registration_number: null,
  address: null,
  source_file: null,
  page: null,
  evidence_text: null,
  confidence: "high" as const,
});

const legacySingleTarget = {
  entities: [entity("e1", "Alpha Holding"), entity("e2", "Beta GmbH")],
  relationships: [
    {
      id: "r1",
      from: "e1",
      to: "e2",
      type: "owns",
      ownership_percent: 100,
      confidence: "high" as const,
    },
  ],
  ubo_analysis: {
    ubo_list: [{ person_name: "Person One", confidence: "high" as const }],
    chains: [],
    notes: [],
    unresolved_ambiguities: [],
    target_entity: "Beta GmbH",
    target_entity_id: "e2",
  },
  confidence: "high" as const,
};

const currentSingleTarget = {
  document_result_type: "corporate" as const,
  // root mirror of the nested corporate facts — must not be double counted
  entities: [entity("e1", "Alpha Holding"), entity("e2", "Beta GmbH")],
  relationships: [{ id: "r1", from: "e1", to: "e2", type: "owns", ownership_percent: 100 }],
  corporate_result: {
    target_scope_id: "scope-1",
    target_entity_id: "e2",
    source_document_id: "doc-1",
    entities: [entity("e1", "Alpha Holding"), entity("e2", "Beta GmbH")],
    relationships: [{ id: "r1", from: "e1", to: "e2", type: "owns", ownership_percent: 100 }],
    ubo_analysis: {
      ubo_list: [{ person_name: "Person One" }],
      chains: [],
      notes: [],
      unresolved_ambiguities: [],
    },
    quality: { confidence: "high" as const },
  },
};

const sameNameTargets = {
  document_result_type: "corporate" as const,
  corporate_result: {
    dossier: { dossier_id: "dossier-1", multiple_targets: true },
    documents: [{ source_document_id: "doc-1" }, { source_document_id: "doc-2" }],
    targets: [
      {
        target_scope_id: "scope-a",
        target_entity_id: "t1",
        source_document_id: "doc-1",
        name: "Muster GmbH",
        registration_number: "111111a",
        entities: [entity("t1", "Muster GmbH")],
        relationships: [],
        ubo_analysis: { ubo_list: [{ person_name: "P1" }] },
        quality: { confidence: "high" as const },
      },
      {
        target_scope_id: "scope-b",
        target_entity_id: "t1",
        source_document_id: "doc-2",
        name: "Muster GmbH",
        registration_number: "222222b",
        entities: [entity("t1", "Muster GmbH"), entity("t2", "Sub GmbH")],
        relationships: [{ id: "r9", from: "t1", to: "t2", type: "owns", ownership_percent: 50 }],
        ubo_analysis: { ubo_list: [{ person_name: "P2" }, { person_name: "P3" }] },
        quality: { confidence: "medium" as const },
      },
    ],
  },
};

const identityCurrent = {
  document_result_type: "identity" as const,
  identity_result: {
    holders: [
      { name: "Erika Muster", birth_date: "1980-01-01", jurisdiction: "AT", gender: "F" },
    ],
    documents: [
      {
        name: "Reisepass",
        document_number: "P123",
        jurisdiction: "AT",
        issuing_authority: "BH Musterstadt",
        valid_from: "2020-01-01",
        valid_until: "2030-01-01",
      },
    ],
  },
};

const otherCurrent = {
  document_result_type: "other" as const,
  other_result: { summary: "Invoice", document_kind: "invoice", categories: ["finance"] },
};

function ok(input: unknown): CanonicalExtraction {
  const result = adaptExtraction(input);
  if (!("model" in result)) throw new Error(`expected ok, got ${JSON.stringify(result)}`);
  return result.model;
}

function reason(input: unknown): string {
  const result = adaptExtraction(input);
  if (!("reason" in result)) throw new Error("expected incompatible_result");
  return result.reason;
}

/* --------------------------------- tests --------------------------------- */

describe("legacy contract", () => {
  it("maps a legacy single-target payload to exactly one canonical target", () => {
    const model = ok(legacySingleTarget);
    expect(model.legacy).toBe(true);
    expect(model.documentResultType).toBe("corporate");
    expect(model.targets).toHaveLength(1);
    expect(model.activeTargetScopeId).toBe(model.targets[0].targetScopeId);
    expect(model.targets[0].entities).toHaveLength(2);
  });

  it("maps legacy identity aliases only in the legacy path", () => {
    const model = ok({
      identity_result: {
        holders: [{ name: "Max", date_of_birth: "1970-02-03", nationality: "DE" }],
        documents: [
          {
            document_type: "Personalausweis",
            issuing_country: "DE",
            issue_date: "2019-01-01",
            expiry_date: "2029-01-01",
          },
        ],
      },
    });
    expect(model.legacy).toBe(true);
    expect(model.documentResultType).toBe("identity");
    expect(model.identity?.holders[0]).toMatchObject({ birthDate: "1970-02-03", jurisdiction: "DE" });
    expect(model.identity?.documents[0]).toMatchObject({
      name: "Personalausweis",
      jurisdiction: "DE",
      validFrom: "2019-01-01",
      validUntil: "2029-01-01",
    });
  });

  it("ignores legacy aliases for current identity results", () => {
    const model = ok({
      document_result_type: "identity",
      identity_result: { holders: [{ name: "Max", date_of_birth: "1970-02-03", nationality: "DE" }] },
    });
    expect(model.identity?.holders[0].birthDate).toBeNull();
    expect(model.identity?.holders[0].jurisdiction).toBeNull();
  });

  it("accepts an async-minimized identity result without schema errors", () => {
    const model = ok({
      document_result_type: "identity",
      identity_result: { minimized: true, holders: [{ name: "Redacted" }] },
    });
    expect(model.identity?.minimized).toBe(true);
    expect(model.identity?.holders[0].birthDate).toBeNull();
    expect(model.identity?.documents).toHaveLength(0);
  });
});

describe("current corporate contract", () => {
  it("does not double count root and nested corporate facts", () => {
    const model = ok(currentSingleTarget);
    expect(model.targets).toHaveLength(1);
    expect(model.targets[0].targetScopeId).toBe("scope-1");
    expect(model.targets[0].entities).toHaveLength(2);
    expect(model.targets[0].relationships).toHaveLength(1);
    expect(getDashboardMetrics(model).entityCount).toBe(2);
  });

  it("keeps identically named targets separate by target_scope_id", () => {
    const model = ok(sameNameTargets);
    expect(model.targets.map((t) => t.targetScopeId)).toEqual(["scope-a", "scope-b"]);
    const options = getTargetOptions(model);
    expect(options.map((o) => o.label)).toEqual(["Muster GmbH", "Muster GmbH"]);
    expect(new Set(options.map((o) => o.targetScopeId)).size).toBe(2);
  });

  it("multiple targets require an explicit selection and are not an error", () => {
    const model = ok(sameNameTargets);
    expect(hasMultipleTargets(model)).toBe(true);
    expect(model.activeTargetScopeId).toBeNull();
    expect(model.dossier?.multipleTargets).toBe(true);
    expect(model.processingErrors).toHaveLength(0);
    expect(getActiveCorporateView(model)).toBeNull();
  });

  it("switching the target updates state and dashboard metrics", () => {
    const model = ok(sameNameTargets);
    const a = selectTarget(model, "scope-a");
    expect(a.activeTargetScopeId).toBe("scope-a");
    expect(getDashboardMetrics(a)).toMatchObject({
      entityCount: 1,
      relationshipCount: 0,
      uboCount: 1,
      confidence: "high",
    });

    const b = selectTarget(a, "scope-b");
    expect(b.activeTargetScopeId).toBe("scope-b");
    expect(getDashboardMetrics(b)).toMatchObject({
      entityCount: 2,
      relationshipCount: 1,
      uboCount: 2,
      confidence: "medium",
    });
    // original model stays untouched
    expect(model.activeTargetScopeId).toBeNull();
  });

  it("never falls back to the first Austrian or first arbitrary company", () => {
    const model = ok(sameNameTargets);
    expect(getDashboardMetrics(model).targetScopeId).toBeNull();
  });
});

describe("result variants", () => {
  it("renders corporate", () => {
    const model = ok(currentSingleTarget);
    expect(model.components).toEqual({ corporate: true, identity: false, other: false });
  });

  it("renders identity", () => {
    const model = ok(identityCurrent);
    expect(model.components).toEqual({ corporate: false, identity: true, other: false });
    expect(model.identity?.documents[0].issuingAuthority).toBe("BH Musterstadt");
  });

  it("renders other without corporate interpretation", () => {
    const model = ok(otherCurrent);
    expect(model.components).toEqual({ corporate: false, identity: false, other: true });
    expect(model.targets).toHaveLength(0);
    expect(model.other?.documentKind).toBe("invoice");
  });

  it("mixed corporate + identity keeps both components", () => {
    const model = ok({
      document_result_type: "mixed",
      corporate_result: currentSingleTarget.corporate_result,
      identity_result: identityCurrent.identity_result,
    });
    expect(model.components).toEqual({ corporate: true, identity: true, other: false });
    expect(model.targets).toHaveLength(1);
    expect(model.identity?.holders).toHaveLength(1);
  });

  it("mixed corporate + other keeps corporate content", () => {
    const model = ok({
      document_result_type: "mixed",
      corporate_result: currentSingleTarget.corporate_result,
      other_result: otherCurrent.other_result,
    });
    expect(model.components).toEqual({ corporate: true, identity: false, other: true });
    expect(getActiveCorporateView(model)?.entities).toHaveLength(2);
  });

  it("mixed identity + other keeps both components", () => {
    const model = ok({
      document_result_type: "mixed",
      identity_result: identityCurrent.identity_result,
      other_result: otherCurrent.other_result,
    });
    expect(model.components).toEqual({ corporate: false, identity: true, other: true });
  });
});

describe("quarantine of invalid results", () => {
  it("rejects a single variant with a competing component", () => {
    expect(
      reason({
        document_result_type: "identity",
        identity_result: identityCurrent.identity_result,
        corporate_result: currentSingleTarget.corporate_result,
      }),
    ).toBe("identity_has_competing_component");
  });

  it("rejects a single variant missing its component", () => {
    expect(reason({ document_result_type: "other" })).toBe("other_missing_component");
  });

  it("rejects mixed with only one component", () => {
    expect(
      reason({ document_result_type: "mixed", other_result: otherCurrent.other_result }),
    ).toBe("mixed_requires_two_components");
  });

  it("rejects duplicate target_scope_id", () => {
    expect(
      reason({
        document_result_type: "corporate",
        corporate_result: {
          targets: [{ target_scope_id: "dup" }, { target_scope_id: "dup" }],
        },
      }),
    ).toBe("duplicate_target_scope_id");
  });

  it("rejects non-object payloads", () => {
    expect(reason("not json")).toBe("result_not_json");
    expect(reason([])).toBe("result_not_object");
  });
});

describe("unknown fields", () => {
  it("strips unknown canary fields from state and exports", () => {
    const model = ok({
      ...currentSingleTarget,
      secret_канary: CANARY,
      corporate_result: { ...currentSingleTarget.corporate_result, hidden_note: CANARY },
    });
    const serialized = JSON.stringify(model);
    expect(serialized).not.toContain(CANARY);
    expect(JSON.stringify(model.raw)).not.toContain(CANARY);
  });
});

describe("API and JSON import parity", () => {
  it("produces the same canonical model for the same input", () => {
    const viaApi = readCompletedResult(currentSingleTarget, "job-1");
    if (!("model" in viaApi)) throw new Error("expected ok");
    const viaImport = validateExtraction(JSON.parse(JSON.stringify(currentSingleTarget)));
    expect(JSON.stringify(viaImport)).toEqual(JSON.stringify(viaApi.model));
  });

  it("JSON import throws IncompatibleResultError for invalid payloads", () => {
    expect(() => validateExtraction({ document_result_type: "corporate" })).toThrow(
      IncompatibleResultError,
    );
  });
});

describe("job status and error handling", () => {
  it("classifies all six job statuses", () => {
    expect(isTransientStatus("queued")).toBe(true);
    expect(isTransientStatus("processing")).toBe(true);
    expect(isTerminalStatus("completed")).toBe(true);
    expect(isTerminalStatus("failed")).toBe(true);
    expect(isTerminalStatus("timed_out")).toBe(true);
    expect(isTerminalStatus("interrupted")).toBe(true);
    expect(isTransientStatus("failed")).toBe(false);
  });

  it("does not retry 401/403/404 and retries transient 5xx", () => {
    expect(isRetryablePollStatus(401)).toBe(false);
    expect(isRetryablePollStatus(403)).toBe(false);
    expect(isRetryablePollStatus(404)).toBe(false);
    expect(isRetryablePollStatus(500)).toBe(true);
    expect(isRetryablePollStatus(503)).toBe(true);
    expect(isRetryablePollStatus(429)).toBe(true);
  });

  it("reads public code/message from error and last_error, never internal details", () => {
    expect(readJobError({ error: { code: "provider_error", message: "public" } })).toEqual({
      code: "provider_error",
      message: "public",
    });
    expect(readJobError({ last_error: { code: "x", message: "y", details: CANARY } })).toEqual({
      code: "x",
      message: "y",
    });
    expect(readJobError({ error_code: "a", error_message: "b" })).toEqual({ code: "a", message: "b" });
    expect(readJobError({ last_error: { details: CANARY } })).toBeNull();
  });

  it("maps terminal statuses to user-facing errors", () => {
    expect(buildTerminalError("timed_out", {}, "job-1").code).toBe("timeout");
    expect(buildTerminalError("interrupted", {}, "job-1").code).toBe("interrupted");
    expect(buildTerminalError("failed", {}, "job-1").code).toBe("processing_error");
  });

  it("never reports incompatible_result as success", () => {
    const result = readCompletedResult({ document_result_type: "mixed", other_result: {} }, "job-1");
    if (!("error" in result)) throw new Error("expected error");
    expect(result.error.code).toBe("incompatible_result");
  });

  it("fails safely when completed has no result", () => {
    const result = readCompletedResult(null, "job-1");
    if (!("error" in result)) throw new Error("expected error");
    expect(result.error.code).toBe("invalid_response");
  });
});

describe("logging hygiene", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("does not log sensitive canary values when rejecting payloads", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    readCompletedResult({ document_result_type: "corporate", secret: CANARY }, "job-1");
    try {
      validateExtraction({ document_result_type: "corporate", secret: CANARY });
    } catch {
      /* expected */
    }

    const logged = [...errorSpy.mock.calls, ...warnSpy.mock.calls, ...logSpy.mock.calls]
      .flat()
      .map((v) => (typeof v === "string" ? v : JSON.stringify(v)))
      .join(" ");
    expect(logged).not.toContain(CANARY);
  });
});
