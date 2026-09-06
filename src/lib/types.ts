// Historical frontend DTOs. Current backend contracts live in
// extractionContract.ts and must enter the UI through extractionAdapter.ts.

import type { RegistryCheck } from "./extractionContract";

export type Confidence = "high" | "medium" | "low";

export interface Entity {
  id: string;
  type: string;
  name: string;
  display_name?: string;
  canonical_name: string;
  jurisdiction: string | null;
  registration_number: string | null;
  address: string | null;
  source_file: string | null;
  page: number | null;
  evidence_text: string | null;
  confidence: Confidence;
  legacy_id?: string | null;
}

export interface Relationship {
  id: string;
  from: string;
  to: string;
  from_entity_id?: string | null;
  to_entity_id?: string | null;
  type: string;
  ownership_percent: number | null;
  ownership_basis: string | null;
  source_file: string | null;
  page: number | null;
  evidence_text: string | null;
  confidence: Confidence;
  legacy_id?: string | null;
}

export interface UboListItem {
  person_name: string;
  canonical_name: string;
  total_effective_ownership_percent: number | null;
  control_basis: string[];
  chains: string[];
  confidence: Confidence;
}

export interface UboChain {
  ubo_name: string;
  path: string[];
  effective_ownership_percent: number | null;
  basis: "direct" | "indirect" | "control_only";
}

export interface UboAnalysis {
  ubo_list: UboListItem[];
  ownership_ubos?: UboListItem[];
  foundation_ubos?: UboListItem[];
  control_ubos?: UboListItem[];
  fallback_ubos?: UboListItem[];
  chains: UboChain[];
  notes: string[];
  unresolved_ambiguities: string[];
  target_entity?: string | null;
  target_entity_id?: string | null;
  methodology_version?: string | null;
}

export type DocumentResultType = "corporate" | "identity" | "other" | "mixed";

export interface IdentityHolder {
  name?: string;
  date_of_birth?: string;
  nationality?: string;
  gender?: string;
  [key: string]: unknown;
}

export interface IdentityDocument {
  document_type?: string;
  document_number?: string;
  issuing_country?: string;
  issue_date?: string;
  expiry_date?: string;
  [key: string]: unknown;
}

export interface IdentityResult {
  holders?: IdentityHolder[];
  documents?: IdentityDocument[];
  confidence?: "high" | "medium" | "low";
  degraded_mode?: boolean;
  evidence_strength?: "strong" | "moderate" | "weak";
  evidence_coverage?: "complete" | "partial" | "minimal";
  ambiguity_flags?: string[];
  [key: string]: unknown;
}

export interface LegacyExtractResponse {
  entities: Entity[];
  relationships: Relationship[];
  ubo_analysis: UboAnalysis;
  document_result_type?: DocumentResultType;
  graph?: {
    target_entity_id?: string | null;
    /** "resolved" | "ambiguous" | "unresolved" — anything ≠ "resolved" blocks clean rendering. */
    target_resolution_status?: string | null;
    /** "high" | "medium" | "low" — "low" blocks clean rendering. */
    relationship_resolution_confidence?: string | null;
  };
  partial?: boolean;
  processing_errors?: unknown[];
  weak_evidence_flags?: unknown[] | number;
  unresolved_percentages?: unknown[] | number;
  // Quality / confidence metadata
  confidence?: "high" | "medium" | "low";
  degraded_mode?: boolean;
  evidence_strength?: "strong" | "moderate" | "weak";
  evidence_coverage?: "complete" | "partial" | "minimal";
  ambiguity_flags?: string[];
  quality?: unknown;
  corporate_result?: Record<string, unknown>;
  identity_result?: IdentityResult;
  other_result?: Record<string, unknown>;
  /**
   * Automatic Firmenakte verification embedded by the backend.
   * Documented paths: `registry_check` and `corporate_result.registry_check`.
   * Older, skipped and non-corporate jobs may omit it.
   */
  registry_check?: RegistryCheck | null;

}

/** @deprecated Legacy-only compatibility alias. Never use for Current results. */
export type ExtractResponse = LegacyExtractResponse;

export interface ApiError {
  code: string;
  message: string;
  request_id: string;
}

export interface ApiErrorResponse {
  error: ApiError;
}

export type ProcessingStatus =
  | "idle"
  | "files_selected"
  | "analyzing"
  | "status_unknown"
  | "success"
  | "error";

// File validation
export const ALLOWED_EXTENSIONS = [
  ".pdf", ".txt", ".csv", ".json", ".md", ".docx", ".pptx",
  ".jpg", ".jpeg", ".png", ".webp", ".tif", ".tiff", ".bmp",
];

export const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

export function getFileExtension(filename: string): string {
  const idx = filename.lastIndexOf(".");
  return idx >= 0 ? filename.substring(idx).toLowerCase() : "";
}

export function validateFile(file: File): string | null {
  const ext = getFileExtension(file.name);
  if (!ALLOWED_EXTENSIONS.includes(ext)) {
    return `Unsupported file type: ${ext}`;
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    return `File too large: ${(file.size / 1024 / 1024).toFixed(1)} MB (max ${MAX_FILE_SIZE_BYTES / 1024 / 1024} MB)`;
  }
  if (file.size === 0) {
    return "File is empty";
  }
  return null;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// Canonical frontend model (single source of truth for extraction results)
export type {
  CanonicalExtraction,
  CanonicalTarget,
  CanonicalDocument,
  CanonicalDossier,
  CanonicalIdentity,
  CanonicalIdentityHolder,
  CanonicalIdentityDocument,
  CanonicalOther,
  CanonicalComponents,
  AdapterResult,
} from "./extractionAdapter";
