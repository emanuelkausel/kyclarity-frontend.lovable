/**
 * GDPR / DSGVO data minimization utilities.
 *
 * Strips privacy-sensitive fields from extracted KYC data before
 * export (JSON download/copy) or display.
 */

import type { ExtractResponse } from "./types";

/** Fields that may contain personal data and should be stripped for GDPR compliance */
const SENSITIVE_ENTITY_FIELDS = ["evidence_text", "source_file", "legacy_id", "address"] as const;
const SENSITIVE_RELATIONSHIP_FIELDS = ["evidence_text", "source_file", "legacy_id"] as const;

/**
 * Create a privacy-safe copy of the extraction response.
 * Strips evidence_text, source_file, legacy_id, and address fields.
 */
export function sanitizeForExport(data: ExtractResponse): ExtractResponse {
  return {
    ...data,
    entities: data.entities.map((entity) => {
      const sanitized = { ...entity };
      for (const field of SENSITIVE_ENTITY_FIELDS) {
        if (field in sanitized) {
          (sanitized as Record<string, unknown>)[field] = null;
        }
      }
      return sanitized;
    }),
    relationships: data.relationships.map((rel) => {
      const sanitized = { ...rel };
      for (const field of SENSITIVE_RELATIONSHIP_FIELDS) {
        if (field in sanitized) {
          (sanitized as Record<string, unknown>)[field] = null;
        }
      }
      return sanitized;
    }),
  };
}
