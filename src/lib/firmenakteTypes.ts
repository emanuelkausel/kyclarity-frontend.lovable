// Browser aliases for the one shared, closed registry contract used by both
// Vite and the registry-check Edge function.

import type { RegistryContractVersion } from "../../supabase/functions/_shared/registry_contract.ts";

export { RESOLUTION_POLICY_ID } from "../../supabase/functions/_shared/registry_contract.ts";
export type {
  Availability,
  ComparisonType,
  CompanyFactLayer,
  Contradiction,
  CurrentRegistryCheckResponse,
  Escalation,
  EvidenceLocator,
  FailureClassification,
  FirmenakteFieldComparison,
  LegacyComparisonStatus,
  LegacyRegistryCheckResponse,
  Materiality,
  ObservationMetadata,
  OverallStatus,
  PublicNormalizedField,
  RegistryCheckResponse,
  RegistryContractVersion,
  RegistryCompanyData,
  RegistryEdgeSuccess,
  RegistryRequestScope,
  ResolutionPolicyId,
  ResolutionReason as KnownResolutionReason,
  ResolutionStatus,
  SourceAuthority,
  SourceAuthorityReference,
  SourceCategory,
  SourceIdentity,
  SourceObservation,
  SourceSnapshot,
  TemporalRelationship,
} from "../../supabase/functions/_shared/registry_contract.ts";

/** Narrow browser -> Edge request built from the active extraction target. */
export interface RegistryCheckInput {
  /** Exact browser/Edge/backend request contract; part of request identity. */
  registry_contract_version: RegistryContractVersion;
  company_name?: string | null;
  /** Original value extracted from the document; never replaced by the lookup value. */
  extracted_registration_number?: string | null;
  /** Editable identifier used only for the Firmenakte lookup. */
  lookup_registration_number?: string | null;
  legal_form?: string | null;
  address?: string | null;
  seat?: string | null;
  status?: string | null;
  managing_directors?: string[];
  /** Dossier-wide active target key; never inferred from a display name. */
  requested_target_entity_id?: string | null;
  /** Present only for an explicitly selected or unambiguous target document. */
  requested_source_document_id?: string | null;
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
