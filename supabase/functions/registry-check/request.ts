/** Pure request/response mapping for the registry-check Edge function. */

import {
  parseRegistryCheckPayload,
  REGISTRY_CONTRACT_CURRENT,
  REGISTRY_CONTRACT_LEGACY,
  type RegistryContractVersion,
  type RegistryEdgeSuccess,
  type RegistryRequestScope,
  registryResponseMatchesScope,
} from "../_shared/registry_contract.ts";

// Exact max lengths from ExtractedCompanyData / RegistryCheckRequest.
const FIELD_LIMITS = {
  company_name: 300,
  extracted_registration_number: 64,
  lookup_registration_number: 64,
  legal_form: 80,
  address: 300,
  seat: 120,
  status: 80,
  requested_target_entity_id: 300,
  requested_source_document_id: 300,
} as const;

function containsAsciiControlCharacter(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0);
    if (codePoint !== undefined && (codePoint <= 0x1f || codePoint === 0x7f)) {
      return true;
    }
  }
  return false;
}

const INPUT_FIELDS = new Set([
  ...Object.keys(FIELD_LIMITS),
  "managing_directors",
]);

export interface ExtractedCompanyBody {
  company_name: string | null;
  registration_number: string | null;
  legal_form: string | null;
  address: string | null;
  seat: string | null;
  status: string | null;
  managing_directors?: string[];
}

export interface LegacyUpstreamBody {
  lookup_registration_number: string | null;
  company: ExtractedCompanyBody;
}

export interface CurrentUpstreamBody extends LegacyUpstreamBody {
  target_entity_id: string | null;
  source_document_id: string | null;
  requested_target_entity_id: string | null;
  requested_source_document_id: string | null;
}

export type UpstreamBody = CurrentUpstreamBody | LegacyUpstreamBody;

export type BuildResult =
  | { ok: true; body: UpstreamBody; scope: RegistryRequestScope }
  | {
    ok: false;
    code: "invalid_input";
    reason: "missing_company" | "invalid_registration_number" | "invalid_field";
  };

export type VersionedBuildResult =
  | {
    ok: true;
    body: UpstreamBody;
    scope: RegistryRequestScope;
    contractVersion: RegistryContractVersion;
  }
  | Exclude<BuildResult, { ok: true }>
  | {
    ok: false;
    code: "not_configured";
    reason: "contract_mismatch";
  };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizeString(
  value: unknown,
  maxLength: number,
): string | null | false {
  if (value == null) return null;
  if (typeof value !== "string") return false;
  if ([...value].length > maxLength || containsAsciiControlCharacter(value)) {
    return false;
  }
  return value.trim() ? value : null;
}

function sanitizeStringList(value: unknown): string[] | undefined | false {
  // Omission is meaningful: Pydantic owns the default_factory. Do not invent
  // an empty list at either frontend boundary. An explicit null remains
  // invalid for list[str].
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) return false;
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || containsAsciiControlCharacter(item)) {
      return false;
    }
    result.push(item);
  }
  return result;
}

/**
 * Validates only the editable lookup identifier. The extracted document value
 * is forwarded unchanged.
 */
export function sanitizeLookupNumber(
  value: string | null,
): string | null | false {
  if (!value) return null;
  if (
    typeof value !== "string" ||
    [...value].length > FIELD_LIMITS.lookup_registration_number ||
    containsAsciiControlCharacter(value)
  ) return false;
  // Exact provider-path grammar from normalize_firmenakte_lookup_fnr(): an
  // optional FN prefix, any leading zeros, then 1–9 significant decimal
  // digits beginning with 1, optional space and one check letter. Whitespace
  // inside the significant digits is deliberately not accepted.
  const match = /^\s*(?:FN\s*)?0*([1-9]\d{0,8})\s*([a-z])\s*$/i.exec(value);
  if (!match) return false;
  return `${match[1]}${match[2].toLowerCase()}`;
}

/**
 * `current-v2` is pinned to the authorized backend commit. A legacy backend
 * must be opted into explicitly; no speculative 422-and-retry probe is used.
 */
export function resolveRegistryContractVersion(
  value: string | undefined,
): RegistryContractVersion | null {
  if (value == null || value.trim() === "") return REGISTRY_CONTRACT_CURRENT;
  if (
    value === REGISTRY_CONTRACT_CURRENT || value === REGISTRY_CONTRACT_LEGACY
  ) return value;
  return null;
}

export function buildUpstreamBody(
  parsed: Record<string, unknown>,
  contractVersion: RegistryContractVersion,
): BuildResult {
  if (!Object.keys(parsed).every((field) => INPUT_FIELDS.has(field))) {
    return { ok: false, code: "invalid_input", reason: "invalid_field" };
  }

  const cleaned: Record<keyof typeof FIELD_LIMITS, string | null> = {
    company_name: null,
    extracted_registration_number: null,
    lookup_registration_number: null,
    legal_form: null,
    address: null,
    seat: null,
    status: null,
    requested_target_entity_id: null,
    requested_source_document_id: null,
  };
  for (
    const field of Object.keys(FIELD_LIMITS) as Array<keyof typeof FIELD_LIMITS>
  ) {
    const value = sanitizeString(parsed[field], FIELD_LIMITS[field]);
    if (value === false) {
      return { ok: false, code: "invalid_input", reason: "invalid_field" };
    }
    cleaned[field] = value;
  }

  const lookup = sanitizeLookupNumber(cleaned.lookup_registration_number);
  if (lookup === false) {
    return {
      ok: false,
      code: "invalid_input",
      reason: "invalid_registration_number",
    };
  }
  if (!cleaned.company_name && !lookup) {
    return { ok: false, code: "invalid_input", reason: "missing_company" };
  }
  const managingDirectors = sanitizeStringList(parsed.managing_directors);
  if (managingDirectors === false) {
    return { ok: false, code: "invalid_input", reason: "invalid_field" };
  }

  const scope: RegistryRequestScope = {
    requested_target_entity_id: cleaned.requested_target_entity_id,
    requested_source_document_id: cleaned.requested_source_document_id,
  };
  const legacyBody: LegacyUpstreamBody = {
    lookup_registration_number: lookup,
    company: {
      company_name: cleaned.company_name,
      registration_number: cleaned.extracted_registration_number,
      legal_form: cleaned.legal_form,
      address: cleaned.address,
      seat: cleaned.seat,
      status: cleaned.status,
      ...(managingDirectors !== undefined
        ? { managing_directors: managingDirectors }
        : {}),
    },
  };

  if (contractVersion === REGISTRY_CONTRACT_LEGACY) {
    // The old Pydantic request is closed. It must never see additive scope keys.
    // Since that response cannot prove binding, do not silently discard a
    // caller's requested scope and issue an unscoped provider request.
    if (
      scope.requested_target_entity_id || scope.requested_source_document_id
    ) {
      return { ok: false, code: "invalid_input", reason: "invalid_field" };
    }
    return { ok: true, body: legacyBody, scope };
  }

  return {
    ok: true,
    scope,
    body: {
      ...legacyBody,
      target_entity_id: scope.requested_target_entity_id,
      source_document_id: scope.requested_source_document_id,
      requested_target_entity_id: scope.requested_target_entity_id,
      requested_source_document_id: scope.requested_source_document_id,
    },
  };
}

/**
 * Validate the closed browser -> Edge envelope and bind it to the exact
 * backend contract configured by the Edge deployment. The discriminator is
 * removed before the still-closed backend request is built, so it can neither
 * drift from the lifecycle fingerprint nor leak into Pydantic's request body.
 */
export function buildVersionedUpstreamBody(
  parsed: Record<string, unknown>,
  configuredVersion: RegistryContractVersion,
): VersionedBuildResult {
  const requestedVersion = parsed.registry_contract_version;
  if (
    requestedVersion !== REGISTRY_CONTRACT_CURRENT &&
    requestedVersion !== REGISTRY_CONTRACT_LEGACY
  ) {
    return { ok: false, code: "invalid_input", reason: "invalid_field" };
  }
  if (requestedVersion !== configuredVersion) {
    return { ok: false, code: "not_configured", reason: "contract_mismatch" };
  }

  const requestFields = { ...parsed };
  delete requestFields.registry_contract_version;
  const built = buildUpstreamBody(requestFields, requestedVersion);
  if (built.ok === false) return built;
  return { ...built, contractVersion: requestedVersion };
}

/** Shared strict response boundary used before anything reaches the browser. */
export function validateUpstreamResponse(
  payload: unknown,
  expectedVersion: RegistryContractVersion,
  expectedScope: RegistryRequestScope,
): RegistryEdgeSuccess | null {
  const parsed = parseRegistryCheckPayload(payload);
  if (!parsed || parsed.contract_version !== expectedVersion) return null;
  if (parsed.contract_version === REGISTRY_CONTRACT_CURRENT) {
    return registryResponseMatchesScope(parsed.response, expectedScope)
      ? parsed
      : null;
  }
  // A legacy response cannot prove target/document binding. It is safe only
  // for an explicitly unscoped legacy extraction.
  if (
    expectedScope.requested_target_entity_id !== null ||
    expectedScope.requested_source_document_id !== null
  ) {
    return null;
  }
  return parsed;
}
