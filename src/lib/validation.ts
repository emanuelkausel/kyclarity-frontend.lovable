// Extraction validation is a thin wrapper around the single contract adapter.
// There is exactly one entry point for extraction results:
//   unknown → validated raw contract → canonical frontend model.

import {
  adaptExtraction,
  RawEntitySchema,
  RawExtractionSchema,
  RawRelationshipSchema,
  RawUboAnalysisSchema,
} from "./extractionAdapter";
import type { CanonicalExtraction, RawExtraction } from "./extractionAdapter";

export {
  RawEntitySchema as EntitySchema,
  RawRelationshipSchema as RelationshipSchema,
  RawUboAnalysisSchema as UboAnalysisSchema,
  RawExtractionSchema as ExtractResponseSchema,
};

export type Entity = import("./extractionAdapter").RawEntity;
export type Relationship = import("./extractionAdapter").RawRelationship;
export type KycData = RawExtraction;

/** Raised when a payload does not match any supported contract variant. */
export class IncompatibleResultError extends Error {
  readonly code = "incompatible_result";
  readonly reason: string;
  constructor(reason: string) {
    super("incompatible_result");
    this.name = "IncompatibleResultError";
    this.reason = reason;
  }
}

export function safeJsonParse(jsonString: string): unknown {
  try {
    return JSON.parse(jsonString);
  } catch {
    throw new Error("Invalid JSON format");
  }
}

/** Validate + canonicalize any extraction payload (API response or JSON import). */
export function validateExtraction(data: unknown): CanonicalExtraction {
  const result = adaptExtraction(data);
  if ("reason" in result) {
    throw new IncompatibleResultError(result.reason);
  }
  return result.model;
}
