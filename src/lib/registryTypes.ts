// Registry Check (AT Firmenbuch) types — backend contract for POST /registry/at/check

export type RegistryOverallStatus =
  | "verified"
  | "partially_verified"
  | "mismatch_found"
  | "insufficient_data"
  | "no_match"
  | "error";

export type FieldComparisonStatus =
  | "confirmed"
  | "mismatch"
  | "missing_in_extraction"
  | "missing_in_registry";

export interface FieldComparison {
  field: string;
  label?: string;
  extracted_value: string | null;
  registry_value: string | null;
  status: FieldComparisonStatus;
  note?: string | null;
}

export interface SuggestedEnrichment {
  field: string;
  label?: string;
  value: string;
  note?: string | null;
}

export interface RegistryCheckResult {
  registry_check_available: boolean;
  overall_status?: RegistryOverallStatus;
  field_comparisons?: FieldComparison[] | null;
  /** Backend may send array or object/map { field: value }. UI normalizes. */
  suggested_enrichments?: SuggestedEnrichment[] | Record<string, unknown> | null;
  loading?: boolean;
  error?: string | null;
  /** Optional human-readable subject (company name) */
  subject?: string | null;
}
