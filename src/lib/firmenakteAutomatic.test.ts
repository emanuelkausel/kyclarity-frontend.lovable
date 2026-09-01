import { describe, it, expect } from "vitest";
import {
  buildFactRows,
  classifyAutomatic,
  extractEmbeddedRegistryCheck,
  hasUnresolvedContradiction,
  normalizeEmbeddedRegistryCheck,
} from "./firmenakte";

const resolvedCheck = {
  overall_status: "verified",
  confidence_score: 0.98,
  registry_check_available: true,
  automatic_verification_attempted: true,
  unique_company_resolved: true,
  manual_review_required: false,
  provider_request_count: 1,
  resolution_policy_id: "firmenakte_unique_exact_identity_v1",
  resolution_reason: "valid_fnr_identity_consistent",
  extracted_facts: {
    company_name: "Muster GmbH",
    registration_number: "34853f",
    status: "active",
    address_or_seat: "Wien",
  },
  registry_observations: {
    company_name: "Muster GmbH",
    registration_number: "FN 34853 f",
    legal_form: "GmbH",
    status: "active",
    address_or_seat: "1010 Wien",
  },
  resolved_verified_facts: {
    company_name: "Muster GmbH",
    registration_number: "FN 34853 f",
    legal_form: "GmbH",
    status: "active",
    address_or_seat: "1010 Wien",
  },
  contradictions: [],
};

describe("embedded automatic registry check", () => {
  it("reads job.result.registry_check", () => {
    const parsed = extractEmbeddedRegistryCheck({ registry_check: resolvedCheck });
    expect(parsed?.unique_company_resolved).toBe(true);
    expect(parsed?.resolution_policy_id).toBe("firmenakte_unique_exact_identity_v1");
  });

  it("falls back to corporate_result.registry_check", () => {
    const parsed = extractEmbeddedRegistryCheck({
      corporate_result: { registry_check: resolvedCheck },
    });
    expect(parsed?.overall_status).toBe("verified");
  });

  it("returns null when registry_check is absent (older/skipped jobs)", () => {
    expect(extractEmbeddedRegistryCheck({ corporate_result: {} })).toBeNull();
    expect(extractEmbeddedRegistryCheck({})).toBeNull();
    expect(extractEmbeddedRegistryCheck(null)).toBeNull();
  });

  it("defaults registry_check_available to true when omitted", () => {
    const { registry_check_available: _omit, ...rest } = resolvedCheck;
    expect(normalizeEmbeddedRegistryCheck(rest)?.registry_check_available).toBe(true);
  });

  it("ignores undocumented extra keys", () => {
    const parsed = normalizeEmbeddedRegistryCheck({ ...resolvedCheck, secret_field: "x" });
    expect(parsed && "secret_field" in parsed).toBe(false);
  });
});

describe("classifyAutomatic", () => {
  it("resolved", () => {
    expect(classifyAutomatic(normalizeEmbeddedRegistryCheck(resolvedCheck)!)).toEqual({
      kind: "resolved",
    });
  });

  it("not attempted", () => {
    const parsed = normalizeEmbeddedRegistryCheck({
      ...resolvedCheck,
      automatic_verification_attempted: false,
    })!;
    expect(classifyAutomatic(parsed).kind).toBe("not_attempted");
  });

  it("ambiguous when no unique company resolved", () => {
    const parsed = normalizeEmbeddedRegistryCheck({
      ...resolvedCheck,
      unique_company_resolved: false,
      resolution_reason: "identity_ambiguous_or_conflicting",
    })!;
    expect(classifyAutomatic(parsed).kind).toBe("ambiguous");
  });

  it("review when the backend requires manual review", () => {
    const parsed = normalizeEmbeddedRegistryCheck({
      ...resolvedCheck,
      manual_review_required: true,
    })!;
    expect(classifyAutomatic(parsed).kind).toBe("review");
  });

  it("unavailable on provider failure", () => {
    const parsed = normalizeEmbeddedRegistryCheck({
      ...resolvedCheck,
      source_snapshot: {
        snapshot_id: "s1",
        source: { source_id: "firmenakte", category: "commercial_registry_aggregator", authority: "commercial", retrieval_method: "api" },
        subject_entity_reference: "e1",
        retrieved_at: "2026-09-01T10:00:00Z",
        availability: "unavailable",
        failure_classification: "timeout",
      },
    })!;
    expect(classifyAutomatic(parsed)).toEqual({ kind: "unavailable", classification: "timeout" });
  });

  it("unavailable when the check is not available", () => {
    const parsed = normalizeEmbeddedRegistryCheck({
      ...resolvedCheck,
      registry_check_available: false,
      resolution_reason: "provider_not_configured",
    })!;
    expect(classifyAutomatic(parsed)).toEqual({
      kind: "unavailable",
      classification: "not_configured",
    });
  });
});

describe("buildFactRows", () => {
  const parsed = normalizeEmbeddedRegistryCheck(resolvedCheck)!;
  const rows = buildFactRows(parsed);

  it("keeps extracted evidence alongside observations and resolved facts", () => {
    const reg = rows.find((r) => r.field === "registration_number")!;
    expect(reg.extracted).toBe("34853f");
    expect(reg.observed).toBe("FN 34853 f");
    expect(reg.resolved).toBe("FN 34853 f");
    expect(reg.corrected).toBe(true);
    expect(reg.divergent).toBe(true);
  });

  it("marks confirmed values as not corrected", () => {
    const name = rows.find((r) => r.field === "company_name")!;
    expect(name.corrected).toBe(false);
    expect(name.divergent).toBe(false);
  });

  it("flags single-source fields", () => {
    const legal = rows.find((r) => r.field === "legal_form")!;
    expect(legal.extracted).toBeNull();
    expect(legal.onlyOneSource).toBe(true);
  });

  it("omits fields without any data", () => {
    const empty = normalizeEmbeddedRegistryCheck({
      ...resolvedCheck,
      extracted_facts: {},
      registry_observations: {},
      resolved_verified_facts: {},
    })!;
    expect(buildFactRows(empty)).toEqual([]);
  });
});

describe("hasUnresolvedContradiction", () => {
  it("detects open escalations", () => {
    const parsed = normalizeEmbeddedRegistryCheck({
      ...resolvedCheck,
      contradictions: [
        {
          normalized_field: "company_name",
          comparison_type: "value_mismatch",
          materiality: "material",
          temporal_relationship: "unknown",
          resolution_status: "unresolved",
          recommended_escalation: "manual_review_recommended",
        },
      ],
    })!;
    expect(hasUnresolvedContradiction(parsed)).toBe(true);
  });

  it("ignores resolved contradictions", () => {
    const parsed = normalizeEmbeddedRegistryCheck({
      ...resolvedCheck,
      contradictions: [
        {
          normalized_field: "company_name",
          comparison_type: "agreement",
          materiality: "informational",
          temporal_relationship: "same_effective_time",
          resolution_status: "resolved_by_explicit_policy",
          recommended_escalation: "no_action_required",
        },
      ],
    })!;
    expect(hasUnresolvedContradiction(parsed)).toBe(false);
  });
});
