import { z } from 'zod';

// Schema for entity attributes - flexible to handle various data formats
const EntityAttributesSchema = z.record(z.unknown()).optional();

// Schema for individual entity
export const EntitySchema = z.object({
  id: z.string(),
  type: z.string().optional(),
  name: z.string().optional(),
  attributes: EntityAttributesSchema,
}).passthrough(); // Allow additional fields we haven't explicitly defined

// Schema for relationship
export const RelationshipSchema = z.object({
  from: z.string(),
  to: z.string(),
  type: z.string().optional(),
  attributes: EntityAttributesSchema,
  percentage: z.union([z.number(), z.string()]).optional(),
  ownership_percent: z.union([z.number(), z.null()]).optional(),
  ownership_basis: z.string().optional(),
}).passthrough();

// Main response schema for extracted KYC data
export const KycDataSchema = z.object({
  entities: z.array(EntitySchema),
  relationships: z.array(RelationshipSchema),
}).passthrough();

// Type exports
export type Entity = z.infer<typeof EntitySchema>;
export type Relationship = z.infer<typeof RelationshipSchema>;
export type KycData = z.infer<typeof KycDataSchema>;

// Safe JSON parse with error handling
export function safeJsonParse(jsonString: string): unknown {
  try {
    return JSON.parse(jsonString);
  } catch (error) {
    throw new Error('Invalid JSON format');
  }
}

// Validate KYC data with detailed error messages
export function validateKycData(data: unknown): KycData {
  const result = KycDataSchema.safeParse(data);
  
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
