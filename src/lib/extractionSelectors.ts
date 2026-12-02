// Read-only selectors on the canonical extraction model.
// UI components must derive everything they show from these selectors so that
// the active target is the single source of truth.

import type {
  CanonicalDocument,
  CanonicalExtraction,
  CanonicalGraphView,
  CanonicalTarget,
  RawQuality,
  RegistryCheck,
} from "./extractionAdapter";
import {
  REGISTRY_CONTRACT_CURRENT,
  parseRegistryCheckPayload,
  registryResponseMatchesScope,
} from "../../supabase/functions/_shared/registry_contract.ts";
import { createFirmenakteRequestFingerprint } from "./firmenakteRequestIdentity";
import { resolveRegistryContractVersion } from "../../supabase/functions/registry-check/request.ts";

const AUSTRIAN_REGISTRY_JURISDICTIONS = new Set([
  "at",
  "aut",
  "austria",
  "österreich",
  "osterreich",
  "oesterreich",
]);

function isExplicitlyNonAustrianJurisdiction(jurisdiction: string | null): boolean {
  const normalized = jurisdiction?.trim().toLowerCase() ?? "";
  return normalized !== "" && !AUSTRIAN_REGISTRY_JURISDICTIONS.has(normalized);
}

/** The public build-time value must mirror the Edge-side contract setting. */
export function getManualRegistryContractVersion() {
  return resolveRegistryContractVersion(
    import.meta.env.VITE_KYCLARITY_REGISTRY_CONTRACT_VERSION,
  );
}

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

/** The adapter's single backend-equivalent component decision for all panel gates. */
export function getVisibleResultComponents(model: CanonicalExtraction | null) {
  return model?.components ?? { corporate: false, identity: false, other: false };
}

export interface TargetOption {
  targetScopeId: string;
  /** Display only — never used as a key. */
  label: string;
  jurisdiction: string | null;
  registrationNumber: string | null;
  sourceDocumentIds: string[];
  resultStatus: CanonicalTarget["resultStatus"];
}

export function getTargetOptions(model: CanonicalExtraction | null): TargetOption[] {
  if (!model) return [];
  return model.targets.map((t) => ({
    targetScopeId: t.targetScopeId,
    label: t.displayName ?? t.registrySubject?.company_name ?? t.targetScopeId,
    jurisdiction: t.jurisdiction,
    registrationNumber: t.registrationNumber ?? t.registrySubject?.registration_number ?? null,
    sourceDocumentIds: t.sourceDocumentIds,
    resultStatus: t.resultStatus,
  }));
}

/** Documents explicitly bound by the backend to the active target, in target order. */
export function getActiveTargetDocuments(
  model: CanonicalExtraction | null,
): CanonicalDocument[] {
  const target = getActiveTarget(model);
  if (!model || !target) return [];
  const byId = new Map(model.documents.map((document) => [document.sourceDocumentId, document]));
  return target.sourceDocumentIds.flatMap((id) => {
    const document = byId.get(id);
    return document ? [document] : [];
  });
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
    activeSourceDocumentId:
      target.sourceDocumentIds.length === 1 ? target.sourceDocumentIds[0] : null,
  };
}

export interface DashboardMetrics {
  targetScopeId: string | null;
  entityCount: number;
  relationshipCount: number;
  uboCount: number;
  confidence: string | null;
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
    uboCount: target.uboAnalysis?.ubo_list?.length ?? 0,
    confidence: target.quality?.confidence ?? null,
  };
}

export function getEffectiveQuality(model: CanonicalExtraction | null): RawQuality | null {
  const target = getActiveTarget(model);
  if (target) {
    return target.quality ?? (target.contract === "legacy" ? model?.rootQuality ?? null : null);
  }
  return model?.targets.length ? null : model?.rootQuality ?? null;
}

/** Exact document scope shared by embedded and manually triggered checks. */
function getActiveRegistryDocumentId(
  model: CanonicalExtraction,
  target: CanonicalTarget,
): string | null {
  if (model.activeSourceDocumentId &&
    target.sourceDocumentIds.includes(model.activeSourceDocumentId)) {
    return model.activeSourceDocumentId;
  }
  return target.sourceDocumentIds.length === 1 ? target.sourceDocumentIds[0] : null;
}

/** Registry check of the active target; never bind one global check to an ambiguous dossier. */
export function getActiveRegistryCheck(model: CanonicalExtraction | null): RegistryCheck | null {
  if (!model?.components.corporate) return null;
  const target = getActiveTarget(model);
  if (!target) return null;
  const candidate = target.registryCheck ?? (model.targets.length === 1 ? model.registryCheck : null);
  if (!candidate) return null;
  const parsed = parseRegistryCheckPayload(candidate);
  if (!parsed || parsed.contract_version !== REGISTRY_CONTRACT_CURRENT) {
    // An embedded Legacy response cannot prove binding to the active scoped
    // target and is therefore never eligible for an active target view.
    return null;
  }
  const expected = {
    requested_target_entity_id: target.targetScopeId,
    requested_source_document_id: getActiveRegistryDocumentId(model, target),
  };
  return registryResponseMatchesScope(parsed.response, expected)
    ? parsed.response
    : null;
}

/**
 * Validated graph view of the active target for OrgChart, UBO and uncertainty
 * consumers. Current results must never be reinterpreted through the legacy
 * response contract.
 */
export function getActiveCorporateView(model: CanonicalExtraction | null): CanonicalGraphView | null {
  if (!model?.components.corporate) return null;
  const target = getActiveTarget(model);
  if (!target) return null;
  const q = target.quality ?? (target.contract === "legacy" ? model.rootQuality : null);
  const targetDocuments = getActiveTargetDocuments(model);
  const isLegacy = target.contract === "legacy";
  return {
    contract: target.contract,
    viewKey: target.targetScopeId,
    entities: target.entities,
    relationships: target.relationships,
    ubo_analysis: target.uboAnalysis ?? undefined,
    graph: target.graph ?? undefined,
    quality: q,
    partial: isLegacy ? model.partial : target.resultStatus === "partial",
    processing_errors: targetDocuments.flatMap((document) => document.processingErrors),
    degraded_mode: isLegacy ? model.degradedState || q?.degraded_mode === true : q?.degraded_mode === true,
    evidence_strength: q?.evidence_strength ?? (isLegacy ? model.evidenceStrength : null),
    evidence_coverage: q?.evidence_coverage,
    ambiguity_flags: q?.ambiguity_flags,
    registry_check: getActiveRegistryCheck(model) ?? undefined,
    historicalSourceDocumentIds: targetDocuments
      .filter((document) => document.isHistorical)
      .map((document) => document.sourceDocumentId),
  };
}

/** Firmenakte lookup subject of the active target — explicit, never name-keyed. */
export function getFirmenakteSubject(model: CanonicalExtraction | null) {
  if (!model?.components.corporate) return null;
  const target = getActiveTarget(model);
  if (!target) return null;
  const registryContractVersion = getManualRegistryContractVersion();
  if (!registryContractVersion) return null;

  // Current dossier checks use only the backend-built registry_subject. The
  // target entity is not a substitute and no first-company/name lookup exists.
  if (target.contract === "current") {
    // Firmenakte is an Austrian register source. An absent jurisdiction remains
    // correctable in the manual form, but an explicit foreign target is not.
    if (isExplicitlyNonAustrianJurisdiction(target.jurisdiction)) return null;
    // Current extraction requires target/document binding, which a Legacy
    // registry response cannot prove.
    if (registryContractVersion !== REGISTRY_CONTRACT_CURRENT) return null;
    const subject = target.registrySubject;
    if (!subject) return null;
    // ExtractedCompanyData.model_dump(mode="json") always materializes this
    // list. Its absence means the Current registry_subject did not cross the
    // exact backend boundary and must not be repaired with a frontend default.
    if (!Array.isArray(subject.managing_directors)) return null;
    const companyName = subject.company_name ?? null;
    const registrationNumber = subject.registration_number ?? null;
    if (!companyName && !registrationNumber) return null;
    const selectedDocument = getActiveRegistryDocumentId(model, target);
    const input = {
      registry_contract_version: registryContractVersion,
      company_name: companyName,
      extracted_registration_number: registrationNumber,
      lookup_registration_number: registrationNumber,
      legal_form: subject.legal_form ?? null,
      address: subject.address ?? null,
      seat: subject.seat ?? null,
      status: subject.status ?? null,
      managing_directors: subject.managing_directors,
      requested_target_entity_id: target.targetScopeId,
      requested_source_document_id: selectedDocument,
    };
    return {
      key: createFirmenakteRequestFingerprint({
        extractionContract: "current",
        targetScopeId: target.targetScopeId,
        sourceDocumentId: selectedDocument,
        input,
      }),
      input,
    };
  }

  // Explicit Legacy extraction branch: only its resolved target entity may be
  // used. The synthetic UI target key is deliberately not sent as backend scope.
  const entity =
    target.targetEntityId != null
      ? target.entities.find((e) => e.id === target.targetEntityId) ?? null
      : null;
  if (!entity) return null;
  // Legacy CanonicalTarget intentionally has no derived jurisdiction; retain
  // the same gate using the validated entity that actually owns the subject.
  if (isExplicitlyNonAustrianJurisdiction(entity.jurisdiction)) return null;
  const companyName = entity.display_name ?? entity.name ?? null;
  const registrationNumber = entity.registration_number ?? null;
  if (!companyName && !registrationNumber) return null;
  const input = {
    // The pinned backend defaults to Current-v2 even when the extraction
    // itself is Legacy. A deliberately configured Legacy backend remains an
    // exact, unscoped compatibility path.
    registry_contract_version: registryContractVersion,
    company_name: companyName,
    extracted_registration_number: registrationNumber,
    lookup_registration_number: registrationNumber,
    legal_form: null,
    address: entity.address ?? null,
    seat: null,
    status: null,
    requested_target_entity_id: null,
    requested_source_document_id: null,
  };
  return {
    key: createFirmenakteRequestFingerprint({
      extractionContract: "legacy",
      targetScopeId: target.targetScopeId,
      sourceDocumentId: null,
      input,
    }),
    input,
  };
}

/** Return to the target overview without touching any backend data. */
export function clearTargetSelection(model: CanonicalExtraction): CanonicalExtraction {
  if (model.targets.length < 2) return model;
  return { ...model, activeTargetScopeId: null, activeSourceDocumentId: null };
}
