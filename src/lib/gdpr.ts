/**
 * Export boundary for extraction results.
 *
 * The backend public contract is already privacy-minimized. Removing public
 * provenance, dossier or registry fields here would corrupt that contract, so
 * exports retain every validated public field and revalidate immediately
 * before serialization.
 */

import {
  validatedExtractionExport,
  type CanonicalExtraction,
  type RawExtraction,
} from "./extractionAdapter";

export function sanitizeForExport(model: CanonicalExtraction): RawExtraction {
  return validatedExtractionExport(model);
}
