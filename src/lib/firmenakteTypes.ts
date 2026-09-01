// Firmenakte cross-check — strict types mirroring the verified backend contract
// for POST /registry/at/check (proxied through the `registry-check` edge function).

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

export interface SourceIdentity {
  source_id: string;
  category: string;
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

export interface SourceObservation {
  observation_id: string;
  normalized_field: string;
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
  metadata: {
    jurisdiction: string | null;
    language: string | null;
    extractor_version: string | null;
    correlation_id: string | null;
  } | null;
}

export interface SourceSnapshot {
  snapshot_id: string;
  source: SourceIdentity;
  subject_entity_reference: string;
  retrieved_at: string;
  effective_at: string | null;
  observations: SourceObservation[];
  availability: Availability;
  missing_fields: string[];
  failure_classification: FailureClassification | null;
}

export interface Contradiction {
  normalized_field: string;
  observation_references: string[];
  source_authorities: Array<{ source_id: string; authority: SourceAuthority }>;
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

export interface RegistryCheckResponse {
  overall_status: OverallStatus;
  confidence_score: number;
  registry_check_available: boolean;
  matched_record: RegistryCompanyData | null;
  field_comparisons: FirmenakteFieldComparison[];
  suggested_enrichments: Record<string, string | string[]>;
  notes: string[];
  source_snapshot: SourceSnapshot | null;
  contradictions: Contradiction[];
}

/** Narrow browser → edge function request payload. */
export interface RegistryCheckInput {
  company_name?: string | null;
  /** Original value extracted from the document — never normalized or replaced. */
  extracted_registration_number?: string | null;
  /** Editable identifier used only for the Firmenakte lookup. */
  lookup_registration_number?: string | null;
  legal_form?: string | null;
  address?: string | null;
  seat?: string | null;
  status?: string | null;
}


export type RegistryEdgeErrorCode =
  | "unauthorized"
  | "invalid_input"
  | "rate_limited"
  | "access_denied"
  | "upstream_error"
  | "timeout"
  | "network_error"
  | "invalid_response"
  | "not_configured";

export interface RegistryEdgeError {
  code: RegistryEdgeErrorCode;
  status: number;
}
