import { z } from 'zod';

// Schema for individual entity — aligned with backend contract
export const EntitySchema = z.object({
  id: z.string(),
  type: z.string(),
  name: z.string(),
  display_name: z.string().optional(),
  canonical_name: z.string().optional().default(""),
  jurisdiction: z.union([z.string(), z.null()]).optional().default(null),
  registration_number: z.union([z.string(), z.null()]).optional().default(null),
  address: z.union([z.string(), z.null()]).optional().default(null),
  source_file: z.union([z.string(), z.null()]).optional().default(null),
  page: z.union([z.number(), z.null()]).optional().default(null),
  evidence_text: z.union([z.string(), z.null()]).optional().default(null),
  confidence: z.enum(["high", "medium", "low"]).optional().default("medium"),
  legacy_id: z.union([z.string(), z.null()]).optional().default(null),
}).passthrough();

// Schema for relationship
export const RelationshipSchema = z.object({
  id: z.string(),
  from: z.string(),
  to: z.string(),
  from_entity_id: z.union([z.string(), z.null()]).optional().default(null),
  to_entity_id: z.union([z.string(), z.null()]).optional().default(null),
  type: z.string(),
  ownership_percent: z.union([z.number(), z.null()]).optional().default(null),
  ownership_basis: z.union([z.string(), z.null()]).optional().default(null),
  source_file: z.union([z.string(), z.null()]).optional().default(null),
  page: z.union([z.number(), z.null()]).optional().default(null),
  evidence_text: z.union([z.string(), z.null()]).optional().default(null),
  confidence: z.enum(["high", "medium", "low"]).optional().default("medium"),
  legacy_id: z.union([z.string(), z.null()]).optional().default(null),
  // Uncertainty signals — optional, drives strict rendering guard
  provenance: z.string().optional(),
  evidence_strength: z.string().optional(),
  weak_evidence: z.boolean().optional(),
}).passthrough();

// UBO Analysis schemas
export const UboListItemSchema = z.object({
  person_name: z.string(),
  canonical_name: z.string().optional().default(""),
  total_effective_ownership_percent: z.union([z.number(), z.null()]).optional().default(null),
  control_basis: z.array(z.string()).optional().default([]),
  chains: z.array(z.string()).optional().default([]),
  confidence: z.enum(["high", "medium", "low"]).optional().default("medium"),
});

export const UboChainSchema = z.object({
  ubo_name: z.string(),
  path: z.array(z.string()),
  effective_ownership_percent: z.union([z.number(), z.null()]).optional().default(null),
  basis: z.enum(["direct", "indirect", "control_only"]).optional().default("direct"),
});

export const UboAnalysisSchema = z.object({
  ubo_list: z.array(UboListItemSchema).optional().default([]),
  ownership_ubos: z.array(UboListItemSchema).optional().default([]),
  foundation_ubos: z.array(UboListItemSchema).optional().default([]),
  control_ubos: z.array(UboListItemSchema).optional().default([]),
  fallback_ubos: z.array(UboListItemSchema).optional().default([]),
  chains: z.array(UboChainSchema).optional().default([]),
  notes: z.array(z.string()).optional().default([]),
  unresolved_ambiguities: z.array(z.string()).optional().default([]),
  target_entity: z.union([z.string(), z.null()]).optional().default(null),
  target_entity_id: z.union([z.string(), z.null()]).optional().default(null),
  methodology_version: z.union([z.string(), z.null()]).optional().default(null),
}).passthrough();

// Graph metadata — drives uncertainty rendering guard
export const GraphMetaSchema = z.object({
  target_entity_id: z.union([z.string(), z.null()]).optional(),
  target_resolution_status: z.union([z.string(), z.null()]).optional(),
  relationship_resolution_confidence: z.union([z.string(), z.null()]).optional(),
}).passthrough();

// Main response schema — supports corporate, identity, other, mixed
export const ExtractResponseSchema = z.object({
  entities: z.array(EntitySchema).optional().default([]),
  relationships: z.array(RelationshipSchema).optional().default([]),
  ubo_analysis: UboAnalysisSchema.optional(),
  document_result_type: z.enum(["corporate", "identity", "other", "mixed"]).optional(),
  identity_result: z.record(z.unknown()).optional(),
  corporate_result: z.record(z.unknown()).optional(),
  other_result: z.record(z.unknown()).optional(),
  graph: GraphMetaSchema.optional(),
  partial: z.boolean().optional(),
  degraded_mode: z.boolean().optional(),
  processing_errors: z.array(z.unknown()).optional(),
  weak_evidence_flags: z.union([z.array(z.unknown()), z.number()]).optional(),
  unresolved_percentages: z.union([z.array(z.unknown()), z.number()]).optional(),
}).passthrough();

// Type exports
export type Entity = z.infer<typeof EntitySchema>;
export type Relationship = z.infer<typeof RelationshipSchema>;
export type KycData = z.infer<typeof ExtractResponseSchema>;

// Safe JSON parse with error handling
export function safeJsonParse(jsonString: string): unknown {
  try {
    return JSON.parse(jsonString);
  } catch {
    throw new Error('Invalid JSON format');
  }
}

// Validate KYC data with detailed error messages
export function validateKycData(data: unknown): KycData {
  const result = ExtractResponseSchema.safeParse(data);
  
  if (!result.success) {
    const errors = result.error.errors.map(e => `${e.path.join('.')}: ${e.message}`).join(', ');
    throw new Error(`Invalid data structure: ${errors}`);
  }
  
  return result.data;
}

// Combined parse and validate for external API responses
export function parseAndValidateKycResponse(data: unknown): KycData {
  // Handle wrapped response format: { json: "<string>" }
  let extractedData: unknown;
  
  if (data && typeof data === 'object' && 'json' in data) {
    const jsonField = (data as { json: unknown }).json;
    if (typeof jsonField === 'string') {
      extractedData = safeJsonParse(jsonField);
    } else {
      extractedData = data;
    }
  } else {
    extractedData = data;
  }
  
  return validateKycData(extractedData);
}
