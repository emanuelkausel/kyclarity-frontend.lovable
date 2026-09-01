import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import {
  buildFactRows,
  classifyAutomatic,
  extractEmbeddedRegistryCheck,
  hasUnresolvedContradiction,
  normalizeEmbeddedRegistryCheck,
  requiresManualReviewWarning,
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

// ---------------------------------------------------------------------------
// Semantic UI defects: resolved contradictions, legal-form representation
// ---------------------------------------------------------------------------

/** Production-shaped case: malformed FN corrected, legal form spelled out. */
const productionCheck = {
  ...resolvedCheck,
  resolution_reason: "unique_exact_name_no_identity_conflict",
  extracted_facts: {
    company_name: "Muster GmbH",
    registration_number: "34853f",
    legal_form: "GmbH",
    status: "active",
    address_or_seat: "1010 Wien",
  },
  registry_observations: {
    company_name: "Muster GmbH",
    registration_number: "FN 34853 f",
    legal_form: "Gesellschaft mit beschränkter Haftung",
    status: "active",
    address_or_seat: "1010 Wien",
  },
  resolved_verified_facts: {
    company_name: "Muster GmbH",
    registration_number: "FN 34853 f",
    legal_form: "Gesellschaft mit beschränkter Haftung",
    status: "active",
    address_or_seat: "1010 Wien",
  },
  contradictions: [
    {
      normalized_field: "registration_number",
      comparison_type: "value_mismatch",
      materiality: "review",
      temporal_relationship: "same_effective_time",
      resolution_status: "resolved_by_explicit_policy",
      recommended_escalation: "no_action_required",
    },
  ],
};

describe("manual-review warning gate", () => {
  it("does not warn when the registration-number contradiction was resolved by policy", () => {
    const parsed = normalizeEmbeddedRegistryCheck(productionCheck)!;
    expect(hasUnresolvedContradiction(parsed)).toBe(false);
    expect(requiresManualReviewWarning(parsed)).toBe(false);
    expect(classifyAutomatic(parsed).kind).toBe("resolved");
  });

  it("still warns for a genuinely unresolved contradiction", () => {
    const parsed = normalizeEmbeddedRegistryCheck({
      ...productionCheck,
      contradictions: [
        {
          ...productionCheck.contradictions[0],
          resolution_status: "unresolved",
          recommended_escalation: "manual_review_recommended",
        },
      ],
    })!;
    expect(requiresManualReviewWarning(parsed)).toBe(true);
  });

  it("warns when the backend requires manual review", () => {
    const parsed = normalizeEmbeddedRegistryCheck({
      ...productionCheck,
      manual_review_required: true,
    })!;
    expect(requiresManualReviewWarning(parsed)).toBe(true);
    expect(classifyAutomatic(parsed).kind).toBe("review");
  });

  it("treats an unstated resolution status as unknown, not unresolved", () => {
    const parsed = normalizeEmbeddedRegistryCheck({
      ...productionCheck,
      contradictions: [{ normalized_field: "legal_form", comparison_type: "value_mismatch" }],
    })!;
    expect(parsed.contradictions[0].resolution_status).toBeNull();
    expect(requiresManualReviewWarning(parsed)).toBe(false);
  });

  it("keeps the ambiguous warning state", () => {
    const parsed = normalizeEmbeddedRegistryCheck({
      ...productionCheck,
      unique_company_resolved: false,
    })!;
    expect(classifyAutomatic(parsed).kind).toBe("ambiguous");
  });
});

describe("legal-form representation semantics", () => {
  const rows = buildFactRows(normalizeEmbeddedRegistryCheck(productionCheck)!);

  it("marks GmbH vs the spelled-out label as normalized, not corrected", () => {
    const legal = rows.find((r) => r.field === "legal_form")!;
    expect(legal.normalized).toBe(true);
    expect(legal.corrected).toBe(false);
    expect(legal.divergent).toBe(false);
  });

  it("lists only the registration number as an automatic correction", () => {
    expect(rows.filter((r) => r.corrected).map((r) => r.field)).toEqual(["registration_number"]);
  });

  it("preserves the extracted document evidence untouched", () => {
    expect(rows.find((r) => r.field === "registration_number")!.extracted).toBe("34853f");
    expect(rows.find((r) => r.field === "legal_form")!.extracted).toBe("GmbH");
  });

  it("keeps a legal-form difference as a correction when identity is not resolved", () => {
    const parsed = normalizeEmbeddedRegistryCheck({
      ...productionCheck,
      manual_review_required: true,
    })!;
    const legal = buildFactRows(parsed).find((r) => r.field === "legal_form")!;
    expect(legal.normalized).toBe(false);
    expect(legal.corrected).toBe(true);
  });

  it("keeps a legal-form difference as a correction when that field is unresolved", () => {
    const parsed = normalizeEmbeddedRegistryCheck({
      ...productionCheck,
      contradictions: [
        {
          normalized_field: "legal_form",
          comparison_type: "value_mismatch",
          materiality: "material",
          temporal_relationship: "unknown",
          resolution_status: "unresolved",
          recommended_escalation: "manual_review_recommended",
        },
      ],
    })!;
    const legal = buildFactRows(parsed).find((r) => r.field === "legal_form")!;
    expect(legal.corrected).toBe(true);
  });
});

describe("automatic card rendering surface", () => {
  const source = readFileSync(
    new URL("../components/AutomaticFirmenakteCard.tsx", import.meta.url),
    "utf8",
  );

  it("never renders provider_request_count", () => {
    expect(source).not.toContain("provider_request_count");
  });

  it("issues no network request while rendering", () => {
    expect(source).not.toMatch(/fetch\(|supabase\.functions|runRegistryCheck/);
  });

  it("keeps the manual cross-check collapsed behind an explicit toggle", () => {
    expect(source).toContain("useState(false)");
    expect(source).toContain("showManual && ");
  });
});

describe("fail-closed contradiction gating", () => {
  const withStatus = (contradiction: Record<string, unknown>) =>
    normalizeEmbeddedRegistryCheck({ ...resolvedCheck, contradictions: [contradiction] })!;

  const base = {
    normalized_field: "company_name",
    comparison_type: "value_mismatch",
    materiality: "material",
    temporal_relationship: "unknown",
    recommended_escalation: "no_action_required",
  };

  it("explicit resolved_by_explicit_policy → no warning", () => {
    expect(requiresManualReviewWarning(withStatus({ ...base, resolution_status: "resolved_by_explicit_policy" }))).toBe(false);
  });

  it("explicit no_action_required → no warning", () => {
    expect(requiresManualReviewWarning(withStatus({ ...base, resolution_status: "no_action_required" }))).toBe(false);
  });

  it("explicit unresolved → warning", () => {
    expect(requiresManualReviewWarning(withStatus({ ...base, resolution_status: "unresolved" }))).toBe(true);
  });

  it("null status → warning", () => {
    expect(requiresManualReviewWarning(withStatus({ ...base, resolution_status: null }))).toBe(true);
  });

  it("missing status → warning", () => {
    expect(requiresManualReviewWarning(withStatus({ ...base }))).toBe(true);
  });

  it("unknown future status → warning", () => {
    expect(requiresManualReviewWarning(withStatus({ ...base, resolution_status: "resolved_by_future_thing" }))).toBe(true);
  });

  it("manual_review_required always warns", () => {
    const parsed = normalizeEmbeddedRegistryCheck({
      ...resolvedCheck,
      manual_review_required: true,
      contradictions: [{ ...base, resolution_status: "no_action_required" }],
    })!;
    expect(requiresManualReviewWarning(parsed)).toBe(true);
  });

  it("confirmed production case renders without the orange warning", () => {
    const parsed = normalizeEmbeddedRegistryCheck({
      ...resolvedCheck,
      contradictions: [
        { ...base, normalized_field: "registration_number", resolution_status: "resolved_by_explicit_policy" },
        { ...base, normalized_field: "legal_form", resolution_status: "resolved_by_explicit_policy" },
      ],
    })!;
    expect(requiresManualReviewWarning(parsed)).toBe(false);
    expect(buildFactRows(parsed).find((r) => r.field === "registration_number")!.corrected).toBe(true);
  });
});
