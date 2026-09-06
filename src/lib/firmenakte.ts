// Pure logic for the Firmenakte cross-check: input validation, defensive
// response normalization and display mapping. No network, no persistence.

import type {
  ComparisonType,
  CompanyFactLayer,
  Contradiction,
  FailureClassification,
  FirmenakteFieldComparison,
  LegacyComparisonStatus,
  RegistryCheckInput,
  RegistryCheckResponse,
  RegistryContractVersion,
  RegistryRequestScope,
} from "./firmenakteTypes";
import {
  parseRegistryCheckPayload,
  parseRegistryEdgeSuccess,
} from "../../supabase/functions/_shared/registry_contract.ts";
import {
  buildVersionedUpstreamBody,
  sanitizeLookupNumber,
} from "../../supabase/functions/registry-check/request.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Registration number: 1–9 digits followed by one letter (formatting tolerated). */
export function normalizeRegistrationNumber(raw: string): string | null {
  const result = sanitizeLookupNumber(raw);
  return result === false ? null : result;
}

export function isValidRegistrationNumber(raw: string): boolean {
  return normalizeRegistrationNumber(raw) !== null;
}

export type InputValidation =
  | { valid: true; value: RegistryCheckInput }
  | { valid: false; reason: "missing_company" | "invalid_registration_number" | "invalid_field" };

/**
 * Validate the browser-side form before calling the edge function.
 * The extracted registration number is passed through untouched (sanitized only);
 * only the editable lookup identifier is validated and normalized.
 */
export function validateRegistryInput(input: RegistryCheckInput): InputValidation {
  const built = buildVersionedUpstreamBody(
    input as unknown as Record<string, unknown>,
    input.registry_contract_version,
  );
  if (built.ok === false) {
    return {
      valid: false,
      reason: built.reason === "contract_mismatch"
        ? "invalid_field"
        : built.reason,
    };
  }
  return {
    valid: true,
    value: {
      registry_contract_version: built.contractVersion,
      company_name: built.body.company.company_name,
      extracted_registration_number: built.body.company.registration_number,
      lookup_registration_number: built.body.lookup_registration_number,
      legal_form: built.body.company.legal_form,
      address: built.body.company.address,
      seat: built.body.company.seat,
      status: built.body.company.status,
      ...(built.body.company.managing_directors !== undefined
        ? { managing_directors: built.body.company.managing_directors }
        : {}),
      requested_target_entity_id: built.scope.requested_target_entity_id,
      requested_source_document_id: built.scope.requested_source_document_id,
    },
  };
}


// ---------------------------------------------------------------------------
// Registry trust boundary
// ---------------------------------------------------------------------------

/** Direct manual endpoint responses must already be Pydantic-materialized. */
export function normalizeRegistryResponse(raw: unknown): RegistryCheckResponse | null {
  return parseRegistryCheckPayload(raw)?.response ?? null;
}

/** Edge responses are additionally bound to the active browser target/document. */
export function normalizeRegistryEdgeResponse(
  raw: unknown,
  expectedScope: RegistryRequestScope,
  expectedContractVersion?: RegistryContractVersion,
): RegistryCheckResponse | null {
  const parsed = parseRegistryEdgeSuccess(raw, expectedScope);
  if (
    !parsed ||
    (expectedContractVersion !== undefined &&
      parsed.contract_version !== expectedContractVersion)
  ) return null;
  return parsed.response;
}

/** Embedded Current and Legacy objects cross the identical closed boundary. */
export function normalizeEmbeddedRegistryCheck(raw: unknown): RegistryCheckResponse | null {
  return parseRegistryCheckPayload(raw)?.response ?? null;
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
  "managing_directors",
] as const;

export type DisplayField = (typeof DISPLAY_FIELDS)[number];

const FIELD_ALIASES: Record<string, DisplayField> = {
  registration_number: "registration_number",
  "company.registration_number": "registration_number",
  company_registration_number: "registration_number",
  firmenbuchnummer: "registration_number",
  fn: "registration_number",
  company_name: "company_name",
  "company.name": "company_name",
  name: "company_name",
  legal_form: "legal_form",
  "company.legal_form": "legal_form",
  status: "status",
  company_status: "status",
  "company.status": "status",
  address: "address",
  address_or_seat: "address",
  registered_address_or_seat: "address",
  "company.registered_address": "address",
  registered_address: "address",
  seat: "address",
  managing_director_name: "managing_directors",
  managing_directors: "managing_directors",
  "company.managing_director": "managing_directors",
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
    managing_directors: extracted.managing_directors?.length
      ? extracted.managing_directors.join(", ")
      : null,
  };
  const fallbackObserved: Record<DisplayField, string | null> = {
    registration_number: record?.registration_number ?? null,
    company_name: record?.company_name || null,
    legal_form: record?.legal_form ?? null,
    status: record?.status ?? null,
    address: record?.address ?? record?.seat ?? null,
    managing_directors: record?.managing_directors.length
      ? record.managing_directors.join(", ")
      : null,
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

const CONTRADICTION_FACT_FIELDS: Partial<Record<string, FactField>> = {
  company_registration_number: "registration_number",
  "company.registration_number": "registration_number",
  company_name: "company_name",
  "company.name": "company_name",
  legal_form: "legal_form",
  "company.legal_form": "legal_form",
  company_status: "status",
  "company.status": "status",
  registered_address_or_seat: "address_or_seat",
  "company.registered_address": "address_or_seat",
};

/** Build the three-layer fact table. Rows with no data at all are omitted. */
export function buildFactRows(response: RegistryCheckResponse): FactRow[] {
  const identityResolved = response.unique_company_resolved && !response.manual_review_required;
  const unresolvedFields = new Set(
    unresolvedContradictions(response)
      .map((contradiction) => CONTRADICTION_FACT_FIELDS[contradiction.normalized_field])
      .filter((field): field is FactField => field !== undefined),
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
      c.resolution_status !== "no_action_required",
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
