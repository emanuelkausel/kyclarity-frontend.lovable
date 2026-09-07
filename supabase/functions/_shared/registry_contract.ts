/**
 * Closed public registry contract shared by the edge proxy and the browser.
 *
 * Source of truth:
 * kyclarity-backend@2bdd3bc725cfa4367fed5668d3c0a4bcdb7428c7
 * services/registry/schemas.py
 *
 * The legacy variant is the immediately preceding closed backend contract. It
 * has the same response fields except for the five additive scope fields. A
 * partial scope shape is therefore neither Current nor Legacy.
 */

export const REGISTRY_CONTRACT_CURRENT = "current-v2" as const;
export const REGISTRY_CONTRACT_LEGACY = "legacy-v1" as const;
export type RegistryContractVersion =
  | typeof REGISTRY_CONTRACT_CURRENT
  | typeof REGISTRY_CONTRACT_LEGACY;

export type OverallStatus =
  | "verified"
  | "partially_verified"
  | "mismatch_found"
  | "insufficient_data";

export type LegacyComparisonStatus =
  | "confirmed"
  | "mismatch"
  | "missing_in_extraction"
  | "missing_in_registry";

export type PublicNormalizedField =
  | "company_registration_number"
  | "company_name"
  | "legal_form"
  | "registered_address_or_seat"
  | "company_status"
  | "managing_director_name"
  | "company.registration_number"
  | "company.name"
  | "company.legal_form"
  | "company.status"
  | "company.registered_address"
  | "company.managing_director";

export type SourceCategory =
  | "uploaded_official_document"
  | "uploaded_non_official_document"
  | "deterministic_parser"
  | "llm_extraction"
  | "commercial_registry_aggregator"
  | "secondary_public_website"
  | "official_registry"
  | "mock_test";

export type Availability = "available" | "partial" | "unavailable";
export type FailureClassification =
  | "not_configured"
  | "not_found"
  | "timeout"
  | "access_denied"
  | "unauthorized"
  | "rate_limited"
  | "provider_unavailable"
  | "provider_error"
  | "invalid_response"
  | "unexpected_provider_response"
  | "unsupported_schema"
  | "incomplete_identity"
  | "unknown";

export type SourceAuthority =
  | "official"
  | "commercial"
  | "secondary"
  | "derived"
  | "unknown";

export type ComparisonType =
  | "agreement"
  | "missing_from_one_source"
  | "value_mismatch"
  | "temporal_difference"
  | "identity_ambiguity"
  | "stale_observation"
  | "source_unavailable"
  | "incomparable_values";
export type Materiality = "informational" | "review" | "material";
export type TemporalRelationship =
  | "same_effective_time"
  | "different_effective_time"
  | "unknown";
export type ResolutionStatus =
  | "unresolved"
  | "no_action_required"
  | "resolved_by_explicit_policy"
  | "resolved_by_user_decision";
export type Escalation =
  | "no_action_required"
  | "manual_review_recommended"
  | "authoritative_verification_recommended"
  | "unresolved";

export const RESOLUTION_POLICY_ID =
  "firmenakte_unique_exact_identity_v1" as const;
export type ResolutionPolicyId = typeof RESOLUTION_POLICY_ID;
export type ResolutionReason =
  | "automatic_check_disabled"
  | "automatic_provider_not_selected"
  | "provider_disabled"
  | "provider_not_configured"
  | "target_not_resolved"
  | "target_id_missing"
  | "entities_missing"
  | "target_identity_not_unique"
  | "target_not_company"
  | "evidence_incomplete"
  | "extraction_incomplete"
  | "extraction_degraded"
  | "target_identity_ambiguous"
  | "target_not_austrian"
  | "target_identity_weak"
  | "company_identity_missing"
  | "company_identity_invalid"
  | "valid_fnr_identity_consistent"
  | "direct_lookup_unavailable"
  | "direct_lookup_identity_conflict"
  | "company_name_missing"
  | "search_unavailable"
  | "search_pagination_incomplete"
  | "search_pagination_inconsistent"
  | "search_pagination_completeness_unproven"
  | "identity_ambiguous_or_conflicting"
  | "unique_exact_name_no_identity_conflict"
  | "prior_attempt_outcome_unknown"
  | "idempotency_state_unavailable";

export interface SourceIdentity {
  source_id: string;
  category: SourceCategory;
  provider_name: string | null;
  authority: SourceAuthority;
  retrieval_method: string;
  source_record_reference: string | null;
  environment: "production" | "test" | "mock";
}

export interface EvidenceLocator {
  page_number: number | null;
  field_path: string | null;
  record_identifier: string | null;
}

export interface ObservationMetadata {
  jurisdiction: string | null;
  language: string | null;
  extractor_version: string | null;
  correlation_id: string | null;
}

export interface SourceObservation {
  observation_id: string;
  normalized_field: PublicNormalizedField;
  normalized_value: string | number | boolean | null;
  display_value: string | null;
  value_type: "string" | "integer" | "number" | "boolean";
  source: SourceIdentity;
  retrieved_at: string;
  effective_at: string | null;
  extraction_method: string;
  extraction_confidence: number | null;
  entity_match_confidence: number | null;
  evidence_locator: EvidenceLocator | null;
  expires_at: string | null;
  metadata: ObservationMetadata | null;
}

export interface SourceSnapshot {
  snapshot_id: string;
  source: SourceIdentity;
  subject_entity_reference: string;
  retrieved_at: string;
  effective_at: string | null;
  observations: SourceObservation[];
  availability: Availability;
  missing_fields: PublicNormalizedField[];
  failure_classification: FailureClassification | null;
}

export interface SourceAuthorityReference {
  source_id: string;
  authority: SourceAuthority;
}

export interface Contradiction {
  normalized_field: PublicNormalizedField;
  observation_references: string[];
  source_authorities: SourceAuthorityReference[];
  comparison_type: ComparisonType;
  materiality: Materiality;
  temporal_relationship: TemporalRelationship;
  resolution_status: ResolutionStatus;
  reason_code: string | null;
  recommended_escalation: Escalation;
}

export interface RegistryCompanyData {
  company_name: string;
  registration_number: string | null;
  legal_form: string | null;
  address: string | null;
  seat: string | null;
  status: string | null;
  managing_directors: string[];
}

export interface FirmenakteFieldComparison {
  field_name: string;
  extracted_value: string | string[] | null;
  registry_value: string | string[] | null;
  status: LegacyComparisonStatus;
}

export interface CompanyFactLayer {
  company_name?: string;
  registration_number?: string;
  legal_form?: string;
  status?: string;
  address_or_seat?: string;
}

interface RegistryCheckResponseBase {
  overall_status: OverallStatus;
  confidence_score: number;
  registry_check_available: boolean;
  matched_record: RegistryCompanyData | null;
  field_comparisons: FirmenakteFieldComparison[];
  suggested_enrichments: Record<string, string | string[]>;
  notes: string[];
  source_snapshot: SourceSnapshot | null;
  contradictions: Contradiction[];
  automatic_verification_attempted: boolean;
  unique_company_resolved: boolean;
  extracted_facts: CompanyFactLayer;
  registry_observations: CompanyFactLayer;
  resolved_verified_facts: CompanyFactLayer;
  resolution_policy_id: ResolutionPolicyId | null;
  resolution_reason: ResolutionReason | null;
  manual_review_required: boolean;
  provider_request_count: number;
}

export interface CurrentRegistryCheckResponse
  extends RegistryCheckResponseBase {
  target_entity_id: string | null;
  source_document_id: string | null;
  requested_target_entity_id: string | null;
  requested_source_document_id: string | null;
  scope_binding_status: "not_requested" | "unverified" | "server_bound";
}

export type LegacyRegistryCheckResponse = RegistryCheckResponseBase;
export type RegistryCheckResponse =
  | CurrentRegistryCheckResponse
  | LegacyRegistryCheckResponse;

export interface RegistryRequestScope {
  requested_target_entity_id: string | null;
  requested_source_document_id: string | null;
}

export type ParsedRegistryCheck =
  | {
    contract_version: typeof REGISTRY_CONTRACT_CURRENT;
    response: CurrentRegistryCheckResponse;
  }
  | {
    contract_version: typeof REGISTRY_CONTRACT_LEGACY;
    response: LegacyRegistryCheckResponse;
  };

export type RegistryEdgeSuccess = ParsedRegistryCheck;

const OVERALL_STATUSES = new Set<unknown>([
  "verified",
  "partially_verified",
  "mismatch_found",
  "insufficient_data",
]);
const COMPARISON_STATUSES = new Set<unknown>([
  "confirmed",
  "mismatch",
  "missing_in_extraction",
  "missing_in_registry",
]);
const NORMALIZED_FIELDS = new Set<unknown>([
  "company_registration_number",
  "company_name",
  "legal_form",
  "registered_address_or_seat",
  "company_status",
  "managing_director_name",
  "company.registration_number",
  "company.name",
  "company.legal_form",
  "company.status",
  "company.registered_address",
  "company.managing_director",
]);
const SOURCE_CATEGORIES = new Set<unknown>([
  "uploaded_official_document",
  "uploaded_non_official_document",
  "deterministic_parser",
  "llm_extraction",
  "commercial_registry_aggregator",
  "secondary_public_website",
  "official_registry",
  "mock_test",
]);
const SOURCE_AUTHORITIES = new Set<unknown>([
  "official",
  "commercial",
  "secondary",
  "derived",
  "unknown",
]);
const SOURCE_ENVIRONMENTS = new Set<unknown>(["production", "test", "mock"]);
const VALUE_TYPES = new Set<unknown>([
  "string",
  "integer",
  "number",
  "boolean",
]);
const AVAILABILITIES = new Set<unknown>([
  "available",
  "partial",
  "unavailable",
]);
const FAILURE_CLASSIFICATIONS = new Set<unknown>([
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
]);
const COMPARISON_TYPES = new Set<unknown>([
  "agreement",
  "missing_from_one_source",
  "value_mismatch",
  "temporal_difference",
  "identity_ambiguity",
  "stale_observation",
  "source_unavailable",
  "incomparable_values",
]);
const MATERIALITIES = new Set<unknown>(["informational", "review", "material"]);
const TEMPORAL_RELATIONSHIPS = new Set<unknown>([
  "same_effective_time",
  "different_effective_time",
  "unknown",
]);
const RESOLUTION_STATUSES = new Set<unknown>([
  "unresolved",
  "no_action_required",
  "resolved_by_explicit_policy",
  "resolved_by_user_decision",
]);
const ESCALATIONS = new Set<unknown>([
  "no_action_required",
  "manual_review_recommended",
  "authoritative_verification_recommended",
  "unresolved",
]);
const RESOLUTION_REASONS = new Set<unknown>([
  "automatic_check_disabled",
  "automatic_provider_not_selected",
  "provider_disabled",
  "provider_not_configured",
  "target_not_resolved",
  "target_id_missing",
  "entities_missing",
  "target_identity_not_unique",
  "target_not_company",
  "evidence_incomplete",
  "extraction_incomplete",
  "extraction_degraded",
  "target_identity_ambiguous",
  "target_not_austrian",
  "target_identity_weak",
  "company_identity_missing",
  "company_identity_invalid",
  "valid_fnr_identity_consistent",
  "direct_lookup_unavailable",
  "direct_lookup_identity_conflict",
  "company_name_missing",
  "search_unavailable",
  "search_pagination_incomplete",
  "search_pagination_inconsistent",
  "search_pagination_completeness_unproven",
  "identity_ambiguous_or_conflicting",
  "unique_exact_name_no_identity_conflict",
  "prior_attempt_outcome_unknown",
  "idempotency_state_unavailable",
]);
const SCOPE_BINDING_STATUSES = new Set<unknown>([
  "not_requested",
  "unverified",
  "server_bound",
]);

const BASE_FIELDS = [
  "overall_status",
  "confidence_score",
  "registry_check_available",
  "matched_record",
  "field_comparisons",
  "suggested_enrichments",
  "notes",
  "source_snapshot",
  "contradictions",
  "automatic_verification_attempted",
  "unique_company_resolved",
  "extracted_facts",
  "registry_observations",
  "resolved_verified_facts",
  "resolution_policy_id",
  "resolution_reason",
  "manual_review_required",
  "provider_request_count",
] as const;
const SCOPE_FIELDS = [
  "target_entity_id",
  "source_document_id",
  "requested_target_entity_id",
  "requested_source_document_id",
  "scope_binding_status",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  const actual = Object.keys(value);
  return actual.length === keys.length &&
    actual.every((key) => keys.includes(key));
}

function isString(value: unknown, maxLength?: number): value is string {
  // Pydantic counts Unicode code points for max_length; JavaScript's .length
  // counts UTF-16 code units and would reject valid non-BMP input too early.
  return typeof value === "string" &&
    (maxLength === undefined || [...value].length <= maxLength);
}

function isNullableString(
  value: unknown,
  maxLength?: number,
): value is string | null {
  return value === null || isString(value, maxLength);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) &&
    value.every((item) => typeof item === "string");
}

function isDateTime(value: unknown): value is string {
  if (typeof value !== "string") return false;

  // This boundary sees RegistryCheckResult.model_dump(mode="json"), not raw
  // Pydantic input. Pydantic accepts conveniences such as a date-only value,
  // a space separator or lower-case t/z, but materializes each to this
  // canonical ISO representation. A non-zero microsecond is emitted with six
  // digits. Date.parse alone is unsuitable because it normalizes impossible
  // dates such as 2026-02-30 instead of rejecting them.
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{6}))?(Z|[+-]\d{2}:\d{2})?$/
      .exec(value);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (
    year < 1 || month < 1 || month > 12 || hour > 23 || minute > 59 ||
    second > 59
  ) {
    return false;
  }
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [
    31,
    leapYear ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  if (day < 1 || day > daysInMonth[month - 1]) return false;

  const offset = match[8];
  if (offset && offset !== "Z") {
    const offsetHour = Number(offset.slice(1, 3));
    const offsetMinute = Number(offset.slice(4, 6));
    if (offsetHour > 23 || offsetMinute > 59) return false;
  }
  return true;
}

function isSourceIdentity(value: unknown): value is SourceIdentity {
  if (
    !isRecord(value) || !exactKeys(value, [
      "source_id",
      "category",
      "provider_name",
      "authority",
      "retrieval_method",
      "source_record_reference",
      "environment",
    ])
  ) return false;
  return isString(value.source_id) && SOURCE_CATEGORIES.has(value.category) &&
    isNullableString(value.provider_name) &&
    SOURCE_AUTHORITIES.has(value.authority) &&
    isString(value.retrieval_method) &&
    isNullableString(value.source_record_reference) &&
    SOURCE_ENVIRONMENTS.has(value.environment);
}

function isEvidenceLocator(value: unknown): value is EvidenceLocator {
  if (
    !isRecord(value) || !exactKeys(value, [
      "page_number",
      "field_path",
      "record_identifier",
    ])
  ) return false;
  return (value.page_number === null || Number.isInteger(value.page_number)) &&
    isNullableString(value.field_path) &&
    isNullableString(value.record_identifier);
}

function isObservationMetadata(value: unknown): value is ObservationMetadata {
  if (
    !isRecord(value) || !exactKeys(value, [
      "jurisdiction",
      "language",
      "extractor_version",
      "correlation_id",
    ])
  ) return false;
  return isNullableString(value.jurisdiction) &&
    isNullableString(value.language) &&
    isNullableString(value.extractor_version) &&
    isNullableString(value.correlation_id);
}

function isSourceObservation(value: unknown): value is SourceObservation {
  if (
    !isRecord(value) || !exactKeys(value, [
      "observation_id",
      "normalized_field",
      "normalized_value",
      "display_value",
      "value_type",
      "source",
      "retrieved_at",
      "effective_at",
      "extraction_method",
      "extraction_confidence",
      "entity_match_confidence",
      "evidence_locator",
      "expires_at",
      "metadata",
    ])
  ) return false;
  const normalizedValue = value.normalized_value;
  return isString(value.observation_id) &&
    NORMALIZED_FIELDS.has(value.normalized_field) &&
    (normalizedValue === null || typeof normalizedValue === "string" ||
      typeof normalizedValue === "boolean" ||
      isFiniteNumber(normalizedValue)) &&
    isNullableString(value.display_value) &&
    VALUE_TYPES.has(value.value_type) &&
    isSourceIdentity(value.source) && isDateTime(value.retrieved_at) &&
    (value.effective_at === null || isDateTime(value.effective_at)) &&
    isString(value.extraction_method) &&
    (value.extraction_confidence === null ||
      isFiniteNumber(value.extraction_confidence)) &&
    (value.entity_match_confidence === null ||
      isFiniteNumber(value.entity_match_confidence)) &&
    (value.evidence_locator === null ||
      isEvidenceLocator(value.evidence_locator)) &&
    (value.expires_at === null || isDateTime(value.expires_at)) &&
    (value.metadata === null || isObservationMetadata(value.metadata));
}

function isSourceSnapshot(value: unknown): value is SourceSnapshot {
  if (
    !isRecord(value) || !exactKeys(value, [
      "snapshot_id",
      "source",
      "subject_entity_reference",
      "retrieved_at",
      "effective_at",
      "observations",
      "availability",
      "missing_fields",
      "failure_classification",
    ])
  ) return false;
  return isString(value.snapshot_id) && isSourceIdentity(value.source) &&
    isString(value.subject_entity_reference) &&
    isDateTime(value.retrieved_at) &&
    (value.effective_at === null || isDateTime(value.effective_at)) &&
    Array.isArray(value.observations) &&
    value.observations.every(isSourceObservation) &&
    AVAILABILITIES.has(value.availability) &&
    Array.isArray(value.missing_fields) &&
    value.missing_fields.every((item) => NORMALIZED_FIELDS.has(item)) &&
    (value.failure_classification === null ||
      FAILURE_CLASSIFICATIONS.has(value.failure_classification));
}

function isContradiction(value: unknown): value is Contradiction {
  if (
    !isRecord(value) || !exactKeys(value, [
      "normalized_field",
      "observation_references",
      "source_authorities",
      "comparison_type",
      "materiality",
      "temporal_relationship",
      "resolution_status",
      "reason_code",
      "recommended_escalation",
    ])
  ) return false;
  return NORMALIZED_FIELDS.has(value.normalized_field) &&
    isStringArray(value.observation_references) &&
    Array.isArray(value.source_authorities) &&
    value.source_authorities.every((reference) =>
      isRecord(reference) &&
      exactKeys(reference, ["source_id", "authority"]) &&
      isString(reference.source_id) &&
      SOURCE_AUTHORITIES.has(reference.authority)
    ) &&
    COMPARISON_TYPES.has(value.comparison_type) &&
    MATERIALITIES.has(value.materiality) &&
    TEMPORAL_RELATIONSHIPS.has(value.temporal_relationship) &&
    RESOLUTION_STATUSES.has(value.resolution_status) &&
    isNullableString(value.reason_code) &&
    ESCALATIONS.has(value.recommended_escalation);
}

function isRegistryCompany(value: unknown): value is RegistryCompanyData {
  if (
    !isRecord(value) || !exactKeys(value, [
      "company_name",
      "registration_number",
      "legal_form",
      "address",
      "seat",
      "status",
      "managing_directors",
    ])
  ) return false;
  return isString(value.company_name, 300) &&
    isNullableString(value.registration_number, 64) &&
    isNullableString(value.legal_form, 80) &&
    isNullableString(value.address, 300) &&
    isNullableString(value.seat, 120) && isNullableString(value.status, 80) &&
    isStringArray(value.managing_directors);
}

function isFieldComparison(value: unknown): value is FirmenakteFieldComparison {
  if (
    !isRecord(value) || !exactKeys(value, [
      "field_name",
      "extracted_value",
      "registry_value",
      "status",
    ])
  ) return false;
  const isFieldValue = (candidate: unknown) =>
    candidate === null || typeof candidate === "string" ||
    (Array.isArray(candidate) &&
      candidate.every((item) => typeof item === "string"));
  return isString(value.field_name) && isFieldValue(value.extracted_value) &&
    isFieldValue(value.registry_value) && COMPARISON_STATUSES.has(value.status);
}

function isEnrichments(
  value: unknown,
): value is Record<string, string | string[]> {
  return isRecord(value) &&
    Object.values(value).every((item) =>
      typeof item === "string" || isStringArray(item)
    );
}

function isFactLayer(value: unknown): value is CompanyFactLayer {
  if (!isRecord(value)) return false;
  const limits: Record<string, number> = {
    company_name: 300,
    registration_number: 64,
    legal_form: 80,
    status: 80,
    address_or_seat: 300,
  };
  return Object.entries(value).every(([key, fieldValue]) =>
    Object.prototype.hasOwnProperty.call(limits, key) &&
    isString(fieldValue, limits[key])
  );
}

function hasBaseShape(
  value: Record<string, unknown>,
  enforceCurrentAttemptCountInvariant: boolean,
): boolean {
  const baseValid = OVERALL_STATUSES.has(value.overall_status) &&
    isFiniteNumber(value.confidence_score) &&
    value.confidence_score >= 0 && value.confidence_score <= 1 &&
    typeof value.registry_check_available === "boolean" &&
    (value.matched_record === null ||
      isRegistryCompany(value.matched_record)) &&
    Array.isArray(value.field_comparisons) &&
    value.field_comparisons.every(isFieldComparison) &&
    isEnrichments(value.suggested_enrichments) && isStringArray(value.notes) &&
    (value.source_snapshot === null ||
      isSourceSnapshot(value.source_snapshot)) &&
    Array.isArray(value.contradictions) &&
    value.contradictions.every(isContradiction) &&
    typeof value.automatic_verification_attempted === "boolean" &&
    typeof value.unique_company_resolved === "boolean" &&
    isFactLayer(value.extracted_facts) &&
    isFactLayer(value.registry_observations) &&
    isFactLayer(value.resolved_verified_facts) &&
    (value.resolution_policy_id === null ||
      value.resolution_policy_id === RESOLUTION_POLICY_ID) &&
    (value.resolution_reason === null ||
      RESOLUTION_REASONS.has(value.resolution_reason)) &&
    typeof value.manual_review_required === "boolean" &&
    Number.isInteger(value.provider_request_count) &&
    (value.provider_request_count as number) >= 0 &&
    (value.provider_request_count as number) <= 2;
  if (!baseValid) return false;
  // The invariant was introduced by the Current commit alongside scope. The
  // immediately preceding Legacy Pydantic model exposed both values but did
  // not constrain their relationship, so applying it there would reject a
  // valid Legacy wire response.
  return !enforceCurrentAttemptCountInvariant ||
    value.automatic_verification_attempted ===
      ((value.provider_request_count as number) > 0);
}

function isCurrentScope(
  value: Record<string, unknown>,
): value is Record<string, unknown> & CurrentRegistryCheckResponse {
  if (
    !isNullableString(value.target_entity_id, 300) ||
    !isNullableString(value.source_document_id, 300) ||
    !isNullableString(value.requested_target_entity_id, 300) ||
    !isNullableString(value.requested_source_document_id, 300) ||
    !SCOPE_BINDING_STATUSES.has(value.scope_binding_status)
  ) {
    return false;
  }
  if (
    value.target_entity_id !== value.requested_target_entity_id ||
    value.source_document_id !== value.requested_source_document_id
  ) return false;
  const hasScope = Boolean(
    value.requested_target_entity_id || value.requested_source_document_id,
  );
  return hasScope
    ? value.scope_binding_status !== "not_requested"
    : value.scope_binding_status === "not_requested";
}

/** Parse a materialized Pydantic response without filling, coercing or clamping. */
export function parseRegistryCheckPayload(
  raw: unknown,
): ParsedRegistryCheck | null {
  if (!isRecord(raw)) return null;
  const currentKeys = [...BASE_FIELDS, ...SCOPE_FIELDS];
  if (exactKeys(raw, currentKeys)) {
    if (!hasBaseShape(raw, true) || !isCurrentScope(raw)) return null;
    return {
      contract_version: REGISTRY_CONTRACT_CURRENT,
      response: raw as unknown as CurrentRegistryCheckResponse,
    };
  }
  if (exactKeys(raw, BASE_FIELDS)) {
    if (!hasBaseShape(raw, false)) return null;
    return {
      contract_version: REGISTRY_CONTRACT_LEGACY,
      response: raw as unknown as LegacyRegistryCheckResponse,
    };
  }
  return null;
}

export function isCurrentRegistryCheckResponse(
  response: RegistryCheckResponse,
): response is CurrentRegistryCheckResponse {
  return "scope_binding_status" in response;
}

/** Manual Current responses must echo the exact active target/document request. */
export function registryResponseMatchesScope(
  response: CurrentRegistryCheckResponse,
  expected: RegistryRequestScope,
): boolean {
  return response.target_entity_id === expected.requested_target_entity_id &&
    response.requested_target_entity_id ===
      expected.requested_target_entity_id &&
    response.source_document_id === expected.requested_source_document_id &&
    response.requested_source_document_id ===
      expected.requested_source_document_id &&
    (expected.requested_target_entity_id ||
        expected.requested_source_document_id
      ? response.scope_binding_status === "unverified" ||
        response.scope_binding_status === "server_bound"
      : response.scope_binding_status === "not_requested");
}

/** Parse the edge envelope and quarantine any Current response for another scope. */
export function parseRegistryEdgeSuccess(
  raw: unknown,
  expected: RegistryRequestScope,
): RegistryEdgeSuccess | null {
  if (!isRecord(raw) || !exactKeys(raw, ["contract_version", "response"])) {
    return null;
  }
  const parsed = parseRegistryCheckPayload(raw.response);
  if (!parsed || parsed.contract_version !== raw.contract_version) return null;
  if (
    parsed.contract_version === REGISTRY_CONTRACT_CURRENT &&
    !registryResponseMatchesScope(parsed.response, expected)
  ) return null;
  if (
    parsed.contract_version === REGISTRY_CONTRACT_LEGACY &&
    (expected.requested_target_entity_id !== null ||
      expected.requested_source_document_id !== null)
  ) return null;
  return parsed;
}
