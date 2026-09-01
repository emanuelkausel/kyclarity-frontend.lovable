import { describe, it, expect } from "vitest";
import {
  normalizeRegistrationNumber,
  isValidRegistrationNumber,
  validateRegistryInput,
  normalizeRegistryResponse,
  buildDisplayRows,
  rowTone,
  classifyResponse,
} from "./firmenakte";
import type { RegistryCheckResponse } from "./firmenakteTypes";

describe("registration number parsing", () => {
  it("accepts documented formats", () => {
    expect(normalizeRegistrationNumber("34853f")).toBe("34853f");
    expect(normalizeRegistrationNumber("FN 34853f")).toBe("34853f");
    expect(normalizeRegistrationNumber("fn 034853 F")).toBe("34853f");
    expect(normalizeRegistrationNumber("34853 f")).toBe("34853f");
  });

  it("rejects invalid values", () => {
    expect(isValidRegistrationNumber("34853")).toBe(false);
    expect(isValidRegistrationNumber("abc")).toBe(false);
    expect(isValidRegistrationNumber("1234567890f")).toBe(false);
    expect(isValidRegistrationNumber("../etc/passwd")).toBe(false);
  });
});

describe("input validation", () => {
  it("allowlists fields and normalizes only the lookup number", () => {
    const result = validateRegistryInput({
      company_name: "  Beispiel Muster GmbH ",
      extracted_registration_number: "FN 111111 2",
      lookup_registration_number: "FN 111111a",
      legal_form: "GmbH",
      address: null,
      seat: "Wien",
      status: null,
    });
    expect(result).toEqual({
      valid: true,
      value: {
        company_name: "Beispiel Muster GmbH",
        legal_form: "GmbH",
        address: null,
        seat: "Wien",
        status: null,
        extracted_registration_number: "FN 111111 2",
        lookup_registration_number: "111111a",
      },
    });
  });

  it("carries both values so the request contains extracted and lookup identifiers", () => {
    const result = validateRegistryInput({
      company_name: "Beispiel GmbH",
      extracted_registration_number: "6191222",
      lookup_registration_number: "619122z",
    });
    expect(result).toEqual({
      valid: true,
      value: {
        company_name: "Beispiel GmbH",
        legal_form: null,
        address: null,
        seat: null,
        status: null,
        extracted_registration_number: "6191222",
        lookup_registration_number: "619122z",
      },
    });
  });

  it("never rewrites the extracted evidence while normalizing the lookup value", () => {
    const input = {
      company_name: "Beispiel GmbH",
      extracted_registration_number: "FN 006191 22",
      lookup_registration_number: "fn 006191 Z",
    };
    const result = validateRegistryInput(input);
    expect(result.valid).toBe(true);
    if (!result.valid) return;
    expect(result.value.extracted_registration_number).toBe("FN 006191 22");
    expect(result.value.lookup_registration_number).toBe("6191z");
    // the caller's object is untouched
    expect(input.extracted_registration_number).toBe("FN 006191 22");
  });

  it("rejects control characters and oversized values", () => {
    expect(validateRegistryInput({ company_name: "bad\u0007name" }).valid).toBe(false);
    expect(validateRegistryInput({ company_name: "x".repeat(400) }).valid).toBe(false);
  });

  it("requires a company name or registration number", () => {
    expect(validateRegistryInput({}).valid).toBe(false);
  });

  it("flags an invalid registration number specifically", () => {
    const result = validateRegistryInput({
      company_name: "Beispiel GmbH",
      lookup_registration_number: "34853",
    });
    expect(result).toEqual({ valid: false, reason: "invalid_registration_number" });
  });
});

const agreementResponse: unknown = {
  overall_status: "verified",
  confidence_score: 0.94,
  registry_check_available: true,
  matched_record: {
    company_name: "Beispiel Muster GmbH",
    registration_number: "111111a",
    legal_form: "GmbH",
    address: "Musterstrasse 1, 1010 Wien",
    seat: "Wien",
    status: "aktiv",
    managing_directors: [],
  },
  field_comparisons: [
    {
      field_name: "company_name",
      extracted_value: "Beispiel Muster GmbH",
      registry_value: "Beispiel Muster GmbH",
      status: "confirmed",
    },
    {
      field_name: "address",
      extracted_value: "Musterstrasse 2, 1010 Wien",
      registry_value: "Musterstrasse 1, 1010 Wien",
      status: "mismatch",
    },
  ],
  suggested_enrichments: {},
  notes: ["internal note"],
  source_snapshot: {
    snapshot_id: "snap-1",
    source: {
      source_id: "firmenakte",
      category: "commercial_registry_aggregator",
      provider_name: "Firmenakte",
      authority: "commercial",
      retrieval_method: "api",
      source_record_reference: null,
      environment: "production",
    },
    subject_entity_reference: "e1",
    retrieved_at: "2026-01-02T10:00:00Z",
    effective_at: null,
    observations: [],
    availability: "available",
    missing_fields: [],
    failure_classification: null,
  },
  contradictions: [
    {
      normalized_field: "company_name",
      observation_references: ["o1"],
      source_authorities: [],
      comparison_type: "agreement",
      materiality: "informational",
      temporal_relationship: "same_effective_time",
      resolution_status: "no_action_required",
      reason_code: null,
      recommended_escalation: "no_action_required",
    },
    {
      normalized_field: "address",
      observation_references: ["o2"],
      source_authorities: [],
      comparison_type: "value_mismatch",
      materiality: "material",
      temporal_relationship: "unknown",
      resolution_status: "unresolved",
      reason_code: "address_differs",
      recommended_escalation: "manual_review_recommended",
    },
  ],
  secret_field: "must-not-survive",
};

describe("response normalization", () => {
  it("allowlists documented fields only", () => {
    const parsed = normalizeRegistryResponse(agreementResponse) as RegistryCheckResponse;
    expect(parsed).not.toBeNull();
    expect(Object.keys(parsed).sort()).toEqual([
      "automatic_verification_attempted",
      "confidence_score",
      "contradictions",
      "extracted_facts",
      "field_comparisons",
      "manual_review_required",
      "matched_record",
      "notes",
      "overall_status",
      "provider_request_count",
      "registry_check_available",
      "registry_observations",
      "resolution_policy_id",
      "resolution_reason",
      "resolved_verified_facts",
      "source_snapshot",
      "suggested_enrichments",
      "unique_company_resolved",
    ]);

    expect(parsed.source_snapshot?.observations).toEqual([]);
    expect(parsed.suggested_enrichments).toEqual({});
  });

  it("rejects non-envelope payloads", () => {
    expect(normalizeRegistryResponse(null)).toBeNull();
    expect(normalizeRegistryResponse({ foo: "bar" })).toBeNull();
    expect(normalizeRegistryResponse("<html>")).toBeNull();
  });

  it("falls back safely on unknown enum values", () => {
    const parsed = normalizeRegistryResponse({
      registry_check_available: true,
      overall_status: "totally_unknown",
      field_comparisons: [{ field_name: "status", status: "weird" }],
    });
    expect(parsed?.overall_status).toBe("insufficient_data");
    expect(parsed?.field_comparisons[0].status).toBe("missing_in_registry");
  });
});

describe("display mapping", () => {
  const parsed = normalizeRegistryResponse(agreementResponse) as RegistryCheckResponse;
  const rows = buildDisplayRows(parsed, {
    company_name: "Beispiel Muster GmbH",
    extracted_registration_number: "111111a",
    legal_form: "GmbH",
    address: "Musterstrasse 2, 1010 Wien",
    seat: "Wien",
    status: "aktiv",
  });

  it("renders agreements and mismatches with both values", () => {
    const name = rows.find((r) => r.field === "company_name")!;
    expect(rowTone(name)).toBe("success");

    const address = rows.find((r) => r.field === "address")!;
    expect(address.extracted).toBe("Musterstrasse 2, 1010 Wien");
    expect(address.observed).toBe("Musterstrasse 1, 1010 Wien");
    expect(rowTone(address)).toBe("warning");
    expect(address.escalate).toBe(true);
  });

  it("never mutates extracted values", () => {
    const registration = rows.find((r) => r.field === "registration_number")!;
    expect(registration.extracted).toBe("111111a");
  });
});

describe("availability classification", () => {
  const base = normalizeRegistryResponse(agreementResponse) as RegistryCheckResponse;

  it("detects a disabled feature", () => {
    expect(
      classifyResponse({ ...base, registry_check_available: false, source_snapshot: null }),
    ).toEqual({ kind: "disabled" });
  });

  it("detects a provider failure", () => {
    const failed = classifyResponse({
      ...base,
      source_snapshot: {
        ...base.source_snapshot!,
        availability: "unavailable",
        failure_classification: "not_found",
      },
    });
    expect(failed).toEqual({ kind: "failure", classification: "not_found" });
  });

  it("detects partial data", () => {
    expect(
      classifyResponse({
        ...base,
        source_snapshot: {
          ...base.source_snapshot!,
          availability: "partial",
          missing_fields: ["address"],
          failure_classification: null,
        },
      }),
    ).toEqual({ kind: "partial", missingFields: ["address"] });
  });

  it("passes through an available result", () => {
    expect(classifyResponse(base)).toEqual({ kind: "result" });
  });
});

describe("registration number row (extracted vs lookup)", () => {
  const mismatchResponse: unknown = {
    registry_check_available: true,
    overall_status: "mismatch_found",
    confidence_score: 0.4,
    matched_record: {
      company_name: "Beispiel Muster GmbH",
      registration_number: "619122z",
      legal_form: "GmbH",
      address: null,
      seat: null,
      status: "aktiv",
      managing_directors: [],
    },
    field_comparisons: [
      {
        field_name: "registration_number",
        // the provider echoes the lookup value — it must not become "extracted"
        extracted_value: "619122z",
        registry_value: "619122z",
        status: "mismatch",
      },
    ],
    suggested_enrichments: {},
    notes: [],
    source_snapshot: {
      snapshot_id: "snap-2",
      source: {
        source_id: "firmenakte",
        category: "commercial_registry_aggregator",
        provider_name: "Firmenakte",
        authority: "commercial",
        retrieval_method: "api",
        source_record_reference: null,
        environment: "production",
      },
      subject_entity_reference: "e2",
      retrieved_at: "2026-02-02T10:00:00Z",
      effective_at: null,
      observations: [],
      availability: "available",
      missing_fields: [],
      failure_classification: null,
    },
    contradictions: [
      {
        normalized_field: "registration_number",
        observation_references: [],
        source_authorities: [],
        comparison_type: "value_mismatch",
        materiality: "material",
        temporal_relationship: "unknown",
        resolution_status: "unresolved",
        reason_code: "identifier_differs",
        recommended_escalation: "manual_review_recommended",
      },
    ],
  };

  const parsed = normalizeRegistryResponse(mismatchResponse) as RegistryCheckResponse;
  const rows = buildDisplayRows(parsed, {
    company_name: "Beispiel Muster GmbH",
    extracted_registration_number: "6191222",
    lookup_registration_number: "619122z",
  });
  const row = rows.find((r) => r.field === "registration_number")!;

  it("shows the untouched extracted value and the Firmenakte observation", () => {
    expect(row.extracted).toBe("6191222");
    expect(row.observed).toBe("619122z");
  });

  it("renders the backend mismatch and manufactures no false agreement", () => {
    expect(row.comparisonType).toBe("value_mismatch");
    expect(rowTone(row)).toBe("warning");
    expect(row.escalate).toBe(true);
  });

  it("never emits a managing-directors row", () => {
    expect(rows.some((r) => String(r.field).includes("director"))).toBe(false);
  });

  it("exposes no provider payload or credentials", () => {
    const serialized = JSON.stringify(parsed);
    expect(serialized).not.toMatch(/api[_-]?key/i);
    expect(parsed.source_snapshot?.observations).toEqual([]);
  });
});
