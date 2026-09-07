import { describe, expect, it } from "vitest";

import corporateFixture from "../../tests/fixtures/current_contract/corporate.json";
import identityFixture from "../../tests/fixtures/current_contract/identity.json";
import mixedFixture from "../../tests/fixtures/current_contract/mixed.json";
import otherFixture from "../../tests/fixtures/current_contract/other.json";
import minimalCurrentCorporateDossierFixture from "../../tests/fixtures/public_contract/minimal_current_corporate_dossier.json";
import minimalCurrentIdentityFixture from "../../tests/fixtures/public_contract/minimal_current_identity.json";
import minimalCurrentOtherFixture from "../../tests/fixtures/public_contract/minimal_current_other.json";
import untypedEmptyProjectionFixture from "../../tests/fixtures/public_contract/untyped_empty_projection_metadata.json";
import untypedMetadataFixture from "../../tests/fixtures/public_contract/untyped_metadata.json";
import {
  adaptExtraction,
  CurrentExtractionSchema,
  RawUboAnalysisSchema,
  validatedExtractionExport,
  type CanonicalExtraction,
} from "./extractionAdapter";
import {
  AIDocumentReviewSchema,
  CorporateResultSchema,
  isSubstantiveCurrentComponent,
} from "./extractionContract";

/*
 * Every positive Current/public payload in this file comes directly from the
 * JSON fixtures above. scripts/validate_current_contract_fixtures.py proves
 * those files with ExtractionResultContract.model_validate_json at backend commit
 * 504be1d291fc1eaaa9e48288fcc00f7c837a1771.
 *
 * Inline positive payloads below are deliberately Legacy-only. Invalid Current
 * cases are mutations of one of the backend-validated fixtures.
 */

const CANARY = "SYNTHETIC_UNKNOWN_CANARY_0001";

type JsonRecord = Record<string, unknown>;
type CorporateFixture = typeof corporateFixture;

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function asRecord(value: unknown): JsonRecord {
  if (value == null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("expected object fixture");
  }
  return value as JsonRecord;
}

function correctnessV2CorporateFixture(): JsonRecord {
  const payload = clone(corporateFixture) as unknown as JsonRecord;
  const corporate = asRecord(payload.corporate_result);
  const rootTarget = asRecord((payload.targets as unknown[])[0]);
  const corporateTarget = asRecord((corporate.targets as unknown[])[0]);
  const uboCopies = [
    asRecord(payload.ubo_analysis),
    asRecord(corporate.ubo_analysis),
    asRecord(rootTarget.ubo_analysis),
    asRecord(corporateTarget.ubo_analysis),
  ];
  for (const ubo of uboCopies) {
    Object.assign(ubo, {
      fallback_candidates: [],
      direct_ownership_layer_complete: true,
      ultimate_ownership_chain_complete: true,
      resolved_direct_ownership_percent: 100,
      resolved_ultimate_ownership_percent: 100,
      unresolved_upstream_entities: [],
      ubo_resolution_status: "determined",
    });
  }
  rootTarget.result_status = "complete";
  corporateTarget.result_status = "complete";

  const documentMetadata = {
    document_kind: "commercial_register_excerpt",
    issued_at: null,
    as_of_date: "2026-09-01",
    registration_date: null,
    is_historical: false,
    freshness_status: "current",
    freshness_age_days: 5,
    source_label: "Synthetic commercial register excerpt",
  };
  Object.assign(asRecord((payload.documents as unknown[])[0]), documentMetadata);
  Object.assign(asRecord((corporate.documents as unknown[])[0]), documentMetadata);

  const dossierSummary = {
    result_scope_count: 1,
    result_status: "complete",
    result_counts: { complete: 1, partial: 0, review: 0, failed: 0 },
    confidence_counts: { high: 1, medium: 0, low: 0, unknown: 0 },
  };
  Object.assign(asRecord(payload.dossier), dossierSummary);
  Object.assign(asRecord(corporate.dossier), dossierSummary);
  return payload;
}

function replaceSyntheticFixtureValues<T>(value: T, replacements: [string, string][]): T {
  let serialized = JSON.stringify(value);
  for (const [source, replacement] of replacements) {
    serialized = serialized.split(source).join(replacement);
  }
  return JSON.parse(serialized) as T;
}

function correctnessV2MultiTargetFixture(): JsonRecord {
  const payload = correctnessV2CorporateFixture();
  const corporate = asRecord(payload.corporate_result);
  const firstTarget = asRecord((corporate.targets as unknown[])[0]);
  const firstDocument = asRecord((corporate.documents as unknown[])[0]);
  firstTarget.registry_check = clone(corporate.registry_check);
  const secondTarget = replaceSyntheticFixtureValues(clone(firstTarget), [
    ["document-synthetic-corporate-1", "document-synthetic-corporate-2"],
    ["corporate-company-synthetic-target-1", "corporate-company-synthetic-target-2"],
    ["corporate-person-synthetic-owner-1", "corporate-person-synthetic-owner-2"],
    ["corporate-relationship-synthetic-owns-1", "corporate-relationship-synthetic-owns-2"],
    [
      "corporate-relationship-synthetic-shareholder-role-1",
      "corporate-relationship-synthetic-shareholder-role-2",
    ],
    ["Synthetic Target Company", "Synthetic Open Chain Company"],
    ["synthetic target company", "synthetic open chain company"],
    ["Synthetic Target Co", "Synthetic Open Chain Co"],
    ["Synthetic Corporate Owner", "Synthetic Partial Owner"],
    ["synthetic corporate owner", "synthetic partial owner"],
    ["SYNTHETIC-REG-0001", "SYNTHETIC-REG-0002"],
    ["synthetic-corporate-register.txt", "synthetic-open-chain-register.txt"],
  ]);
  const secondDocument = replaceSyntheticFixtureValues(clone(firstDocument), [
    ["document-synthetic-corporate-1", "document-synthetic-corporate-2"],
    ["corporate-company-synthetic-target-1", "corporate-company-synthetic-target-2"],
    ["synthetic-corporate-register.txt", "synthetic-open-chain-register.txt"],
    ["Synthetic commercial register excerpt", "Synthetic partial register excerpt"],
  ]);

  const secondUbo = asRecord(secondTarget.ubo_analysis);
  for (const listName of ["ubo_list", "ownership_ubos"] as const) {
    asRecord((secondUbo[listName] as unknown[])[0]).total_effective_ownership_percent = 60;
  }
  asRecord((secondUbo.chains as unknown[])[0]).effective_ownership_percent = 60;
  Object.assign(secondUbo, {
    direct_ownership_layer_complete: false,
    ultimate_ownership_chain_complete: false,
    resolved_direct_ownership_percent: 60,
    resolved_ultimate_ownership_percent: 60,
    unresolved_upstream_entities: ["Unresolved 40% ownership branch"],
    ubo_resolution_status: "partial",
  });
  const ownership = (secondTarget.relationships as unknown[])
    .map(asRecord)
    .find((relationship) => relationship.type === "owns");
  if (ownership == null) throw new Error("expected synthetic ownership relationship");
  const partialOwnershipEvidence =
    "Synthetic Partial Owner holds 60 percent; the remaining branch is unresolved.";
  Object.assign(ownership, {
    ownership_percent: 60,
    amount: 6000,
    paid_amount: 6000,
    evidence_text: partialOwnershipEvidence,
  });
  asRecord((ownership.evidence_references as unknown[])[0]).evidence_text =
    partialOwnershipEvidence;
  Object.assign(asRecord(secondTarget.quality), {
    confidence: "medium",
    evidence_coverage: "partial",
  });
  secondTarget.result_status = "partial";
  Object.assign(secondDocument, {
    as_of_date: "2025-03-15",
    freshness_status: "stale",
    freshness_age_days: 540,
    source_label: "Synthetic partial register excerpt",
  });

  corporate.entities = [
    ...clone(firstTarget.entities as unknown[]),
    ...clone(secondTarget.entities as unknown[]),
  ];
  corporate.relationships = [
    ...clone(firstTarget.relationships as unknown[]),
    ...clone(secondTarget.relationships as unknown[]),
  ];
  corporate.targets = [firstTarget, secondTarget];
  corporate.documents = [firstDocument, secondDocument];
  corporate.graph = {
    ...asRecord(corporate.graph),
    target_entity_id: null,
    target_resolution_status: "multiple_targets",
    target_candidates: [
      clone((asRecord(firstTarget.graph).target_candidates as unknown[])[0]),
      clone((asRecord(secondTarget.graph).target_candidates as unknown[])[0]),
    ],
    global_graph_status: "multi_target_dossier",
    connected_subgraph_only: false,
  };
  corporate.ubo_analysis = {
    fallback_candidates: [],
    direct_ownership_layer_complete: false,
    ultimate_ownership_chain_complete: false,
    resolved_direct_ownership_percent: 0,
    resolved_ultimate_ownership_percent: 0,
    unresolved_upstream_entities: [],
    ubo_resolution_status: "unresolved",
  };
  Object.assign(asRecord(corporate.quality), {
    confidence: "medium",
    evidence_coverage: "partial",
  });
  Object.assign(asRecord(corporate.dossier), {
    source_document_ids: [
      "document-synthetic-corporate-1",
      "document-synthetic-corporate-2",
    ],
    target_entity_ids: [
      "corporate-company-synthetic-target-1",
      "corporate-company-synthetic-target-2",
    ],
    target_scope_ids: [
      "corporate-company-synthetic-target-1",
      "corporate-company-synthetic-target-2",
    ],
    target_count: 2,
    entity_count: (corporate.entities as unknown[]).length,
    relationship_count: (corporate.relationships as unknown[]).length,
    result_scope_count: 2,
    result_status: "mixed",
    result_counts: { complete: 1, partial: 1, review: 0, failed: 0 },
    confidence_counts: { high: 1, medium: 1, low: 0, unknown: 0 },
  });
  corporate.registry_check = null;
  payload.registry_check = null;

  for (const field of [
    "entities",
    "relationships",
    "graph",
    "ubo_analysis",
    "quality",
    "documents",
    "targets",
    "dossier",
  ] as const) {
    payload[field] = clone(corporate[field]);
  }
  return payload;
}

function ok(input: unknown): CanonicalExtraction {
  const result = adaptExtraction(input);
  if (!("model" in result)) throw new Error(`expected accepted result: ${result.reason}`);
  return result.model;
}

function reject(input: unknown): string {
  const result = adaptExtraction(input);
  if (!("reason" in result)) throw new Error("expected incompatible_result");
  expect(result.ok).toBe(false);
  expect(result.code).toBe("incompatible_result");
  return result.reason;
}

const legacyCorporate = {
  entities: [
    {
      id: "legacy-company-1",
      type: "company",
      name: "Synthetic Legacy Company",
      canonical_name: "synthetic legacy company",
      jurisdiction: "XY",
      registration_number: null,
      address: null,
      source_file: null,
      page: null,
      evidence_text: null,
      confidence: "high",
    },
  ],
  relationships: [],
  ubo_analysis: {
    target_entity: "Synthetic Legacy Company",
    target_entity_id: "legacy-company-1",
    ubo_list: [],
    chains: [],
    notes: [],
    unresolved_ambiguities: [],
  },
  quality: {
    confidence: "high",
    degraded_mode: false,
  },
};

const legacyIdentity = {
  identity_result: {
    holders: [
      {
        name: "Synthetic Legacy Holder",
        date_of_birth: "1970-02-03",
        nationality: "XY",
        gender: "synthetic",
      },
    ],
    documents: [
      {
        document_type: "Synthetic Legacy Identity Card",
        document_number: "SYNTHETIC-LEGACY-ID-1",
        issuing_country: "XY",
        issue_date: "2019-01-01",
        expiry_date: "2029-01-01",
      },
    ],
  },
};

const legacyOther = {
  other_result: {
    summary: "Synthetic legacy note",
    document_kind: "synthetic_note",
    categories: ["synthetic"],
    notes: ["Legacy-only inline fixture."],
  },
};

describe("explicit Current/Legacy contract union", () => {
  it.each([
    ["corporate", corporateFixture],
    ["identity", identityFixture],
    ["other", otherFixture],
    ["mixed", mixedFixture],
  ] as const)("recognizes the backend-validated %s fixture as Current", (variant, fixture) => {
    const model = ok(clone(fixture));
    expect(model.contract).toBe("current");
    expect(model.legacy).toBe(false);
    expect(model.documentResultType).toBe(variant);
    expect(asRecord(model.raw).document_result_type).toBe(variant);
  });

  it("recognizes a Legacy corporate payload only through the Legacy branch", () => {
    const model = ok(clone(legacyCorporate));
    expect(model.contract).toBe("legacy");
    expect(model.legacy).toBe(true);
    expect(model.documentResultType).toBe("corporate");
    expect(model.targets).toHaveLength(1);
    expect(model.targets[0].targetScopeId).toBe("legacy:single-target");
  });

  it("keeps a backend-valid untyped metadata-only result on an explicit Current branch", () => {
    const model = ok(clone(untypedMetadataFixture));
    expect(model.contract).toBe("current");
    expect(model.legacy).toBe(false);
    expect(model.documentResultType).toBeNull();
    expect(model.components).toEqual({ corporate: false, identity: false, other: false });
    expect(model.partial).toBe(true);
    expect(model.degradedState).toBe(true);
    expect(model.processingErrors).toHaveLength(1);
    expect(validatedExtractionExport(model)).toEqual(untypedMetadataFixture);
  });

  it("does not strip explicit Current metadata from an empty historical projection", () => {
    const model = ok(clone(untypedEmptyProjectionFixture));
    expect(model.contract).toBe("current");
    expect(model.documentResultType).toBeNull();
    expect(model.processingErrors[0]).toMatchObject({
      code: "processing_error",
      message: "Document processing failed.",
      stage: "pipeline",
    });
    expect(validatedExtractionExport(model)).toEqual(untypedEmptyProjectionFixture);
  });

  it.each([
    { entities: [] },
    { entities: [], relationships: [], graph: {} },
  ])("keeps an empty public historical result on the explicit Legacy corporate branch", (payload) => {
    const model = ok(clone(payload));
    expect(model.contract).toBe("legacy");
    expect(model.documentResultType).toBe("corporate");
    expect(model.targets[0]).toMatchObject({
      entities: [],
      relationships: [],
      uboAnalysis: null,
    });
    expect(validatedExtractionExport(model)).toEqual(payload);
  });

  it("recognizes and maps Legacy identity aliases only through the Legacy branch", () => {
    const model = ok(clone(legacyIdentity));
    expect(model.contract).toBe("legacy");
    expect(model.documentResultType).toBe("identity");
    expect(model.identity?.holders[0]).toMatchObject({
      birthDate: "1970-02-03",
      jurisdiction: "XY",
      gender: "synthetic",
    });
    expect(model.identity?.documents[0]).toMatchObject({
      name: "Synthetic Legacy Identity Card",
      jurisdiction: "XY",
      validFrom: "2019-01-01",
      validUntil: "2029-01-01",
    });
  });

  it("recognizes a Legacy Other payload without treating it as a graph", () => {
    const model = ok(clone(legacyOther));
    expect(model.contract).toBe("legacy");
    expect(model.documentResultType).toBe("other");
    expect(model.other?.contract).toBe("legacy");
    if (model.other?.contract !== "legacy") throw new Error("expected legacy Other");
    expect(model.other.documentKind).toBe("synthetic_note");
  });

  it("does not fall back to Legacy when a Current marker is malformed", () => {
    const payload = clone(corporateFixture);
    asRecord(payload).corporate_result = {};
    expect(reject(payload)).toMatch(/^schema_violation/);
  });

  it("does not accept a Legacy identity shape merely because it carries a Current variant marker", () => {
    const payload = clone(legacyIdentity);
    asRecord(payload).document_result_type = "identity";
    expect(reject(payload)).toMatch(/^schema_violation/);
  });

  it.each([
    ["corporate", corporateFixture],
    ["identity", identityFixture],
    ["other", otherFixture],
    ["mixed", mixedFixture],
  ] as const)("does not reinterpret a Current %s fixture as Legacy when its discriminator is removed", (_variant, fixture) => {
    const payload = clone(fixture) as unknown as JsonRecord;
    delete payload.document_result_type;
    expect(reject(payload)).toMatch(/^schema_violation/);
  });

  it.each([
    ["identity", minimalCurrentIdentityFixture],
    ["other", minimalCurrentOtherFixture],
  ] as const)(
    "does not reinterpret a minimal Current %s shape as Legacy when its discriminator is removed",
    (_variant, fixture) => {
      const payload = clone(fixture) as unknown as JsonRecord;
      delete payload.document_result_type;
      expect(reject(payload)).toMatch(/^schema_violation/);
    },
  );

  it("never retains an unchecked Legacy processing error in exported raw data", () => {
    const payload = clone(legacyCorporate) as typeof legacyCorporate & {
      processing_errors: Array<Record<string, string>>;
    };
    payload.processing_errors = [{
      code: "processing_error",
      message: "Document processing failed.",
      raw_exception: CANARY,
    }];
    const model = ok(payload);
    expect(model.raw).toMatchObject({
      processing_errors: [{ code: "processing_error", message: "Document processing failed." }],
    });
    expect(JSON.stringify(validatedExtractionExport(model))).not.toContain(CANARY);
  });
});

describe("Current variant preservation", () => {
  it("does not treat a default-only Corporate dossier as a substantive result", () => {
    expect(reject(clone(minimalCurrentCorporateDossierFixture))).toMatch(/^schema_violation/);
  });

  it.each([
    ["corporate", corporateFixture.corporate_result, true],
    ["identity", identityFixture.identity_result, true],
    ["other", otherFixture.other_result, true],
    ["corporate", minimalCurrentCorporateDossierFixture.corporate_result, false],
    ["identity", minimalCurrentCorporateDossierFixture.identity_result, false],
    ["other", minimalCurrentCorporateDossierFixture.other_result, false],
  ] as const)(
    "matches pinned Pydantic substance for the %s component",
    (component, value, expected) => {
      expect(isSubstantiveCurrentComponent(component, value)).toBe(expected);
    },
  );

  it.each([
    ["corporate", corporateFixture, { corporate: true, identity: false, other: false }],
    ["identity", identityFixture, { corporate: false, identity: true, other: false }],
    ["other", otherFixture, { corporate: false, identity: false, other: true }],
    ["mixed", mixedFixture, { corporate: false, identity: true, other: true }],
  ] as const)(
    "maps the backend-validated %s variant to the exact component matrix",
    (_variant, fixture, expected) => {
      expect(ok(clone(fixture)).components).toEqual(expected);
    },
  );

  it("preserves the complete corporate raw envelope and scoped projections", () => {
    const model = ok(clone(corporateFixture));
    const raw = model.raw as unknown as CorporateFixture;
    const corporate = raw.corporate_result;
    const target = corporate.targets[0];
    const document = corporate.documents[0];

    expect(model.components).toEqual({ corporate: true, identity: false, other: false });
    expect(raw.entities).toEqual(corporate.entities);
    expect(raw.relationships).toEqual(corporate.relationships);
    expect(raw.graph).toEqual(corporate.graph);
    expect(raw.ubo_analysis).toEqual(corporate.ubo_analysis);
    // The backend fills nested quality defaults when enforcing the mirror;
    // the validated raw payload itself remains byte-shape faithful.
    expect(raw.quality).not.toEqual(corporate.quality);
    expect(raw.quality.degraded_reasons).toEqual([]);
    expect("degraded_reasons" in corporate.quality).toBe(false);
    expect(raw.targets).toEqual(corporate.targets);
    expect(raw.documents).toEqual(corporate.documents);
    expect(raw.dossier).toEqual(corporate.dossier);
    // Pydantic compares aware datetimes by instant, not by their source offset.
    expect(raw.registry_check).not.toEqual(corporate.registry_check);
    expect(raw.registry_check.source_snapshot.retrieved_at).toBe("2026-01-02T04:04:05+01:00");
    expect(corporate.registry_check.source_snapshot.retrieved_at).toBe("2026-01-02T03:04:05Z");

    expect(model.targets).toHaveLength(1);
    expect(model.documents).toHaveLength(1);
    expect(model.dossier).toMatchObject({
      scope: "all_documents",
      targetCount: 1,
      entityCount: 2,
      relationshipCount: 2,
    });
    expect(model.activeTargetScopeId).toBe(target.target_scope_id);
    expect(model.activeSourceDocumentId).toBe(document.source_document_id);

    expect(corporate.quality.scope).toBe("dossier");
    expect(target.quality.scope).toBe("target");
    expect(document.quality.scope).toBe("document");
    expect(corporate.quality.confidence_dimensions).toMatchObject({
      overall_confidence: "high",
      structural_relationship_factual_confidence: "high",
      target_resolution_confidence: "high",
      person_endpoint_resolution_confidence: "high",
    });
    expect(asRecord(model.targetQuality[target.target_scope_id]).scope).toBe("target");
    expect(asRecord(model.documentQuality[document.source_document_id]).scope).toBe("document");

    const scopedFacts = [
      ...corporate.entities,
      ...corporate.relationships,
      ...target.entities,
      ...target.relationships,
    ];
    for (const fact of scopedFacts) {
      expect(fact.scope).toBe("document");
      expect(fact.source_document_id).toBe(document.source_document_id);
      expect(fact.source_file).toBe("synthetic-corporate-register.txt");
      expect(fact.page).toBe(1);
      expect(fact.evidence_text.length).toBeGreaterThan(0);
      expect(fact.extraction_method).toBe("synthetic_offline_fixture");
      expect(fact.evidence_references).toHaveLength(1);
      expect(fact.evidence_references[0]).toMatchObject({
        source_document_id: fact.source_document_id,
        source_file: fact.source_file,
        page: fact.page,
        evidence_text: fact.evidence_text,
        extraction_method: fact.extraction_method,
      });
    }
    const statusEvent = corporate.entities[1].status_details.events[0];
    expect(statusEvent).toMatchObject({
      status_type: "company_lifecycle",
      status: "active",
      source_document_id: document.source_document_id,
      source_file: "synthetic-corporate-register.txt",
      page: 1,
      extraction_method: "synthetic_offline_fixture",
    });
    expect(statusEvent.evidence_references[0]).toMatchObject({
      source_document_id: statusEvent.source_document_id,
      source_file: statusEvent.source_file,
      page: statusEvent.page,
      evidence_text: statusEvent.evidence_text,
      extraction_method: statusEvent.extraction_method,
    });

    expect(target.aliases).toEqual([
      {
        name: "Synthetic Target Co",
        source_document_id: document.source_document_id,
      },
    ]);
    expect(target.registry_subject).toMatchObject({
      company_name: "Synthetic Target Company",
      registration_number: "SYNTHETIC-REG-0001",
      status: "active",
    });
    expect(raw.dossier).toMatchObject({
      source_document_ids: [document.source_document_id],
      target_entity_ids: [target.target_entity_id],
      target_scope_ids: [target.target_scope_id],
      unresolved_source_document_ids: [],
    });
    expect(raw.routing).toEqual({
      pipelines_executed: ["corporate"],
      pages_by_class: { corporate: 1, identity: 0, other: 0 },
    });
    expect(raw.partial).toBe(false);
    expect(model.partial).toBe(false);
    expect(model.evidenceStrength).toBe("strong");
  });

  it("accepts and preserves the complete correctness-v2 corporate extension", () => {
    const payload = correctnessV2CorporateFixture();
    const model = ok(payload);
    const raw = model.raw as unknown as JsonRecord;
    const corporate = asRecord(raw.corporate_result);
    const target = asRecord((corporate.targets as unknown[])[0]);
    const ubo = asRecord(target.ubo_analysis);
    const document = asRecord((corporate.documents as unknown[])[0]);
    const dossier = asRecord(corporate.dossier);

    expect(ubo).toMatchObject({
      fallback_candidates: [],
      direct_ownership_layer_complete: true,
      ultimate_ownership_chain_complete: true,
      resolved_direct_ownership_percent: 100,
      resolved_ultimate_ownership_percent: 100,
      unresolved_upstream_entities: [],
      ubo_resolution_status: "determined",
    });
    expect(target.result_status).toBe("complete");
    expect(document).toMatchObject({
      document_kind: "commercial_register_excerpt",
      issued_at: null,
      as_of_date: "2026-09-01",
      registration_date: null,
      is_historical: false,
      freshness_status: "current",
      freshness_age_days: 5,
      source_label: "Synthetic commercial register excerpt",
    });
    expect(dossier).toMatchObject({
      result_scope_count: 1,
      result_status: "complete",
      result_counts: { complete: 1, partial: 0, review: 0, failed: 0 },
      confidence_counts: { high: 1, medium: 0, low: 0, unknown: 0 },
    });
    expect(validatedExtractionExport(model)).toEqual(payload);
  });

  it("accepts a target-local multi-target result with a partial open UBO branch", () => {
    const payload = correctnessV2MultiTargetFixture();
    const parsed = CurrentExtractionSchema.safeParse(payload);
    expect(parsed.success, parsed.success ? undefined : JSON.stringify(parsed.error.issues)).toBe(true);
    const model = ok(payload);
    const raw = asRecord(model.raw);
    const corporate = asRecord(raw.corporate_result);
    const globalUbo = asRecord(corporate.ubo_analysis);

    expect(model.targets).toHaveLength(2);
    expect(model.targets[0]).toMatchObject({
      targetEntityId: "corporate-company-synthetic-target-1",
      resultStatus: "complete",
    });
    expect(model.targets[1]).toMatchObject({
      targetEntityId: "corporate-company-synthetic-target-2",
      resultStatus: "partial",
    });
    expect(model.targets[0].registryCheck).not.toBeNull();
    expect(model.targets[1].registryCheck).not.toBeNull();
    expect(model.registryCheck).toBeNull();
    expect(corporate.registry_check).toBeNull();
    expect(model.targets[1].uboAnalysis).toMatchObject({
      ubo_resolution_status: "partial",
      direct_ownership_layer_complete: false,
      ultimate_ownership_chain_complete: false,
      resolved_direct_ownership_percent: 60,
      resolved_ultimate_ownership_percent: 60,
      unresolved_upstream_entities: ["Unresolved 40% ownership branch"],
    });
    expect(globalUbo).toMatchObject({
      ubo_resolution_status: "unresolved",
    });
    expect(globalUbo.ubo_list).toBeUndefined();
    expect(model.dossier).toMatchObject({
      resultScopeCount: 2,
      resultStatus: "mixed",
      resultCounts: { complete: 1, partial: 1, review: 0, failed: 0 },
      confidenceCounts: { high: 1, medium: 1, low: 0, unknown: 0 },
    });
    expect(validatedExtractionExport(model)).toEqual(payload);
  });

  it("preserves omission of additive correctness-v2 fields in older payloads", () => {
    const payload = clone(corporateFixture);
    const model = ok(payload);
    const raw = asRecord(model.raw);
    const corporate = asRecord(raw.corporate_result);
    const target = asRecord((corporate.targets as unknown[])[0]);
    const ubo = asRecord(target.ubo_analysis);
    const dossier = asRecord(corporate.dossier);

    expect(Object.prototype.hasOwnProperty.call(ubo, "ubo_resolution_status")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(ubo, "ultimate_ownership_chain_complete")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(dossier, "result_status")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(dossier, "result_counts")).toBe(false);
    expect(validatedExtractionExport(model)).toEqual(payload);
  });

  it("accepts fallback candidates only as non-finalized candidates", () => {
    const candidate = {
      person_name: "Synthetic Candidate",
      canonical_name: "synthetic candidate",
      total_effective_ownership_percent: null,
      control_basis: ["senior_managing_official_fallback_candidate"],
      chains: [],
      is_fallback_ubo: false,
      confidence: "medium",
      ubo_entity_id: null,
      confidence_dimensions: null,
    };
    expect(RawUboAnalysisSchema.safeParse({
      fallback_candidates: [candidate],
      ubo_resolution_status: "fallback_candidate",
    }).success).toBe(true);
    expect(RawUboAnalysisSchema.safeParse({
      fallback_candidates: [{ ...candidate, is_fallback_ubo: true }],
      ubo_resolution_status: "fallback_candidate",
    }).success).toBe(false);
    expect(RawUboAnalysisSchema.safeParse({
      fallback_candidates: [candidate],
      ubo_list: [candidate],
      ubo_resolution_status: "fallback_candidate",
    }).success).toBe(false);
  });

  it("does not make an empty Current component substantive from the new UBO default", () => {
    expect(isSubstantiveCurrentComponent("other", {
      ubo_analysis: { ubo_resolution_status: "unresolved" },
    })).toBe(false);
    expect(isSubstantiveCurrentComponent("corporate", {
      dossier: { scope: "all_documents", result_status: "empty" },
    })).toBe(false);
  });

  it("keeps registry_check typed, scoped and provenance-rich", () => {
    const model = ok(clone(corporateFixture));
    const raw = model.raw as unknown as CorporateFixture;
    const registry = raw.corporate_result.registry_check;

    expect(model.registryCheck).toEqual(registry);
    expect(model.targets[0].registryCheck).toEqual(registry);
    expect(registry).toMatchObject({
      overall_status: "verified",
      confidence_score: 1,
      registry_check_available: true,
      target_entity_id: "corporate-company-synthetic-target-1",
      requested_target_entity_id: "corporate-company-synthetic-target-1",
      source_document_id: "document-synthetic-corporate-1",
      requested_source_document_id: "document-synthetic-corporate-1",
      scope_binding_status: "server_bound",
      automatic_verification_attempted: false,
      provider_request_count: 0,
    });
    expect(registry.source_snapshot.source).toMatchObject({
      category: "mock_test",
      authority: "official",
      environment: "mock",
    });
    expect(registry.source_snapshot.observations[0]).toMatchObject({
      normalized_field: "company.registration_number",
      extraction_method: "synthetic_fixture",
    });
    expect(registry.contradictions[0]).toMatchObject({
      comparison_type: "agreement",
      resolution_status: "no_action_required",
    });
    expect(registry.extracted_facts).toEqual(registry.registry_observations);
    expect(registry.resolved_verified_facts).toEqual(registry.registry_observations);
  });

  it("adapts target-local registry and AI document reviews", () => {
    const payload = correctnessV2CorporateFixture() as unknown as CorporateFixture;
    const corporate = asRecord(payload.corporate_result);
    const rootTarget = asRecord((payload.targets as unknown[])[0]);
    const corporateTarget = asRecord((corporate.targets as unknown[])[0]);
    const rootDocument = asRecord((payload.documents as unknown[])[0]);
    const corporateDocument = asRecord((corporate.documents as unknown[])[0]);
    const registry = clone(corporate.registry_check);
    const review = {
      method: "openai_document_review_v1",
      execution_status: "completed",
      outcome: "attention_required",
      sources: [{
        source_document_id: "document-synthetic-corporate-1",
        reviewed_pages: [1],
      }],
      findings: [{
        fact_category: "registration_number",
        review_result: "potential_missing_fact",
        source_document_id: "document-synthetic-corporate-1",
        page_number: 1,
        extracted_fact_path: "entities",
        summary: "A synthetic identifier may be missing.",
      }],
      reason: null,
    };
    for (const target of [rootTarget, corporateTarget]) {
      target.registry_check = clone(registry);
      target.ai_document_review = clone(review);
    }
    for (const document of [rootDocument, corporateDocument]) {
      document.ai_document_review = clone(review);
    }

    const adapted = adaptExtraction(payload);

    expect(adapted.ok).toBe(true);
    if (!adapted.ok) return;
    expect(adapted.model.targets[0].registryCheck).toEqual(registry);
    expect(adapted.model.targets[0].aiDocumentReview).toEqual(review);
    expect(adapted.model.documents[0].aiDocumentReview).toEqual(review);
  });

  it("rejects AI reviews outside the target source scope", () => {
    const payload = correctnessV2CorporateFixture() as unknown as CorporateFixture;
    const corporate = asRecord(payload.corporate_result);
    for (const target of [
      asRecord((payload.targets as unknown[])[0]),
      asRecord((corporate.targets as unknown[])[0]),
    ]) {
      target.ai_document_review = {
        method: "openai_document_review_v1",
        execution_status: "completed",
        outcome: "no_supported_discrepancy",
        sources: [{ source_document_id: "document-outside-target", reviewed_pages: [1] }],
        findings: [],
        reason: null,
      };
    }

    expect(adaptExtraction(payload)).toMatchObject({
      ok: false,
      code: "incompatible_result",
    });
  });

  it("matches the backend AI document-review state matrix", () => {
    const reviewedSource = {
      source_document_id: "document-synthetic-corporate-1",
      reviewed_pages: [1],
    };
    const completed = {
      method: "openai_document_review_v1",
      execution_status: "completed",
      outcome: "no_supported_discrepancy",
      sources: [reviewedSource],
      findings: [],
      reason: null,
    };
    const accepted = [
      completed,
      { ...completed, outcome: "inconclusive" },
      {
        ...completed,
        execution_status: "partial",
        outcome: "inconclusive",
        reason: "partial_document_reviews",
      },
      {
        ...completed,
        execution_status: "not_executed",
        outcome: "inconclusive",
        sources: [{ ...reviewedSource, reviewed_pages: [] }],
        reason: "disabled",
      },
    ];
    for (const state of accepted) {
      expect(AIDocumentReviewSchema.safeParse(state).success).toBe(true);
    }

    const finding = {
      fact_category: "role",
      review_result: "potential_missing_fact",
      source_document_id: reviewedSource.source_document_id,
      page_number: 1,
      extracted_fact_path: null,
      summary: "A synthetic role may be missing.",
    };
    const rejected = [
      { ...completed, sources: [{ ...reviewedSource, source_document_id: "" }] },
      {
        ...completed,
        outcome: "attention_required",
        findings: [{ ...finding, source_document_id: "" }],
      },
      { ...completed, sources: [{ ...reviewedSource, reviewed_pages: [] }] },
      {
        ...completed,
        execution_status: "partial",
        outcome: "inconclusive",
        sources: [{ ...reviewedSource, reviewed_pages: [] }],
        reason: "partial_document_reviews",
      },
      {
        ...completed,
        execution_status: "partial",
        reason: "partial_document_reviews",
      },
      {
        ...completed,
        execution_status: "not_executed",
        outcome: "attention_required",
        findings: [finding],
        reason: "disabled",
      },
      {
        ...completed,
        outcome: "attention_required",
        findings: [{ ...finding, page_number: 2 }],
      },
      {
        ...completed,
        outcome: "attention_required",
        findings: [{ ...finding, extracted_fact_path: "provider.private_value" }],
      },
    ];
    for (const state of rejected) {
      expect(AIDocumentReviewSchema.safeParse(state).success).toBe(false);
    }
  });

  it("enforces target-local registry checks for multi-target dossiers", () => {
    const payload = correctnessV2MultiTargetFixture();
    const corporate = asRecord(payload.corporate_result);
    corporate.registry_check = clone(
      asRecord((corporate.targets as unknown[])[0]).registry_check,
    );

    const result = CorporateResultSchema.safeParse(corporate);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.map((issue) => issue.message)).toContain(
        "multi-target or unresolved dossiers must keep registry checks target-scoped",
      );
    }
  });

  it("requires a single-target global registry check to mirror its target", () => {
    const payload = correctnessV2CorporateFixture();
    const corporate = asRecord(payload.corporate_result);
    const target = asRecord((corporate.targets as unknown[])[0]);
    target.registry_check = clone(corporate.registry_check);
    asRecord(target.registry_check).notes = ["Synthetic target-only note"];

    const result = CorporateResultSchema.safeParse(corporate);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.map((issue) => issue.message)).toContain(
        "single-target global registry_check must mirror its target registry_check",
      );
    }
  });

  it("forbids a global registry check when a single target has unresolved documents", () => {
    const payload = correctnessV2CorporateFixture();
    const corporate = asRecord(payload.corporate_result);
    const target = asRecord((corporate.targets as unknown[])[0]);
    target.registry_check = clone(corporate.registry_check);
    asRecord(corporate.dossier).unresolved_source_document_ids = [
      "document-synthetic-corporate-1",
    ];

    const result = CorporateResultSchema.safeParse(corporate);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.map((issue) => issue.message)).toContain(
        "multi-target or unresolved dossiers must keep registry checks target-scoped",
      );
    }
  });

  it("rejects a pre-materialized null in every central Registry FactLayer boundary", () => {
    for (const factLayer of [
      "extracted_facts",
      "registry_observations",
      "resolved_verified_facts",
    ] as const) {
      const candidate = clone(corporateFixture) as unknown as JsonRecord;
      const rootRegistry = asRecord(candidate.registry_check);
      const corporate = asRecord(candidate.corporate_result);
      const corporateRegistry = asRecord(corporate.registry_check);
      asRecord(rootRegistry[factLayer]).registration_number = null;
      asRecord(corporateRegistry[factLayer]).registration_number = null;

      expect(CurrentExtractionSchema.safeParse(candidate).success).toBe(false);
      expect(reject(candidate)).toBe("schema_violation");
    }
  });

  it("models degraded as a structured object and derives the current state", () => {
    const model = ok(clone(corporateFixture));
    expect(model.degraded).toEqual({
      upstream_failure: false,
      content_failure: false,
      minimization_starvation: false,
      preprocessing_failure: false,
      failure_categories: [],
    });
    expect(model.degradedState).toBe(false);
    expect(typeof model.degraded).toBe("object");
  });

  it("preserves owns and shareholder_of as different facts with the same endpoints", () => {
    const model = ok(clone(corporateFixture));
    const raw = model.raw as unknown as CorporateFixture;
    const relationships = raw.corporate_result.relationships;
    const owns = relationships.find((relationship) => relationship.type === "owns");
    const shareholder = relationships.find(
      (relationship) => relationship.type === "shareholder_of",
    );

    expect(owns).toBeDefined();
    expect(shareholder).toBeDefined();
    expect(owns?.id).not.toBe(shareholder?.id);
    expect(owns?.from_entity_id).toBe(shareholder?.from_entity_id);
    expect(owns?.to_entity_id).toBe(shareholder?.to_entity_id);
    expect(owns).toMatchObject({
      ownership_percent: 100,
      ownership_basis: "direct",
      amount: 10000,
      paid_amount: 10000,
      currency: "XCU",
      amount_kind: "subscribed_capital",
    });
    expect(shareholder).toMatchObject({
      ownership_percent: null,
      ownership_basis: null,
      amount: null,
      paid_amount: null,
      currency: null,
      amount_kind: null,
    });
    expect(shareholder?.evidence_references[0].provenance_type).toBe(
      "explicit_shareholder_role",
    );
    expect(model.targets[0].relationships.map((relationship) => relationship.type)).toEqual([
      "owns",
      "shareholder_of",
    ]);
  });

  it("preserves the Current identity DTO without applying Legacy aliases", () => {
    const model = ok(clone(identityFixture));
    expect(model.components).toEqual({ corporate: false, identity: true, other: false });
    expect(model.targets).toHaveLength(0);
    expect(model.identity?.contract).toBe("current");
    expect(model.identity?.holders[0]).toMatchObject({
      id: "identity-holder-synthetic-1",
      birthDate: "2000-01-01",
      jurisdiction: "XY",
      gender: null,
    });
    expect(model.identity?.documents[0]).toMatchObject({
      id: "identity-document-synthetic-1",
      documentNumber: "SYNTHETIC-ID-0001",
      issuingAuthority: "Synthetic Test Authority",
      validFrom: null,
      validUntil: null,
    });
    expect(asRecord(model.identity?.graph).graph_type).toBe("identity");
    expect(asRecord(model.identity?.quality).scope).toBe("document");
  });

  it("preserves nullable public processing-error fields and the pinned public model", () => {
    const model = ok(clone(identityFixture));
    expect(model.processingErrors).toHaveLength(1);
    expect(model.processingErrors[0]).toMatchObject({
      code: "processing_error",
      message: "Document processing failed.",
      stage: null,
      type: null,
      upstream_service: null,
      request_id: null,
      failure_category: null,
      retryable: null,
      upstream_status_code: null,
      model: "gpt-5.2",
      retry_attempt: null,
      execution_mode: null,
      timeout_profile: null,
      source_document_id: null,
    });
  });

  it("keeps Other graph-shaped and does not reinterpret it as corporate", () => {
    const model = ok(clone(otherFixture));
    expect(model.components).toEqual({ corporate: false, identity: false, other: true });
    expect(model.targets).toHaveLength(0);
    expect(model.corporate).toBeNull();
    expect(model.other?.contract).toBe("current");
    if (model.other?.contract !== "current") throw new Error("expected Current Other");
    expect(model.other.entities).toHaveLength(2);
    expect(model.other.relationships).toHaveLength(1);
    expect(model.other.graph).toMatchObject({
      graph_type: "other",
      target_entity_id: "other-topic-synthetic-1",
      target_resolution_status: "resolved",
    });
    expect(model.other.uboAnalysis).toMatchObject({
      target_entity: "Synthetic Other Topic",
      target_entity_id: "other-topic-synthetic-1",
    });
    expect(asRecord(model.other.quality).scope).toBe("document");
    expect(model.other.entities.every((entity) =>
      "evidence_references" in entity && entity.evidence_references?.length === 1
    )).toBe(
      true,
    );
    expect(model.other.relationships[0]).toMatchObject({
      from_entity_id: "other-person-synthetic-1",
      to_entity_id: "other-topic-synthetic-1",
      type: "associated_with",
      scope: "document",
    });
  });

  it("preserves both actual components of Mixed while keeping the root target-free", () => {
    const model = ok(clone(mixedFixture));
    const raw = model.raw as unknown as typeof mixedFixture;
    expect(model.components).toEqual({ corporate: false, identity: true, other: true });
    expect(model.identity?.holders).toHaveLength(1);
    expect(model.other?.contract).toBe("current");
    if (model.other?.contract !== "current") throw new Error("expected Current Other");
    expect(model.other.entities).toHaveLength(1);
    expect(model.targets).toHaveLength(0);
    expect(raw.graph.target_entity_id).toBeNull();
    expect(raw.graph.target_candidates).toEqual([]);
    expect(raw.routing.pipelines_executed).toEqual(["identity", "other"]);
    expect(raw.identity_result.quality.degraded_mode).toBe(true);
    expect(raw.identity_result.degraded_mode).toBe(false);
    expect(model.degradedState).toBe(true);
  });
});

describe("backend-equivalent Current rejection rules", () => {
  const mirrorMutations: Array<{
    field: string;
    mutate: (payload: CorporateFixture) => void;
  }> = [
    {
      field: "entities",
      mutate: (payload) => {
        payload.entities[0].display_name = "Changed only at root";
      },
    },
    {
      field: "relationships",
      mutate: (payload) => {
        payload.relationships[0].ownership_percent = 99;
      },
    },
    {
      field: "graph",
      mutate: (payload) => {
        payload.graph.graph_type = "changed_only_at_root";
      },
    },
    {
      field: "ubo_analysis",
      mutate: (payload) => {
        payload.ubo_analysis.notes.push("Changed only at root");
      },
    },
    {
      field: "quality",
      mutate: (payload) => {
        payload.quality.scope = "changed_only_at_root";
      },
    },
    {
      field: "targets",
      mutate: (payload) => {
        payload.targets[0].aliases[0].name = "Changed only at root";
      },
    },
    {
      field: "documents",
      mutate: (payload) => {
        payload.documents[0].pipeline = "changed_only_at_root";
      },
    },
    {
      field: "dossier",
      mutate: (payload) => {
        payload.dossier.entity_count += 1;
      },
    },
    {
      field: "registry_check",
      mutate: (payload) => {
        payload.registry_check.notes.push("Changed only at root");
      },
    },
  ];

  it.each(mirrorMutations)("rejects a mismatched corporate root $field mirror", ({ mutate }) => {
    const payload = clone(corporateFixture);
    mutate(payload);
    expect(reject(payload)).toMatch(/^schema_violation/);
  });

  it("accepts a corporate mirror that differs only by a backend-filled nested default", () => {
    const model = ok(clone(corporateFixture));
    expect(model.contract).toBe("current");
    if (model.contract !== "current") throw new Error("expected Current corporate result");
    const currentRaw = CurrentExtractionSchema.parse(model.raw);
    expect(currentRaw.quality?.degraded_reasons).toEqual([]);
    expect(currentRaw.corporate_result?.quality?.degraded_reasons).toBeUndefined();
  });

  it("rejects duplicate document target ids, including duplicate empty strings", () => {
    const payload = clone(corporateFixture);
    payload.corporate_result.documents[0].target_entity_ids = ["", ""];
    payload.documents[0].target_entity_ids = ["", ""];
    expect(reject(payload)).toMatch(/^schema_violation/);
  });

  it.each([
    ["corporate", corporateFixture, "corporate_result"],
    ["identity", identityFixture, "identity_result"],
    ["other", otherFixture, "other_result"],
  ] as const)("rejects a non-substantive %s component", (_variant, fixture, component) => {
    const payload = clone(fixture);
    asRecord(payload)[component] = {};
    expect(reject(payload)).toMatch(/^schema_violation/);
  });

  it("rejects Mixed after one of its two substantive components is removed", () => {
    const payload = clone(mixedFixture);
    delete asRecord(payload).other_result;
    expect(reject(payload)).toMatch(/^schema_violation/);
  });

  it("accepts an empty root dossier where Pydantic excludes every default", () => {
    const payload = clone(otherFixture) as unknown as JsonRecord;
    payload.dossier = {};
    expect(validatedExtractionExport(ok(payload))).toEqual(payload);
  });

  it("rejects a Pydantic-nonempty dossier stub duplicated above a Mixed corporate component", () => {
    const payload = clone(corporateFixture) as unknown as JsonRecord;
    payload.document_result_type = "mixed";
    payload.identity_result = clone(identityFixture.identity_result);
    for (const field of ["entities", "relationships", "targets", "documents", "registry_check"]) {
      delete payload[field];
    }
    payload.dossier = {};
    payload.graph = {};
    payload.ubo_analysis = {};
    expect(reject(payload)).toMatch(/^schema_violation/);
  });

  it("rejects a single-result variant with a competing substantive component", () => {
    const payload = clone(identityFixture);
    asRecord(payload).other_result = clone(otherFixture.other_result);
    expect(reject(payload)).toMatch(/^schema_violation/);
  });

  it("rejects missing material provenance even when every mirror is changed equally", () => {
    const payload = clone(corporateFixture);
    const ownerCopies = [
      payload.entities[0],
      payload.corporate_result.entities[0],
      payload.corporate_result.targets[0].entities[0],
      payload.targets[0].entities[0],
    ];
    for (const owner of ownerCopies) owner.extraction_method = "";
    expect(reject(payload)).toMatch(/^schema_violation/);
  });

  it("rejects evidence references that do not exactly back the primary assertion", () => {
    const payload = clone(corporateFixture);
    const ownerCopies = [
      payload.entities[0],
      payload.corporate_result.entities[0],
      payload.corporate_result.targets[0].entities[0],
      payload.targets[0].entities[0],
    ];
    for (const owner of ownerCopies) {
      owner.evidence_references[0].evidence_text = "Different synthetic assertion.";
    }
    expect(reject(payload)).toMatch(/^schema_violation/);
  });

  it("rejects incomplete status-event provenance with all mirrors held equal", () => {
    const payload = clone(corporateFixture);
    const targetCompanyCopies = [
      payload.entities[1],
      payload.corporate_result.entities[1],
      payload.corporate_result.targets[0].entities[1],
      payload.targets[0].entities[1],
    ];
    for (const company of targetCompanyCopies) {
      company.status_details.events[0].source_file = "";
    }
    expect(reject(payload)).toMatch(/^schema_violation/);
  });

  it("rejects inconsistent registry scope aliases in both root and nested mirrors", () => {
    const payload = clone(corporateFixture);
    payload.registry_check.requested_target_entity_id = "different-synthetic-target";
    payload.corporate_result.registry_check.requested_target_entity_id =
      "different-synthetic-target";
    expect(reject(payload)).toMatch(/^schema_violation/);
  });

  it("rejects malformed Pydantic datetime fields in both registry mirrors", () => {
    const payload = clone(corporateFixture);
    payload.registry_check.source_snapshot.retrieved_at = "not-a-datetime";
    payload.corporate_result.registry_check.source_snapshot.retrieved_at = "not-a-datetime";
    expect(reject(payload)).toMatch(/^schema_violation/);
  });

  it("does not apply NFKC when comparing dossier and target registration numbers", () => {
    const payload = clone(corporateFixture);
    payload.entities[1].registration_number = "2";
    payload.corporate_result.entities[1].registration_number = "2";
    payload.graph.target_candidates[0].registration_number = "2";
    payload.corporate_result.graph.target_candidates[0].registration_number = "2";
    payload.targets[0].entities[1].registration_number = "²";
    payload.corporate_result.targets[0].entities[1].registration_number = "²";
    expect(reject(payload)).toMatch(/^schema_violation/);
  });

  it("rejects contradictory correctness-v2 UBO completeness", () => {
    const payload = correctnessV2CorporateFixture();
    const corporate = asRecord(payload.corporate_result);
    for (const ubo of [
      asRecord(payload.ubo_analysis),
      asRecord(corporate.ubo_analysis),
      asRecord(asRecord((payload.targets as unknown[])[0]).ubo_analysis),
      asRecord(asRecord((corporate.targets as unknown[])[0]).ubo_analysis),
    ]) {
      ubo.resolved_ultimate_ownership_percent = 50;
    }
    expect(reject(payload)).toMatch(/^schema_violation/);
  });

  it("rejects a UBO item bound to a non-person entity", () => {
    const payload = correctnessV2CorporateFixture();
    const corporate = asRecord(payload.corporate_result);
    for (const ubo of [
      asRecord(payload.ubo_analysis),
      asRecord(corporate.ubo_analysis),
      asRecord(asRecord((payload.targets as unknown[])[0]).ubo_analysis),
      asRecord(asRecord((corporate.targets as unknown[])[0]).ubo_analysis),
    ]) {
      for (const listName of ["ubo_list", "ownership_ubos"] as const) {
        asRecord((ubo[listName] as unknown[])[0]).ubo_entity_id =
          "corporate-company-synthetic-target-1";
      }
    }
    expect(reject(payload)).toMatch(/^schema_violation/);
  });

  it("rejects contradictory formation-document history and impossible dates", () => {
    const payload = correctnessV2CorporateFixture();
    const corporate = asRecord(payload.corporate_result);
    for (const document of [
      asRecord((payload.documents as unknown[])[0]),
      asRecord((corporate.documents as unknown[])[0]),
    ]) {
      document.document_class = "formation_deed";
      document.document_kind = "formation_deed";
      document.is_historical = false;
      document.freshness_status = "current";
      document.as_of_date = "2026-02-30";
    }
    expect(reject(payload)).toMatch(/^schema_violation/);
  });

  it("rejects a dossier distribution that contradicts its target", () => {
    const payload = correctnessV2CorporateFixture();
    const corporate = asRecord(payload.corporate_result);
    for (const dossier of [asRecord(payload.dossier), asRecord(corporate.dossier)]) {
      dossier.result_status = "review";
      dossier.result_counts = { complete: 0, partial: 0, review: 1, failed: 0 };
    }
    expect(reject(payload)).toMatch(/^schema_violation/);
  });

  it("rejects a mismatched additive UBO root mirror", () => {
    const payload = correctnessV2CorporateFixture();
    asRecord(payload.ubo_analysis).resolved_ultimate_ownership_percent = 99.75;
    expect(reject(payload)).toMatch(/^schema_violation/);
  });
});

describe("strict Current unknown-field quarantine", () => {
  it("rejects an unknown root field instead of stripping it", () => {
    const payload = clone(corporateFixture);
    asRecord(payload).provider_payload = CANARY;
    expect(reject(payload)).toMatch(/^schema_violation/);
  });

  it("rejects an unknown fact field at every matching mirror depth", () => {
    const payload = clone(corporateFixture);
    for (const owner of [
      payload.entities[0],
      payload.corporate_result.entities[0],
      payload.corporate_result.targets[0].entities[0],
      payload.targets[0].entities[0],
    ]) {
      asRecord(owner).provider_secret = CANARY;
    }
    expect(reject(payload)).toMatch(/^schema_violation/);
  });

  it("rejects provider-only registry fields instead of treating registry_check as unknown", () => {
    const payload = clone(corporateFixture);
    asRecord(payload.registry_check.matched_record).raw_source = { private: CANARY };
    asRecord(payload.corporate_result.registry_check.matched_record).raw_source = {
      private: CANARY,
    };
    expect(reject(payload)).toMatch(/^schema_violation/);
  });

  it("rejects a Current registry result missing a materialized default field", () => {
    const payload = clone(corporateFixture) as unknown as JsonRecord;
    const rootRegistry = asRecord(payload.registry_check);
    const corporateRegistry = asRecord(asRecord(payload.corporate_result).registry_check);
    delete rootRegistry.notes;
    delete corporateRegistry.notes;
    expect(reject(payload)).toMatch(/^schema_violation/);
  });

  it("rejects an incomplete materialized Current registry_subject", () => {
    const payload = clone(corporateFixture) as unknown as JsonRecord;
    const rootTarget = asRecord((payload.targets as unknown[])[0]);
    const corporateTarget = asRecord(
      (asRecord(payload.corporate_result).targets as unknown[])[0],
    );
    delete asRecord(rootTarget.registry_subject).managing_directors;
    delete asRecord(corporateTarget.registry_subject).managing_directors;
    expect(reject(payload)).toMatch(/^schema_violation/);
  });

  it("rejects Legacy identity aliases inside a Current identity DTO", () => {
    const payload = clone(identityFixture);
    asRecord(payload.identity_result.holders[0]).date_of_birth = "1970-01-01";
    expect(reject(payload)).toMatch(/^schema_violation/);
  });
});

describe("validatedExtractionExport", () => {
  it("exports a clean backend-validated Current raw object", () => {
    const model = ok(clone(corporateFixture));
    expect(validatedExtractionExport(model)).toEqual(model.raw);
  });

  it("refuses a stored raw object after an unknown field is injected", () => {
    const model = ok(clone(corporateFixture));
    asRecord(model.raw).provider_payload = CANARY;
    expect(() => validatedExtractionExport(model)).toThrowError("incompatible_result");
  });

  it("refuses a stored raw object after a corporate mirror is manipulated", () => {
    const model = ok(clone(corporateFixture));
    const raw = model.raw as unknown as CorporateFixture;
    raw.graph.graph_type = "manipulated_after_validation";
    expect(() => validatedExtractionExport(model)).toThrowError("incompatible_result");
  });

  it("refuses export after a materialized registry field is removed", () => {
    const model = ok(clone(corporateFixture));
    const raw = model.raw as unknown as JsonRecord;
    delete asRecord(raw.registry_check).notes;
    delete asRecord(asRecord(raw.corporate_result).registry_check).notes;
    expect(() => validatedExtractionExport(model)).toThrowError("incompatible_result");
  });

  it("revalidates the selected Legacy branch before export", () => {
    const model = ok(clone(legacyCorporate));
    expect(validatedExtractionExport(model)).toEqual(model.raw);
    asRecord(model.raw).document_result_type = "corporate";
    expect(() => validatedExtractionExport(model)).toThrowError("incompatible_result");
  });
});
