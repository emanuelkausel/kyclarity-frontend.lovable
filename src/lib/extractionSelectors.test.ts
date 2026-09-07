import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { adaptExtraction } from "./extractionAdapter";
import {
  isCurrentRegistryCheckResponse,
  REGISTRY_CONTRACT_CURRENT,
  REGISTRY_CONTRACT_LEGACY,
  type CurrentRegistryCheckResponse,
  type LegacyRegistryCheckResponse,
} from "../../supabase/functions/_shared/registry_contract.ts";
import { createFirmenakteRequestFingerprint } from "./firmenakteRequestIdentity";
import {
  getActiveCorporateView,
  getActiveRegistryCheck,
  getActiveTargetDocuments,
  getDashboardMetrics,
  getFirmenakteSubject,
  getTargetOptions,
  getVisibleResultComponents,
} from "./extractionSelectors";

afterEach(() => {
  vi.unstubAllEnvs();
});

function loadBackendValidatedCorporateFixture() {
  const input = JSON.parse(
    readFileSync(
      new URL("../../tests/fixtures/current_contract/corporate.json", import.meta.url),
      "utf8",
    ),
  ) as unknown;
  const adapted = adaptExtraction(input);
  if (!adapted.ok) throw new Error("backend-validated fixture rejected by frontend contract");
  return adapted.model;
}

function loadAustrianCorporateFixture() {
  const model = loadBackendValidatedCorporateFixture();
  model.targets[0] = { ...model.targets[0], jurisdiction: "AT" };
  return model;
}

function loadLegacyCorporateFixture(jurisdiction: string | null) {
  const adapted = adaptExtraction({
    entities: [{
      id: "synthetic-legacy-company",
      type: "company",
      name: "Synthetic Legacy Company",
      canonical_name: "synthetic legacy company",
      jurisdiction,
      registration_number: "123456a",
      address: null,
      source_file: null,
      page: null,
      evidence_text: null,
      confidence: "high",
    }],
    relationships: [],
    ubo_analysis: {
      target_entity: "Synthetic Legacy Company",
      target_entity_id: "synthetic-legacy-company",
      ubo_list: [],
      chains: [],
      notes: [],
      unresolved_ambiguities: [],
    },
  });
  if (!adapted.ok) throw new Error("synthetic Legacy fixture rejected by frontend contract");
  return adapted.model;
}

function requireFixtureRegistry(
  model: ReturnType<typeof loadBackendValidatedCorporateFixture>,
): CurrentRegistryCheckResponse {
  const registry = model.targets[0].registryCheck ?? model.registryCheck;
  if (!registry || !isCurrentRegistryCheckResponse(registry)) {
    throw new Error("expected backend-validated Current registry fixture");
  }
  return structuredClone(registry);
}

function withScope(
  registry: CurrentRegistryCheckResponse,
  targetEntityId: string,
  sourceDocumentId: string | null,
): CurrentRegistryCheckResponse {
  return {
    ...structuredClone(registry),
    target_entity_id: targetEntityId,
    requested_target_entity_id: targetEntityId,
    source_document_id: sourceDocumentId,
    requested_source_document_id: sourceDocumentId,
    scope_binding_status: "server_bound",
  };
}

describe("current extraction selectors", () => {
  it("returns a canonical graph view without adding the legacy response shape", () => {
    const model = loadBackendValidatedCorporateFixture();
    const view = getActiveCorporateView(model);

    expect(view).not.toBeNull();
    expect(view?.contract).toBe("current");
    expect(view?.viewKey).toBe("corporate-company-synthetic-target-1");
    expect(view?.entities).toHaveLength(2);
    expect(view?.relationships).toHaveLength(2);
    expect(view?.partial).toBe(false);
    expect(
      view?.registry_check && isCurrentRegistryCheckResponse(view.registry_check)
        ? view.registry_check.target_entity_id
        : null,
    ).toBe("corporate-company-synthetic-target-1");
    expect(view).not.toHaveProperty("document_result_type");
  });

  it("keeps target source-document arrays and typed registry data", () => {
    const model = loadBackendValidatedCorporateFixture();

    expect(getTargetOptions(model)).toEqual([
      expect.objectContaining({
        targetScopeId: "corporate-company-synthetic-target-1",
        sourceDocumentIds: ["document-synthetic-corporate-1"],
      }),
    ]);
    const registry = getActiveRegistryCheck(model);
    expect(registry && isCurrentRegistryCheckResponse(registry)
      ? registry.scope_binding_status
      : null).toBe("server_bound");
    expect(getDashboardMetrics(model)).toMatchObject({
      entityCount: 2,
      relationshipCount: 2,
      targetScopeId: "corporate-company-synthetic-target-1",
    });
  });

  it("quarantines a Pydantic-valid Current check for another target in every active view", () => {
    const model = loadBackendValidatedCorporateFixture();
    const wrongTarget = withScope(
      requireFixtureRegistry(model),
      "synthetic-wrong-target",
      "document-synthetic-corporate-1",
    );
    model.targets[0] = { ...model.targets[0], registryCheck: wrongTarget };
    model.registryCheck = wrongTarget;

    expect(getActiveRegistryCheck(model)).toBeNull();
    expect(getActiveCorporateView(model)?.registry_check).toBeUndefined();
  });

  it("uses identical no-document, unique and selected-document scope rules", () => {
    const model = loadBackendValidatedCorporateFixture();
    const target = model.targets[0];
    const registry = requireFixtureRegistry(model);

    // No document and ambiguous multi-document targets both expect null.
    for (const sourceDocumentIds of [[], ["synthetic-doc-a", "synthetic-doc-b"]]) {
      const matching = withScope(registry, target.targetScopeId, null);
      const candidate = {
        ...model,
        targets: [{ ...target, sourceDocumentIds, registryCheck: matching }],
        activeSourceDocumentId: null,
        registryCheck: matching,
      };
      expect(getActiveRegistryCheck(candidate)).toEqual(matching);
    }

    // A response bound to one of several documents is not eligible until that
    // document is the explicit active selection.
    const selected = withScope(registry, target.targetScopeId, "synthetic-doc-b");
    const multiDocument = {
      ...model,
      targets: [{
        ...target,
        sourceDocumentIds: ["synthetic-doc-a", "synthetic-doc-b"],
        registryCheck: selected,
      }],
      activeSourceDocumentId: null,
      registryCheck: selected,
    };
    expect(getActiveRegistryCheck(multiDocument)).toBeNull();
    expect(getActiveRegistryCheck({
      ...multiDocument,
      activeSourceDocumentId: "synthetic-doc-b",
    })).toEqual(selected);

    // The backend-validated fixture already proves the single unique-document
    // case and must remain visible.
    expect(getActiveRegistryCheck(model)).not.toBeNull();
  });

  it("uses only the active target-local check in a multi-target dossier", () => {
    const model = loadBackendValidatedCorporateFixture();
    const seed = model.targets[0];
    const registry = requireFixtureRegistry(model);
    const first = {
      ...seed,
      targetScopeId: "synthetic-target-a",
      sourceDocumentIds: ["synthetic-doc-a"],
      registryCheck: withScope(registry, "synthetic-target-a", "synthetic-doc-a"),
    };
    const secondRegistry = withScope(registry, "synthetic-target-b", "synthetic-doc-b");
    const second = {
      ...seed,
      targetScopeId: "synthetic-target-b",
      sourceDocumentIds: ["synthetic-doc-b"],
      registryCheck: secondRegistry,
    };
    const multiTarget = {
      ...model,
      targets: [first, second],
      activeTargetScopeId: "synthetic-target-b",
      activeSourceDocumentId: "synthetic-doc-b",
    };

    expect(getActiveRegistryCheck(multiTarget)).toEqual(secondRegistry);
    expect(getActiveCorporateView(multiTarget)?.registry_check).toEqual(secondRegistry);
  });

  it("scopes documents, historical markers and processing notices to the active target", () => {
    const model = loadBackendValidatedCorporateFixture();
    const seedTarget = model.targets[0];
    const seedDocument = model.documents[0];
    const firstError = {
      code: "processing_error" as const,
      message: "Document processing failed." as const,
      source_document_id: "document-synthetic-a",
    };
    const secondError = {
      code: "processing_error" as const,
      message: "Document processing failed." as const,
      source_document_id: "document-synthetic-b",
    };
    const multi = {
      ...model,
      targets: [
        { ...seedTarget, targetScopeId: "target-a", sourceDocumentIds: ["document-synthetic-a"] },
        { ...seedTarget, targetScopeId: "target-b", sourceDocumentIds: ["document-synthetic-b"] },
      ],
      documents: [
        {
          ...seedDocument,
          sourceDocumentId: "document-synthetic-a",
          isHistorical: false,
          processingErrors: [firstError],
        },
        {
          ...seedDocument,
          sourceDocumentId: "document-synthetic-b",
          isHistorical: true,
          processingErrors: [secondError],
        },
      ],
      activeTargetScopeId: "target-b",
      activeSourceDocumentId: "document-synthetic-b",
      partial: true,
      degradedState: true,
      evidenceStrength: "weak",
    };

    expect(getActiveTargetDocuments(multi).map((document) => document.sourceDocumentId))
      .toEqual(["document-synthetic-b"]);
    expect(getActiveCorporateView(multi)?.processing_errors).toEqual([secondError]);
    expect(getActiveCorporateView(multi)?.historicalSourceDocumentIds)
      .toEqual(["document-synthetic-b"]);
    expect(getActiveCorporateView(multi)).toMatchObject({
      partial: false,
      degraded_mode: false,
      evidence_strength: "strong",
    });
  });

  it("quarantines a Legacy embedded check for an active scoped target", () => {
    const model = loadBackendValidatedCorporateFixture();
    const legacy = structuredClone(requireFixtureRegistry(model)) as unknown as
      Record<string, unknown>;
    for (const field of [
      "target_entity_id",
      "source_document_id",
      "requested_target_entity_id",
      "requested_source_document_id",
      "scope_binding_status",
    ]) delete legacy[field];
    model.targets[0] = {
      ...model.targets[0],
      registryCheck: legacy as unknown as LegacyRegistryCheckResponse,
    };

    expect(getActiveRegistryCheck(model)).toBeNull();
    expect(getActiveCorporateView(model)?.registry_check).toBeUndefined();
  });

  it("uses the active backend registry_subject with exact single-document scope", () => {
    const model = loadAustrianCorporateFixture();
    const subject = getFirmenakteSubject(model);

    const expectedInput = {
      registry_contract_version: REGISTRY_CONTRACT_CURRENT,
      company_name: "Synthetic Target Company",
      extracted_registration_number: "SYNTHETIC-REG-0001",
      lookup_registration_number: "SYNTHETIC-REG-0001",
      legal_form: "Synthetic Company Form",
      address: "Synthetic Company Avenue 2, Test City",
      seat: "Test City",
      status: "active",
      managing_directors: ["Synthetic Managing Director"],
      requested_target_entity_id: "corporate-company-synthetic-target-1",
      requested_source_document_id: "document-synthetic-corporate-1",
    };
    expect(subject).toEqual({
      key: createFirmenakteRequestFingerprint({
        extractionContract: "current",
        targetScopeId: "corporate-company-synthetic-target-1",
        sourceDocumentId: "document-synthetic-corporate-1",
        input: expectedInput,
      }),
      input: expectedInput,
    });
  });

  it.each(["DE", "LI", "Germany", "Liechtenstein"])(
    "hides the manual Firmenakte subject for explicit foreign jurisdiction %s",
    (jurisdiction) => {
      const model = loadAustrianCorporateFixture();
      model.targets[0] = { ...model.targets[0], jurisdiction };

      expect(getFirmenakteSubject(model)).toBeNull();
    },
  );

  it("uses the resolved entity jurisdiction when gating a real Legacy payload", () => {
    const austrian = loadLegacyCorporateFixture("AT");
    const foreign = loadLegacyCorporateFixture("DE");

    expect(austrian.contract).toBe("legacy");
    expect(austrian.targets[0].jurisdiction).toBeNull();
    expect(getFirmenakteSubject(austrian)?.input.extracted_registration_number)
      .toBe("123456a");
    expect(getFirmenakteSubject(foreign)).toBeNull();
  });

  it("changes the Current subject fingerprint for same-scope material facts", () => {
    const model = loadAustrianCorporateFixture();
    const seed = model.targets[0];
    const originalSubject = seed.registrySubject!;
    const variants = [
      originalSubject,
      { ...originalSubject, company_name: "Synthetic Renamed Target" },
      { ...originalSubject, registration_number: "123456a" },
      {
        ...originalSubject,
        managing_directors: ["Synthetic Replacement Director"],
      },
    ];
    const keys = variants.map((registrySubject) => getFirmenakteSubject({
      ...model,
      targets: [{ ...seed, registrySubject }],
    })?.key);

    expect(new Set(keys).size).toBe(variants.length);
  });

  it("does not use a static Legacy scope key when the request subject changes", () => {
    const legacyModel = loadLegacyCorporateFixture("AT");
    const legacyTarget = legacyModel.targets[0];
    const baseline = getFirmenakteSubject(legacyModel)?.key;
    const renamed = getFirmenakteSubject({
      ...legacyModel,
      targets: [{
        ...legacyTarget,
        entities: legacyTarget.entities.map((entity) =>
          entity.id === legacyTarget.targetEntityId
            ? { ...entity, display_name: "Synthetic Legacy Rename" }
            : entity),
      }],
    })?.key;

    expect(baseline).toBeTruthy();
    expect(renamed).toBeTruthy();
    expect(renamed).not.toBe(baseline);
    expect(getFirmenakteSubject(legacyModel)?.input.registry_contract_version)
      .toBe(REGISTRY_CONTRACT_CURRENT);
  });

  it("binds the Legacy extraction branch to the explicitly configured wire contract", () => {
    vi.stubEnv("VITE_KYCLARITY_REGISTRY_CONTRACT_VERSION", REGISTRY_CONTRACT_LEGACY);
    const model = loadAustrianCorporateFixture();
    expect(getFirmenakteSubject(model)).toBeNull();

    const subject = getFirmenakteSubject(loadLegacyCorporateFixture("AT"));
    expect(subject?.input.registry_contract_version).toBe(REGISTRY_CONTRACT_LEGACY);
    expect((JSON.parse(subject!.key) as unknown[]).slice(0, 3)).toEqual([
      "firmenakte-subject-v1",
      "legacy",
      REGISTRY_CONTRACT_LEGACY,
    ]);
  });

  it("does not replace a missing Current registry_subject with an arbitrary entity", () => {
    const model = loadAustrianCorporateFixture();
    model.targets[0] = { ...model.targets[0], registrySubject: null };
    expect(getFirmenakteSubject(model)).toBeNull();
  });

  it("does not invent the materialized Current managing-directors list", () => {
    const model = loadAustrianCorporateFixture();
    const { managing_directors: _omitted, ...incompleteSubject } =
      model.targets[0].registrySubject!;
    model.targets[0] = {
      ...model.targets[0],
      registrySubject: incompleteSubject,
    };
    expect(getFirmenakteSubject(model)).toBeNull();
  });

  it("does not use a Legacy display label when no target entity was resolved", () => {
    const model = loadLegacyCorporateFixture("AT");
    model.targets[0] = {
      ...model.targets[0],
      targetEntityId: null,
    };
    expect(getFirmenakteSubject(model)).toBeNull();
  });

  it("isolates same-named multi-target subjects by target_scope_id", () => {
    const model = loadAustrianCorporateFixture();
    const seed = model.targets[0];
    const first = {
      ...seed,
      targetScopeId: "synthetic-target-scope-a",
      sourceDocumentIds: ["document-synthetic-a"],
      displayName: "Synthetic Same Name GmbH",
      registrySubject: {
        ...seed.registrySubject!,
        company_name: "Synthetic Same Name GmbH",
        registration_number: "111111a",
      },
    };
    const second = {
      ...seed,
      targetScopeId: "synthetic-target-scope-b",
      sourceDocumentIds: ["document-synthetic-b"],
      displayName: "Synthetic Same Name GmbH",
      registrySubject: {
        ...seed.registrySubject!,
        company_name: "Synthetic Same Name GmbH",
        registration_number: "222222b",
      },
    };
    const multi = {
      ...model,
      targets: [first, second],
      activeTargetScopeId: second.targetScopeId,
      activeSourceDocumentId: "document-synthetic-b",
    };

    expect(getTargetOptions(multi).map((option) => option.label)).toEqual([
      "Synthetic Same Name GmbH", "Synthetic Same Name GmbH",
    ]);
    expect(getTargetOptions(multi).map((option) => option.targetScopeId)).toEqual([
      "synthetic-target-scope-a", "synthetic-target-scope-b",
    ]);
    expect(getFirmenakteSubject(multi)?.input).toMatchObject({
      extracted_registration_number: "222222b",
      requested_target_entity_id: "synthetic-target-scope-b",
      requested_source_document_id: "document-synthetic-b",
    });
  });

  it("omits ambiguous document scope and honors an explicit valid selection", () => {
    const model = loadAustrianCorporateFixture();
    const multiDocument = {
      ...model,
      targets: [{
        ...model.targets[0],
        sourceDocumentIds: ["document-synthetic-a", "document-synthetic-b"],
      }],
      activeSourceDocumentId: null,
    };
    expect(getFirmenakteSubject(multiDocument)?.input.requested_source_document_id).toBeNull();
    expect(getFirmenakteSubject({
      ...multiDocument,
      activeSourceDocumentId: "document-synthetic-b",
    })?.input.requested_source_document_id).toBe("document-synthetic-b");
  });

  it("uses a collision-free reset key for null, reserved-looking and colon-containing IDs", () => {
    const model = loadAustrianCorporateFixture();
    const baseTarget = model.targets[0];
    const noSelection = {
      ...model,
      targets: [{
        ...baseTarget,
        targetScopeId: "synthetic:target",
        sourceDocumentIds: ["all-documents", "document:synthetic"],
      }],
      activeTargetScopeId: "synthetic:target",
      activeSourceDocumentId: null,
    };
    const literalReservedDocument = {
      ...noSelection,
      activeSourceDocumentId: "all-documents",
    };
    const colonCollisionCandidate = {
      ...noSelection,
      targets: [{
        ...noSelection.targets[0],
        targetScopeId: "synthetic",
        sourceDocumentIds: ["target:all-documents"],
      }],
      activeTargetScopeId: "synthetic",
      activeSourceDocumentId: "target:all-documents",
    };

    const keys = [noSelection, literalReservedDocument, colonCollisionCandidate]
      .map((candidate) => getFirmenakteSubject(candidate)?.key);
    expect(new Set(keys).size).toBe(3);
    expect((JSON.parse(keys[0]!) as unknown[]).slice(0, 5)).toEqual([
      "firmenakte-subject-v1",
      "current",
      REGISTRY_CONTRACT_CURRENT,
      "synthetic:target",
      null,
    ]);
  });

  it("uses the adapter component decision for registry and corporate panel gates", () => {
    const model = loadAustrianCorporateFixture();
    const hidden = { ...model, components: { ...model.components, corporate: false } };
    expect(getVisibleResultComponents(hidden).corporate).toBe(false);
    expect(getActiveCorporateView(hidden)).toBeNull();
    expect(getActiveRegistryCheck(hidden)).toBeNull();
    expect(getFirmenakteSubject(hidden)).toBeNull();
  });
});
