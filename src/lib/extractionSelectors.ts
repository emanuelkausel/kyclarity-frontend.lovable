// Read-only selectors on the canonical extraction model.
// UI components must derive everything they show from these selectors so that
// the active target is the single source of truth.

import type {
  CanonicalExtraction,
  CanonicalTarget,
  RawQuality,
} from "./extractionAdapter";
import type { ExtractResponse } from "./types";

export function getTarget(
  model: CanonicalExtraction | null,
  targetScopeId: string | null,
): CanonicalTarget | null {
  if (!model || !targetScopeId) return null;
  return model.targets.find((t) => t.targetScopeId === targetScopeId) ?? null;
}

export function getActiveTarget(model: CanonicalExtraction | null): CanonicalTarget | null {
  return getTarget(model, model?.activeTargetScopeId ?? null);
}

export function hasMultipleTargets(model: CanonicalExtraction | null): boolean {
  return (model?.targets.length ?? 0) > 1;
}

export function requiresTargetSelection(model: CanonicalExtraction | null): boolean {
  return hasMultipleTargets(model) && !model?.activeTargetScopeId;
}

export interface TargetOption {
  targetScopeId: string;
  /** Display only — never used as a key. */
  label: string;
  jurisdiction: string | null;
  registrationNumber: string | null;
  sourceDocumentId: string | null;
}

export function getTargetOptions(model: CanonicalExtraction | null): TargetOption[] {
  if (!model) return [];
  return model.targets.map((t, index) => ({
    targetScopeId: t.targetScopeId,
    label: t.displayName ?? t.registrySubject?.company_name ?? `Target ${index + 1}`,
    jurisdiction: t.jurisdiction ?? t.registrySubject?.jurisdiction ?? null,
    registrationNumber: t.registrationNumber ?? t.registrySubject?.registration_number ?? null,
    sourceDocumentId: t.sourceDocumentId,
  }));
}

/** Immutably switch the active target. Unknown scope ids are rejected. */
export function selectTarget(
  model: CanonicalExtraction,
  targetScopeId: string,
): CanonicalExtraction {
  const target = model.targets.find((t) => t.targetScopeId === targetScopeId);
  if (!target) return model;
  return {
    ...model,
    activeTargetScopeId: target.targetScopeId,
    activeSourceDocumentId: target.sourceDocumentId ?? model.activeSourceDocumentId,
  };
}

export interface DashboardMetrics {
  targetScopeId: string | null;
  entityCount: number;
  relationshipCount: number;
  uboCount: number;
  confidence: "high" | "medium" | "low" | null;
}

/** Dashboard numbers always come from the active target, never from the root. */
export function getDashboardMetrics(model: CanonicalExtraction | null): DashboardMetrics {
  const target = getActiveTarget(model);
  if (!target) {
    return {
      targetScopeId: null,
      entityCount: 0,
      relationshipCount: 0,
      uboCount: 0,
      confidence: model?.rootQuality?.confidence ?? null,
    };
  }
  return {
    targetScopeId: target.targetScopeId,
    entityCount: target.entities.length,
    relationshipCount: target.relationships.length,
    uboCount: target.uboAnalysis?.ubo_list.length ?? 0,
    confidence: (target.quality ?? model?.rootQuality)?.confidence ?? null,
  };
}

export function getEffectiveQuality(model: CanonicalExtraction | null): RawQuality | null {
  const target = getActiveTarget(model);
  return target?.quality ?? model?.rootQuality ?? null;
}

/** Registry check of the active target, falling back to the dossier-level one. */
export function getActiveRegistryCheck(model: CanonicalExtraction | null): unknown | null {
  const target = getActiveTarget(model);
  return target?.registryCheck ?? model?.raw.registry_check ?? null;
}

/**
 * Legacy-shaped view of the active target for the existing corporate components
 * (OrgChart, UboAnalysisPanel, uncertainty guard). Contains only validated,
 * target-scoped facts — no root/nested double counting.
 */
export function getActiveCorporateView(model: CanonicalExtraction | null): ExtractResponse | null {
  const target = getActiveTarget(model);
  if (!target) return null;
  const q = target.quality ?? model?.rootQuality ?? null;
  return {
    entities: target.entities,
    relationships: target.relationships,
    ubo_analysis:
      target.uboAnalysis ?? {
        ubo_list: [],
        chains: [],
        notes: [],
        unresolved_ambiguities: [],
      },
    document_result_type: model?.documentResultType,
    graph: target.graph ?? undefined,
    partial: q?.partial,
    processing_errors: target.processingErrors,
    weak_evidence_flags: q?.weak_evidence_flags,
    unresolved_percentages: q?.unresolved_percentages,
    confidence: q?.confidence,
    degraded_mode: target.degraded || q?.degraded_mode,
    evidence_strength: q?.evidence_strength,
    evidence_coverage: q?.evidence_coverage,
    ambiguity_flags: q?.ambiguity_flags,
    registry_check: target.registryCheck ?? undefined,
  } as ExtractResponse;
}

/** Firmenakte lookup subject of the active target — explicit, never name-keyed. */
export function getFirmenakteSubject(model: CanonicalExtraction | null) {
  const target = getActiveTarget(model);
  if (!target) return null;
  const subject = target.registrySubject;
  const entity =
    target.targetEntityId != null
      ? target.entities.find((e) => e.id === target.targetEntityId) ?? null
      : null;
  const companyName = subject?.company_name ?? entity?.display_name ?? entity?.name ?? target.displayName;
  if (!companyName) return null;
  const registrationNumber =
    subject?.registration_number ?? entity?.registration_number ?? target.registrationNumber ?? null;
  return {
    key: target.targetScopeId,
    input: {
      company_name: companyName,
      extracted_registration_number: registrationNumber,
      lookup_registration_number: registrationNumber,
      legal_form: subject?.legal_form ?? null,
      address: subject?.address ?? entity?.address ?? null,
      seat: subject?.seat ?? null,
      status: subject?.status ?? null,
    },
  };
}
