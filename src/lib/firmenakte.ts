// Pure logic for the Firmenakte cross-check: input validation, defensive
// response normalization and display mapping. No network, no persistence.

import type {
  Availability,
  ComparisonType,
  CompanyFactLayer,
  Contradiction,
  Escalation,
  FailureClassification,
  FirmenakteFieldComparison,
  LegacyComparisonStatus,
  OverallStatus,
  RegistryCheckInput,
  RegistryCheckResponse,
  RegistryCompanyData,
  ResolutionStatus,
  SourceSnapshot,
} from "./firmenakteTypes";

const MAX_FIELD_LENGTH = 300;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Registration number: 1–9 digits followed by one letter (formatting tolerated). */
export function normalizeRegistrationNumber(raw: string): string | null {
  const cleaned = raw.trim().replace(/^fn\s*/i, "").replace(/\s+/g, "");
  const match = /^(\d{1,9})([a-zA-Z])$/.exec(cleaned);
  if (!match) return null;
  return `${String(Number(match[1]))}${match[2].toLowerCase()}`;
}

export function isValidRegistrationNumber(raw: string): boolean {
  return normalizeRegistrationNumber(raw) !== null;
}

export type InputValidation =
  | { valid: true; value: RegistryCheckInput }
  | { valid: false; reason: "missing_company" | "invalid_registration_number" | "invalid_field" };

function sanitizeField(value: string | null | undefined): string | null | undefined {
  if (value == null) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > MAX_FIELD_LENGTH) return undefined;
  if (CONTROL_CHARS.test(trimmed)) return undefined;
  return trimmed;
}

/**
 * Validate the browser-side form before calling the edge function.
 * The extracted registration number is passed through untouched (sanitized only);
 * only the editable lookup identifier is validated and normalized.
 */
export function validateRegistryInput(input: RegistryCheckInput): InputValidation {
  const out: RegistryCheckInput = {};
  const keys = ["company_name", "legal_form", "address", "seat", "status"] as const;
  for (const key of keys) {
    const sanitized = sanitizeField(input[key]);
    if (sanitized === undefined) return { valid: false, reason: "invalid_field" };
    out[key] = sanitized;
  }

  // Original extracted evidence — never normalized or rewritten.
  const extracted = sanitizeField(input.extracted_registration_number);
  if (extracted === undefined) return { valid: false, reason: "invalid_field" };
  out.extracted_registration_number = extracted;

  const rawLookup = sanitizeField(input.lookup_registration_number);
  if (rawLookup === undefined) return { valid: false, reason: "invalid_field" };
  if (rawLookup) {
    const normalized = normalizeRegistrationNumber(rawLookup);
    if (!normalized) return { valid: false, reason: "invalid_registration_number" };
    out.lookup_registration_number = normalized;
  } else {
    out.lookup_registration_number = null;
  }

  if (!out.company_name && !out.lookup_registration_number) {
    return { valid: false, reason: "missing_company" };
  }
  return { valid: true, value: out };
}


// ---------------------------------------------------------------------------
// Defensive response normalization (allowlist only documented fields)
// ---------------------------------------------------------------------------

const OVERALL_STATUSES: OverallStatus[] = [
  "verified",
  "partially_verified",
  "mismatch_found",
  "insufficient_data",
];
const LEGACY_STATUSES: LegacyComparisonStatus[] = [
  "confirmed",
  "mismatch",
  "missing_in_extraction",
  "missing_in_registry",
];
const AVAILABILITIES: Availability[] = ["available", "partial", "unavailable"];
const FAILURES: FailureClassification[] = [
  "not_configured",
  "not_found",
  "timeout",
  "access_denied",
  "unauthorized",
  "rate_limited",
  "provider_unavailable",
  "provider_error",
  "invalid_response",
  "unexpected_provider_response",
  "unsupported_schema",
  "incomplete_identity",
  "unknown",
];
const COMPARISON_TYPES: ComparisonType[] = [
  "agreement",
  "missing_from_one_source",
  "value_mismatch",
  "temporal_difference",
  "identity_ambiguity",
  "stale_observation",
  "source_unavailable",
  "incomparable_values",
];

function oneOf<T extends string>(value: unknown, allowed: T[], fallback: T): T {
  return typeof value === "string" && (allowed as string[]).includes(value) ? (value as T) : fallback;
}

function optionalOneOf<T extends string>(value: unknown, allowed: T[]): T | null {
  return typeof value === "string" && (allowed as string[]).includes(value) ? (value as T) : null;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 2000) : null;
}

function strArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map(str).filter((v): v is string => v !== null) : [];
}

function valueOrList(value: unknown): string | string[] | null {
  if (Array.isArray(value)) {
    const list = strArray(value);
    return list.length ? list : null;
  }
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return str(value);
}

function normalizeMatchedRecord(value: unknown): RegistryCompanyData | null {
  if (!isRecord(value)) return null;
  return {
    company_name: str(value.company_name) ?? "",
    registration_number: str(value.registration_number),
    legal_form: str(value.legal_form),
    address: str(value.address),
    seat: str(value.seat),
    status: str(value.status),
    managing_directors: strArray(value.managing_directors),
  };
}

function normalizeSnapshot(value: unknown): SourceSnapshot | null {
  if (!isRecord(value)) return null;
  const source = isRecord(value.source) ? value.source : {};
  return {
    snapshot_id: str(source.snapshot_id) ?? str(value.snapshot_id) ?? "",
    source: {
      source_id: str(source.source_id) ?? "",
      category: str(source.category) ?? "",
      provider_name: str(source.provider_name),
      authority: oneOf(
        source.authority,
        ["official", "commercial", "secondary", "derived", "unknown"],
        "unknown",
      ),
      retrieval_method: str(source.retrieval_method) ?? "",
      source_record_reference: str(source.source_record_reference),
      environment: oneOf(source.environment, ["production", "test", "mock"], "production"),
    },
    subject_entity_reference: str(value.subject_entity_reference) ?? "",
    retrieved_at: str(value.retrieved_at) ?? "",
    effective_at: str(value.effective_at),
    observations: [],
    availability: oneOf(value.availability, AVAILABILITIES, "unavailable"),
    missing_fields: strArray(value.missing_fields),
    failure_classification: optionalOneOf(value.failure_classification, FAILURES),
  };
}

function normalizeContradictions(value: unknown): Contradiction[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord).map((c) => ({
    normalized_field: str(c.normalized_field) ?? "",
    observation_references: [],
    source_authorities: [],
    comparison_type: oneOf(c.comparison_type, COMPARISON_TYPES, "incomparable_values"),
    materiality: oneOf(c.materiality, ["informational", "review", "material"], "informational"),
    temporal_relationship: oneOf(
      c.temporal_relationship,
      ["same_effective_time", "different_effective_time", "unknown"],
      "unknown",
    ),
    // Unknown / absent values stay `null`: a contradiction counts as unresolved
    // only when the backend explicitly says so.
    resolution_status: optionalOneOf<ResolutionStatus>(c.resolution_status, [
      "unresolved",
      "no_action_required",
      "resolved_by_explicit_policy",
      "resolved_by_user_decision",
    ]),
    reason_code: str(c.reason_code),
    recommended_escalation: optionalOneOf<Escalation>(c.recommended_escalation, [
      "no_action_required",
      "manual_review_recommended",
      "authoritative_verification_recommended",
      "unresolved",
    ]),
  }));
}

function normalizeComparisons(value: unknown): FirmenakteFieldComparison[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord).map((c) => ({
    field_name: str(c.field_name) ?? "",
    extracted_value: valueOrList(c.extracted_value),
    registry_value: valueOrList(c.registry_value),
    status: oneOf(c.status, LEGACY_STATUSES, "missing_in_registry"),
  }));
}

function normalizeFactLayer(value: unknown): CompanyFactLayer {
  if (!isRecord(value)) return {};
  return {
    company_name: str(value.company_name),
    registration_number: str(value.registration_number),
    legal_form: str(value.legal_form),
    status: str(value.status),
    address_or_seat: str(value.address_or_seat),
  };
}

/** Returns null when the payload is not a usable registry-check envelope. */
export function normalizeRegistryResponse(raw: unknown): RegistryCheckResponse | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.registry_check_available !== "boolean") return null;
  return normalizeEnvelope(raw, raw.registry_check_available);
}

/**
 * Embedded (automatic) result inside a completed job. `registry_check_available`
 * carries a backend default of `true`, so tolerate its absence here.
 */
export function normalizeEmbeddedRegistryCheck(raw: unknown): RegistryCheckResponse | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.overall_status !== "string" && typeof raw.confidence_score !== "number") {
    return null;
  }
  const available =
    typeof raw.registry_check_available === "boolean" ? raw.registry_check_available : true;
  return normalizeEnvelope(raw, available);
}

function normalizeEnvelope(
  raw: Record<string, unknown>,
  available: boolean,
): RegistryCheckResponse {
  const enrichments: Record<string, string | string[]> = {};
  if (isRecord(raw.suggested_enrichments)) {
    for (const [key, value] of Object.entries(raw.suggested_enrichments)) {
      const normalized = valueOrList(value);
      if (normalized !== null) enrichments[key] = normalized;
    }
  }

  const score = typeof raw.confidence_score === "number" && Number.isFinite(raw.confidence_score)
    ? Math.min(1, Math.max(0, raw.confidence_score))
    : 0;

  const requestCount =
    typeof raw.provider_request_count === "number" && Number.isFinite(raw.provider_request_count)
      ? Math.min(2, Math.max(0, Math.trunc(raw.provider_request_count)))
      : 0;

  return {
    overall_status: oneOf(raw.overall_status, OVERALL_STATUSES, "insufficient_data"),
    confidence_score: score,
    registry_check_available: available,
    matched_record: normalizeMatchedRecord(raw.matched_record),
    field_comparisons: normalizeComparisons(raw.field_comparisons),
    suggested_enrichments: enrichments,
    notes: strArray(raw.notes),
    source_snapshot: normalizeSnapshot(raw.source_snapshot),
    contradictions: normalizeContradictions(raw.contradictions),
    automatic_verification_attempted: raw.automatic_verification_attempted === true,
    unique_company_resolved: raw.unique_company_resolved === true,
    extracted_facts: normalizeFactLayer(raw.extracted_facts),
    registry_observations: normalizeFactLayer(raw.registry_observations),
    resolved_verified_facts: normalizeFactLayer(raw.resolved_verified_facts),
    resolution_policy_id: str(raw.resolution_policy_id),
    resolution_reason: str(raw.resolution_reason),
    manual_review_required: raw.manual_review_required === true,
    provider_request_count: requestCount,
  };
}

/**
 * Locate the automatic registry check inside a completed job result.
 * Documented paths: `result.registry_check` and `result.corporate_result.registry_check`.
 * Older / skipped / non-corporate jobs may omit it entirely.
 */
export function extractEmbeddedRegistryCheck(result: unknown): RegistryCheckResponse | null {
  if (!isRecord(result)) return null;
  const direct = normalizeEmbeddedRegistryCheck(result.registry_check);
  if (direct) return direct;
  const corporate = result.corporate_result;
  if (isRecord(corporate)) return normalizeEmbeddedRegistryCheck(corporate.registry_check);
  return null;
}


// ---------------------------------------------------------------------------
// Display mapping
// ---------------------------------------------------------------------------

/** Fields shown in the comparison table, in display order. */
export const DISPLAY_FIELDS = [
  "registration_number",
  "company_name",
  "legal_form",
  "status",
  "address",
] as const;

export type DisplayField = (typeof DISPLAY_FIELDS)[number];

const FIELD_ALIASES: Record<string, DisplayField> = {
  registration_number: "registration_number",
  firmenbuchnummer: "registration_number",
  fn: "registration_number",
  company_name: "company_name",
  name: "company_name",
  legal_form: "legal_form",
  status: "status",
  address: "address",
  registered_address: "address",
  seat: "address",
};

export interface DisplayRow {
  field: DisplayField;
  extracted: string | null;
  observed: string | null;
  status: LegacyComparisonStatus | null;
  comparisonType: ComparisonType | null;
  escalate: boolean;
}

function flatten(value: string | string[] | null): string | null {
  if (value == null) return null;
  return Array.isArray(value) ? (value.length ? value.join(", ") : null) : value || null;
}

export function buildDisplayRows(
  response: RegistryCheckResponse,
  extracted: RegistryCheckInput,
): DisplayRow[] {
  const byField = new Map<DisplayField, FirmenakteFieldComparison>();
  for (const c of response.field_comparisons) {
    const key = FIELD_ALIASES[c.field_name.toLowerCase()];
    if (key && !byField.has(key)) byField.set(key, c);
  }
  const contradictionByField = new Map<DisplayField, Contradiction>();
  for (const c of response.contradictions) {
    const key = FIELD_ALIASES[c.normalized_field.toLowerCase()];
    if (key && !contradictionByField.has(key)) contradictionByField.set(key, c);
  }

  const record = response.matched_record;
  const fallbackExtracted: Record<DisplayField, string | null> = {
    registration_number: extracted.extracted_registration_number ?? null,
    company_name: extracted.company_name ?? null,
    legal_form: extracted.legal_form ?? null,
    status: extracted.status ?? null,
    address: extracted.address ?? extracted.seat ?? null,
  };
  const fallbackObserved: Record<DisplayField, string | null> = {
    registration_number: record?.registration_number ?? null,
    company_name: record?.company_name || null,
    legal_form: record?.legal_form ?? null,
    status: record?.status ?? null,
    address: record?.address ?? record?.seat ?? null,
  };

  return DISPLAY_FIELDS.map((field) => {
    const comparison = byField.get(field);
    const contradiction = contradictionByField.get(field) ?? null;
    // The registration-number row always shows the untouched extracted document
    // value; the lookup identifier must never be presented as evidence.
    const extractedValue =
      field === "registration_number"
        ? fallbackExtracted.registration_number
        : flatten(comparison?.extracted_value ?? null) ?? fallbackExtracted[field];
    return {
      field,
      extracted: extractedValue,
      observed: flatten(comparison?.registry_value ?? null) ?? fallbackObserved[field],
      status: comparison?.status ?? null,
      comparisonType: contradiction?.comparison_type ?? null,
      escalate:
        !!contradiction &&
        contradiction.recommended_escalation !== "no_action_required" &&
        contradiction.resolution_status === "unresolved",
    };
  });

}

export type RowTone = "success" | "info" | "warning" | "neutral";

export function rowTone(row: DisplayRow): RowTone {
  switch (row.comparisonType) {
    case "agreement":
      return "success";
    case "missing_from_one_source":
    case "temporal_difference":
      return "info";
    case "value_mismatch":
    case "identity_ambiguity":
    case "stale_observation":
    case "incomparable_values":
      return "warning";
    case "source_unavailable":
      return "neutral";
    default:
      break;
  }
  switch (row.status) {
    case "confirmed":
      return "success";
    case "mismatch":
      return "warning";
    case "missing_in_extraction":
    case "missing_in_registry":
      return "info";
    default:
      return "neutral";
  }
}

export type CardState =
  | { kind: "disabled" }
  | { kind: "failure"; classification: FailureClassification }
  | { kind: "partial"; missingFields: string[] }
  | { kind: "result" };

/** Decide how the card should present the response. */
export function classifyResponse(response: RegistryCheckResponse): CardState {
  const snapshot = response.source_snapshot;
  if (!response.registry_check_available && !snapshot) return { kind: "disabled" };
  if (snapshot?.failure_classification) {
    return { kind: "failure", classification: snapshot.failure_classification };
  }
  if (!response.registry_check_available) return { kind: "disabled" };
  if (snapshot?.availability === "unavailable") {
    return { kind: "failure", classification: "unknown" };
  }
  if (snapshot?.availability === "partial") {
    return { kind: "partial", missingFields: snapshot.missing_fields };
  }
  return { kind: "result" };
}

// ---------------------------------------------------------------------------
// Automatic verification layer (embedded job result)
// ---------------------------------------------------------------------------

export const FACT_FIELDS = [
  "registration_number",
  "company_name",
  "legal_form",
  "status",
  "address_or_seat",
] as const;

export type FactField = (typeof FACT_FIELDS)[number];

export interface FactRow {
  field: FactField;
  extracted: string | null;
  observed: string | null;
  resolved: string | null;
  /** Resolved value materially differs from the extracted document value. */
  corrected: boolean;
  /** Same fact, different representation — confirmed by the resolution policy. */
  normalized: boolean;
  /** Extracted and observed values differ (unresolved divergence). */
  divergent: boolean;
  /** Only one of the two sources carries a value. */
  onlyOneSource: boolean;
}

function factValue(layer: CompanyFactLayer, field: FactField): string | null {
  const value = layer[field];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function sameValue(a: string | null, b: string | null): boolean {
  if (a == null || b == null) return false;
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * Fields whose extracted and registry representations may legitimately differ
 * in wording while denoting the same fact (e.g. "GmbH" vs the spelled-out
 * legal form). Only applied when the backend reports a uniquely resolved
 * identity without an unresolved contradiction on that field — no fuzzy
 * matching and no frontend alias table.
 */
const REPRESENTATION_FIELDS: ReadonlySet<FactField> = new Set(["legal_form"]);

/** Build the three-layer fact table. Rows with no data at all are omitted. */
export function buildFactRows(response: RegistryCheckResponse): FactRow[] {
  const identityResolved = response.unique_company_resolved && !response.manual_review_required;
  const unresolvedFields = new Set(
    unresolvedContradictions(response).map((c) => c.normalized_field.toLowerCase()),
  );

  return FACT_FIELDS.map((field) => {
    const extracted = factValue(response.extracted_facts, field);
    const observed = factValue(response.registry_observations, field);
    const resolved = factValue(response.resolved_verified_facts, field);
    const differs = !!resolved && !!extracted && !sameValue(resolved, extracted);
    const normalized =
      differs &&
      identityResolved &&
      REPRESENTATION_FIELDS.has(field) &&
      !unresolvedFields.has(field);
    return {
      field,
      extracted,
      observed,
      resolved,
      corrected: differs && !normalized,
      normalized,
      divergent: !!extracted && !!observed && !sameValue(extracted, observed) && !normalized,
      onlyOneSource: (!!extracted && !observed) || (!extracted && !!observed),
    };
  }).filter((row) => row.extracted || row.observed || row.resolved);
}

export type AutomaticState =
  | { kind: "not_attempted" }
  | { kind: "unavailable"; classification: FailureClassification }
  | { kind: "ambiguous" }
  | { kind: "review" }
  | { kind: "resolved" };

/** Decide how the automatic result should be presented. Never mutates data. */
export function classifyAutomatic(response: RegistryCheckResponse): AutomaticState {
  if (!response.automatic_verification_attempted) return { kind: "not_attempted" };

  const snapshot = response.source_snapshot;
  const failure = snapshot?.failure_classification ?? null;
  if (!response.registry_check_available) {
    return { kind: "unavailable", classification: failure ?? "not_configured" };
  }
  if (failure) return { kind: "unavailable", classification: failure };
  if (snapshot?.availability === "unavailable") {
    return { kind: "unavailable", classification: "provider_unavailable" };
  }
  if (!response.unique_company_resolved) return { kind: "ambiguous" };
  if (response.manual_review_required) return { kind: "review" };
  return { kind: "resolved" };
}

/**
 * Contradictions the backend explicitly left unresolved. Anything resolved by
 * policy / user decision, marked "no action required", or without an explicit
 * status is not treated as open — frontend string inequality never counts.
 */
/**
 * Fail-closed: a contradiction is closed ONLY when the backend explicitly says
 * `resolved_by_explicit_policy` or `no_action_required`. Unresolved, null,
 * absent, unknown or unsupported statuses all count as open.
 */
export function unresolvedContradictions(response: RegistryCheckResponse): Contradiction[] {
  return response.contradictions.filter(
    (c) =>
      c.resolution_status !== "resolved_by_explicit_policy" &&
      c.resolution_status !== "no_action_required" &&
      c.resolution_status !== "resolved_by_user_decision",
  );
}

/** True when the backend flagged unresolved, material contradictions. */
export function hasUnresolvedContradiction(response: RegistryCheckResponse): boolean {
  return unresolvedContradictions(response).length > 0;
}

/** Orange manual-review warning gate for the automatic card. */
export function requiresManualReviewWarning(response: RegistryCheckResponse): boolean {
  return response.manual_review_required || hasUnresolvedContradiction(response);
}
