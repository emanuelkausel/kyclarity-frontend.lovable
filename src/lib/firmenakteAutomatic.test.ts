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
import type { CurrentRegistryCheckResponse } from "./firmenakteTypes";

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function contradiction(overrides: Record<string, unknown> = {}) {
  return {
    normalized_field: "company.name",
    observation_references: ["synthetic-observation"],
    source_authorities: [{ source_id: "synthetic-source", authority: "derived" }],
    comparison_type: "value_mismatch",
    materiality: "material",
    temporal_relationship: "unknown",
    resolution_status: "unresolved",
    reason_code: "synthetic_difference",
    recommended_escalation: "manual_review_recommended",
    ...overrides,
  };
}

const backendValidatedRegistryCheck = (
  JSON.parse(
    readFileSync(
      new URL("../../tests/fixtures/current_contract/corporate.json", import.meta.url),
      "utf8",
    ),
  ) as { registry_check: CurrentRegistryCheckResponse }
).registry_check;

// Keep every materialized RegistryCheckResult field and nested object from the
// fixture that the offline Python gate validates with the pinned Pydantic
// model. Individual tests change only the field relevant to their assertion.
const resolvedCheck: CurrentRegistryCheckResponse = {
  ...clone(backendValidatedRegistryCheck),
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

  it("rejects a response missing a materialized backend field", () => {
    const { registry_check_available: _omit, ...rest } = resolvedCheck;
    expect(normalizeEmbeddedRegistryCheck(rest)).toBeNull();
  });

  it("rejects undocumented extra keys", () => {
    const parsed = normalizeEmbeddedRegistryCheck({ ...resolvedCheck, secret_field: "x" });
    expect(parsed).toBeNull();
  });

  it("rejects an unknown resolution_reason through both public embedded paths", () => {
    const futureContractValue = {
      ...clone(resolvedCheck),
      resolution_reason: "future_unknown_reason",
    };

    expect(normalizeEmbeddedRegistryCheck(futureContractValue)).toBeNull();
    expect(extractEmbeddedRegistryCheck({
      registry_check: futureContractValue,
    })).toBeNull();
    expect(extractEmbeddedRegistryCheck({
      corporate_result: { registry_check: futureContractValue },
    })).toBeNull();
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
      provider_request_count: 0,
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
        ...resolvedCheck.source_snapshot!,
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
        contradiction(),
      ],
    })!;
    expect(hasUnresolvedContradiction(parsed)).toBe(true);
  });

  it("ignores resolved contradictions", () => {
    const parsed = normalizeEmbeddedRegistryCheck({
      ...resolvedCheck,
      contradictions: [
        contradiction({
          comparison_type: "agreement",
          materiality: "informational",
          temporal_relationship: "same_effective_time",
          resolution_status: "resolved_by_explicit_policy",
          recommended_escalation: "no_action_required",
        }),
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
    contradiction({
      normalized_field: "company.registration_number",
      materiality: "review",
      temporal_relationship: "same_effective_time",
      resolution_status: "resolved_by_explicit_policy",
      recommended_escalation: "no_action_required",
    }),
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

  it("rejects an unstated required resolution status", () => {
    const parsed = normalizeEmbeddedRegistryCheck({
      ...productionCheck,
      contradictions: [{ normalized_field: "company.legal_form", comparison_type: "value_mismatch" }],
    });
    expect(parsed).toBeNull();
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
        contradiction({ normalized_field: "company.legal_form" }),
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
  const withStatus = (value: Record<string, unknown>) =>
    normalizeEmbeddedRegistryCheck({ ...resolvedCheck, contradictions: [contradiction(value)] });

  const base = { normalized_field: "company.name", recommended_escalation: "no_action_required" };

  it("explicit resolved_by_explicit_policy → no warning", () => {
    expect(requiresManualReviewWarning(withStatus({ ...base, resolution_status: "resolved_by_explicit_policy" })!)).toBe(false);
  });

  it("explicit no_action_required → no warning", () => {
    expect(requiresManualReviewWarning(withStatus({ ...base, resolution_status: "no_action_required" })!)).toBe(false);
  });

  it("explicit unresolved → warning", () => {
    expect(requiresManualReviewWarning(withStatus({ ...base, resolution_status: "unresolved" })!)).toBe(true);
  });

  it("null status → contract rejection", () => {
    expect(withStatus({ ...base, resolution_status: null })).toBeNull();
  });

  it("missing status uses no frontend success fallback", () => {
    const withoutStatus = contradiction(base);
    delete withoutStatus.resolution_status;
    expect(normalizeEmbeddedRegistryCheck({
      ...resolvedCheck, contradictions: [withoutStatus],
    })).toBeNull();
  });

  it("unknown future status → contract rejection", () => {
    expect(withStatus({ ...base, resolution_status: "resolved_by_future_thing" })).toBeNull();
  });

  it("manual_review_required always warns", () => {
    const parsed = normalizeEmbeddedRegistryCheck({
      ...resolvedCheck,
      manual_review_required: true,
      contradictions: [contradiction({ ...base, resolution_status: "no_action_required" })],
    })!;
    expect(requiresManualReviewWarning(parsed)).toBe(true);
  });

  it("confirmed production case renders without the orange warning", () => {
    const parsed = normalizeEmbeddedRegistryCheck({
      ...resolvedCheck,
      contradictions: [
        contradiction({ ...base, normalized_field: "company.registration_number", resolution_status: "resolved_by_explicit_policy" }),
        contradiction({ ...base, normalized_field: "company.legal_form", resolution_status: "resolved_by_explicit_policy" }),
      ],
    })!;
    expect(requiresManualReviewWarning(parsed)).toBe(false);
    expect(buildFactRows(parsed).find((r) => r.field === "registration_number")!.corrected).toBe(true);
  });
});
