// Single entry point for every extraction result the frontend consumes.
//
//   unknown  →  validated raw contract (zod, unknown keys stripped)  →  canonical model
//
// Both API responses and JSON import MUST go through `adaptExtraction`.
// No generic `.passthrough()` is used for extraction payloads: unknown fields
// never reach state, UI or exports.

import { z } from "zod";

/* ------------------------------------------------------------------ */
/* Raw contract schemas (unknown keys are stripped by zod by default)  */
/* ------------------------------------------------------------------ */

const ConfidenceSchema = z.enum(["high", "medium", "low"]);

export const RawEntitySchema = z.object({
  id: z.string(),
  type: z.string().optional().default(""),
  name: z.string().optional().default(""),
  display_name: z.string().optional(),
  canonical_name: z.string().optional().default(""),
  jurisdiction: z.string().nullable().optional().default(null),
  registration_number: z.string().nullable().optional().default(null),
  address: z.string().nullable().optional().default(null),
  source_file: z.string().nullable().optional().default(null),
  source_document_id: z.string().nullable().optional().default(null),
  page: z.number().nullable().optional().default(null),
  evidence_text: z.string().nullable().optional().default(null),
  confidence: ConfidenceSchema.optional().default("medium"),
  legacy_id: z.string().nullable().optional().default(null),
});

export const RawRelationshipSchema = z.object({
  id: z.string(),
  from: z.string().optional().default(""),
  to: z.string().optional().default(""),
  from_entity_id: z.string().nullable().optional().default(null),
  to_entity_id: z.string().nullable().optional().default(null),
  type: z.string().optional().default(""),
  ownership_percent: z.number().nullable().optional().default(null),
  ownership_basis: z.string().nullable().optional().default(null),
  source_file: z.string().nullable().optional().default(null),
  source_document_id: z.string().nullable().optional().default(null),
  page: z.number().nullable().optional().default(null),
  evidence_text: z.string().nullable().optional().default(null),
  confidence: ConfidenceSchema.optional().default("medium"),
  legacy_id: z.string().nullable().optional().default(null),
  provenance: z.string().optional(),
  evidence_strength: z.string().optional(),
  weak_evidence: z.boolean().optional(),
});

const RawUboListItemSchema = z.object({
  person_name: z.string(),
  canonical_name: z.string().optional().default(""),
  total_effective_ownership_percent: z.number().nullable().optional().default(null),
  control_basis: z.array(z.string()).optional().default([]),
  chains: z.array(z.string()).optional().default([]),
  confidence: ConfidenceSchema.optional().default("medium"),
});

const RawUboChainSchema = z.object({
  ubo_name: z.string(),
  path: z.array(z.string()).optional().default([]),
  effective_ownership_percent: z.number().nullable().optional().default(null),
  basis: z.enum(["direct", "indirect", "control_only"]).optional().default("direct"),
});

export const RawUboAnalysisSchema = z.object({
  ubo_list: z.array(RawUboListItemSchema).optional().default([]),
  ownership_ubos: z.array(RawUboListItemSchema).optional().default([]),
  foundation_ubos: z.array(RawUboListItemSchema).optional().default([]),
  control_ubos: z.array(RawUboListItemSchema).optional().default([]),
  fallback_ubos: z.array(RawUboListItemSchema).optional().default([]),
  chains: z.array(RawUboChainSchema).optional().default([]),
  notes: z.array(z.string()).optional().default([]),
  unresolved_ambiguities: z.array(z.string()).optional().default([]),
  target_entity: z.string().nullable().optional().default(null),
  target_entity_id: z.string().nullable().optional().default(null),
  methodology_version: z.string().nullable().optional().default(null),
});

const RawGraphSchema = z.object({
  target_entity_id: z.string().nullable().optional(),
  target_scope_id: z.string().nullable().optional(),
  target_resolution_status: z.string().nullable().optional(),
  relationship_resolution_confidence: z.string().nullable().optional(),
  entities: z.array(RawEntitySchema).optional(),
  relationships: z.array(RawRelationshipSchema).optional(),
});

const RawQualitySchema = z.object({
  confidence: ConfidenceSchema.optional(),
  degraded_mode: z.boolean().optional(),
  evidence_strength: z.enum(["strong", "moderate", "weak"]).optional(),
  evidence_coverage: z.enum(["complete", "partial", "minimal"]).optional(),
  ambiguity_flags: z.array(z.string()).optional(),
  partial: z.boolean().optional(),
  weak_evidence_flags: z.union([z.array(z.unknown()), z.number()]).optional(),
  unresolved_percentages: z.union([z.array(z.unknown()), z.number()]).optional(),
});

const RawProcessingErrorSchema = z.object({
  code: z.string().optional(),
  message: z.string().optional(),
  stage: z.string().optional(),
  source_document_id: z.string().nullable().optional(),
});

const RawEvidenceReferenceSchema = z.object({
  source_document_id: z.string().nullable().optional(),
  page: z.number().nullable().optional(),
  field_path: z.string().nullable().optional(),
  record_identifier: z.string().nullable().optional(),
});

const RawRegistrySubjectSchema = z.object({
  company_name: z.string().nullable().optional(),
  registration_number: z.string().nullable().optional(),
  jurisdiction: z.string().nullable().optional(),
  legal_form: z.string().nullable().optional(),
  address: z.string().nullable().optional(),
  seat: z.string().nullable().optional(),
  status: z.string().nullable().optional(),
});

/** Registry check envelope is validated by the Firmenakte layer, kept opaque here. */
const RawRegistryCheckSchema = z.unknown();

const RawTargetSchema = z.object({
  target_scope_id: z.string().min(1),
  target_entity_id: z.string().nullable().optional().default(null),
  source_document_id: z.string().nullable().optional().default(null),
  name: z.string().nullable().optional().default(null),
  display_name: z.string().nullable().optional().default(null),
  jurisdiction: z.string().nullable().optional().default(null),
  registration_number: z.string().nullable().optional().default(null),
  entities: z.array(RawEntitySchema).optional(),
  relationships: z.array(RawRelationshipSchema).optional(),
  ubo_analysis: RawUboAnalysisSchema.optional(),
  graph: RawGraphSchema.optional(),
  registry_subject: RawRegistrySubjectSchema.optional(),
  registry_check: RawRegistryCheckSchema.optional(),
  quality: RawQualitySchema.optional(),
  degraded: z.boolean().optional(),
  processing_errors: z.array(RawProcessingErrorSchema).optional(),
  evidence_reference: RawEvidenceReferenceSchema.optional(),
});

const RawDocumentSchema = z.object({
  source_document_id: z.string().min(1),
  file_name: z.string().nullable().optional().default(null),
  document_result_type: z.enum(["corporate", "identity", "other", "mixed"]).optional(),
  quality: RawQualitySchema.optional(),
  degraded: z.boolean().optional(),
  processing_errors: z.array(RawProcessingErrorSchema).optional(),
});

const RawDossierSchema = z.object({
  dossier_id: z.string().nullable().optional().default(null),
  multiple_targets: z.boolean().optional(),
  target_scope_ids: z.array(z.string()).optional(),
  summary: z.string().nullable().optional().default(null),
});

const RawCorporateResultSchema = z.object({
  targets: z.array(RawTargetSchema).optional(),
  documents: z.array(RawDocumentSchema).optional(),
  dossier: RawDossierSchema.optional(),
  multiple_targets: z.boolean().optional(),
  target_scope_id: z.string().nullable().optional(),
  target_entity_id: z.string().nullable().optional(),
  source_document_id: z.string().nullable().optional(),
  entities: z.array(RawEntitySchema).optional(),
  relationships: z.array(RawRelationshipSchema).optional(),
  ubo_analysis: RawUboAnalysisSchema.optional(),
  graph: RawGraphSchema.optional(),
  registry_subject: RawRegistrySubjectSchema.optional(),
  registry_check: RawRegistryCheckSchema.optional(),
  quality: RawQualitySchema.optional(),
  degraded: z.boolean().optional(),
  processing_errors: z.array(RawProcessingErrorSchema).optional(),
  evidence_reference: RawEvidenceReferenceSchema.optional(),
});

const RawIdentityHolderSchema = z.object({
  name: z.string().nullable().optional(),
  birth_date: z.string().nullable().optional(),
  jurisdiction: z.string().nullable().optional(),
  gender: z.string().nullable().optional(),
  // legacy aliases — only consumed by the legacy adapter path
  date_of_birth: z.string().nullable().optional(),
  nationality: z.string().nullable().optional(),
});

const RawIdentityDocumentSchema = z.object({
  name: z.string().nullable().optional(),
  document_number: z.string().nullable().optional(),
  jurisdiction: z.string().nullable().optional(),
  issuing_authority: z.string().nullable().optional(),
  valid_from: z.string().nullable().optional(),
  valid_until: z.string().nullable().optional(),
  // legacy aliases — only consumed by the legacy adapter path
  document_type: z.string().nullable().optional(),
  issuing_country: z.string().nullable().optional(),
  issue_date: z.string().nullable().optional(),
  expiry_date: z.string().nullable().optional(),
});

const RawIdentityResultSchema = z.object({
  holders: z.array(RawIdentityHolderSchema).optional(),
  documents: z.array(RawIdentityDocumentSchema).optional(),
  source_document_id: z.string().nullable().optional(),
  minimized: z.boolean().optional(),
  confidence: ConfidenceSchema.optional(),
  degraded_mode: z.boolean().optional(),
  evidence_strength: z.enum(["strong", "moderate", "weak"]).optional(),
  evidence_coverage: z.enum(["complete", "partial", "minimal"]).optional(),
  ambiguity_flags: z.array(z.string()).optional(),
  quality: RawQualitySchema.optional(),
  processing_errors: z.array(RawProcessingErrorSchema).optional(),
});

const RawOtherResultSchema = z.object({
  summary: z.string().nullable().optional(),
  document_kind: z.string().nullable().optional(),
  categories: z.array(z.string()).optional(),
  notes: z.array(z.string()).optional(),
  source_document_id: z.string().nullable().optional(),
  quality: RawQualitySchema.optional(),
  degraded: z.boolean().optional(),
  processing_errors: z.array(RawProcessingErrorSchema).optional(),
});

export const RawExtractionSchema = z.object({
  document_result_type: z.enum(["corporate", "identity", "other", "mixed"]).optional(),
  corporate_result: RawCorporateResultSchema.optional(),
  identity_result: RawIdentityResultSchema.optional(),
  other_result: RawOtherResultSchema.optional(),
  // root (legacy + current corporate mirror) facts
  entities: z.array(RawEntitySchema).optional(),
  relationships: z.array(RawRelationshipSchema).optional(),
  ubo_analysis: RawUboAnalysisSchema.optional(),
  graph: RawGraphSchema.optional(),
  targets: z.array(RawTargetSchema).optional(),
  documents: z.array(RawDocumentSchema).optional(),
  dossier: RawDossierSchema.optional(),
  registry_subject: RawRegistrySubjectSchema.optional(),
  registry_check: RawRegistryCheckSchema.optional(),
  target_scope_id: z.string().nullable().optional(),
  target_entity_id: z.string().nullable().optional(),
  source_document_id: z.string().nullable().optional(),
  evidence_reference: RawEvidenceReferenceSchema.optional(),
  quality: RawQualitySchema.optional(),
  degraded: z.boolean().optional(),
  degraded_mode: z.boolean().optional(),
  partial: z.boolean().optional(),
  processing_errors: z.array(RawProcessingErrorSchema).optional(),
  weak_evidence_flags: z.union([z.array(z.unknown()), z.number()]).optional(),
  unresolved_percentages: z.union([z.array(z.unknown()), z.number()]).optional(),
  confidence: ConfidenceSchema.optional(),
  evidence_strength: z.enum(["strong", "moderate", "weak"]).optional(),
  evidence_coverage: z.enum(["complete", "partial", "minimal"]).optional(),
  ambiguity_flags: z.array(z.string()).optional(),
});

export type RawExtraction = z.infer<typeof RawExtractionSchema>;
export type RawEntity = z.infer<typeof RawEntitySchema>;
export type RawRelationship = z.infer<typeof RawRelationshipSchema>;
export type RawUboAnalysis = z.infer<typeof RawUboAnalysisSchema>;
export type RawQuality = z.infer<typeof RawQualitySchema>;
export type RawProcessingError = z.infer<typeof RawProcessingErrorSchema>;
export type RawGraph = z.infer<typeof RawGraphSchema>;

/* ------------------------------------------------------------------ */
/* Canonical frontend model                                            */
/* ------------------------------------------------------------------ */

export type DocumentResultType = "corporate" | "identity" | "other" | "mixed";

export interface CanonicalComponents {
  corporate: boolean;
  identity: boolean;
  other: boolean;
}

export interface CanonicalTarget {
  /** Dossier-wide unique UI key. Never a name. */
  targetScopeId: string;
  /** Only meaningful inside this target scope. */
  targetEntityId: string | null;
  sourceDocumentId: string | null;
  displayName: string | null;
  jurisdiction: string | null;
  registrationNumber: string | null;
  entities: RawEntity[];
  relationships: RawRelationship[];
  uboAnalysis: RawUboAnalysis | null;
  graph: RawGraph | null;
  registrySubject: z.infer<typeof RawRegistrySubjectSchema> | null;
  registryCheck: unknown | null;
  quality: RawQuality | null;
  degraded: boolean;
  processingErrors: RawProcessingError[];
  evidenceReference: z.infer<typeof RawEvidenceReferenceSchema> | null;
  /** Which root facts were actually delivered (no artificial empty arrays). */
  provided: { entities: boolean; relationships: boolean; uboAnalysis: boolean };
}

export interface CanonicalDocument {
  sourceDocumentId: string;
  fileName: string | null;
  documentResultType: DocumentResultType | null;
  quality: RawQuality | null;
  degraded: boolean;
  processingErrors: RawProcessingError[];
}

export interface CanonicalIdentityHolder {
  name: string | null;
  birthDate: string | null;
  jurisdiction: string | null;
  gender: string | null;
}

export interface CanonicalIdentityDocument {
  name: string | null;
  documentNumber: string | null;
  jurisdiction: string | null;
  issuingAuthority: string | null;
  validFrom: string | null;
  validUntil: string | null;
}

export interface CanonicalIdentity {
  holders: CanonicalIdentityHolder[];
  documents: CanonicalIdentityDocument[];
  minimized: boolean;
  quality: RawQuality | null;
  processingErrors: RawProcessingError[];
}

export interface CanonicalOther {
  summary: string | null;
  documentKind: string | null;
  categories: string[];
  notes: string[];
  quality: RawQuality | null;
  degraded: boolean;
  processingErrors: RawProcessingError[];
}

export interface CanonicalDossier {
  dossierId: string | null;
  multipleTargets: boolean;
  targetScopeIds: string[];
  summary: string | null;
}

export interface CanonicalExtraction {
  documentResultType: DocumentResultType;
  components: CanonicalComponents;
  targets: CanonicalTarget[];
  documents: CanonicalDocument[];
  dossier: CanonicalDossier | null;
  activeTargetScopeId: string | null;
  activeSourceDocumentId: string | null;
  rootQuality: RawQuality | null;
  /** Keyed by target_scope_id. */
  targetQuality: Record<string, RawQuality | null>;
  /** Keyed by source_document_id. */
  documentQuality: Record<string, RawQuality | null>;
  processingErrors: RawProcessingError[];
  degradedState: boolean;
  identity: CanonicalIdentity | null;
  other: CanonicalOther | null;
  /** True when the payload was read through the legacy single-target adapter. */
  legacy: boolean;
  /** Validated + stripped raw contract, safe for JSON output/exports. */
  raw: RawExtraction;
}

export type AdapterResult =
  | { ok: true; model: CanonicalExtraction }
  | { ok: false; code: "incompatible_result"; reason: string };

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const LEGACY_SINGLE_TARGET_SCOPE_ID = "legacy:single-target";
const CURRENT_SINGLE_TARGET_SCOPE_ID = "corporate:single-target";

function nonEmptyArray(value: unknown[] | undefined): boolean {
  return Array.isArray(value) && value.length > 0;
}

function hasCorporateSubstance(raw: RawExtraction): boolean {
  const c = raw.corporate_result;
  if (c) {
    return (
      nonEmptyArray(c.targets) ||
      nonEmptyArray(c.entities) ||
      nonEmptyArray(c.relationships) ||
      !!c.ubo_analysis ||
      !!c.graph ||
      !!c.registry_subject
    );
  }
  return nonEmptyArray(raw.targets) || nonEmptyArray(raw.entities) || nonEmptyArray(raw.relationships);
}

function hasIdentitySubstance(raw: RawExtraction): boolean {
  const i = raw.identity_result;
  if (!i) return false;
  return true;
}

function hasOtherSubstance(raw: RawExtraction): boolean {
  return !!raw.other_result;
}

function normalizeQuality(q: RawQuality | undefined): RawQuality | null {
  return q ?? null;
}

function toCanonicalTarget(t: z.infer<typeof RawTargetSchema>): CanonicalTarget {
  return {
    targetScopeId: t.target_scope_id,
    targetEntityId: t.target_entity_id ?? null,
    sourceDocumentId: t.source_document_id ?? null,
    displayName: t.display_name ?? t.name ?? null,
    jurisdiction: t.jurisdiction ?? null,
    registrationNumber: t.registration_number ?? null,
    entities: t.entities ?? t.graph?.entities ?? [],
    relationships: t.relationships ?? t.graph?.relationships ?? [],
    uboAnalysis: t.ubo_analysis ?? null,
    graph: t.graph ?? null,
    registrySubject: t.registry_subject ?? null,
    registryCheck: t.registry_check ?? null,
    quality: normalizeQuality(t.quality),
    degraded: t.degraded === true,
    processingErrors: t.processing_errors ?? [],
    evidenceReference: t.evidence_reference ?? null,
    provided: {
      entities: Array.isArray(t.entities) || Array.isArray(t.graph?.entities),
      relationships: Array.isArray(t.relationships) || Array.isArray(t.graph?.relationships),
      uboAnalysis: !!t.ubo_analysis,
    },
  };
}

function canonicalIdentity(
  raw: NonNullable<RawExtraction["identity_result"]>,
  legacy: boolean,
): CanonicalIdentity {
  const holders = (raw.holders ?? []).map((h) => ({
    name: h.name ?? null,
    birthDate: h.birth_date ?? (legacy ? h.date_of_birth ?? null : null),
    jurisdiction: h.jurisdiction ?? (legacy ? h.nationality ?? null : null),
    gender: h.gender ?? null,
  }));
  const documents = (raw.documents ?? []).map((d) => ({
    name: d.name ?? (legacy ? d.document_type ?? null : null),
    documentNumber: d.document_number ?? null,
    jurisdiction: d.jurisdiction ?? (legacy ? d.issuing_country ?? null : null),
    issuingAuthority: d.issuing_authority ?? null,
    validFrom: d.valid_from ?? (legacy ? d.issue_date ?? null : null),
    validUntil: d.valid_until ?? (legacy ? d.expiry_date ?? null : null),
  }));
  const quality =
    normalizeQuality(raw.quality) ??
    (raw.confidence
      ? {
          confidence: raw.confidence,
          degraded_mode: raw.degraded_mode,
          evidence_strength: raw.evidence_strength,
          evidence_coverage: raw.evidence_coverage,
          ambiguity_flags: raw.ambiguity_flags,
        }
      : null);
  return {
    holders,
    documents,
    minimized: raw.minimized === true,
    quality,
    processingErrors: raw.processing_errors ?? [],
  };
}

function canonicalOther(raw: NonNullable<RawExtraction["other_result"]>): CanonicalOther {
  return {
    summary: raw.summary ?? null,
    documentKind: raw.document_kind ?? null,
    categories: raw.categories ?? [],
    notes: raw.notes ?? [],
    quality: normalizeQuality(raw.quality),
    degraded: raw.degraded === true,
    processingErrors: raw.processing_errors ?? [],
  };
}

/* ------------------------------------------------------------------ */
/* Adapter                                                             */
/* ------------------------------------------------------------------ */

export function adaptExtraction(input: unknown): AdapterResult {
  let candidate: unknown = input;

  if (typeof candidate === "string") {
    try {
      candidate = JSON.parse(candidate);
    } catch {
      return { ok: false, code: "incompatible_result", reason: "result_not_json" };
    }
  }

  // Wrapped `{ json: "<string>" }` envelope
  if (
    candidate &&
    typeof candidate === "object" &&
    !Array.isArray(candidate) &&
    typeof (candidate as { json?: unknown }).json === "string"
  ) {
    try {
      candidate = JSON.parse((candidate as { json: string }).json);
    } catch {
      return { ok: false, code: "incompatible_result", reason: "wrapped_json_invalid" };
    }
  }

  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    return { ok: false, code: "incompatible_result", reason: "result_not_object" };
  }

  const parsed = RawExtractionSchema.safeParse(candidate);
  if (!parsed.success) {
    const paths = parsed.error.errors.map((e) => e.path.join(".")).slice(0, 5).join(", ");
    return { ok: false, code: "incompatible_result", reason: `schema_violation:${paths}` };
  }

  const raw = parsed.data;
  const legacy = raw.document_result_type === undefined;

  const corporate = hasCorporateSubstance(raw);
  const identity = hasIdentitySubstance(raw);
  const other = hasOtherSubstance(raw);
  const componentCount = [corporate, identity, other].filter(Boolean).length;

  let legacyKind: DocumentResultType | null = null;

  if (legacy) {
    if (componentCount > 1) {
      return { ok: false, code: "incompatible_result", reason: "legacy_multiple_components" };
    }
    if (identity) {
      legacyKind = "identity";
    } else if (other) {
      legacyKind = "other";
    } else {
      // Legacy single-target corporate contract
      if (!Array.isArray(raw.entities) || !Array.isArray(raw.relationships)) {
        return { ok: false, code: "incompatible_result", reason: "legacy_missing_graph_arrays" };
      }
      legacyKind = "corporate";
    }
  } else {

    const drt = raw.document_result_type as DocumentResultType;
    if (drt === "mixed") {
      if (componentCount < 2) {
        return { ok: false, code: "incompatible_result", reason: "mixed_requires_two_components" };
      }
    } else {
      const required = drt === "corporate" ? corporate : drt === "identity" ? identity : other;
      if (!required) {
        return { ok: false, code: "incompatible_result", reason: `${drt}_missing_component` };
      }
      const competing =
        (drt !== "corporate" && corporate) ||
        (drt !== "identity" && identity) ||
        (drt !== "other" && other);
      if (competing) {
        return { ok: false, code: "incompatible_result", reason: `${drt}_has_competing_component` };
      }
    }
  }

  /* ---------------- targets ---------------- */

  const targets: CanonicalTarget[] = [];

  if (legacy && legacyKind === "corporate") {
    targets.push({
      targetScopeId: LEGACY_SINGLE_TARGET_SCOPE_ID,
      targetEntityId: raw.ubo_analysis?.target_entity_id ?? raw.graph?.target_entity_id ?? null,
      sourceDocumentId: null,
      displayName: raw.ubo_analysis?.target_entity ?? null,
      jurisdiction: null,
      registrationNumber: null,
      entities: raw.entities ?? [],
      relationships: raw.relationships ?? [],
      uboAnalysis: raw.ubo_analysis ?? null,
      graph: raw.graph ?? null,
      registrySubject: null,
      registryCheck: raw.registry_check ?? null,
      quality: normalizeQuality(raw.quality),
      degraded: raw.degraded === true || raw.degraded_mode === true,
      processingErrors: raw.processing_errors ?? [],
      evidenceReference: raw.evidence_reference ?? null,
      provided: {
        entities: Array.isArray(raw.entities),
        relationships: Array.isArray(raw.relationships),
        uboAnalysis: !!raw.ubo_analysis,
      },
    });
  } else if (!legacy && corporate) {
    const c = raw.corporate_result;
    const nestedTargets = c?.targets ?? raw.targets;

    if (nonEmptyArray(nestedTargets)) {
      const seen = new Set<string>();
      for (const t of nestedTargets!) {
        if (seen.has(t.target_scope_id)) {
          return { ok: false, code: "incompatible_result", reason: "duplicate_target_scope_id" };
        }
        seen.add(t.target_scope_id);
        targets.push(toCanonicalTarget(t));
      }
    } else {
      // Current single-target corporate result. Root fields mirror the nested
      // corporate_result — read each fact exactly once, nested wins.
      const scopeId =
        c?.target_scope_id ?? raw.target_scope_id ?? CURRENT_SINGLE_TARGET_SCOPE_ID;
      const entities = c?.entities ?? c?.graph?.entities ?? raw.entities ?? raw.graph?.entities;
      const relationships =
        c?.relationships ?? c?.graph?.relationships ?? raw.relationships ?? raw.graph?.relationships;
      const uboAnalysis = c?.ubo_analysis ?? raw.ubo_analysis ?? null;
      const graph = c?.graph ?? raw.graph ?? null;
      targets.push({
        targetScopeId: scopeId,
        targetEntityId:
          c?.target_entity_id ?? raw.target_entity_id ?? uboAnalysis?.target_entity_id ?? null,
        sourceDocumentId: c?.source_document_id ?? raw.source_document_id ?? null,
        displayName: uboAnalysis?.target_entity ?? c?.registry_subject?.company_name ?? null,
        jurisdiction: c?.registry_subject?.jurisdiction ?? null,
        registrationNumber: c?.registry_subject?.registration_number ?? null,
        entities: entities ?? [],
        relationships: relationships ?? [],
        uboAnalysis,
        graph,
        registrySubject: c?.registry_subject ?? raw.registry_subject ?? null,
        registryCheck: c?.registry_check ?? raw.registry_check ?? null,
        quality: normalizeQuality(c?.quality ?? raw.quality),
        degraded: (c?.degraded ?? raw.degraded) === true || raw.degraded_mode === true,
        processingErrors: c?.processing_errors ?? raw.processing_errors ?? [],
        evidenceReference: c?.evidence_reference ?? raw.evidence_reference ?? null,
        provided: {
          entities: Array.isArray(entities),
          relationships: Array.isArray(relationships),
          uboAnalysis: !!uboAnalysis,
        },
      });
    }
  }

  /* ---------------- documents / dossier ---------------- */

  const rawDocuments = raw.corporate_result?.documents ?? raw.documents ?? [];
  const documents: CanonicalDocument[] = rawDocuments.map((d) => ({
    sourceDocumentId: d.source_document_id,
    fileName: d.file_name ?? null,
    documentResultType: d.document_result_type ?? null,
    quality: normalizeQuality(d.quality),
    degraded: d.degraded === true,
    processingErrors: d.processing_errors ?? [],
  }));

  const rawDossier = raw.corporate_result?.dossier ?? raw.dossier ?? null;
  const dossier: CanonicalDossier | null = rawDossier
    ? {
        dossierId: rawDossier.dossier_id ?? null,
        multipleTargets:
          rawDossier.multiple_targets === true ||
          raw.corporate_result?.multiple_targets === true ||
          targets.length > 1,
        targetScopeIds: rawDossier.target_scope_ids ?? targets.map((t) => t.targetScopeId),
        summary: rawDossier.summary ?? null,
      }
    : targets.length > 1
      ? {
          dossierId: null,
          multipleTargets: true,
          targetScopeIds: targets.map((t) => t.targetScopeId),
          summary: null,
        }
      : null;

  const targetQuality: Record<string, RawQuality | null> = {};
  targets.forEach((t) => {
    targetQuality[t.targetScopeId] = t.quality;
  });
  const documentQuality: Record<string, RawQuality | null> = {};
  documents.forEach((d) => {
    documentQuality[d.sourceDocumentId] = d.quality;
  });

  const rootQuality: RawQuality | null =
    normalizeQuality(raw.quality) ??
    (raw.confidence
      ? {
          confidence: raw.confidence,
          degraded_mode: raw.degraded_mode,
          evidence_strength: raw.evidence_strength,
          evidence_coverage: raw.evidence_coverage,
          ambiguity_flags: raw.ambiguity_flags,
          partial: raw.partial,
          weak_evidence_flags: raw.weak_evidence_flags,
          unresolved_percentages: raw.unresolved_percentages,
        }
      : null);

  const model: CanonicalExtraction = {
    documentResultType:
      (raw.document_result_type as DocumentResultType | undefined) ?? legacyKind ?? "corporate",
    components: { corporate, identity, other },
    targets,
    documents,
    dossier,
    // Only auto-activate when the target is unambiguous.
    activeTargetScopeId: targets.length === 1 ? targets[0].targetScopeId : null,
    activeSourceDocumentId: documents.length === 1 ? documents[0].sourceDocumentId : null,
    rootQuality,
    targetQuality,
    documentQuality,
    processingErrors: raw.processing_errors ?? [],
    degradedState: raw.degraded === true || raw.degraded_mode === true,
    identity: raw.identity_result ? canonicalIdentity(raw.identity_result, legacy) : null,
    other: raw.other_result ? canonicalOther(raw.other_result) : null,
    legacy,
    raw,
  };

  return { ok: true, model };
}
