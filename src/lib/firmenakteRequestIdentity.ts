import {
  buildVersionedUpstreamBody,
  type UpstreamBody,
} from "../../supabase/functions/registry-check/request.ts";
import type { RegistryCheckInput } from "./firmenakteTypes";

export type ExtractionRegistryContract = "current" | "legacy";

/**
 * Exact browser -> Edge request envelope. Keeping this builder shared with the
 * fetch path prevents the lifecycle identity from drifting away from what is
 * actually sent.
 */
export function buildRegistryEdgeRequestPayload(input: RegistryCheckInput) {
  return {
    registry_contract_version: input.registry_contract_version,
    company_name: input.company_name ?? null,
    extracted_registration_number: input.extracted_registration_number ?? null,
    lookup_registration_number: input.lookup_registration_number ?? null,
    legal_form: input.legal_form ?? null,
    address: input.address ?? null,
    seat: input.seat ?? null,
    status: input.status ?? null,
    ...(input.managing_directors !== undefined
      ? { managing_directors: input.managing_directors }
      : {}),
    requested_target_entity_id: input.requested_target_entity_id ?? null,
    requested_source_document_id: input.requested_source_document_id ?? null,
  };
}

function directorsIdentity(input: RegistryCheckInput): unknown[] {
  return input.managing_directors === undefined
    ? ["omitted"]
    : ["present", ...input.managing_directors];
}

/** Collision-free identity for every field in the actual browser envelope. */
export function createRegistryInputFingerprint(input: RegistryCheckInput): string {
  const payload = buildRegistryEdgeRequestPayload(input);
  return JSON.stringify([
    "registry-edge-request-v1",
    payload.registry_contract_version,
    payload.company_name,
    payload.extracted_registration_number,
    payload.lookup_registration_number,
    payload.legal_form,
    payload.address,
    payload.seat,
    payload.status,
    directorsIdentity(input),
    payload.requested_target_entity_id,
    payload.requested_source_document_id,
  ]);
}

function normalizedUpstreamIdentity(body: UpstreamBody): unknown[] {
  const company = body.company;
  const directors = company.managing_directors === undefined
    ? ["omitted"]
    : ["present", ...company.managing_directors];
  const scope = "requested_target_entity_id" in body
    ? [
        "scoped",
        body.target_entity_id,
        body.source_document_id,
        body.requested_target_entity_id,
        body.requested_source_document_id,
      ]
    : ["unscoped"];
  return [
    "normalized",
    body.lookup_registration_number,
    company.company_name,
    company.registration_number,
    company.legal_form,
    company.address,
    company.seat,
    company.status,
    directors,
    scope,
  ];
}

export interface FirmenakteRequestFingerprintInput {
  extractionContract: ExtractionRegistryContract;
  targetScopeId: string;
  sourceDocumentId: string | null;
  input: RegistryCheckInput;
}

/**
 * Canonical lifecycle identity for a manual registry request.
 *
 * Valid inputs use the shared Edge/backend request normalizer, including its
 * registration-number normalization and Current/Legacy body distinction. An
 * invalid prefill is still fingerprinted field-for-field so a user can repair
 * it in the form without two distinct extraction subjects sharing UI state.
 */
export function createFirmenakteRequestFingerprint({
  extractionContract,
  targetScopeId,
  sourceDocumentId,
  input,
}: FirmenakteRequestFingerprintInput): string {
  const payload = buildRegistryEdgeRequestPayload(input);
  const built = buildVersionedUpstreamBody(
    payload as unknown as Record<string, unknown>,
    payload.registry_contract_version,
  );
  const requestIdentity = built.ok
    ? normalizedUpstreamIdentity(built.body)
    : ["invalid-prefill", createRegistryInputFingerprint(input)];

  return JSON.stringify([
    "firmenakte-subject-v1",
    extractionContract,
    payload.registry_contract_version,
    targetScopeId,
    sourceDocumentId,
    requestIdentity,
  ]);
}
