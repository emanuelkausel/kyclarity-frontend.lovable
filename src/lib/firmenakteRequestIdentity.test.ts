import { describe, expect, it } from "vitest";
import {
  REGISTRY_CONTRACT_CURRENT,
  REGISTRY_CONTRACT_LEGACY,
} from "../../supabase/functions/_shared/registry_contract.ts";
import type { RegistryCheckInput } from "./firmenakteTypes";
import { createFirmenakteRequestFingerprint } from "./firmenakteRequestIdentity";

const input: RegistryCheckInput = {
  registry_contract_version: REGISTRY_CONTRACT_CURRENT,
  company_name: "Synthetic Fingerprint Company",
  extracted_registration_number: "619122z",
  lookup_registration_number: "619122z",
  legal_form: "Synthetic Legal Form",
  address: "Synthetic Street 1",
  seat: "Synthetic City",
  status: "active",
  managing_directors: ["Synthetic Director A", "Synthetic Director B"],
  requested_target_entity_id: "synthetic-target-id",
  requested_source_document_id: "synthetic-document-id",
};

function currentFingerprint(
  candidate: RegistryCheckInput,
  targetScopeId = "synthetic-target-id",
  sourceDocumentId: string | null = "synthetic-document-id",
): string {
  return createFirmenakteRequestFingerprint({
    extractionContract: "current",
    targetScopeId,
    sourceDocumentId,
    input: candidate,
  });
}

describe("Firmenakte request fingerprint", () => {
  it.each([
    ["company name", { company_name: "Synthetic Renamed Company" }],
    ["extracted registration number", { extracted_registration_number: "123456a" }],
    ["lookup registration number", { lookup_registration_number: "123456a" }],
    ["legal form", { legal_form: "Synthetic Alternate Form" }],
    ["address", { address: "Synthetic Street 2" }],
    ["seat", { seat: "Synthetic Other City" }],
    ["status", { status: "inactive" }],
    ["directors", { managing_directors: ["Synthetic Director C"] }],
    ["requested target", { requested_target_entity_id: "synthetic-other-target" }],
    ["requested document", { requested_source_document_id: null }],
  ] satisfies Array<[string, Partial<RegistryCheckInput>]>)("changes when the normalized $0 changes", (_field, change) => {
    expect(currentFingerprint({ ...input, ...change })).not.toBe(
      currentFingerprint(input),
    );
  });

  it("normalizes equivalent lookup-number spellings exactly like the request contract", () => {
    expect(currentFingerprint({
      ...input,
      lookup_registration_number: " FN 0619122 Z ",
    })).toBe(currentFingerprint(input));
  });

  it("treats director order and omission deterministically", () => {
    expect(currentFingerprint({
      ...input,
      managing_directors: [...input.managing_directors!].reverse(),
    })).not.toBe(currentFingerprint(input));
    const { managing_directors: _omitted, ...withoutDirectors } = input;
    expect(currentFingerprint(withoutDirectors)).not.toBe(
      currentFingerprint({ ...withoutDirectors, managing_directors: [] }),
    );
  });

  it("binds extraction branch, registry version, target and nullable document scope", () => {
    const baseline = currentFingerprint(input);
    expect(currentFingerprint(input, "synthetic-other-target")).not.toBe(baseline);
    expect(currentFingerprint(input, "synthetic-target-id", null)).not.toBe(baseline);

    const legacyInput = {
      ...input,
      registry_contract_version: REGISTRY_CONTRACT_LEGACY,
      requested_target_entity_id: null,
      requested_source_document_id: null,
    };
    const legacy = createFirmenakteRequestFingerprint({
      extractionContract: "legacy",
      targetScopeId: "legacy:single-target",
      sourceDocumentId: null,
      input: legacyInput,
    });
    const currentWireForSameLegacySubject = createFirmenakteRequestFingerprint({
      extractionContract: "legacy",
      targetScopeId: "legacy:single-target",
      sourceDocumentId: null,
      input: {
        ...legacyInput,
        registry_contract_version: REGISTRY_CONTRACT_CURRENT,
      },
    });
    expect(currentWireForSameLegacySubject).not.toBe(legacy);
    expect(legacy).not.toBe(baseline);
    expect(createFirmenakteRequestFingerprint({
      extractionContract: "legacy",
      targetScopeId: "legacy:second-target",
      sourceDocumentId: null,
      input: legacyInput,
    })).not.toBe(legacy);
    expect(createFirmenakteRequestFingerprint({
      extractionContract: "legacy",
      targetScopeId: "legacy:single-target",
      sourceDocumentId: null,
      input: { ...legacyInput, company_name: "Synthetic Legacy Rename" },
    })).not.toBe(legacy);
  });
});
