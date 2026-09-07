// Single trust boundary for extraction data:
// unknown -> explicit Current/Legacy contract union -> canonical UI model.

import type { z } from "zod";
import {
  CurrentEntitySchema,
  CurrentExtractionSchema,
  CurrentGraphSchema,
  CurrentQualitySchema,
  CurrentRelationshipSchema,
  CurrentUboAnalysisSchema,
  ExtractionContractUnionSchema,
  LegacyEntitySchema,
  LegacyCorporateExtractionSchema,
  LegacyExtractionSchema,
  LegacyGraphSchema,
  LegacyIdentityExtractionSchema,
  LegacyOtherExtractionSchema,
  LegacyQualitySchema,
  LegacyRelationshipSchema,
  LegacyUboAnalysisSchema,
  RawExtractionSchema,
  isSubstantiveCurrentComponent,
} from "./extractionContract";
import type {
  CurrentCorporateDossier,
  CurrentCorporateDocument,
  CurrentCorporateResult,
  CurrentCorporateTarget,
  CurrentExtraction,
  CurrentIdentityResult,
  CurrentOtherResult,
  LegacyExtraction,
  RawDegraded,
  RawEntity,
  RawExtraction,
  RawGraph,
  RawProcessingError,
  RawQuality,
  RawRelationship,
  RawUboAnalysis,
  RegistryCheck,
  AIDocumentReview,
} from "./extractionContract";

export {
  CurrentEntitySchema as RawEntitySchema,
  CurrentExtractionSchema,
  CurrentGraphSchema,
  CurrentQualitySchema,
  CurrentRelationshipSchema as RawRelationshipSchema,
  CurrentUboAnalysisSchema as RawUboAnalysisSchema,
  LegacyExtractionSchema,
  RawExtractionSchema,
};
export type {
  CurrentExtraction,
  LegacyExtraction,
  RawDegraded,
  RawEntity,
  RawExtraction,
  RawGraph,
  RawProcessingError,
  RawQuality,
  RawRelationship,
  RawUboAnalysis,
  RegistryCheck,
} from "./extractionContract";

export type DocumentResultType = "corporate" | "identity" | "other" | "mixed";
export type ExtractionContractKind = "current" | "legacy";

export interface CanonicalComponents {
  corporate: boolean;
  identity: boolean;
  other: boolean;
}

/** Graph data consumed by the UI. It is a view, never the export contract. */
export interface CanonicalGraphView {
  contract: ExtractionContractKind;
  viewKey: string;
  entities: RawEntity[];
  relationships: RawRelationship[];
  ubo_analysis?: RawUboAnalysis;
  graph?: RawGraph;
  quality?: RawQuality | null;
  partial?: boolean;
  processing_errors?: CanonicalProcessingError[];
  degraded_mode?: boolean;
  evidence_strength?: string | null;
  evidence_coverage?: string | null;
  ambiguity_flags?: string[] | null;
  registry_check?: RegistryCheck | null;
  /** Source documents that make individual relationships historical. */
  historicalSourceDocumentIds?: string[];
}

export type CanonicalProcessingError = RawProcessingError | {
  code?: string;
  message?: string;
};

export interface CanonicalTarget {
  contract: ExtractionContractKind;
  /** Backend-provided dossier-wide key. Never synthesized and never name-keyed. */
  targetScopeId: string;
  targetEntityId: string | null;
  sourceDocumentIds: string[];
  aliases: NonNullable<CurrentCorporateTarget["aliases"]>;
  displayName: string | null;
  jurisdiction: string | null;
  registrationNumber: string | null;
  resultStatus: CurrentCorporateTarget["result_status"] | null;
  entities: RawEntity[];
  relationships: RawRelationship[];
  uboAnalysis: RawUboAnalysis | null;
  graph: RawGraph | null;
  registrySubject: CurrentCorporateTarget["registry_subject"] | null;
  registryCheck: RegistryCheck | null;
  aiDocumentReview: AIDocumentReview | null;
  quality: RawQuality | null;
  raw: CurrentCorporateTarget | null;
}

export interface CanonicalDocument {
  sourceDocumentId: string;
  sourceFile: string | null;
  documentClass: string | null;
  documentKind: string | null;
  issuedAt: string | null;
  asOfDate: string | null;
  registrationDate: string | null;
  isHistorical: boolean;
  freshnessStatus: CurrentCorporateDocument["freshness_status"] | null;
  freshnessAgeDays: number | null;
  sourceLabel: string | null;
  pipeline: string | null;
  targetEntityIds: string[];
  targetScopeIds: string[];
  quality: RawQuality | null;
  processingErrors: RawProcessingError[];
  aiDocumentReview: AIDocumentReview | null;
  raw: CurrentCorporateDocument;
}

export interface CanonicalDossier {
  scope: "all_documents";
  sourceDocumentIds: string[];
  targetEntityIds: string[];
  targetScopeIds: string[];
  unresolvedSourceDocumentIds: string[];
  targetCount: number;
  entityCount: number;
  relationshipCount: number;
  resultScopeCount: number | null;
  resultStatus: CurrentCorporateDossier["result_status"] | null;
  resultCounts: CurrentCorporateDossier["result_counts"] | null;
  confidenceCounts: CurrentCorporateDossier["confidence_counts"] | null;
  raw: CurrentCorporateDossier;
}

export interface CanonicalIdentityHolder {
  id: string | null;
  name: string | null;
  canonicalName: string | null;
  birthDate: string | null;
  jurisdiction: string | null;
  page: number | null;
  /** Legacy-only presentation field. Current identity DTOs cannot populate it. */
  gender: string | null;
}

export interface CanonicalIdentityDocument {
  id: string | null;
  name: string | null;
  documentNumber: string | null;
  jurisdiction: string | null;
  issuingAuthority: string | null;
  page: number | null;
  /** Legacy-only presentation fields. */
  validFrom: string | null;
  validUntil: string | null;
}

export interface CanonicalIdentity {
  contract: ExtractionContractKind;
  holders: CanonicalIdentityHolder[];
  documents: CanonicalIdentityDocument[];
  notes: string[];
  graph: RawGraph | null;
  quality: RawQuality | null;
  degradedMode: boolean;
  raw: CurrentIdentityResult | Record<string, unknown>;
}

export type CanonicalOther =
  | {
      contract: "current";
      entities: RawEntity[];
      relationships: RawRelationship[];
      uboAnalysis: RawUboAnalysis | null;
      graph: RawGraph | null;
      quality: RawQuality | null;
      degradedMode: boolean;
      raw: CurrentOtherResult;
    }
  | {
      contract: "legacy";
      summary: string | null;
      documentKind: string | null;
      categories: string[];
      notes: string[];
      raw: Record<string, unknown>;
    };

export interface CanonicalExtraction {
  contract: ExtractionContractKind;
  /** Null only for the backend's explicit untyped metadata-only public branch. */
  documentResultType: DocumentResultType | null;
  components: CanonicalComponents;
  corporate: CurrentCorporateResult | null;
  targets: CanonicalTarget[];
  documents: CanonicalDocument[];
  dossier: CanonicalDossier | null;
  activeTargetScopeId: string | null;
  activeSourceDocumentId: string | null;
  rootQuality: RawQuality | null;
  targetQuality: Record<string, RawQuality | null>;
  documentQuality: Record<string, RawQuality | null>;
  processingErrors: CanonicalProcessingError[];
  partial: boolean;
  evidenceStrength: string | null;
  degraded: RawDegraded | null;
  degradedState: boolean;
  registryCheck: RegistryCheck | null;
  identity: CanonicalIdentity | null;
  other: CanonicalOther | null;
  legacy: boolean;
  /** Parsed output of the selected closed schema, never the unknown input. */
  raw: RawExtraction;
}

export type AdapterResult =
  | { ok: true; model: CanonicalExtraction }
  | { ok: false; code: "incompatible_result"; reason: string };

const LEGACY_SINGLE_TARGET_SCOPE_ID = "legacy:single-target";

function toCanonicalTarget(
  target: CurrentCorporateTarget,
  registryCheck: RegistryCheck | null,
): CanonicalTarget {
  if (target.target_scope_id == null) {
    throw new Error("incompatible_result");
  }
  const entities = target.entities ?? [];
  const aliases = target.aliases ?? [];
  const targetEntity = entities.find((entity) => entity.id === target.target_entity_id);
  return {
    contract: "current",
    targetScopeId: target.target_scope_id,
    targetEntityId: target.target_entity_id,
    sourceDocumentIds: target.source_document_ids ?? [],
    aliases,
    displayName:
      targetEntity?.display_name ??
      targetEntity?.name ??
      targetEntity?.canonical_name ??
      aliases[0]?.name ??
      null,
    jurisdiction: targetEntity?.jurisdiction ?? null,
    registrationNumber:
      target.registry_subject?.registration_number ?? targetEntity?.registration_number ?? null,
    resultStatus: target.result_status ?? null,
    entities,
    relationships: target.relationships ?? [],
    uboAnalysis: target.ubo_analysis ?? null,
    graph: target.graph ?? null,
    registrySubject: target.registry_subject ?? null,
    registryCheck,
    aiDocumentReview: target.ai_document_review ?? null,
    quality: target.quality ?? null,
    raw: target,
  };
}

function toCanonicalDocument(document: CurrentCorporateDocument): CanonicalDocument {
  return {
    sourceDocumentId: document.source_document_id,
    sourceFile: document.source_file ?? null,
    documentClass: document.document_class ?? null,
    documentKind: document.document_kind ?? null,
    issuedAt: document.issued_at ?? null,
    asOfDate: document.as_of_date ?? null,
    registrationDate: document.registration_date ?? null,
    isHistorical: document.is_historical === true,
    freshnessStatus: document.freshness_status ?? null,
    freshnessAgeDays: document.freshness_age_days ?? null,
    sourceLabel: document.source_label ?? null,
    pipeline: document.pipeline ?? null,
    targetEntityIds: document.target_entity_ids ?? [],
    targetScopeIds: document.target_scope_ids ?? [],
    quality: document.quality ?? null,
    processingErrors: document.processing_errors ?? [],
    aiDocumentReview: document.ai_document_review ?? null,
    raw: document,
  };
}

function toCanonicalDossier(dossier: CurrentCorporateDossier | null | undefined): CanonicalDossier | null {
  if (dossier == null) return null;
  return {
    scope: dossier.scope ?? "all_documents",
    sourceDocumentIds: dossier.source_document_ids ?? [],
    targetEntityIds: dossier.target_entity_ids ?? [],
    targetScopeIds: dossier.target_scope_ids ?? [],
    unresolvedSourceDocumentIds: dossier.unresolved_source_document_ids ?? [],
    targetCount: dossier.target_count ?? 0,
    entityCount: dossier.entity_count ?? 0,
    relationshipCount: dossier.relationship_count ?? 0,
    resultScopeCount: dossier.result_scope_count ?? null,
    resultStatus: dossier.result_status ?? null,
    resultCounts: dossier.result_counts ?? null,
    confidenceCounts: dossier.confidence_counts ?? null,
    raw: dossier,
  };
}

function currentIdentity(raw: CurrentIdentityResult): CanonicalIdentity {
  return {
    contract: "current",
    holders: (raw.holders ?? []).map((holder) => ({
      id: holder.id ?? null,
      name: holder.name ?? null,
      canonicalName: holder.canonical_name ?? null,
      birthDate: holder.birth_date ?? null,
      jurisdiction: holder.jurisdiction ?? null,
      page: holder.page ?? null,
      gender: null,
    })),
    documents: (raw.documents ?? []).map((document) => ({
      id: document.id ?? null,
      name: document.name ?? null,
      documentNumber: document.document_number ?? null,
      jurisdiction: document.jurisdiction ?? null,
      issuingAuthority: document.issuing_authority ?? null,
      page: document.page ?? null,
      validFrom: null,
      validUntil: null,
    })),
    notes: raw.notes ?? [],
    graph: raw.graph ?? null,
    quality: raw.quality ?? null,
    degradedMode: raw.degraded_mode === true,
    raw,
  };
}

function legacyIdentity(raw: Record<string, unknown>): CanonicalIdentity {
  const holders = Array.isArray(raw.holders) ? raw.holders : [];
  const documents = Array.isArray(raw.documents) ? raw.documents : [];
  return {
    contract: "legacy",
    holders: holders.map((holderValue) => {
      const holder = holderValue as Record<string, unknown>;
      return {
        id: null,
        name: typeof holder.name === "string" ? holder.name : null,
        canonicalName: null,
        birthDate: typeof holder.date_of_birth === "string" ? holder.date_of_birth : null,
        jurisdiction: typeof holder.nationality === "string" ? holder.nationality : null,
        page: null,
        gender: typeof holder.gender === "string" ? holder.gender : null,
      };
    }),
    documents: documents.map((documentValue) => {
      const document = documentValue as Record<string, unknown>;
      return {
        id: null,
        name: typeof document.document_type === "string" ? document.document_type : null,
        documentNumber: typeof document.document_number === "string" ? document.document_number : null,
        jurisdiction: typeof document.issuing_country === "string" ? document.issuing_country : null,
        issuingAuthority: null,
        page: null,
        validFrom: typeof document.issue_date === "string" ? document.issue_date : null,
        validUntil: typeof document.expiry_date === "string" ? document.expiry_date : null,
      };
    }),
    notes: [],
    graph: null,
    quality: null,
    degradedMode: raw.degraded_mode === true,
    raw,
  };
}

function degradedIsActive(degraded: RawDegraded | null, quality: RawQuality | null): boolean {
  if (quality?.degraded_mode === true) return true;
  if (!degraded) return false;
  return (
    degraded.upstream_failure === true ||
    degraded.content_failure === true ||
    degraded.minimization_starvation === true ||
    degraded.preprocessing_failure === true ||
    (degraded.failure_categories?.length ?? 0) > 0
  );
}

function parseCandidate(input: unknown): unknown {
  let candidate = input;
  if (typeof candidate === "string") {
    try {
      candidate = JSON.parse(candidate);
    } catch {
      return Symbol.for("result_not_json");
    }
  }
  if (
    candidate != null &&
    typeof candidate === "object" &&
    !Array.isArray(candidate) &&
    typeof (candidate as { json?: unknown }).json === "string"
  ) {
    try {
      candidate = JSON.parse((candidate as { json: string }).json);
    } catch {
      return Symbol.for("wrapped_json_invalid");
    }
  }
  return candidate;
}

function adaptCurrent(raw: CurrentExtraction): CanonicalExtraction {
  const components = {
    corporate: isSubstantiveCurrentComponent("corporate", raw.corporate_result),
    identity: isSubstantiveCurrentComponent("identity", raw.identity_result),
    other: isSubstantiveCurrentComponent("other", raw.other_result),
  };
  const corporate = components.corporate ? raw.corporate_result ?? null : null;
  const identity = components.identity ? raw.identity_result ?? null : null;
  const other = components.other ? raw.other_result ?? null : null;
  const registryCheck = corporate?.registry_check ?? raw.registry_check ?? null;
  const targets = (corporate?.targets ?? []).map((target) =>
    toCanonicalTarget(
      target,
      target.registry_check ?? ((corporate?.targets?.length ?? 0) === 1 ? registryCheck : null),
    ),
  );
  const documents = (corporate?.documents ?? []).map(toCanonicalDocument);
  const dossier = toCanonicalDossier(corporate?.dossier);
  const targetQuality = Object.fromEntries(
    targets.map((target) => [target.targetScopeId, target.quality] as const),
  );
  const documentQuality = Object.fromEntries(
    documents.map((document) => [document.sourceDocumentId, document.quality] as const),
  );
  const activeTarget = targets.length === 1 ? targets[0] : null;
  const rootQuality = raw.quality ?? corporate?.quality ?? other?.quality ?? identity?.quality ?? null;
  const degraded = raw.degraded ?? null;
  const componentDegraded =
    raw.degraded_mode === true ||
    raw.quality?.degraded_mode === true ||
    corporate?.degraded_mode === true ||
    corporate?.quality?.degraded_mode === true ||
    identity?.degraded_mode === true ||
    identity?.quality?.degraded_mode === true ||
    other?.degraded_mode === true ||
    other?.quality?.degraded_mode === true;

  return {
    contract: "current",
    documentResultType: raw.document_result_type ?? null,
    components,
    corporate,
    targets,
    documents,
    dossier,
    activeTargetScopeId: activeTarget?.targetScopeId ?? null,
    activeSourceDocumentId:
      activeTarget?.sourceDocumentIds.length === 1 ? activeTarget.sourceDocumentIds[0] : null,
    rootQuality,
    targetQuality,
    documentQuality,
    processingErrors: raw.processing_errors ?? [],
    partial: raw.partial === true,
    evidenceStrength: raw.evidence_strength ?? rootQuality?.evidence_strength ?? null,
    degraded,
    degradedState: componentDegraded || degradedIsActive(degraded, rootQuality),
    registryCheck,
    identity: identity ? currentIdentity(identity) : null,
    other: other
      ? {
          contract: "current",
          entities: other.entities ?? [],
          relationships: other.relationships ?? [],
          uboAnalysis: other.ubo_analysis ?? null,
          graph: other.graph ?? null,
          quality: other.quality ?? null,
          degradedMode: other.degraded_mode === true,
          raw: other,
        }
      : null,
    legacy: false,
    raw,
  };
}

function adaptLegacy(raw: LegacyExtraction): CanonicalExtraction {
  if ("entities" in raw && Array.isArray(raw.entities)) {
    const corporateRaw = LegacyCorporateExtractionSchema.parse(raw);
    const quality = corporateRaw.quality ?? null;
    const uboAnalysis = corporateRaw.ubo_analysis ?? null;
    const target = {
      contract: "legacy" as const,
      targetScopeId: LEGACY_SINGLE_TARGET_SCOPE_ID,
      targetEntityId:
        uboAnalysis?.target_entity_id ?? corporateRaw.graph?.target_entity_id ?? null,
      sourceDocumentIds: [],
      aliases: [],
      displayName: uboAnalysis?.target_entity ?? null,
      jurisdiction: null,
      registrationNumber: null,
      resultStatus: null,
      entities: corporateRaw.entities,
      relationships: corporateRaw.relationships ?? [],
      uboAnalysis,
      graph: corporateRaw.graph ?? null,
      registrySubject: null,
      registryCheck: corporateRaw.registry_check ?? null,
      aiDocumentReview: null,
      quality,
      raw: null,
    } satisfies CanonicalTarget;
    return {
      contract: "legacy",
      documentResultType: "corporate",
      components: { corporate: true, identity: false, other: false },
      corporate: null,
      targets: [target],
      documents: [],
      dossier: null,
      activeTargetScopeId: LEGACY_SINGLE_TARGET_SCOPE_ID,
      activeSourceDocumentId: null,
      rootQuality: quality,
      targetQuality: { [LEGACY_SINGLE_TARGET_SCOPE_ID]: quality },
      documentQuality: {},
      processingErrors: corporateRaw.processing_errors ?? [],
      partial: corporateRaw.partial === true || quality?.partial === true,
      evidenceStrength: corporateRaw.evidence_strength ?? quality?.evidence_strength ?? null,
      degraded: null,
      degradedState: corporateRaw.degraded_mode === true || quality?.degraded_mode === true,
      registryCheck: corporateRaw.registry_check ?? null,
      identity: null,
      other: null,
      legacy: true,
      raw,
    };
  }

  if ("identity_result" in raw) {
    const identityEnvelope = LegacyIdentityExtractionSchema.parse(raw);
    const identityRaw = identityEnvelope.identity_result as Record<string, unknown>;
    return {
      contract: "legacy",
      documentResultType: "identity",
      components: { corporate: false, identity: true, other: false },
      corporate: null,
      targets: [],
      documents: [],
      dossier: null,
      activeTargetScopeId: null,
      activeSourceDocumentId: null,
      rootQuality: null,
      targetQuality: {},
      documentQuality: {},
      processingErrors: [],
      partial: false,
      evidenceStrength:
        typeof identityRaw.evidence_strength === "string" ? identityRaw.evidence_strength : null,
      degraded: null,
      degradedState: identityRaw.degraded_mode === true,
      registryCheck: null,
      identity: legacyIdentity(identityRaw),
      other: null,
      legacy: true,
      raw,
    };
  }

  const otherEnvelope = LegacyOtherExtractionSchema.parse(raw);
  const otherRaw = otherEnvelope.other_result as Record<string, unknown>;
  return {
    contract: "legacy",
    documentResultType: "other",
    components: { corporate: false, identity: false, other: true },
    corporate: null,
    targets: [],
    documents: [],
    dossier: null,
    activeTargetScopeId: null,
    activeSourceDocumentId: null,
    rootQuality: null,
    targetQuality: {},
    documentQuality: {},
    processingErrors: [],
    partial: false,
    evidenceStrength: null,
    degraded: null,
    degradedState: false,
    registryCheck: null,
    identity: null,
    other: {
      contract: "legacy",
      summary: typeof otherRaw.summary === "string" ? otherRaw.summary : null,
      documentKind: typeof otherRaw.document_kind === "string" ? otherRaw.document_kind : null,
      categories: Array.isArray(otherRaw.categories) ? (otherRaw.categories as string[]) : [],
      notes: Array.isArray(otherRaw.notes) ? (otherRaw.notes as string[]) : [],
      raw: otherRaw,
    },
    legacy: true,
    raw,
  };
}

export function adaptExtraction(input: unknown): AdapterResult {
  const candidate = parseCandidate(input);
  if (typeof candidate === "symbol") {
    return { ok: false, code: "incompatible_result", reason: Symbol.keyFor(candidate) ?? "invalid_json" };
  }
  if (candidate == null || typeof candidate !== "object" || Array.isArray(candidate)) {
    return { ok: false, code: "incompatible_result", reason: "result_not_object" };
  }

  const parsed = ExtractionContractUnionSchema.safeParse(candidate);
  if (!parsed.success) {
    const paths = parsed.error.issues
      .flatMap((issue) => issue.path.length > 0 ? [issue.path.join(".")] : [])
      .slice(0, 5)
      .join(",");
    return {
      ok: false,
      code: "incompatible_result",
      reason: paths ? `schema_violation:${paths}` : "schema_violation",
    };
  }

  return {
    ok: true,
    model: parsed.data.contract === "current"
      ? adaptCurrent(parsed.data.raw)
      : adaptLegacy(parsed.data.raw),
  };
}

/** Revalidates the stored branch before display/copy/download. */
export function validatedExtractionExport(model: CanonicalExtraction): RawExtraction {
  const schema = model.contract === "current" ? CurrentExtractionSchema : LegacyExtractionSchema;
  const result = schema.safeParse(model.raw);
  if (!result.success) throw new Error("incompatible_result");
  return result.data;
}

// Compatibility-only schema types consumed by legacy UI modules.
export type CurrentRawEntity = z.infer<typeof CurrentEntitySchema>;
export type LegacyRawEntity = z.infer<typeof LegacyEntitySchema>;
export type CurrentRawRelationship = z.infer<typeof CurrentRelationshipSchema>;
export type LegacyRawRelationship = z.infer<typeof LegacyRelationshipSchema>;
export type CurrentRawUboAnalysis = z.infer<typeof CurrentUboAnalysisSchema>;
export type LegacyRawUboAnalysis = z.infer<typeof LegacyUboAnalysisSchema>;
export type CurrentRawQuality = z.infer<typeof CurrentQualitySchema>;
export type LegacyRawQuality = z.infer<typeof LegacyQualitySchema>;
export type CurrentRawGraph = z.infer<typeof CurrentGraphSchema>;
export type LegacyRawGraph = z.infer<typeof LegacyGraphSchema>;
