import { describe, expect, it } from "vitest";
import corporateFixture from "../../tests/fixtures/current_contract/corporate.json";
import {
  buildDisplayRows,
  classifyResponse,
  isValidRegistrationNumber,
  normalizeRegistrationNumber,
  normalizeRegistryEdgeResponse,
  normalizeRegistryResponse,
  rowTone,
  validateRegistryInput,
} from "./firmenakte";
import type { RegistryCheckResponse } from "./firmenakteTypes";
import {
  isCurrentRegistryCheckResponse,
  REGISTRY_CONTRACT_CURRENT,
} from "../../supabase/functions/_shared/registry_contract.ts";

function clone<T>(value: T): T {
  return structuredClone(value);
}

const agreementResponse = corporateFixture.registry_check;
const expectedScope = {
  requested_target_entity_id: "corporate-company-synthetic-target-1",
  requested_source_document_id: "document-synthetic-corporate-1",
};
const currentRequestContract = {
  registry_contract_version: REGISTRY_CONTRACT_CURRENT,
} as const;

describe("registration number parsing", () => {
  it("accepts documented formats", () => {
    expect(normalizeRegistrationNumber("34853f")).toBe("34853f");
    expect(normalizeRegistrationNumber("FN 34853f")).toBe("34853f");
    expect(normalizeRegistrationNumber("fn 034853 F")).toBe("34853f");
    expect(normalizeRegistrationNumber("34853 f")).toBe("34853f");
    expect(normalizeRegistrationNumber("0000000001a")).toBe("1a");
  });

  it("rejects invalid values", () => {
    expect(isValidRegistrationNumber("34853")).toBe(false);
    expect(isValidRegistrationNumber("abc")).toBe(false);
    expect(isValidRegistrationNumber("1234567890f")).toBe(false);
    expect(isValidRegistrationNumber("000a")).toBe(false);
    expect(isValidRegistrationNumber("12 345a")).toBe(false);
    expect(isValidRegistrationNumber("../etc/passwd")).toBe(false);
  });
});

describe("input validation", () => {
  it("allowlists fields and normalizes only the lookup number", () => {
    const result = validateRegistryInput({
      ...currentRequestContract,
      company_name: "Synthetic Example GmbH",
      extracted_registration_number: "FN 111111 2",
      lookup_registration_number: "FN 111111a",
      legal_form: "GmbH",
      address: null,
      seat: "Synthetic City",
      status: null,
      managing_directors: ["Synthetic Director"],
      ...expectedScope,
    });
    expect(result).toEqual({
      valid: true,
      value: {
        ...currentRequestContract,
        company_name: "Synthetic Example GmbH",
        legal_form: "GmbH",
        address: null,
        seat: "Synthetic City",
        status: null,
        managing_directors: ["Synthetic Director"],
        extracted_registration_number: "FN 111111 2",
        lookup_registration_number: "111111a",
        ...expectedScope,
      },
    });
  });

  it("carries extracted, lookup, directors and scope independently", () => {
    const result = validateRegistryInput({
      ...currentRequestContract,
      company_name: "Synthetic Company",
      extracted_registration_number: "6191222",
      lookup_registration_number: "619122z",
      managing_directors: ["Synthetic Director"],
      requested_target_entity_id: "synthetic-target-scope-a",
      requested_source_document_id: null,
    });
    expect(result).toEqual({
      valid: true,
      value: {
        ...currentRequestContract,
        company_name: "Synthetic Company",
        legal_form: null,
        address: null,
        seat: null,
        status: null,
        managing_directors: ["Synthetic Director"],
        extracted_registration_number: "6191222",
        lookup_registration_number: "619122z",
        requested_target_entity_id: "synthetic-target-scope-a",
        requested_source_document_id: null,
      },
    });
  });

  it("never rewrites the extracted evidence while normalizing the lookup value", () => {
    const input = {
      ...currentRequestContract,
      company_name: "Synthetic Company",
      extracted_registration_number: "FN 006191 22",
      lookup_registration_number: "fn 006191 Z",
    };
    const result = validateRegistryInput(input);
    expect(result.valid).toBe(true);
    if (!result.valid) return;
    expect(result.value.extracted_registration_number).toBe("FN 006191 22");
    expect(result.value.lookup_registration_number).toBe("6191z");
    expect(input.extracted_registration_number).toBe("FN 006191 22");
  });

  it("rejects control characters and exact backend length violations", () => {
    expect(validateRegistryInput({ ...currentRequestContract, company_name: "bad\u0007name" }).valid)
      .toBe(false);
    expect(validateRegistryInput({ ...currentRequestContract, company_name: "x".repeat(301) }).valid)
      .toBe(false);
    expect(validateRegistryInput({
      ...currentRequestContract,
      company_name: "Synthetic",
      seat: "x".repeat(121),
    }).valid)
      .toBe(false);
  });

  it("requires a company name or lookup registration number", () => {
    expect(validateRegistryInput(currentRequestContract).valid).toBe(false);
  });

  it("flags an invalid lookup registration number specifically", () => {
    expect(validateRegistryInput({
      ...currentRequestContract,
      company_name: "Synthetic Company",
      lookup_registration_number: "34853",
    })).toEqual({ valid: false, reason: "invalid_registration_number" });
  });
});

describe("strict response contract", () => {
  it("accepts and preserves the complete Pydantic-validated Current fixture", () => {
    const parsed = normalizeRegistryResponse(agreementResponse)!;
    expect(parsed).not.toBeNull();
    expect(Object.keys(parsed).sort()).toEqual(Object.keys(agreementResponse).sort());
    expect(parsed.source_snapshot?.observations).toHaveLength(1);
    expect(parsed.source_snapshot?.observations[0].metadata?.correlation_id)
      .toBe("synthetic-correlation-0001");
    expect(parsed.matched_record?.managing_directors).toEqual(["Synthetic Managing Director"]);
    expect(isCurrentRegistryCheckResponse(parsed)).toBe(true);
    if (!isCurrentRegistryCheckResponse(parsed)) throw new Error("expected Current response");
    expect(parsed.target_entity_id).toBe(expectedScope.requested_target_entity_id);
    expect(parsed.requested_source_document_id).toBe(expectedScope.requested_source_document_id);
  });

  it("rejects non-envelope payloads", () => {
    expect(normalizeRegistryResponse(null)).toBeNull();
    expect(normalizeRegistryResponse({ foo: "bar" })).toBeNull();
    expect(normalizeRegistryResponse("<html>")).toBeNull();
  });

  it("rejects unknown enums instead of inventing fallback values", () => {
    expect(normalizeRegistryResponse({
      ...agreementResponse,
      overall_status: "totally_unknown",
    })).toBeNull();
  });

  it("rejects unknown nested fields instead of silently projecting them", () => {
    const value = clone(agreementResponse) as Record<string, unknown>;
    (value.matched_record as Record<string, unknown>).provider_secret = "must-not-cross";
    expect(normalizeRegistryResponse(value)).toBeNull();
  });

  it("quarantines an otherwise valid response for another target or document", () => {
    const wrong = clone(agreementResponse);
    wrong.target_entity_id = "synthetic-target-scope-b";
    wrong.requested_target_entity_id = "synthetic-target-scope-b";
    expect(normalizeRegistryEdgeResponse({
      contract_version: "current-v2",
      response: wrong,
    }, expectedScope)).toBeNull();

    const right = normalizeRegistryEdgeResponse({
      contract_version: "current-v2",
      response: agreementResponse,
    }, expectedScope);
    expect(right && isCurrentRegistryCheckResponse(right) ? right.scope_binding_status : null)
      .toBe("server_bound");
  });
});

describe("display mapping", () => {
  const base = normalizeRegistryResponse(agreementResponse) as RegistryCheckResponse;
  const parsed: RegistryCheckResponse = {
    ...base,
    field_comparisons: [
      ...base.field_comparisons,
      {
        field_name: "address_or_seat",
        extracted_value: "Synthetic Old Avenue",
        registry_value: "Synthetic Company Avenue 2, Test City",
        status: "mismatch",
      },
      {
        field_name: "managing_directors",
        extracted_value: ["Synthetic Old Director"],
        registry_value: ["Synthetic Managing Director"],
        status: "mismatch",
      },
    ],
    contradictions: [
      ...base.contradictions,
      {
        normalized_field: "company.registered_address",
        observation_references: ["synthetic-address-observation"],
        source_authorities: [{ source_id: "synthetic-offline-registry-source-1", authority: "official" }],
        comparison_type: "value_mismatch",
        materiality: "material",
        temporal_relationship: "unknown",
        resolution_status: "unresolved",
        reason_code: "synthetic_address_differs",
        recommended_escalation: "manual_review_recommended",
      },
    ],
  };
  const rows = buildDisplayRows(parsed, {
    ...currentRequestContract,
    company_name: "Synthetic Target Company",
    extracted_registration_number: "SYNTHETIC-REG-0001",
    legal_form: "Synthetic Company Form",
    address: "Synthetic Old Avenue",
    seat: "Test City",
    status: "active",
    managing_directors: ["Synthetic Old Director"],
  });

  it("renders agreements and mismatches with both values", () => {
    expect(rowTone(rows.find((row) => row.field === "company_name")!)).toBe("success");
    const address = rows.find((row) => row.field === "address")!;
    expect(address.extracted).toBe("Synthetic Old Avenue");
    expect(address.observed).toBe("Synthetic Company Avenue 2, Test City");
    expect(rowTone(address)).toBe("warning");
    expect(address.escalate).toBe(true);
  });

  it("keeps managing directors as a first-class comparison", () => {
    const directors = rows.find((row) => row.field === "managing_directors")!;
    expect(directors.extracted).toBe("Synthetic Old Director");
    expect(directors.observed).toBe("Synthetic Managing Director");
    expect(rowTone(directors)).toBe("warning");
  });

  it("never mutates extracted registration evidence", () => {
    expect(rows.find((row) => row.field === "registration_number")?.extracted)
      .toBe("SYNTHETIC-REG-0001");
  });
});

describe("availability classification", () => {
  const base = normalizeRegistryResponse(agreementResponse) as RegistryCheckResponse;

  it("detects a disabled feature", () => {
    expect(classifyResponse({ ...base, registry_check_available: false, source_snapshot: null }))
      .toEqual({ kind: "disabled" });
  });

  it("detects a provider failure", () => {
    expect(classifyResponse({
      ...base,
      source_snapshot: {
        ...base.source_snapshot!, availability: "unavailable", failure_classification: "not_found",
      },
    })).toEqual({ kind: "failure", classification: "not_found" });
  });

  it("detects partial data", () => {
    expect(classifyResponse({
      ...base,
      source_snapshot: {
        ...base.source_snapshot!,
        availability: "partial",
        missing_fields: ["registered_address_or_seat"],
        failure_classification: null,
      },
    })).toEqual({ kind: "partial", missingFields: ["registered_address_or_seat"] });
  });

  it("passes through an available result", () => {
    expect(classifyResponse(base)).toEqual({ kind: "result" });
  });
});
