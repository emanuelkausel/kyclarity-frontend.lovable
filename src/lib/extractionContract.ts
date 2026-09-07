import { z } from "zod";
import {
  REGISTRY_CONTRACT_CURRENT,
  REGISTRY_CONTRACT_LEGACY,
  parseRegistryCheckPayload,
  type CurrentRegistryCheckResponse,
  type LegacyRegistryCheckResponse,
} from "../../supabase/functions/_shared/registry_contract.ts";

import {
  pythonCaseFold,
  pythonUnicode15AlphanumericOnly,
  pythonUnicode15Nfkc,
  pythonUnicode15WordTokens,
} from "./pythonCaseFold";

/*
 * Closed frontend representation of the public extraction DTOs in
 * kyclarity-backend@504be1d291fc1eaaa9e48288fcc00f7c837a1771.
 *
 * Backend source of truth:
 *   api/response_schemas.py
 *   services/registry/schemas.py
 *
 * Current and legacy payloads deliberately use separate schemas. A malformed
 * Current payload must never fall through into the legacy adapter.
 */

const nullableString = z.string().nullable().optional();
const nullableBoolean = z.boolean().nullable().optional();
const nullableNumber = z.number().nullable().optional();
const nonNegativeInteger = z.number().int().min(0);
const pydanticDateTimeString = z.string().datetime({ offset: true, local: true });
const nullablePydanticDateTimeString = pydanticDateTimeString.nullable().optional();

function isIsoCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= daysInMonth[month - 1];
}

const isoCalendarDateString = z.string().refine(isIsoCalendarDate, {
  message: "date must use a valid ISO YYYY-MM-DD calendar date",
});
const nullableIsoCalendarDateString = isoCalendarDateString.nullable().optional();

const closed = <T extends z.ZodRawShape>(shape: T) => z.object(shape).strict();

export const EvidenceReferenceSchema = closed({
  source_document_id: z.string(),
  source_file: z.string(),
  page: z.number().int().min(1),
  evidence_text: z.string(),
  extraction_method: z.string(),
  provenance_type: nullableString,
});

function deduplicateEvidenceReferencesOnInput(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  const seen = new Set<string>();
  return value.filter((reference) => {
    if (reference == null || typeof reference !== "object" || Array.isArray(reference)) {
      return true;
    }
    const record = reference as Record<string, unknown>;
    const key = JSON.stringify([
      record.source_document_id ?? null,
      record.source_file ?? null,
      record.page ?? null,
      record.evidence_text ?? null,
      record.extraction_method ?? null,
    ]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const EvidenceReferenceListSchema = z.preprocess(
  deduplicateEvidenceReferencesOnInput,
  z.array(EvidenceReferenceSchema),
);

export const StatusEventSchema = closed({
  status_type: nullableString,
  status: nullableString,
  event_date: nullableIsoCalendarDateString,
  source_document_id: nullableString,
  source_file: nullableString,
  page: z.number().int().min(1).nullable().optional(),
  evidence_text: nullableString,
  extraction_method: nullableString,
  evidence_references: EvidenceReferenceListSchema.optional(),
  confidence: nullableString,
});

export const StatusDetailsSchema = closed({
  events: z.array(StatusEventSchema).optional(),
  observed_statuses: z.array(z.string()).optional(),
  status_conflict: z.boolean().optional(),
  status_resolution: nullableString,
});

export const ConfidenceDimensionsSchema = closed({
  overall_confidence: nullableString,
  factual_confidence: nullableString,
  entity_factual_confidence: nullableString,
  relationship_factual_confidence: nullableString,
  structural_relationship_factual_confidence: nullableString,
  ubo_factual_confidence: nullableString,
  target_resolution_confidence: nullableString,
  target_entity_factual_confidence: nullableString,
  relationship_endpoint_resolution_confidence: nullableString,
  endpoint_resolution_confidence: nullableString,
  person_endpoint_resolution_confidence: nullableString,
});

export const CurrentQualitySchema = closed({
  confidence: nullableString,
  degraded_mode: z.boolean().optional(),
  degraded_reasons: z.array(z.string()).optional(),
  evidence_strength: nullableString,
  evidence_coverage: nullableString,
  ambiguity_flags: z.array(z.string()).optional(),
  confidence_dimensions: ConfidenceDimensionsSchema.optional(),
  failure_categories: z.array(z.string()).optional(),
  scope: nullableString,
});

export const CurrentEntitySchema = closed({
  id: nullableString,
  type: nullableString,
  name: nullableString,
  display_name: nullableString,
  canonical_name: nullableString,
  jurisdiction: nullableString,
  registration_number: nullableString,
  address: nullableString,
  registered_seat: nullableString,
  registered_address: nullableString,
  status: nullableString,
  status_details: StatusDetailsSchema.nullable().optional(),
  source_document_id: nullableString,
  source_file: nullableString,
  page: z.number().int().min(1).nullable().optional(),
  evidence_text: nullableString,
  extraction_method: nullableString,
  evidence_references: EvidenceReferenceListSchema.optional(),
  confidence: nullableString,
  confidence_dimensions: ConfidenceDimensionsSchema.nullable().optional(),
  provenance: nullableString,
  ambiguity_flags: z.array(z.string()).optional(),
  legacy_id: nullableString,
  scope: nullableString,
});

export const CurrentRelationshipSchema = closed({
  id: nullableString,
  from: nullableString,
  to: nullableString,
  from_entity_id: nullableString,
  to_entity_id: nullableString,
  type: nullableString,
  ownership_percent: z.number().min(0).max(100).nullable().optional(),
  ownership_basis: nullableString,
  amount: z.number().min(0).nullable().optional(),
  paid_amount: z.number().min(0).nullable().optional(),
  currency: nullableString,
  amount_kind: nullableString,
  source_document_id: nullableString,
  source_file: nullableString,
  page: z.number().int().min(1).nullable().optional(),
  evidence_text: nullableString,
  extraction_method: nullableString,
  evidence_references: EvidenceReferenceListSchema.optional(),
  confidence: nullableString,
  resolution_status: nullableString,
  resolution_confidence: nullableString,
  confidence_dimensions: ConfidenceDimensionsSchema.nullable().optional(),
  is_structural: nullableBoolean,
  category: nullableString,
  provenance: nullableString,
  ambiguity_flags: z.array(z.string()).optional(),
  legacy_id: nullableString,
  scope: nullableString,
});

export const TargetCandidateSchema = closed({
  entity_id: nullableString,
  target_entity_id: nullableString,
  target_scope_id: nullableString,
  source_document_ids: z.array(z.string()).optional(),
  name: nullableString,
  registration_number: nullableString,
  confidence: nullableString,
});

export const CurrentGraphSchema = closed({
  target_entity_id: nullableString,
  target_resolution_status: nullableString,
  graph_type: nullableString,
  entity_resolution_confidence: nullableString,
  relationship_resolution_confidence: nullableString,
  target_candidates: z.array(TargetCandidateSchema).optional(),
  global_graph_status: nullableString,
  connected_subgraph_only: z.boolean().optional(),
  confidence_dimensions: ConfidenceDimensionsSchema.optional(),
});

export const UboItemSchema = closed({
  person_name: nullableString,
  canonical_name: nullableString,
  total_effective_ownership_percent: z.number().min(0).max(100).nullable().optional(),
  control_basis: z.array(z.string()).optional(),
  chains: z.array(z.string()).optional(),
  is_fallback_ubo: z.boolean().optional(),
  confidence: nullableString,
  ubo_entity_id: nullableString,
  confidence_dimensions: ConfidenceDimensionsSchema.nullable().optional(),
});

export const UboChainSchema = closed({
  ubo_name: nullableString,
  path: z.array(z.string()).optional(),
  effective_ownership_percent: z.number().min(0).max(100).nullable().optional(),
  basis: nullableString,
});

export const AmbiguityDetailSchema = closed({
  code: z.string(),
  message: z.string(),
});

const CurrentUboAnalysisBaseSchema = closed({
  target_entity: nullableString,
  target_entity_id: nullableString,
  methodology_version: nullableString,
  ubo_list: z.array(UboItemSchema).optional(),
  ownership_ubos: z.array(UboItemSchema).optional(),
  foundation_ubos: z.array(UboItemSchema).optional(),
  control_ubos: z.array(UboItemSchema).optional(),
  fallback_ubos: z.array(UboItemSchema).optional(),
  fallback_candidates: z.array(UboItemSchema).optional(),
  direct_ownership_layer_complete: z.boolean().optional(),
  ultimate_ownership_chain_complete: z.boolean().optional(),
  resolved_direct_ownership_percent: z.number().min(0).max(100.5).optional(),
  resolved_ultimate_ownership_percent: z.number().min(0).max(100.5).optional(),
  unresolved_upstream_entities: z.array(z.string()).optional(),
  ubo_resolution_status: z.enum([
    "determined",
    "partial",
    "unresolved",
    "fallback_candidate",
    "historical_only",
    "not_applicable",
  ]).optional(),
  chains: z.array(UboChainSchema).optional(),
  notes: z.array(z.string()).optional(),
  unresolved_ambiguities: z.array(z.string()).optional(),
  ambiguous_entities: z.array(z.string()).optional(),
  ambiguous_edges: z.array(z.string()).optional(),
  unresolved_percentages: z.array(z.string()).optional(),
  unresolved_directions: z.array(z.string()).optional(),
  unsupported_regions: z.array(z.string()).optional(),
  weak_evidence_flags: z.array(z.string()).optional(),
  ambiguity_details: z.array(AmbiguityDetailSchema).optional(),
});

export const CurrentUboAnalysisSchema = CurrentUboAnalysisBaseSchema.superRefine(
  (value, context) => {
    const supplied = (field: string) => Object.prototype.hasOwnProperty.call(value, field);
    const directComplete = value.direct_ownership_layer_complete ?? false;
    const ultimateComplete = value.ultimate_ownership_chain_complete ?? false;
    const resolvedDirect = value.resolved_direct_ownership_percent ?? 0;
    const resolvedUltimate = value.resolved_ultimate_ownership_percent ?? 0;
    const unresolvedUpstream = value.unresolved_upstream_entities ?? [];

    if (supplied("direct_ownership_layer_complete") && directComplete &&
      !(resolvedDirect >= 99.5 && resolvedDirect <= 100.5)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["direct_ownership_layer_complete"],
        message: "complete direct ownership requires resolved direct ownership near 100 percent",
      });
    }

    if (supplied("ultimate_ownership_chain_complete") && ultimateComplete) {
      if (!directComplete) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["ultimate_ownership_chain_complete"],
          message: "complete ultimate ownership requires a complete direct ownership layer",
        });
      }
      if (!(resolvedUltimate >= 99.5 && resolvedUltimate <= 100.5)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["resolved_ultimate_ownership_percent"],
          message: "complete ultimate ownership requires resolved ultimate ownership near 100 percent",
        });
      }
      if (unresolvedUpstream.length > 0) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["unresolved_upstream_entities"],
          message: "complete ultimate ownership cannot contain unresolved upstream entities",
        });
      }
    }

    // Historical stored payloads may omit this additive state entirely.
    if (!supplied("ubo_resolution_status")) return;

    const finalizedLists = [
      value.ubo_list,
      value.ownership_ubos,
      value.foundation_ubos,
      value.control_ubos,
      value.fallback_ubos,
    ];
    const hasFinalizedUbo = finalizedLists.some((items) => (items?.length ?? 0) > 0);
    const candidates = value.fallback_candidates ?? [];
    const hasCandidates = candidates.length > 0;
    const resolution = value.ubo_resolution_status;

    if (resolution === "fallback_candidate") {
      if (!hasCandidates) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["fallback_candidates"],
          message: "fallback_candidate resolution requires at least one fallback candidate",
        });
      }
      if (hasFinalizedUbo || (value.chains?.length ?? 0) > 0) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["ubo_resolution_status"],
          message: "fallback_candidate resolution cannot expose finalized UBO conclusions",
        });
      }
      if (candidates.some((candidate) => candidate.is_fallback_ubo === true)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["fallback_candidates"],
          message: "fallback candidates cannot be marked as finalized fallback UBOs",
        });
      }
    } else if (resolution !== "historical_only" && hasCandidates) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["fallback_candidates"],
        message: "fallback candidates require fallback_candidate or historical_only resolution",
      });
    }

    if (resolution === "determined") {
      const hasCategorizedFinalBasis = [
        value.ownership_ubos,
        value.foundation_ubos,
        value.control_ubos,
      ].some((items) => (items?.length ?? 0) > 0);
      if (!hasCategorizedFinalBasis) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["ubo_resolution_status"],
          message: "determined resolution requires a categorized final UBO basis",
        });
      }
      const completenessFields = [
        "direct_ownership_layer_complete",
        "ultimate_ownership_chain_complete",
        "resolved_direct_ownership_percent",
        "resolved_ultimate_ownership_percent",
        "unresolved_upstream_entities",
      ];
      if (
        (value.ownership_ubos?.length ?? 0) > 0 &&
        completenessFields.some(supplied) &&
        !ultimateComplete
      ) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["ultimate_ownership_chain_complete"],
          message: "determined ownership basis requires a complete ultimate ownership chain",
        });
      }
    }

    if ((resolution === "determined" || resolution === "partial") &&
      (value.ubo_list?.length ?? 0) === 0) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["ubo_list"],
        message: `${resolution} resolution requires a finalized UBO list`,
      });
    }
    if (resolution === "unresolved" &&
      (hasFinalizedUbo || (value.chains?.length ?? 0) > 0)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["ubo_resolution_status"],
        message: "unresolved resolution cannot expose finalized UBO conclusions or chains",
      });
    }
    if (resolution === "not_applicable" && (
      hasFinalizedUbo || hasCandidates || (value.chains?.length ?? 0) > 0 ||
      directComplete || ultimateComplete || resolvedDirect !== 0 || resolvedUltimate !== 0 ||
      unresolvedUpstream.length > 0
    )) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["ubo_resolution_status"],
        message: "not_applicable resolution cannot expose UBO conclusions",
      });
    }
  },
);

const PublicProcessingErrorCodeSchema = z.enum([
  "bad_request",
  "unauthorized",
  "conflict",
  "payload_too_large",
  "unsupported_media_type",
  "validation_error",
  "rate_limited",
  "internal_server_error",
  "upstream_error",
  "upstream_unavailable",
  "upstream_timeout",
  "http_error",
  "processing_error",
  "processing_interrupted",
  "incompatible_result",
  "job_spool_missing",
]);

const PublicProcessingErrorMessageSchema = z.enum([
  "Request could not be processed.",
  "Authentication failed.",
  "The request conflicts with the current processing mode.",
  "The uploaded payload exceeds the maximum allowed size.",
  "The uploaded file type is not supported.",
  "Invalid request payload.",
  "The request rate limit was exceeded.",
  "Internal server error.",
  "Upstream document processing failed.",
  "Upstream document processing is unavailable.",
  "Upstream document processing timed out.",
  "Request failed.",
  "Document processing failed.",
  "Processing was interrupted before completion.",
  "Stored extraction result is incompatible with the current response schema.",
  "Queued job input was no longer available.",
  "No files uploaded.",
  "Uploaded file is missing a filename.",
  "Uploaded file is empty.",
  "Uploaded file exceeds the maximum allowed size.",
  "Uploaded file has an unsupported file type.",
  "Uploaded file has an unsupported content type.",
  "Failed to read uploaded file.",
  "Uploaded image is invalid or corrupted.",
  "Uploaded PDF is invalid or could not be rendered.",
  "No extractable content found in uploaded files.",
  "No processable document content found.",
  "Document processing timed out.",
  "Identity-document debug extraction stages are disabled.",
  "Unsupported debug stage.",
  "Invalid or missing credential.",
  "Credential disabled.",
  "Forbidden: insufficient scope.",
  "Invalid or missing debug token.",
  "Not found.",
  "Job not found.",
  "Forbidden: cannot access another client's job.",
  "Rate limit exceeded.",
  "Daily quota exceeded.",
  "Too many concurrent jobs for this client.",
  "Runtime state backend unavailable.",
  "Runtime job backend unavailable.",
  "Authenticated client context missing.",
  "Upstream input was withheld by the privacy guard.",
  "No extractable content was found for this upload.",
  "No safe high-signal inputs remained after routing and minimization.",
  "Upstream extraction returned no usable entities or relationships.",
  "Local document processing failed for this upload.",
]);

export const ProcessingErrorSchema = closed({
  code: PublicProcessingErrorCodeSchema,
  message: PublicProcessingErrorMessageSchema,
  stage: z.enum([
    "pipeline",
    "entity_extraction",
    "document_ingestion",
    "document_processing",
    "response_serialization",
    "multimodal_guardrails",
  ]).nullable().optional(),
  type: z.enum([
    "timeout",
    "upstream_timeout",
    "connection",
    "rate_limit",
    "invalid_response",
    "circuit_open",
    "http_error",
    "privacy_guard",
    "processing_failure",
    "local_processing_failure",
    "content_insufficiency",
    "minimization_starvation",
    "interrupted",
    "spool_missing",
    "result_validation_error",
  ]).nullable().optional(),
  upstream_service: z.enum(["openai", "pipeline"]).nullable().optional(),
  request_id: z.string().regex(/^[A-Za-z0-9_.:-]{1,160}$/).nullable().optional(),
  failure_category: z.enum([
    "availability_failure",
    "upstream_availability",
    "timeout",
    "rate_limit",
    "transient_provider_error",
    "malformed_response",
    "content_insufficiency",
    "content_failure",
    "minimization_starvation",
    "local_preprocessing_failure",
    "runtime_interruption",
    "unknown_failure",
  ]).nullable().optional(),
  retryable: nullableBoolean,
  upstream_status_code: z.number().int().min(400).max(599).nullable().optional(),
  // The projector only emits the deployment's configured OPENAI_MODEL, but
  // that setting is deliberately environment-configurable in the pinned
  // backend. The public DTO is therefore string | None, not a model literal.
  model: z.string().nullable().optional(),
  retry_attempt: nonNegativeInteger.max(100).nullable().optional(),
  execution_mode: z.enum([
    "direct",
    "single_call",
    "sequential_chart_tiles",
    "sequential_multimodal",
    "grouped_multimodal",
    "bounded_parallel_chunks",
    "no_upstream_call",
    "multimodal",
    "text",
    "local_document_isolation",
  ]).nullable().optional(),
  timeout_profile: z.enum([
    "compatibility_default",
    "multimodal_chart_async",
    "multimodal_conservative",
    "chunked_text",
    "single_text",
  ]).nullable().optional(),
  source_document_id: z.string().regex(/^(?:document|doc)[_.:-][A-Za-z0-9_.:-]{1,151}$/).nullable().optional(),
});

export const DegradedSchema = closed({
  upstream_failure: z.boolean().optional(),
  content_failure: z.boolean().optional(),
  minimization_starvation: z.boolean().optional(),
  preprocessing_failure: z.boolean().optional(),
  failure_categories: z.array(z.string()).optional(),
});

export const PagesByClassSchema = closed({
  corporate: nonNegativeInteger.optional(),
  identity: nonNegativeInteger.optional(),
  other: nonNegativeInteger.optional(),
});

export const RoutingSchema = closed({
  pipelines_executed: z.array(z.enum(["corporate", "identity", "other"])).optional(),
  pages_by_class: PagesByClassSchema.optional(),
});

/* --------------------------- registry contract --------------------------- */

const NormalizedFieldSchema = z.enum([
  "company_registration_number",
  "company_name",
  "legal_form",
  "registered_address_or_seat",
  "company_status",
  "managing_director_name",
  "company.registration_number",
  "company.name",
  "company.legal_form",
  "company.status",
  "company.registered_address",
  "company.managing_director",
]);

const SourceAuthoritySchema = z.enum(["official", "commercial", "secondary", "derived", "unknown"]);

export const SourceIdentitySchema = closed({
  source_id: z.string(),
  category: z.enum([
    "uploaded_official_document",
    "uploaded_non_official_document",
    "deterministic_parser",
    "llm_extraction",
    "commercial_registry_aggregator",
    "secondary_public_website",
    "official_registry",
    "mock_test",
  ]),
  provider_name: nullableString,
  authority: SourceAuthoritySchema,
  retrieval_method: z.string(),
  source_record_reference: nullableString,
  environment: z.enum(["production", "test", "mock"]).optional(),
});

export const EvidenceLocatorSchema = closed({
  page_number: z.number().int().nullable().optional(),
  field_path: nullableString,
  record_identifier: nullableString,
});

export const ObservationMetadataSchema = closed({
  jurisdiction: nullableString,
  language: nullableString,
  extractor_version: nullableString,
  correlation_id: nullableString,
});

export const SourceObservationSchema = closed({
  observation_id: z.string(),
  normalized_field: NormalizedFieldSchema,
  normalized_value: z.union([z.string(), z.number(), z.boolean(), z.null()]),
  display_value: nullableString,
  value_type: z.enum(["string", "integer", "number", "boolean"]).optional(),
  source: SourceIdentitySchema,
  retrieved_at: pydanticDateTimeString,
  effective_at: nullablePydanticDateTimeString,
  extraction_method: z.string(),
  extraction_confidence: nullableNumber,
  entity_match_confidence: nullableNumber,
  evidence_locator: EvidenceLocatorSchema.nullable().optional(),
  expires_at: nullablePydanticDateTimeString,
  metadata: ObservationMetadataSchema.nullable().optional(),
});

export const SourceSnapshotSchema = closed({
  snapshot_id: z.string(),
  source: SourceIdentitySchema,
  subject_entity_reference: z.string(),
  retrieved_at: pydanticDateTimeString,
  effective_at: nullablePydanticDateTimeString,
  observations: z.array(SourceObservationSchema).optional(),
  availability: z.enum(["available", "partial", "unavailable"]).optional(),
  missing_fields: z.array(NormalizedFieldSchema).optional(),
  failure_classification: z
    .enum([
      "not_configured",
      "not_found",
      "timeout",
      "access_denied",
      "unauthorized",
      "rate_limited",
      "provider_unavailable",
      "provider_error",
      "invalid_response",
      "unexpected_provider_response",
      "unsupported_schema",
      "incomplete_identity",
      "unknown",
    ])
    .nullable()
    .optional(),
});

export const ContradictionSchema = closed({
  normalized_field: NormalizedFieldSchema,
  observation_references: z.array(z.string()),
  source_authorities: z.array(
    closed({ source_id: z.string(), authority: SourceAuthoritySchema }),
  ),
  comparison_type: z.enum([
    "agreement",
    "missing_from_one_source",
    "value_mismatch",
    "temporal_difference",
    "identity_ambiguity",
    "stale_observation",
    "source_unavailable",
    "incomparable_values",
  ]),
  materiality: z.enum(["informational", "review", "material"]),
  temporal_relationship: z.enum(["same_effective_time", "different_effective_time", "unknown"]),
  resolution_status: z.enum([
    "unresolved",
    "no_action_required",
    "resolved_by_explicit_policy",
    "resolved_by_user_decision",
  ]),
  reason_code: nullableString,
  recommended_escalation: z.enum([
    "no_action_required",
    "manual_review_recommended",
    "authoritative_verification_recommended",
    "unresolved",
  ]),
});

export const CompanyFactLayerSchema = closed({
  // CompanyFactLayer accepts null as Pydantic input, but every null field is
  // excluded by model_dump(mode="json"). This boundary consumes that
  // materialized wire representation, so a present value must be a string.
  company_name: z.string().max(300).optional(),
  registration_number: z.string().max(64).optional(),
  legal_form: z.string().max(80).optional(),
  status: z.string().max(80).optional(),
  address_or_seat: z.string().max(300).optional(),
});

export const RegistrySubjectSchema = closed({
  // CorporateTarget.registry_subject is serialized from
  // ExtractedCompanyData.model_dump(mode="json"); all seven keys, including
  // the default_factory list, are therefore present whenever the subject is
  // non-null.
  company_name: z.string().max(300).nullable(),
  registration_number: z.string().max(64).nullable(),
  legal_form: z.string().max(80).nullable(),
  address: z.string().max(300).nullable(),
  seat: z.string().max(120).nullable(),
  status: z.string().max(80).nullable(),
  managing_directors: z.array(z.string()),
});

export const RegistryCompanySchema = closed({
  company_name: z.string().max(300),
  registration_number: z.string().max(64).nullable(),
  legal_form: z.string().max(80).nullable(),
  address: z.string().max(300).nullable(),
  seat: z.string().max(120).nullable(),
  status: z.string().max(80).nullable(),
  managing_directors: z.array(z.string()),
});

export const FieldComparisonSchema = closed({
  field_name: z.string(),
  extracted_value: z.union([z.string(), z.array(z.string()), z.null()]).optional(),
  registry_value: z.union([z.string(), z.array(z.string()), z.null()]).optional(),
  status: z.enum(["confirmed", "mismatch", "missing_in_extraction", "missing_in_registry"]),
});

/**
 * One exact registry boundary for Edge, embedded Current, Legacy and export
 * revalidation. No Zod defaults or optional projection may create a second,
 * weaker interpretation of services/registry/schemas.py.
 */
export const CurrentRegistryCheckSchema = z.custom<CurrentRegistryCheckResponse>(
  (value) => parseRegistryCheckPayload(value)?.contract_version === REGISTRY_CONTRACT_CURRENT,
  { message: "invalid materialized Current RegistryCheckResult" },
);

export const LegacyRegistryCheckSchema = z.custom<LegacyRegistryCheckResponse>(
  (value) => parseRegistryCheckPayload(value)?.contract_version === REGISTRY_CONTRACT_LEGACY,
  { message: "invalid materialized Legacy RegistryCheckResult" },
);

export const RegistryCheckSchema = z.union([
  CurrentRegistryCheckSchema,
  LegacyRegistryCheckSchema,
]);

export const AIReviewFindingSchema = closed({
  fact_category: z.enum([
    "document_type",
    "date_binding",
    "person_or_shareholder",
    "ownership_or_contribution",
    "capital_or_payment",
    "registration_number",
    "role",
  ]),
  review_result: z.enum([
    "potential_missing_fact",
    "potential_mismatch",
    "insufficient_evidence",
  ]),
  source_document_id: z.string().min(1).max(300),
  page_number: z.number().int().min(1),
  extracted_fact_path: z.enum([
    "document_class",
    "issued_at",
    "as_of_date",
    "registration_date",
    "is_historical",
    "freshness_status",
    "entities",
    "entities.name",
    "entities.registration_number",
    "entities.legal_form",
    "entities.registered_seat",
    "entities.share_capital",
    "relationships",
    "relationships.type",
    "relationships.ownership_percent",
    "relationships.ownership_amount",
    "relationships.paid_amount",
    "graph.target_entity_id",
    "graph.target_resolution_status",
    "quality.ambiguity_flags",
  ]).nullable(),
  summary: z.string().min(1).max(400),
});

export const AIReviewSourceSchema = closed({
  source_document_id: z.string().min(1).max(300),
  reviewed_pages: z.array(z.number().int().min(1)),
});

const AIDocumentReviewBaseSchema = closed({
  method: z.literal("openai_document_review_v1"),
  execution_status: z.enum(["completed", "partial", "not_executed", "failed"]),
  outcome: z.enum([
    "no_supported_discrepancy",
    "attention_required",
    "inconclusive",
  ]),
  sources: z.array(AIReviewSourceSchema),
  findings: z.array(AIReviewFindingSchema),
  reason: z.enum([
    "disabled",
    "job_review_budget_exhausted",
    "extraction_incomplete",
    "no_safe_relevant_text",
    "upstream_unavailable",
    "privacy_guard",
    "invalid_upstream_response",
    "partial_document_reviews",
  ]).nullable(),
});

export const AIDocumentReviewSchema = AIDocumentReviewBaseSchema.superRefine(
  (value, context) => {
    const incomplete = value.execution_status !== "completed";
    if (incomplete !== (value.reason != null)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["reason"],
        message: "AI document review status and reason must agree",
      });
    }
    if (["not_executed", "failed"].includes(value.execution_status) &&
      value.outcome !== "inconclusive") {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["outcome"],
        message: "non-executed AI document review must be inconclusive",
      });
    }
    if (value.execution_status === "partial" &&
      value.outcome === "no_supported_discrepancy") {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["outcome"],
        message: "partial AI document review cannot report no discrepancy",
      });
    }
    if ((value.outcome === "attention_required") !== (value.findings.length > 0)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["findings"],
        message: "AI document review findings and outcome must agree",
      });
    }
    const pages = new Set(
      value.sources.flatMap((source) =>
        source.reviewed_pages.map((page) => `${source.source_document_id}\u0000${page}`)
      ),
    );
    if (["completed", "partial"].includes(value.execution_status) && pages.size === 0) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["sources"],
        message: "completed or partial AI document review requires a reviewed page",
      });
    }
    for (const [index, finding] of value.findings.entries()) {
      if (!pages.has(`${finding.source_document_id}\u0000${finding.page_number}`)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["findings", index, "source_document_id"],
          message: "AI document finding must reference a reviewed source page",
        });
      }
    }
  },
);

/* -------------------------- result component DTOs ------------------------- */

export const CorporateTargetAliasSchema = closed({
  name: z.string(),
  source_document_id: z.string(),
});

const CorporateTargetBaseSchema = closed({
  target_entity_id: z.string(),
  target_scope_id: nullableString,
  source_document_ids: z.array(z.string()).optional(),
  aliases: z.array(CorporateTargetAliasSchema).optional(),
  entities: z.array(CurrentEntitySchema).optional(),
  relationships: z.array(CurrentRelationshipSchema).optional(),
  graph: CurrentGraphSchema.optional(),
  ubo_analysis: CurrentUboAnalysisSchema.optional(),
  quality: CurrentQualitySchema.optional(),
  registry_subject: RegistrySubjectSchema.nullable().optional(),
  registry_check: CurrentRegistryCheckSchema.nullable().optional(),
  ai_document_review: AIDocumentReviewSchema.nullable().optional(),
  result_status: z.enum(["complete", "partial", "review", "failed"]).nullable().optional(),
});

export const CorporateTargetSchema = CorporateTargetBaseSchema.superRefine(
  (value, context) => {
    const ubo = value.ubo_analysis ?? {};
    const uboFieldSupplied = (field: string) =>
      Object.prototype.hasOwnProperty.call(ubo, field);
    const resolutionIncomplete = uboFieldSupplied("ubo_resolution_status") &&
      ["partial", "unresolved", "fallback_candidate", "historical_only"]
        .includes(ubo.ubo_resolution_status ?? "");
    const unresolvedUpstream = uboFieldSupplied("unresolved_upstream_entities") &&
      (ubo.unresolved_upstream_entities?.length ?? 0) > 0;
    const hasOwnershipBasis = (ubo.ownership_ubos?.length ?? 0) > 0 ||
      (ubo.ubo_list ?? []).some((item) =>
        (item.control_basis ?? []).some((basis) =>
          basis === "direct_ownership" || basis === "indirect_ownership"
        )
      );
    const ownershipChainIncomplete = hasOwnershipBasis &&
      uboFieldSupplied("ultimate_ownership_chain_complete") &&
      ubo.ultimate_ownership_chain_complete !== true;
    if (value.ai_document_review) {
      const allowedSources = new Set(value.source_document_ids ?? []);
      for (const [index, source] of value.ai_document_review.sources.entries()) {
        if (!allowedSources.has(source.source_document_id)) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["ai_document_review", "sources", index, "source_document_id"],
            message: "target AI review must reference a target source document",
          });
        }
      }
    }
    if (value.registry_check) {
      const parsed = parseRegistryCheckPayload(value.registry_check);
      const response = parsed?.contract_version === REGISTRY_CONTRACT_CURRENT
        ? parsed.response
        : null;
      const sourceIds = value.source_document_ids ?? [];
      const expectedSource = sourceIds.length === 1 ? sourceIds[0] : null;
      if (!value.target_scope_id || !response ||
        response.requested_target_entity_id !== value.target_scope_id ||
        response.requested_source_document_id !== expectedSource ||
        response.scope_binding_status !== "server_bound") {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["registry_check"],
          message: "target registry check must match the server-bound target scope",
        });
      }
    }
    if (!(resolutionIncomplete || unresolvedUpstream || ownershipChainIncomplete)) return;

    if (Object.prototype.hasOwnProperty.call(value, "result_status") &&
      value.result_status === "complete") {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["result_status"],
        message: "incomplete UBO resolution cannot have complete target status",
      });
    }
    const quality = value.quality ?? {};
    if (Object.prototype.hasOwnProperty.call(quality, "evidence_coverage") &&
      quality.evidence_coverage === "complete") {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["quality", "evidence_coverage"],
        message: "incomplete UBO resolution cannot have complete evidence coverage",
      });
    }
    if (Object.prototype.hasOwnProperty.call(quality, "confidence") &&
      quality.confidence === "high") {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["quality", "confidence"],
        message: "incomplete UBO resolution cannot have high overall confidence",
      });
    }
  },
);

const CorporateDocumentBaseSchema = closed({
  source_document_id: z.string(),
  source_file: nullableString,
  document_class: nullableString,
  document_kind: nullableString,
  issued_at: nullableIsoCalendarDateString,
  as_of_date: nullableIsoCalendarDateString,
  registration_date: nullableIsoCalendarDateString,
  is_historical: z.boolean().optional(),
  freshness_status: z.enum([
    "current",
    "stale",
    "historical",
    "future_dated",
    "unknown",
  ]).nullable().optional(),
  freshness_age_days: nonNegativeInteger.nullable().optional(),
  source_label: nullableString,
  pipeline: nullableString,
  target_entity_ids: z.array(z.string()).optional(),
  target_scope_ids: z.array(z.string()).optional(),
  quality: CurrentQualitySchema.nullable().optional(),
  processing_errors: z.array(ProcessingErrorSchema).optional(),
  ai_document_review: AIDocumentReviewSchema.nullable().optional(),
});

export const CorporateDocumentSchema = CorporateDocumentBaseSchema.superRefine(
  (value, context) => {
    const supplied = (field: string) => Object.prototype.hasOwnProperty.call(value, field);
    for (const [index, source] of (value.ai_document_review?.sources ?? []).entries()) {
      if (source.source_document_id !== value.source_document_id) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["ai_document_review", "sources", index, "source_document_id"],
          message: "document AI review must reference its own source document",
        });
      }
    }
    const classIsFormation = value.document_class === "formation_deed";
    const kindIsFormation = value.document_kind === "formation_deed";
    if (supplied("document_class") && supplied("document_kind") &&
      classIsFormation !== kindIsFormation) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["document_kind"],
        message: "formation document_class and document_kind must agree",
      });
    }

    const formationIsExplicit =
      (supplied("document_class") && classIsFormation) ||
      (supplied("document_kind") && kindIsFormation);
    if (formationIsExplicit) {
      if (supplied("is_historical") && value.is_historical !== true) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["is_historical"],
          message: "formation documents must be historical",
        });
      }
      if (supplied("freshness_status") && value.freshness_status !== "historical") {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["freshness_status"],
          message: "formation documents must have historical freshness",
        });
      }
    }

    if (supplied("is_historical") && supplied("freshness_status")) {
      if (value.is_historical === true && value.freshness_status === "current") {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["freshness_status"],
          message: "historical documents cannot have current freshness",
        });
      }
      if (value.is_historical !== true && value.freshness_status === "historical") {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["freshness_status"],
          message: "current documents cannot have historical freshness",
        });
      }
    }
  },
);

export const CorporateDossierResultCountsSchema = closed({
  complete: nonNegativeInteger.optional(),
  partial: nonNegativeInteger.optional(),
  review: nonNegativeInteger.optional(),
  failed: nonNegativeInteger.optional(),
});

export const CorporateDossierConfidenceCountsSchema = closed({
  high: nonNegativeInteger.optional(),
  medium: nonNegativeInteger.optional(),
  low: nonNegativeInteger.optional(),
  unknown: nonNegativeInteger.optional(),
});

const CorporateDossierBaseSchema = closed({
  scope: z.literal("all_documents").optional(),
  source_document_ids: z.array(z.string()).optional(),
  target_entity_ids: z.array(z.string()).optional(),
  target_scope_ids: z.array(z.string()).optional(),
  unresolved_source_document_ids: z.array(z.string()).optional(),
  target_count: nonNegativeInteger.optional(),
  entity_count: nonNegativeInteger.optional(),
  relationship_count: nonNegativeInteger.optional(),
  result_scope_count: nonNegativeInteger.optional(),
  result_status: z.enum([
    "complete",
    "partial",
    "review",
    "failed",
    "mixed",
    "empty",
  ]).optional(),
  result_counts: CorporateDossierResultCountsSchema.optional(),
  confidence_counts: CorporateDossierConfidenceCountsSchema.optional(),
});

function dossierResultStatusFromCounts(
  counts: z.infer<typeof CorporateDossierResultCountsSchema>,
): "complete" | "partial" | "review" | "failed" | "mixed" | "empty" {
  const populated = (["complete", "partial", "review", "failed"] as const)
    .filter((status) => (counts[status] ?? 0) > 0);
  if (populated.length === 0) return "empty";
  return populated.length === 1 ? populated[0] : "mixed";
}

export const CorporateDossierSchema = CorporateDossierBaseSchema.superRefine(
  (value, context) => {
    if (!Object.prototype.hasOwnProperty.call(value, "result_counts")) return;
    const counts = value.result_counts ?? {};
    const countedScopes = (counts.complete ?? 0) + (counts.partial ?? 0) +
      (counts.review ?? 0) + (counts.failed ?? 0);
    if (Object.prototype.hasOwnProperty.call(value, "result_scope_count") &&
      countedScopes !== value.result_scope_count) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["result_counts"],
        message: "dossier result_counts must sum to result_scope_count",
      });
    }
    if (Object.prototype.hasOwnProperty.call(value, "result_status") &&
      value.result_status !== dossierResultStatusFromCounts(counts)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["result_status"],
        message: "dossier result_status must summarize result_counts",
      });
    }
  },
);

const CorporateResultBaseSchema = closed({
  registry_check: CurrentRegistryCheckSchema.nullable().optional(),
  entities: z.array(CurrentEntitySchema).optional(),
  relationships: z.array(CurrentRelationshipSchema).optional(),
  graph: CurrentGraphSchema.optional(),
  ubo_analysis: CurrentUboAnalysisSchema.optional(),
  quality: CurrentQualitySchema.optional(),
  confidence: nullableString,
  degraded_mode: z.boolean().optional(),
  evidence_strength: nullableString,
  evidence_coverage: nullableString,
  ambiguity_flags: z.array(z.string()).optional(),
  targets: z.array(CorporateTargetSchema).optional(),
  documents: z.array(CorporateDocumentSchema).optional(),
  dossier: CorporateDossierSchema.nullable().optional(),
});

export const IdentityHolderSchema = closed({
  id: nullableString,
  name: nullableString,
  canonical_name: nullableString,
  jurisdiction: nullableString,
  birth_date: nullableIsoCalendarDateString,
  page: z.number().int().min(1).nullable().optional(),
  confidence_dimensions: ConfidenceDimensionsSchema.nullable().optional(),
});

export const IdentityDocumentSchema = closed({
  id: nullableString,
  name: nullableString,
  document_number: nullableString,
  jurisdiction: nullableString,
  issuing_authority: nullableString,
  page: z.number().int().min(1).nullable().optional(),
  confidence_dimensions: ConfidenceDimensionsSchema.nullable().optional(),
});

export const IdentityResultSchema = closed({
  holders: z.array(IdentityHolderSchema).optional(),
  documents: z.array(IdentityDocumentSchema).optional(),
  notes: z.array(z.string()).optional(),
  graph: CurrentGraphSchema.nullable().optional(),
  quality: CurrentQualitySchema.nullable().optional(),
  confidence: nullableString,
  degraded_mode: nullableBoolean,
  evidence_strength: nullableString,
  evidence_coverage: nullableString,
  ambiguity_flags: z.array(z.string()).optional(),
});

const OtherResultBaseSchema = closed({
  entities: z.array(CurrentEntitySchema).optional(),
  relationships: z.array(CurrentRelationshipSchema).optional(),
  ubo_analysis: CurrentUboAnalysisSchema.optional(),
  graph: CurrentGraphSchema.optional(),
  quality: CurrentQualitySchema.optional(),
  confidence: nullableString,
  degraded_mode: z.boolean().optional(),
  evidence_strength: nullableString,
  evidence_coverage: nullableString,
  ambiguity_flags: z.array(z.string()).optional(),
});

type CurrentEntity = z.infer<typeof CurrentEntitySchema>;
type CurrentRelationship = z.infer<typeof CurrentRelationshipSchema>;
type CurrentUboAnalysis = z.infer<typeof CurrentUboAnalysisSchema>;
type CurrentGraph = z.infer<typeof CurrentGraphSchema>;
type CorporateResult = z.infer<typeof CorporateResultBaseSchema>;
type CorporateTarget = z.infer<typeof CorporateTargetSchema>;

const UBO_CONCLUSION_FIELDS = [
  "target_entity",
  "target_entity_id",
  "ubo_list",
  "ownership_ubos",
  "foundation_ubos",
  "control_ubos",
  "fallback_ubos",
  "fallback_candidates",
  "chains",
] as const;

const UBO_PERSON_LIST_FIELDS = [
  "ubo_list",
  "ownership_ubos",
  "foundation_ubos",
  "control_ubos",
  "fallback_ubos",
  "fallback_candidates",
] as const;

function isMeaningful(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(isMeaningful);
  if (value != null && typeof value === "object") {
    return Object.values(value as Record<string, unknown>).some(isMeaningful);
  }
  if (typeof value === "string") return value.trim().length > 0;
  return Boolean(value);
}

function isMeaningfulCurrentComponent(value: unknown, fieldName?: string): boolean {
  // Pydantic's component decision excludes model defaults. The additive UBO
  // status is the first truthy default and must not turn an otherwise empty
  // Current projection into a substantive result.
  if (fieldName === "ubo_resolution_status" && value === "unresolved") return false;
  if (fieldName === "scope" && value === "all_documents") return false;
  if (fieldName === "result_status" && value === "empty") return false;
  if (Array.isArray(value)) return value.some((item) => isMeaningfulCurrentComponent(item));
  if (value != null && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>)
      .some(([key, item]) => isMeaningfulCurrentComponent(item, key));
  }
  if (typeof value === "string") return value.trim().length > 0;
  return Boolean(value);
}

/**
 * Mirrors the pinned backend's `_has_meaningful_content` decision after
 * Pydantic has materialized the selected result component.
 *
 * The wire schemas intentionally retain omission versus presence. Pydantic
 * excludes defaults before making this decision, so default-only objects such
 * as `ubo_analysis: { ubo_resolution_status: "unresolved" }` and
 * `dossier: {}` remain non-substantive.
 */
export function isSubstantiveCurrentComponent(
  _component: "corporate" | "identity" | "other",
  value: unknown,
): boolean {
  return isMeaningfulCurrentComponent(value);
}

function hasUboConclusion(ubo: CurrentUboAnalysis | null | undefined): boolean {
  if (ubo == null) return false;
  return UBO_CONCLUSION_FIELDS.some((field) => {
    const value = ubo[field];
    return value != null && (!Array.isArray(value) || value.length > 0);
  });
}

function unicodeCaseFold(value: unknown, normalizeCompatibility = true): string {
  const source = normalizeCompatibility
    ? pythonUnicode15Nfkc(String(value ?? ""))
    : String(value ?? "");
  return pythonCaseFold(source);
}

function normalizeName(value: unknown): string {
  return pythonUnicode15WordTokens(unicodeCaseFold(value));
}

function normalizeRegistrationNumber(value: unknown): string {
  // Backend registration matching deliberately does not apply NFKC.
  return pythonUnicode15AlphanumericOnly(unicodeCaseFold(value, false));
}

function addIssue(context: z.RefinementCtx, path: (string | number)[], message: string): void {
  context.addIssue({ code: z.ZodIssueCode.custom, path, message });
}

function validateMaterialProvenance(
  item: CurrentEntity | CurrentRelationship | z.infer<typeof StatusEventSchema>,
  context: z.RefinementCtx,
  path: (string | number)[],
): void {
  const primary = [
    item.source_document_id,
    item.source_file,
    item.page,
    item.evidence_text,
    item.extraction_method,
  ] as const;
  const complete = primary.every((value, index) =>
    index === 2
      ? typeof value === "number" && Number.isInteger(value) && value >= 1
      : typeof value === "string" && value.trim().length > 0,
  );
  if (!complete) {
    addIssue(context, path, "material fact requires a complete top-level provenance tuple");
    return;
  }
  const references = item.evidence_references ?? [];
  references.forEach((reference, referenceIndex) => {
    const completeReference = [
      reference.source_document_id,
      reference.source_file,
      reference.page,
      reference.evidence_text,
      reference.extraction_method,
    ].every((value, index) =>
      index === 2
        ? typeof value === "number" && Number.isInteger(value) && value >= 1
        : typeof value === "string" && value.trim().length > 0,
    );
    if (!completeReference) {
      addIssue(context, [...path, "evidence_references", referenceIndex], "evidence references must be complete");
    }
  });
  const matchingReferences = references.filter(
    (reference) =>
      reference.source_document_id === primary[0] &&
      reference.source_file === primary[1] &&
      reference.page === primary[2] &&
      reference.evidence_text === primary[3] &&
      reference.extraction_method === primary[4],
  );
  if (matchingReferences.length !== 1) {
    addIssue(context, [...path, "evidence_references"], "top-level provenance must match exactly one evidence reference");
  }
}

function validateEntityStatusProvenance(
  entity: CurrentEntity,
  context: z.RefinementCtx,
  path: (string | number)[],
): void {
  (entity.status_details?.events ?? []).forEach((event, index) => {
    if (isMeaningful(event)) {
      validateMaterialProvenance(event, context, [...path, "status_details", "events", index]);
    }
  });
}

function validateUboTargetIdentity(
  ubo: CurrentUboAnalysis | null | undefined,
  entities: CurrentEntity[],
  context: z.RefinementCtx,
  path: (string | number)[],
  expectedTargetEntityId?: string | null,
  aliases: string[] = [],
): void {
  if (ubo == null) return;
  const hasConclusion = [
    ubo.ubo_list,
    ubo.ownership_ubos,
    ubo.foundation_ubos,
    ubo.control_ubos,
    ubo.fallback_ubos,
    ubo.fallback_candidates,
    ubo.chains,
  ].some(isMeaningful);
  const targetId = ubo.target_entity_id;
  const targetName = ubo.target_entity;
  if (targetId == null && targetName == null && !hasConclusion) return;
  if (
    typeof targetId !== "string" ||
    targetId.trim() === "" ||
    typeof targetName !== "string" ||
    targetName.trim() === ""
  ) {
    addIssue(context, path, hasConclusion
      ? "UBO conclusions require target_entity_id and target_entity"
      : "UBO target requires target_entity_id and target_entity");
    return;
  }
  if (expectedTargetEntityId != null && targetId !== expectedTargetEntityId) {
    addIssue(context, [...path, "target_entity_id"], "UBO target must match declared target_entity_id");
  }
  const matches = entities.filter((entity) => entity.id === targetId);
  if (matches.length !== 1) {
    addIssue(context, [...path, "target_entity_id"], "UBO target must reference exactly one scoped entity");
    return;
  }
  const entity = matches[0];
  const allowedNames = [entity.name, entity.display_name, entity.canonical_name, ...aliases]
    .map(normalizeName)
    .filter(Boolean);
  if (!allowedNames.includes(normalizeName(targetName))) {
    addIssue(context, [...path, "target_entity"], "UBO target name must match its entity or alias");
  }

  for (const listName of UBO_PERSON_LIST_FIELDS) {
    (ubo[listName] ?? []).forEach((item, itemIndex) => {
      const uboEntityId = item.ubo_entity_id;
      if (uboEntityId == null) return;
      const matchingPeople = entities.filter(
        (entity) => entity.id === uboEntityId && entity.type === "person",
      );
      const itemPath = [...path, listName, itemIndex];
      if (matchingPeople.length !== 1) {
        addIssue(
          context,
          [...itemPath, "ubo_entity_id"],
          "UBO item must reference exactly one scoped person entity",
        );
        return;
      }
      const person = matchingPeople[0];
      const personNames = [person.name, person.display_name, person.canonical_name]
        .map(normalizeName)
        .filter(Boolean);
      if (!personNames.includes(normalizeName(item.person_name))) {
        addIssue(
          context,
          [...itemPath, "person_name"],
          "UBO item person_name must match its referenced person entity",
        );
      }
      if (item.canonical_name != null &&
        !personNames.includes(normalizeName(item.canonical_name))) {
        addIssue(
          context,
          [...itemPath, "canonical_name"],
          "UBO item canonical_name must match its referenced person entity",
        );
      }
    });
  }
}

export const OtherResultSchema = OtherResultBaseSchema.superRefine((value, context) => {
  validateUboTargetIdentity(
    value.ubo_analysis,
    value.entities ?? [],
    context,
    ["ubo_analysis"],
    value.graph?.target_entity_id,
  );
});

function validateSourceReferences(
  item: CurrentEntity | CurrentRelationship,
  allowedDocumentIds: Set<string>,
  context: z.RefinementCtx,
  path: (string | number)[],
): void {
  if (item.source_document_id != null && !allowedDocumentIds.has(item.source_document_id)) {
    addIssue(context, [...path, "source_document_id"], "source_document_id must reference a corporate document");
  }
  (item.evidence_references ?? []).forEach((reference, index) => {
    if (!allowedDocumentIds.has(reference.source_document_id)) {
      addIssue(context, [...path, "evidence_references", index, "source_document_id"], "evidence must reference a corporate document");
    }
  });
  if ("status_details" in item) {
    (item.status_details?.events ?? []).forEach((event, index) => {
      if (event.source_document_id != null && !allowedDocumentIds.has(event.source_document_id)) {
        addIssue(context, [...path, "status_details", "events", index, "source_document_id"], "status event must reference a corporate document");
      }
    });
  }
}

function duplicateValues(values: string[]): boolean {
  return new Set(values).size !== values.length;
}

function validateCorporateResult(
  corporate: CorporateResult,
  context: z.RefinementCtx,
  basePath: (string | number)[],
): void {
  const documents = corporate.documents ?? [];
  const entities = corporate.entities ?? [];
  const relationships = corporate.relationships ?? [];
  const targets = corporate.targets ?? [];
  const graph = corporate.graph ?? {};
  const uboAnalysis = corporate.ubo_analysis ?? {};
  const documentIds = documents.map((document) => document.source_document_id);
  if (new Set(documentIds).size !== documentIds.length) {
    addIssue(context, [...basePath, "documents"], "corporate documents require unique source_document_id values");
  }
  const documentIdSet = new Set(documentIds);

  const dossierEntities = new Map<string, CurrentEntity>();
  entities.forEach((entity, index) => {
    if (corporate.dossier != null && !entity.id) {
      addIssue(context, [...basePath, "entities", index, "id"], "corporate dossier entities require non-null ids");
    }
    if (corporate.dossier != null) {
      validateSourceReferences(entity, documentIdSet, context, [...basePath, "entities", index]);
    }
    if (entity.id) {
      if (dossierEntities.has(entity.id)) {
        addIssue(context, [...basePath, "entities", index, "id"], "corporate dossier entity ids must be unique");
      }
      dossierEntities.set(entity.id, entity);
    }
  });
  const dossierEntityIds = new Set(dossierEntities.keys());

  const relationshipIds = new Set<string>();
  relationships.forEach((relationship, index) => {
    const path = [...basePath, "relationships", index];
    if (corporate.dossier != null) {
      validateSourceReferences(relationship, documentIdSet, context, path);
    }
    if (relationship.id) {
      if (relationshipIds.has(relationship.id)) {
        addIssue(context, [...path, "id"], "corporate dossier relationship ids must be unique");
      }
      relationshipIds.add(relationship.id);
    }
    if (
      relationship.resolution_status === "resolved" &&
      (!relationship.from_entity_id || !relationship.to_entity_id)
    ) {
      addIssue(context, path, "resolved dossier relationships require both entity endpoints");
    }
    for (const endpoint of ["from_entity_id", "to_entity_id"] as const) {
      const endpointId = relationship[endpoint];
      if (endpointId != null && !dossierEntityIds.has(endpointId)) {
        addIssue(context, [...path, endpoint], "dossier relationship endpoint must reference a dossier entity");
      }
    }
  });

  if (targets.length > 0 && corporate.dossier == null) {
    addIssue(context, [...basePath, "targets"], "corporate targets require a dossier summary");
  }
  if (documents.length > 0 && corporate.dossier == null) {
    addIssue(context, [...basePath, "documents"], "corporate documents require a dossier summary");
  }
  if (corporate.dossier != null && targets.some((target) => !target.target_scope_id)) {
    addIssue(context, [...basePath, "targets"], "dossier targets require non-null target_scope_id values");
  }
  if (
    corporate.dossier != null &&
    targets.some((target) => !target.target_scope_id || !dossierEntityIds.has(target.target_scope_id))
  ) {
    addIssue(context, [...basePath, "targets"], "target_scope_id must reference a dossier entity");
  }
  const targetScopeIds = targets
    .map((target) => target.target_scope_id)
    .filter((scope): scope is string => Boolean(scope));
  if (new Set(targetScopeIds).size !== targetScopeIds.length) {
    addIssue(context, [...basePath, "targets"], "corporate target_scope_id values must be unique");
  }
  const targetsByScope = new Map(
    targets
      .filter((target): target is CorporateTarget & { target_scope_id: string } => Boolean(target.target_scope_id))
      .map((target) => [target.target_scope_id, target]),
  );

  targets.forEach((target, targetIndex) => {
    const path = [...basePath, "targets", targetIndex];
    const targetDocumentIdsList = target.source_document_ids ?? [];
    const targetAliases = target.aliases ?? [];
    const targetEntities = target.entities ?? [];
    const targetRelationships = target.relationships ?? [];
    const targetGraph = target.graph ?? {};
    if (corporate.dossier != null && targetDocumentIdsList.length === 0) {
      addIssue(context, [...path, "source_document_ids"], "dossier targets require source_document_ids");
    }
    if (targetDocumentIdsList.some((id) => !documentIdSet.has(id))) {
      addIssue(context, [...path, "source_document_ids"], "target documents must reference corporate documents");
    }
    if (targetAliases.some((alias) => !targetDocumentIdsList.includes(alias.source_document_id))) {
      addIssue(context, [...path, "aliases"], "target aliases must reference target source documents");
    }
    const targetEntityIds = targetEntities
      .map((entity) => entity.id)
      .filter((id): id is string => Boolean(id));
    if (new Set(targetEntityIds).size !== targetEntityIds.length) {
      addIssue(context, [...path, "entities"], "target entity ids must be unique");
    }
    const targetEntityIdSet = new Set(targetEntityIds);
    if (!targetEntityIdSet.has(target.target_entity_id)) {
      addIssue(context, [...path, "target_entity_id"], "target_entity_id must reference a scoped entity");
    }
    const localTargetEntity = targetEntities.find((entity) => entity.id === target.target_entity_id);
    if (target.target_scope_id != null && localTargetEntity != null) {
      const dossierTargetEntity = dossierEntities.get(target.target_scope_id);
      if (dossierTargetEntity != null) {
        const localRegistration = normalizeRegistrationNumber(localTargetEntity.registration_number);
        const dossierRegistration = normalizeRegistrationNumber(dossierTargetEntity.registration_number);
        if (localRegistration || dossierRegistration) {
          if (!localRegistration || localRegistration !== dossierRegistration) {
            addIssue(context, path, "target register identity must match dossier target scope");
          }
        } else if (normalizeName(localTargetEntity.name) !== normalizeName(dossierTargetEntity.name)) {
          addIssue(context, path, "target identity must match dossier target scope");
        }
      }
    }
    const targetDocumentIds = new Set(targetDocumentIdsList);
    targetEntities.forEach((entity, index) =>
      validateSourceReferences(entity, targetDocumentIds, context, [...path, "entities", index]),
    );
    targetRelationships.forEach((relationship, index) => {
      const relationshipPath = [...path, "relationships", index];
      validateSourceReferences(relationship, targetDocumentIds, context, relationshipPath);
      if (
        relationship.resolution_status === "resolved" &&
        (!relationship.from_entity_id || !relationship.to_entity_id)
      ) {
        addIssue(context, relationshipPath, "resolved target relationships require both entity endpoints");
      }
      for (const endpoint of ["from_entity_id", "to_entity_id"] as const) {
        const endpointId = relationship[endpoint];
        if (endpointId != null && !targetEntityIdSet.has(endpointId)) {
          addIssue(context, [...relationshipPath, endpoint], "target relationship endpoint must reference a scoped entity");
        }
      }
    });
    if ((targetGraph.target_entity_id ?? null) !== target.target_entity_id) {
      addIssue(context, [...path, "graph", "target_entity_id"], "target graph must resolve to target_entity_id");
    }
    validateUboTargetIdentity(
      target.ubo_analysis,
      targetEntities,
      context,
      [...path, "ubo_analysis"],
      target.target_entity_id,
      targetAliases.map((alias) => alias.name),
    );
  });

  let globalUboEntities = entities;
  const matchingGlobalTargets = targets.filter(
    (target) => target.target_entity_id === uboAnalysis.target_entity_id,
  );
  if (matchingGlobalTargets.length === 1) globalUboEntities = matchingGlobalTargets[0].entities ?? [];
  validateUboTargetIdentity(
    uboAnalysis,
    globalUboEntities,
    context,
    [...basePath, "ubo_analysis"],
    graph.target_entity_id,
    matchingGlobalTargets.flatMap((target) => (target.aliases ?? []).map((alias) => alias.name)),
  );

  documents.forEach((document, index) => {
    const documentTargets = targets.filter((target) =>
      (target.source_document_ids ?? []).includes(document.source_document_id),
    );
    if (duplicateValues(document.target_entity_ids ?? [])) {
      addIssue(context, [...basePath, "documents", index, "target_entity_ids"], "document target_entity_ids must be unique");
    }
    if (duplicateValues(document.target_scope_ids ?? [])) {
      addIssue(context, [...basePath, "documents", index, "target_scope_ids"], "document target_scope_ids must be unique");
    }
    if (!backendDeepEqual(document.target_entity_ids ?? [], documentTargets.map((target) => target.target_entity_id))) {
      addIssue(context, [...basePath, "documents", index, "target_entity_ids"], "document target ids must match reciprocal targets in stable order");
    }
    if (!backendDeepEqual(document.target_scope_ids ?? [], documentTargets.map((target) => target.target_scope_id))) {
      addIssue(context, [...basePath, "documents", index, "target_scope_ids"], "document target scopes must match reciprocal targets in stable order");
    }
  });

  if (targets.length > 0) {
    const unresolvedDocumentIds = corporate.dossier?.unresolved_source_document_ids ?? [];
    const isGloballyUnambiguous = targets.length === 1 && unresolvedDocumentIds.length === 0;
    if (!isGloballyUnambiguous && corporate.registry_check != null) {
      addIssue(
        context,
        [...basePath, "registry_check"],
        "multi-target or unresolved dossiers must keep registry checks target-scoped",
      );
    }
    const targetRegistryCheck = targets[0].registry_check;
    if (
      isGloballyUnambiguous &&
      targetRegistryCheck != null &&
      !backendMirrorEqual("registry_check", corporate.registry_check, targetRegistryCheck)
    ) {
      addIssue(
        context,
        [...basePath, "registry_check"],
        "single-target global registry_check must mirror its target registry_check",
      );
    }
  }

  (graph.target_candidates ?? []).forEach((candidate, index) => {
    const path = [...basePath, "graph", "target_candidates", index];
    if (candidate.entity_id == null || !dossierEntityIds.has(candidate.entity_id)) {
      addIssue(context, [...path, "entity_id"], "target candidate must reference a dossier entity");
      return;
    }
    const dossierEntity = dossierEntities.get(candidate.entity_id)!;
    for (const field of ["name", "registration_number"] as const) {
      if (candidate[field] != null && candidate[field] !== dossierEntity[field]) {
        addIssue(context, [...path, field], `target candidate ${field} must match dossier entity`);
      }
    }
    if (candidate.target_scope_id != null) {
      const target = targetsByScope.get(candidate.target_scope_id);
      if (target == null) {
        addIssue(context, [...path, "target_scope_id"], "target candidate scope must reference a target");
        return;
      }
      if (candidate.target_entity_id != null && candidate.target_entity_id !== target.target_entity_id) {
        addIssue(context, [...path, "target_entity_id"], "candidate target id must match target scope");
      }
      if (!backendDeepEqual(candidate.source_document_ids ?? [], target.source_document_ids ?? [])) {
        addIssue(context, [...path, "source_document_ids"], "candidate documents must match target scope");
      }
      const localTarget = (target.entities ?? []).find((entity) => entity.id === target.target_entity_id);
      const localRegistration = normalizeRegistrationNumber(localTarget?.registration_number);
      if (
        localRegistration &&
        normalizeRegistrationNumber(candidate.registration_number) !== localRegistration
      ) {
        addIssue(context, [...path, "registration_number"], "candidate registration must match target scope");
      }
    }
  });

  if (corporate.dossier == null) return;
  const dossier = corporate.dossier;
  const targetIds = targets.map((target) => target.target_entity_id);
  if ((dossier.target_count ?? 0) !== targets.length) {
    addIssue(context, [...basePath, "dossier", "target_count"], "dossier target_count must match targets");
  }
  if ((dossier.entity_count ?? 0) !== entities.length) {
    addIssue(context, [...basePath, "dossier", "entity_count"], "dossier entity_count must match entity union");
  }
  if ((dossier.relationship_count ?? 0) !== relationships.length) {
    addIssue(context, [...basePath, "dossier", "relationship_count"], "dossier relationship_count must match relationship union");
  }
  if (!backendDeepEqual(dossier.source_document_ids ?? [], documentIds)) {
    addIssue(context, [...basePath, "dossier", "source_document_ids"], "dossier documents must match in stable order");
  }
  if (!backendDeepEqual(dossier.target_entity_ids ?? [], targetIds)) {
    addIssue(context, [...basePath, "dossier", "target_entity_ids"], "dossier target ids must match in stable order");
  }
  if (!backendDeepEqual(dossier.target_scope_ids ?? [], targetScopeIds)) {
    addIssue(context, [...basePath, "dossier", "target_scope_ids"], "dossier target scopes must match in stable order");
  }
  const unresolvedDocumentIds = dossier.unresolved_source_document_ids ?? [];
  if (unresolvedDocumentIds.some((id) => !documentIdSet.has(id))) {
    addIssue(context, [...basePath, "dossier", "unresolved_source_document_ids"], "unresolved documents must reference corporate documents");
  }
  if (new Set(unresolvedDocumentIds).size !== unresolvedDocumentIds.length) {
    addIssue(context, [...basePath, "dossier", "unresolved_source_document_ids"], "unresolved documents must be unique");
  }
  const resolvedDocumentIds = new Set(targets.flatMap((target) => target.source_document_ids ?? []));
  if (unresolvedDocumentIds.some((id) => resolvedDocumentIds.has(id))) {
    addIssue(context, [...basePath, "dossier", "unresolved_source_document_ids"], "documents cannot be both resolved and unresolved");
  }

  const dossierHas = (field: string) => Object.prototype.hasOwnProperty.call(dossier, field);
  if ((dossierHas("result_counts") || dossierHas("result_status")) &&
    targets.some((target) =>
      !Object.prototype.hasOwnProperty.call(target, "result_status") ||
      target.result_status == null
    )) {
    addIssue(
      context,
      [...basePath, "dossier", "result_status"],
      "explicit dossier result summary requires every target result_status",
    );
  }

  const expectedScopeCount = targets.length + unresolvedDocumentIds.length;
  if (dossierHas("result_scope_count") && dossier.result_scope_count !== expectedScopeCount) {
    addIssue(
      context,
      [...basePath, "dossier", "result_scope_count"],
      "dossier result_scope_count must equal targets plus unresolved documents",
    );
  }

  const knownResultCounts = { complete: 0, partial: 0, review: 0, failed: 0 };
  let unknownTargetStatuses = 0;
  targets.forEach((target) => {
    if (target.result_status == null) {
      unknownTargetStatuses += 1;
    } else {
      knownResultCounts[target.result_status] += 1;
    }
  });
  const documentById = new Map(
    documents.map((document) => [document.source_document_id, document]),
  );
  unresolvedDocumentIds.forEach((documentId) => {
    const document = documentById.get(documentId);
    knownResultCounts[(document?.processing_errors?.length ?? 0) > 0 ? "failed" : "review"] += 1;
  });

  if (dossierHas("result_counts")) {
    const actual = dossier.result_counts ?? {};
    const actualResultCounts = {
      complete: actual.complete ?? 0,
      partial: actual.partial ?? 0,
      review: actual.review ?? 0,
      failed: actual.failed ?? 0,
    };
    const countedScopes = Object.values(actualResultCounts)
      .reduce((total, count) => total + count, 0);
    if (countedScopes !== expectedScopeCount) {
      addIssue(
        context,
        [...basePath, "dossier", "result_counts"],
        "dossier result_counts must count targets plus unresolved documents",
      );
    }
    if (!backendDeepEqual(actualResultCounts, knownResultCounts)) {
      addIssue(
        context,
        [...basePath, "dossier", "result_counts"],
        "dossier result_counts must match known target and unresolved-document statuses",
      );
    }
  } else if (
    dossierHas("result_status") && unknownTargetStatuses === 0 &&
    dossier.result_status !== dossierResultStatusFromCounts(knownResultCounts)
  ) {
    addIssue(
      context,
      [...basePath, "dossier", "result_status"],
      "dossier result_status must summarize target and unresolved-document statuses",
    );
  }

  if (dossierHas("confidence_counts")) {
    const expectedConfidenceCounts = { high: 0, medium: 0, low: 0, unknown: 0 };
    targets.forEach((target) => {
      const confidence = target.quality?.confidence;
      const bucket = confidence === "high" || confidence === "medium" || confidence === "low"
        ? confidence
        : "unknown";
      expectedConfidenceCounts[bucket] += 1;
    });
    const actual = dossier.confidence_counts ?? {};
    const actualConfidenceCounts = {
      high: actual.high ?? 0,
      medium: actual.medium ?? 0,
      low: actual.low ?? 0,
      unknown: actual.unknown ?? 0,
    };
    if (!backendDeepEqual(actualConfidenceCounts, expectedConfidenceCounts)) {
      addIssue(
        context,
        [...basePath, "dossier", "confidence_counts"],
        "dossier confidence_counts must match target confidence values",
      );
    }
  }

  const ambiguousDossier = targets.length !== 1 || unresolvedDocumentIds.length > 0;
  if (ambiguousDossier) {
    const candidateScopeIds: string[] = [];
    (graph.target_candidates ?? []).forEach((candidate, index) => {
      const path = [...basePath, "graph", "target_candidates", index];
      if (
        !candidate.entity_id ||
        !candidate.target_entity_id ||
        !candidate.target_scope_id ||
        (candidate.source_document_ids ?? []).length === 0
      ) {
        addIssue(context, path, "dossier target candidates require complete references");
      }
      if (candidate.target_scope_id) candidateScopeIds.push(candidate.target_scope_id);
      if (candidate.entity_id !== candidate.target_scope_id) {
        addIssue(context, path, "candidate entity_id must equal dossier target_scope_id");
      }
    });
    if (!backendDeepEqual(candidateScopeIds, targetScopeIds)) {
      addIssue(context, [...basePath, "graph", "target_candidates"], "dossier target candidates must match targets in stable order");
    }
    if (graph.target_entity_id != null) {
      addIssue(context, [...basePath, "graph", "target_entity_id"], "ambiguous dossiers cannot expose a global target");
    }
    if (hasUboConclusion(uboAnalysis)) {
      addIssue(context, [...basePath, "ubo_analysis"], "ambiguous dossiers cannot expose a global UBO conclusion");
    }
  } else {
    const target = targets[0];
    if (
      graph.target_entity_id != null &&
      graph.target_entity_id !== target.target_entity_id
    ) {
      addIssue(context, [...basePath, "graph", "target_entity_id"], "single-target graph must match dossier target");
    }
    const globalUboTargetId = uboAnalysis.target_entity_id;
    if (globalUboTargetId != null && globalUboTargetId !== target.target_entity_id) {
      addIssue(context, [...basePath, "ubo_analysis", "target_entity_id"], "single-target UBO must match dossier target");
    }
    const hasGlobalUboProjection = uboAnalysis.target_entity_id != null ||
      hasUboConclusion(uboAnalysis);
    if (hasGlobalUboProjection) {
      const normalizedGlobalUbo = normalizeUboForMirror(uboAnalysis);
      const normalizedTargetUbo = normalizeUboForMirror(target.ubo_analysis);
      for (const field of UBO_CONCLUSION_FIELDS.filter((field) => field !== "target_entity_id")) {
        if (!backendDeepEqual(normalizedGlobalUbo[field], normalizedTargetUbo[field])) {
          addIssue(context, [...basePath, "ubo_analysis", field], "global UBO basis must match target-scoped analysis");
        }
      }
    }
    for (const field of [
      "fallback_candidates",
      "direct_ownership_layer_complete",
      "ultimate_ownership_chain_complete",
      "resolved_direct_ownership_percent",
      "resolved_ultimate_ownership_percent",
      "unresolved_upstream_entities",
      "ubo_resolution_status",
    ] as const) {
      if (!Object.prototype.hasOwnProperty.call(uboAnalysis, field)) continue;
      const normalizedGlobalUbo = normalizeUboForMirror(uboAnalysis);
      const normalizedTargetUbo = normalizeUboForMirror(target.ubo_analysis);
      if (!backendDeepEqual(normalizedGlobalUbo[field], normalizedTargetUbo[field])) {
        addIssue(
          context,
          [...basePath, "ubo_analysis", field],
          `single-target global UBO field ${field} must match the target-scoped analysis`,
        );
      }
    }
  }
}

export const CorporateResultSchema = CorporateResultBaseSchema.superRefine((value, context) => {
  const targets = value.targets ?? [];
  const unresolvedDocumentIds = value.dossier?.unresolved_source_document_ids ?? [];
  const dossierIsAmbiguous =
    value.dossier != null &&
    (targets.length !== 1 || unresolvedDocumentIds.length > 0);
  if (dossierIsAmbiguous && hasUboConclusion(value.ubo_analysis)) {
    addIssue(context, ["ubo_analysis"], "ambiguous dossiers cannot expose a global UBO conclusion");
  }
  validateCorporateResult(value, context, []);
});

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord {
  return value != null && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : {};
}

function normalizeEvidenceReference(value: unknown): JsonRecord {
  return { ...asRecord(value) };
}

function normalizeStatusEvent(value: unknown): JsonRecord {
  const event = asRecord(value);
  return {
    ...event,
    evidence_references: Array.isArray(event.evidence_references)
      ? event.evidence_references.map(normalizeEvidenceReference)
      : [],
  };
}

function normalizeStatusDetails(value: unknown): JsonRecord {
  const details = asRecord(value);
  return {
    ...details,
    events: Array.isArray(details.events) ? details.events.map(normalizeStatusEvent) : [],
    observed_statuses: Array.isArray(details.observed_statuses) ? details.observed_statuses : [],
    status_conflict: details.status_conflict ?? false,
  };
}

function normalizeEntityForMirror(value: unknown): JsonRecord {
  const entity = asRecord(value);
  return {
    ...entity,
    ...(entity.status_details == null
      ? {}
      : { status_details: normalizeStatusDetails(entity.status_details) }),
    evidence_references: Array.isArray(entity.evidence_references)
      ? entity.evidence_references.map(normalizeEvidenceReference)
      : [],
    ambiguity_flags: Array.isArray(entity.ambiguity_flags) ? entity.ambiguity_flags : [],
  };
}

function normalizeRelationshipForMirror(value: unknown): JsonRecord {
  const relationship = asRecord(value);
  return {
    ...relationship,
    evidence_references: Array.isArray(relationship.evidence_references)
      ? relationship.evidence_references.map(normalizeEvidenceReference)
      : [],
    ambiguity_flags: Array.isArray(relationship.ambiguity_flags) ? relationship.ambiguity_flags : [],
  };
}

function normalizeCandidateForMirror(value: unknown): JsonRecord {
  const candidate = asRecord(value);
  return {
    ...candidate,
    source_document_ids: Array.isArray(candidate.source_document_ids)
      ? candidate.source_document_ids
      : [],
  };
}

function normalizeGraphForMirror(value: unknown): JsonRecord {
  const graph = asRecord(value);
  return {
    ...graph,
    target_candidates: Array.isArray(graph.target_candidates)
      ? graph.target_candidates.map(normalizeCandidateForMirror)
      : [],
    connected_subgraph_only: graph.connected_subgraph_only ?? false,
    confidence_dimensions: asRecord(graph.confidence_dimensions),
  };
}

function normalizeQualityForMirror(value: unknown): JsonRecord {
  const quality = asRecord(value);
  return {
    ...quality,
    degraded_mode: quality.degraded_mode ?? false,
    degraded_reasons: Array.isArray(quality.degraded_reasons) ? quality.degraded_reasons : [],
    ambiguity_flags: Array.isArray(quality.ambiguity_flags) ? quality.ambiguity_flags : [],
    confidence_dimensions: asRecord(quality.confidence_dimensions),
    failure_categories: Array.isArray(quality.failure_categories) ? quality.failure_categories : [],
  };
}

function normalizeUboItemForMirror(value: unknown): JsonRecord {
  const item = asRecord(value);
  return {
    ...item,
    control_basis: Array.isArray(item.control_basis) ? item.control_basis : [],
    chains: Array.isArray(item.chains) ? item.chains : [],
    is_fallback_ubo: item.is_fallback_ubo ?? false,
  };
}

function normalizeUboChainForMirror(value: unknown): JsonRecord {
  const chain = asRecord(value);
  return { ...chain, path: Array.isArray(chain.path) ? chain.path : [] };
}

const UBO_ITEM_LIST_FIELDS = [
  "ubo_list",
  "ownership_ubos",
  "foundation_ubos",
  "control_ubos",
  "fallback_ubos",
  "fallback_candidates",
] as const;

function normalizeUboForMirror(value: unknown): JsonRecord {
  const ubo = asRecord(value);
  const result: JsonRecord = { ...ubo };
  UBO_ITEM_LIST_FIELDS.forEach((field) => {
    result[field] = Array.isArray(ubo[field])
      ? (ubo[field] as unknown[]).map(normalizeUboItemForMirror)
      : [];
  });
  result.chains = Array.isArray(ubo.chains) ? ubo.chains.map(normalizeUboChainForMirror) : [];
  result.direct_ownership_layer_complete = ubo.direct_ownership_layer_complete ?? false;
  result.ultimate_ownership_chain_complete = ubo.ultimate_ownership_chain_complete ?? false;
  result.resolved_direct_ownership_percent = ubo.resolved_direct_ownership_percent ?? 0;
  result.resolved_ultimate_ownership_percent = ubo.resolved_ultimate_ownership_percent ?? 0;
  result.unresolved_upstream_entities = Array.isArray(ubo.unresolved_upstream_entities)
    ? ubo.unresolved_upstream_entities
    : [];
  result.ubo_resolution_status = ubo.ubo_resolution_status ?? "unresolved";
  for (const field of [
    "notes",
    "unresolved_ambiguities",
    "ambiguous_entities",
    "ambiguous_edges",
    "unresolved_percentages",
    "unresolved_directions",
    "unsupported_regions",
    "weak_evidence_flags",
    "ambiguity_details",
  ]) {
    result[field] = Array.isArray(ubo[field]) ? ubo[field] : [];
  }
  return result;
}

function normalizeRegistrySource(value: unknown): JsonRecord {
  const source = asRecord(value);
  return { ...source, environment: source.environment ?? "production" };
}

function normalizeRegistryDateTime(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|([+-])(\d{2}):?(\d{2}))?$/.exec(value);
  if (match == null) return value;

  const wallTime = match[1];
  const microseconds = (match[2] ?? "").slice(0, 6).padEnd(6, "0");
  const zone = match[3];
  if (zone == null) return `naive:${wallTime}.${microseconds}`;

  const wallMilliseconds = Date.parse(`${wallTime}.${microseconds.slice(0, 3)}Z`);
  if (!Number.isFinite(wallMilliseconds)) return value;
  let instantMicroseconds = BigInt(wallMilliseconds) * 1_000n + BigInt(microseconds.slice(3));
  if (zone !== "Z") {
    const offsetMinutes = Number(match[5]) * 60 + Number(match[6]);
    const signedOffsetMinutes = match[4] === "+" ? offsetMinutes : -offsetMinutes;
    instantMicroseconds -= BigInt(signedOffsetMinutes) * 60_000_000n;
  }
  return `instant:${instantMicroseconds}`;
}

function normalizeRegistryObservation(value: unknown): JsonRecord {
  const observation = asRecord(value);
  return {
    ...observation,
    value_type: observation.value_type ?? "string",
    source: normalizeRegistrySource(observation.source),
    retrieved_at: normalizeRegistryDateTime(observation.retrieved_at),
    effective_at: normalizeRegistryDateTime(observation.effective_at),
    expires_at: normalizeRegistryDateTime(observation.expires_at),
  };
}

function normalizeRegistrySnapshot(value: unknown): JsonRecord {
  const snapshot = asRecord(value);
  return {
    ...snapshot,
    source: normalizeRegistrySource(snapshot.source),
    retrieved_at: normalizeRegistryDateTime(snapshot.retrieved_at),
    effective_at: normalizeRegistryDateTime(snapshot.effective_at),
    observations: Array.isArray(snapshot.observations)
      ? snapshot.observations.map(normalizeRegistryObservation)
      : [],
    availability: snapshot.availability ?? "available",
    missing_fields: Array.isArray(snapshot.missing_fields) ? snapshot.missing_fields : [],
  };
}

function normalizeRegistryCompany(value: unknown): JsonRecord {
  const company = asRecord(value);
  return {
    ...company,
    managing_directors: Array.isArray(company.managing_directors) ? company.managing_directors : [],
  };
}

function normalizeRegistryForMirror(value: unknown): JsonRecord {
  const registry = asRecord(value);
  const target = registry.requested_target_entity_id ?? registry.target_entity_id ?? null;
  const document = registry.requested_source_document_id ?? registry.source_document_id ?? null;
  const hasScope = Boolean(target || document);
  const initialBinding = registry.scope_binding_status ?? "not_requested";
  return {
    ...registry,
    target_entity_id: target,
    requested_target_entity_id: target,
    source_document_id: document,
    requested_source_document_id: document,
    registry_check_available: registry.registry_check_available ?? true,
    scope_binding_status: hasScope && initialBinding === "not_requested" ? "unverified" : initialBinding,
    ...(registry.matched_record == null
      ? {}
      : { matched_record: normalizeRegistryCompany(registry.matched_record) }),
    field_comparisons: Array.isArray(registry.field_comparisons) ? registry.field_comparisons : [],
    suggested_enrichments: asRecord(registry.suggested_enrichments),
    notes: Array.isArray(registry.notes) ? registry.notes : [],
    ...(registry.source_snapshot == null
      ? {}
      : { source_snapshot: normalizeRegistrySnapshot(registry.source_snapshot) }),
    contradictions: Array.isArray(registry.contradictions) ? registry.contradictions : [],
    automatic_verification_attempted: registry.automatic_verification_attempted ?? false,
    unique_company_resolved: registry.unique_company_resolved ?? false,
    extracted_facts: asRecord(registry.extracted_facts),
    registry_observations: asRecord(registry.registry_observations),
    resolved_verified_facts: asRecord(registry.resolved_verified_facts),
    manual_review_required: registry.manual_review_required ?? false,
    provider_request_count: registry.provider_request_count ?? 0,
  };
}

function normalizeTargetForMirror(value: unknown): JsonRecord {
  const target = asRecord(value);
  return {
    ...target,
    result_status: target.result_status ?? null,
    source_document_ids: Array.isArray(target.source_document_ids) ? target.source_document_ids : [],
    aliases: Array.isArray(target.aliases) ? target.aliases : [],
    entities: Array.isArray(target.entities) ? target.entities.map(normalizeEntityForMirror) : [],
    relationships: Array.isArray(target.relationships)
      ? target.relationships.map(normalizeRelationshipForMirror)
      : [],
    graph: normalizeGraphForMirror(target.graph),
    ubo_analysis: normalizeUboForMirror(target.ubo_analysis),
    quality: normalizeQualityForMirror(target.quality),
    ...(target.registry_subject == null
      ? {}
      : { registry_subject: normalizeRegistryCompany(target.registry_subject) }),
  };
}

function normalizeDocumentForMirror(value: unknown): JsonRecord {
  const document = asRecord(value);
  return {
    ...document,
    document_kind: document.document_kind ?? null,
    issued_at: document.issued_at ?? null,
    as_of_date: document.as_of_date ?? null,
    registration_date: document.registration_date ?? null,
    is_historical: document.is_historical ?? false,
    freshness_status: document.freshness_status ?? null,
    freshness_age_days: document.freshness_age_days ?? null,
    source_label: document.source_label ?? null,
    target_entity_ids: Array.isArray(document.target_entity_ids) ? document.target_entity_ids : [],
    target_scope_ids: Array.isArray(document.target_scope_ids) ? document.target_scope_ids : [],
    processing_errors: Array.isArray(document.processing_errors) ? document.processing_errors : [],
    ...(document.quality == null ? {} : { quality: normalizeQualityForMirror(document.quality) }),
  };
}

function normalizeDossierForMirror(value: unknown): JsonRecord {
  const dossier = asRecord(value);
  return {
    ...dossier,
    scope: dossier.scope ?? "all_documents",
    source_document_ids: Array.isArray(dossier.source_document_ids) ? dossier.source_document_ids : [],
    target_entity_ids: Array.isArray(dossier.target_entity_ids) ? dossier.target_entity_ids : [],
    target_scope_ids: Array.isArray(dossier.target_scope_ids) ? dossier.target_scope_ids : [],
    unresolved_source_document_ids: Array.isArray(dossier.unresolved_source_document_ids)
      ? dossier.unresolved_source_document_ids
      : [],
    target_count: dossier.target_count ?? 0,
    entity_count: dossier.entity_count ?? 0,
    relationship_count: dossier.relationship_count ?? 0,
    result_scope_count: dossier.result_scope_count ?? 0,
    result_status: dossier.result_status ?? "empty",
    result_counts: {
      complete: asRecord(dossier.result_counts).complete ?? 0,
      partial: asRecord(dossier.result_counts).partial ?? 0,
      review: asRecord(dossier.result_counts).review ?? 0,
      failed: asRecord(dossier.result_counts).failed ?? 0,
    },
    confidence_counts: {
      high: asRecord(dossier.confidence_counts).high ?? 0,
      medium: asRecord(dossier.confidence_counts).medium ?? 0,
      low: asRecord(dossier.confidence_counts).low ?? 0,
      unknown: asRecord(dossier.confidence_counts).unknown ?? 0,
    },
  };
}

function normalizeMirrorField(field: string, value: unknown): unknown {
  if (value === null) return null;
  switch (field) {
    case "entities":
      return value === undefined ? [] : Array.isArray(value) ? value.map(normalizeEntityForMirror) : value;
    case "relationships":
      return value === undefined ? [] : Array.isArray(value) ? value.map(normalizeRelationshipForMirror) : value;
    case "graph":
      return normalizeGraphForMirror(value);
    case "ubo_analysis":
      return normalizeUboForMirror(value);
    case "quality":
      return normalizeQualityForMirror(value);
    case "targets":
      return value === undefined ? [] : Array.isArray(value) ? value.map(normalizeTargetForMirror) : value;
    case "documents":
      return value === undefined ? [] : Array.isArray(value) ? value.map(normalizeDocumentForMirror) : value;
    case "dossier":
      return value === undefined ? null : normalizeDossierForMirror(value);
    case "registry_check":
      return value === undefined ? null : normalizeRegistryForMirror(value);
    default:
      return value;
  }
}

function normalizeForBackendEquality(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalizeForBackendEquality);
  if (value != null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, item]) => item !== null && item !== undefined)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, normalizeForBackendEquality(item)]),
    );
  }
  return value;
}

export function backendDeepEqual(left: unknown, right: unknown): boolean {
  return JSON.stringify(normalizeForBackendEquality(left)) === JSON.stringify(normalizeForBackendEquality(right));
}

function backendMirrorEqual(field: string, left: unknown, right: unknown): boolean {
  return backendDeepEqual(normalizeMirrorField(field, left), normalizeMirrorField(field, right));
}

const CurrentExtractionBaseSchema = closed({
  document_result_type: z.enum(["corporate", "identity", "other", "mixed"]),
  registry_check: CurrentRegistryCheckSchema.nullable().optional(),
  corporate_result: CorporateResultSchema.nullable().optional(),
  identity_result: IdentityResultSchema.nullable().optional(),
  other_result: OtherResultSchema.nullable().optional(),
  entities: z.array(CurrentEntitySchema).nullable().optional(),
  relationships: z.array(CurrentRelationshipSchema).nullable().optional(),
  ubo_analysis: CurrentUboAnalysisSchema.nullable().optional(),
  graph: CurrentGraphSchema.nullable().optional(),
  quality: CurrentQualitySchema.nullable().optional(),
  confidence: nullableString,
  degraded_mode: nullableBoolean,
  evidence_strength: nullableString,
  evidence_coverage: nullableString,
  ambiguity_flags: z.array(z.string()).nullable().optional(),
  targets: z.array(CorporateTargetSchema).nullable().optional(),
  documents: z.array(CorporateDocumentSchema).nullable().optional(),
  dossier: CorporateDossierSchema.nullable().optional(),
  routing: RoutingSchema.nullable().optional(),
  partial: nullableBoolean,
  processing_errors: z.array(ProcessingErrorSchema).nullable().optional(),
  degraded: DegradedSchema.nullable().optional(),
  result_version: nullableString,
  extractor_version: nullableString,
  response_schema_version: nullableString,
  pipeline_version: nullableString,
  postprocess_version: nullableString,
  git_sha: nullableString,
});

export const TypedCurrentExtractionSchema = CurrentExtractionBaseSchema.superRefine((value, context) => {
  const components = {
    corporate: value.corporate_result,
    identity: value.identity_result,
    other: value.other_result,
  };
  const substantive = {
    corporate: isSubstantiveCurrentComponent("corporate", components.corporate),
    identity: isSubstantiveCurrentComponent("identity", components.identity),
    other: isSubstantiveCurrentComponent("other", components.other),
  };
  if (value.document_result_type === "mixed") {
    if (Object.values(substantive).filter(Boolean).length < 2) {
      addIssue(context, ["document_result_type"], "mixed extraction requires at least two substantive components");
    }
  } else {
    const selected = value.document_result_type;
    if (!substantive[selected]) {
      addIssue(context, [`${selected}_result`], `${selected} extraction requires a substantive component`);
    }
    for (const component of ["corporate", "identity", "other"] as const) {
      if (component !== selected && substantive[component]) {
        addIssue(context, [`${component}_result`], `${selected} extraction cannot expose substantive ${component}`);
      }
    }
  }

  if (value.document_result_type === "corporate" && value.corporate_result != null) {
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
      if (
        Object.prototype.hasOwnProperty.call(value, field) &&
        !backendMirrorEqual(field, value[field], value.corporate_result[field])
      ) {
        addIssue(context, [field], `root ${field} must match corporate_result.${field}`);
      }
    }
    if (
      Object.prototype.hasOwnProperty.call(value, "registry_check") &&
      !backendMirrorEqual("registry_check", value.registry_check, value.corporate_result.registry_check)
    ) {
      addIssue(context, ["registry_check"], "root registry_check must match corporate_result.registry_check");
    }
  }

  if (value.document_result_type === "mixed" && value.corporate_result != null) {
    for (const field of ["entities", "relationships", "targets", "documents", "dossier"] as const) {
      const fieldValue = value[field];
      if (fieldValue != null && (!Array.isArray(fieldValue) || fieldValue.length > 0)) {
        addIssue(context, [field], "mixed extraction cannot duplicate corporate facts at root");
      }
    }
    if (value.registry_check != null) {
      addIssue(context, ["registry_check"], "mixed extraction keeps registry_check target-scoped");
    }
    if (value.graph?.target_entity_id != null || (value.graph?.target_candidates?.length ?? 0) > 0) {
      addIssue(context, ["graph"], "mixed extraction cannot expose a global target");
    }
    if (value.ubo_analysis != null && hasUboConclusion(value.ubo_analysis)) {
      addIssue(context, ["ubo_analysis"], "mixed extraction cannot expose a global UBO conclusion");
    }
  }

  if (value.document_result_type === "identity") {
    for (const [field, fieldValue] of Object.entries({
      registry_check: value.registry_check,
      entities: value.entities,
      relationships: value.relationships,
      ubo_analysis: value.ubo_analysis,
      targets: value.targets,
      documents: value.documents,
      dossier: value.dossier,
    })) {
      if (isMeaningfulCurrentComponent(fieldValue)) {
        addIssue(context, [field], "identity extraction cannot expose corporate facts at root");
      }
    }
  }
  if (value.document_result_type === "other") {
    for (const [field, fieldValue] of Object.entries({
      registry_check: value.registry_check,
      targets: value.targets,
      documents: value.documents,
      dossier: value.dossier,
    })) {
      if (isMeaningfulCurrentComponent(fieldValue)) {
        addIssue(context, [field], "other extraction cannot expose corporate-only facts at root");
      }
    }
  }

  const factGroups: Array<[string, Array<CurrentEntity | CurrentRelationship> | null | undefined]> = [
    ["entities", value.entities],
    ["relationships", value.relationships],
  ];
  if (value.corporate_result != null) {
    factGroups.push(
      ["corporate_result.entities", value.corporate_result.entities],
      ["corporate_result.relationships", value.corporate_result.relationships],
    );
    (value.corporate_result.targets ?? []).forEach((target, index) => {
      factGroups.push(
        [`corporate_result.targets.${index}.entities`, target.entities],
        [`corporate_result.targets.${index}.relationships`, target.relationships],
      );
    });
  }
  if (value.other_result != null) {
    factGroups.push(
      ["other_result.entities", value.other_result.entities],
      ["other_result.relationships", value.other_result.relationships],
    );
  }
  factGroups.forEach(([label, facts]) => {
    facts?.forEach((fact, index) => {
      const path = [...label.split("."), index];
      validateMaterialProvenance(fact, context, path);
      if ("status_details" in fact) validateEntityStatusProvenance(fact, context, path);
    });
  });

  if (value.ubo_analysis != null && isMeaningful(value.ubo_analysis)) {
    let entities = value.entities ?? [];
    let expectedTargetId = value.graph?.target_entity_id;
    let aliases: string[] = [];
    if (value.corporate_result != null) {
      expectedTargetId = value.corporate_result.graph?.target_entity_id;
      const matches = (value.corporate_result.targets ?? []).filter(
        (target) => target.target_entity_id === value.ubo_analysis?.target_entity_id,
      );
      aliases = matches.flatMap((target) => (target.aliases ?? []).map((alias) => alias.name));
      if (!entities.some((entity) => entity.id === value.ubo_analysis?.target_entity_id) && matches.length === 1) {
        entities = matches[0].entities ?? [];
      } else if (entities.length === 0) {
        entities = value.corporate_result.entities ?? [];
      }
    } else if (entities.length === 0 && value.other_result != null) {
      entities = value.other_result.entities ?? [];
      expectedTargetId = value.other_result.graph?.target_entity_id;
    }
    validateUboTargetIdentity(value.ubo_analysis, entities, context, ["ubo_analysis"], expectedTargetId, aliases);
  }
});

const UntypedCurrentExtractionBaseSchema = CurrentExtractionBaseSchema
  .omit({ document_result_type: true })
  .extend({ document_result_type: z.null().optional() });

/**
 * Public metadata-only result accepted by ExtractionResultContract when its
 * optional result type is absent/null. It is a separate explicit branch so a
 * typed Current payload can never fall through after a malformed variant, and
 * Legacy remains independently recognizable.
 */
export const UntypedCurrentExtractionSchema = UntypedCurrentExtractionBaseSchema.superRefine(
  (value, context) => {
    const content: Array<[string, unknown, boolean]> = [
      ["registry_check", value.registry_check, false],
      ["corporate_result", value.corporate_result, isSubstantiveCurrentComponent("corporate", value.corporate_result)],
      ["identity_result", value.identity_result, isSubstantiveCurrentComponent("identity", value.identity_result)],
      ["other_result", value.other_result, isSubstantiveCurrentComponent("other", value.other_result)],
      ["entities", value.entities, false],
      ["relationships", value.relationships, false],
      ["graph", value.graph, false],
      ["ubo_analysis", value.ubo_analysis, false],
      ["quality", value.quality, false],
      ["documents", value.documents, false],
      ["targets", value.targets, false],
      ["dossier", value.dossier, false],
    ];
    for (const [field, fieldValue, pydanticDefaultIsMeaningful] of content) {
      if (pydanticDefaultIsMeaningful || isMeaningful(fieldValue)) {
        addIssue(context, [field], "populated extraction results require document_result_type");
      }
    }
  },
);

export const CurrentExtractionSchema = z.union([
  TypedCurrentExtractionSchema,
  UntypedCurrentExtractionSchema,
]);

/* ------------------------------- legacy DTO ------------------------------- */

const legacyForbiddenCurrentFields = {
  document_result_type: z.never().optional(),
  corporate_result: z.never().optional(),
  targets: z.never().optional(),
  documents: z.never().optional(),
  dossier: z.never().optional(),
  routing: z.never().optional(),
  degraded: z.never().optional(),
  result_version: z.never().optional(),
  extractor_version: z.never().optional(),
  response_schema_version: z.never().optional(),
  pipeline_version: z.never().optional(),
  postprocess_version: z.never().optional(),
  git_sha: z.never().optional(),
} as const;

export const LegacyEntitySchema = z.object({
  id: z.string(),
  type: z.string(),
  name: z.string(),
  display_name: z.string().optional(),
  canonical_name: z.string(),
  jurisdiction: z.string().nullable(),
  registration_number: z.string().nullable(),
  address: z.string().nullable(),
  source_file: z.string().nullable(),
  source_document_id: z.string().nullable().optional(),
  page: z.number().nullable(),
  evidence_text: z.string().nullable(),
  confidence: z.enum(["high", "medium", "low"]),
  legacy_id: z.string().nullable().optional(),
}).strip();

export const LegacyRelationshipSchema = z.object({
  id: z.string(),
  from: z.string(),
  to: z.string(),
  from_entity_id: z.string().nullable().optional(),
  to_entity_id: z.string().nullable().optional(),
  type: z.string(),
  ownership_percent: z.number().nullable(),
  ownership_basis: z.string().nullable().optional(),
  source_file: z.string().nullable().optional(),
  source_document_id: z.string().nullable().optional(),
  page: z.number().nullable().optional(),
  evidence_text: z.string().nullable().optional(),
  confidence: z.enum(["high", "medium", "low"]).optional(),
  legacy_id: z.string().nullable().optional(),
}).strip();

export const LegacyUboItemSchema = z.object({
  person_name: z.string(),
  canonical_name: z.string().optional(),
  total_effective_ownership_percent: z.number().nullable().optional(),
  control_basis: z.array(z.string()).optional(),
  chains: z.array(z.string()).optional(),
  confidence: z.enum(["high", "medium", "low"]).optional(),
  ubo_entity_id: z.string().nullable().optional(),
}).strip();

export const LegacyUboAnalysisSchema = z.object({
  ubo_list: z.array(LegacyUboItemSchema),
  ownership_ubos: z.array(LegacyUboItemSchema).optional(),
  foundation_ubos: z.array(LegacyUboItemSchema).optional(),
  control_ubos: z.array(LegacyUboItemSchema).optional(),
  fallback_ubos: z.array(LegacyUboItemSchema).optional(),
  chains: z.array(z.object({
    ubo_name: z.string(),
    path: z.array(z.string()),
    effective_ownership_percent: z.number().nullable().optional(),
    basis: z.string().optional(),
  }).strip()),
  notes: z.array(z.string()),
  unresolved_ambiguities: z.array(z.string()),
  target_entity: z.string().nullable().optional(),
  target_entity_id: z.string().nullable().optional(),
  methodology_version: z.string().nullable().optional(),
  ambiguous_entities: z.array(z.string()).optional(),
  ambiguous_edges: z.array(z.string()).optional(),
  unresolved_percentages: z.array(z.string()).optional(),
  unresolved_directions: z.array(z.string()).optional(),
  unsupported_regions: z.array(z.string()).optional(),
  weak_evidence_flags: z.array(z.string()).optional(),
  ambiguity_details: z.array(AmbiguityDetailSchema).optional(),
}).strip();

export const LegacyGraphSchema = z.object({
  target_entity_id: z.string().nullable().optional(),
  target_resolution_status: z.string().nullable().optional(),
  relationship_resolution_confidence: z.string().nullable().optional(),
  graph_type: nullableString,
  entity_resolution_confidence: nullableString,
  target_candidates: z.array(TargetCandidateSchema).optional(),
  global_graph_status: nullableString,
  connected_subgraph_only: z.boolean().optional(),
  confidence_dimensions: ConfidenceDimensionsSchema.optional(),
}).strip();

export const LegacyQualitySchema = z.object({
  confidence: z.enum(["high", "medium", "low"]).optional(),
  degraded_mode: z.boolean().optional(),
  evidence_strength: z.string().optional(),
  evidence_coverage: z.string().optional(),
  ambiguity_flags: z.array(z.string()).optional(),
  partial: z.boolean().optional(),
  weak_evidence_flags: z.preprocess(
    (value) => Array.isArray(value) ? value.length : value,
    nonNegativeInteger,
  ).optional(),
  unresolved_percentages: z.preprocess(
    (value) => Array.isArray(value) ? value.length : value,
    nonNegativeInteger,
  ).optional(),
  degraded_reasons: z.array(z.string()).optional(),
  confidence_dimensions: ConfidenceDimensionsSchema.optional(),
  failure_categories: z.array(z.string()).optional(),
  scope: nullableString,
}).strip();

const LegacyProcessingErrorSchema = ProcessingErrorSchema.partial().strip();

const LegacyCorporateExtractionBaseSchema = z.object({
  ...legacyForbiddenCurrentFields,
  identity_result: z.never().optional(),
  other_result: z.never().optional(),
  entities: z.array(LegacyEntitySchema),
  relationships: z.array(LegacyRelationshipSchema).optional(),
  ubo_analysis: LegacyUboAnalysisSchema.optional(),
  graph: LegacyGraphSchema.optional(),
  quality: LegacyQualitySchema.optional(),
  registry_check: LegacyRegistryCheckSchema.optional(),
  partial: z.boolean().optional(),
  processing_errors: z.array(LegacyProcessingErrorSchema).optional(),
  weak_evidence_flags: z.preprocess(
    (value) => Array.isArray(value) ? value.length : value,
    nonNegativeInteger,
  ).optional(),
  unresolved_percentages: z.preprocess(
    (value) => Array.isArray(value) ? value.length : value,
    nonNegativeInteger,
  ).optional(),
  confidence: z.enum(["high", "medium", "low"]).optional(),
  degraded_mode: z.boolean().optional(),
  evidence_strength: z.string().optional(),
  evidence_coverage: z.string().optional(),
  ambiguity_flags: z.array(z.string()).optional(),
}).strip();

const CURRENT_ONLY_LEGACY_GRAPH_FIELDS = [
  "graph_type",
  "entity_resolution_confidence",
  "target_candidates",
  "global_graph_status",
  "connected_subgraph_only",
  "confidence_dimensions",
] as const;
const CURRENT_ONLY_LEGACY_QUALITY_FIELDS = [
  "degraded_reasons",
  "confidence_dimensions",
  "failure_categories",
  "scope",
] as const;
const CURRENT_ONLY_LEGACY_UBO_FIELDS = [
  "ambiguous_entities",
  "ambiguous_edges",
  "unresolved_percentages",
  "unresolved_directions",
  "unsupported_regions",
  "weak_evidence_flags",
  "ambiguity_details",
  "fallback_candidates",
  "direct_ownership_layer_complete",
  "ultimate_ownership_chain_complete",
  "resolved_direct_ownership_percent",
  "resolved_ultimate_ownership_percent",
  "unresolved_upstream_entities",
  "ubo_resolution_status",
] as const;
const CURRENT_ONLY_LEGACY_ERROR_FIELDS = [
  "stage",
  "type",
  "upstream_service",
  "request_id",
  "failure_category",
  "retryable",
  "upstream_status_code",
  "model",
  "retry_attempt",
  "execution_mode",
  "timeout_profile",
  "source_document_id",
] as const;

function ownsAny(value: object | null | undefined, fields: readonly string[]): boolean {
  return value != null && fields.some((field) => Object.prototype.hasOwnProperty.call(value, field));
}

function hasExplicitCurrentProjectionMetadata(
  value: z.infer<typeof LegacyCorporateExtractionBaseSchema>,
): boolean {
  return (
    ownsAny(value.graph, CURRENT_ONLY_LEGACY_GRAPH_FIELDS) ||
    ownsAny(value.quality, CURRENT_ONLY_LEGACY_QUALITY_FIELDS) ||
    ownsAny(value.ubo_analysis, CURRENT_ONLY_LEGACY_UBO_FIELDS) ||
    (value.processing_errors ?? []).some((error) =>
      ownsAny(error, CURRENT_ONLY_LEGACY_ERROR_FIELDS)
    )
  );
}

function hasSubstantiveHistoricalCorporateFacts(
  value: z.infer<typeof LegacyCorporateExtractionBaseSchema>,
): boolean {
  return isMeaningful([
    value.entities,
    value.relationships,
    value.registry_check,
    value.ubo_analysis == null
      ? null
      : {
          ubo_list: value.ubo_analysis.ubo_list,
          ownership_ubos: value.ubo_analysis.ownership_ubos,
          foundation_ubos: value.ubo_analysis.foundation_ubos,
          control_ubos: value.ubo_analysis.control_ubos,
          fallback_ubos: value.ubo_analysis.fallback_ubos,
          chains: value.ubo_analysis.chains,
          notes: value.ubo_analysis.notes,
          unresolved_ambiguities: value.ubo_analysis.unresolved_ambiguities,
          target_entity: value.ubo_analysis.target_entity,
          target_entity_id: value.ubo_analysis.target_entity_id,
          methodology_version: value.ubo_analysis.methodology_version,
        },
    value.graph == null
      ? null
      : {
          target_entity_id: value.graph.target_entity_id,
          target_resolution_status: value.graph.target_resolution_status,
          relationship_resolution_confidence: value.graph.relationship_resolution_confidence,
        },
    value.quality == null
      ? null
      : {
          confidence: value.quality.confidence,
          degraded_mode: value.quality.degraded_mode,
          evidence_strength: value.quality.evidence_strength,
          evidence_coverage: value.quality.evidence_coverage,
          ambiguity_flags: value.quality.ambiguity_flags,
          partial: value.quality.partial,
          weak_evidence_flags: value.quality.weak_evidence_flags,
          unresolved_percentages: value.quality.unresolved_percentages,
        },
  ]);
}

export const LegacyCorporateExtractionSchema = LegacyCorporateExtractionBaseSchema.superRefine(
  (value, context) => {
    if (
      !hasSubstantiveHistoricalCorporateFacts(value) &&
      hasExplicitCurrentProjectionMetadata(value)
    ) {
      addIssue(
        context,
        [],
        "empty legacy projection with Current metadata belongs to the untyped Current branch",
      );
    }
  },
);

const LegacyIdentityHolderSchema = z.object({
  name: z.string().nullable().optional(),
  date_of_birth: z.string().nullable().optional(),
  nationality: z.string().nullable().optional(),
  gender: z.string().nullable().optional(),
}).strip();

const LegacyIdentityDocumentSchema = z.object({
  document_type: z.string().nullable().optional(),
  document_number: z.string().nullable().optional(),
  issuing_country: z.string().nullable().optional(),
  issue_date: z.string().nullable().optional(),
  expiry_date: z.string().nullable().optional(),
}).strip();

const LegacyIdentityResultBaseSchema = z.object({
  graph: z.never().optional(),
  quality: z.never().optional(),
  notes: z.never().optional(),
  holders: z.array(LegacyIdentityHolderSchema).optional(),
  documents: z.array(LegacyIdentityDocumentSchema).optional(),
  confidence: z.enum(["high", "medium", "low"]).optional(),
  degraded_mode: z.boolean().optional(),
  evidence_strength: z.string().optional(),
  evidence_coverage: z.string().optional(),
  ambiguity_flags: z.array(z.string()).optional(),
}).strip();

const LegacyIdentityResultSchema = LegacyIdentityResultBaseSchema.superRefine(
  (value, context) => {
    const hasHistoricalAlias =
      (value.holders ?? []).some((holder) =>
        ["date_of_birth", "nationality", "gender"].some((field) =>
          Object.prototype.hasOwnProperty.call(holder, field)
        )
      ) ||
      (value.documents ?? []).some((document) =>
        ["document_type", "issuing_country", "issue_date", "expiry_date"].some((field) =>
          Object.prototype.hasOwnProperty.call(document, field)
        )
      );
    if (!hasHistoricalAlias) {
      addIssue(
        context,
        [],
        "legacy identity requires an explicit historical alias field",
      );
    }
  },
);

export const LegacyIdentityExtractionSchema = z.object({
  ...legacyForbiddenCurrentFields,
  other_result: z.never().optional(),
  entities: z.never().optional(),
  relationships: z.never().optional(),
  identity_result: LegacyIdentityResultSchema,
}).strip();

const LegacyOtherResultBaseSchema = z.object({
  entities: z.never().optional(),
  relationships: z.never().optional(),
  ubo_analysis: z.never().optional(),
  graph: z.never().optional(),
  quality: z.never().optional(),
  summary: z.string().nullable().optional(),
  document_kind: z.string().nullable().optional(),
  categories: z.array(z.string()).optional(),
  notes: z.array(z.string()).optional(),
}).strip();

const LegacyOtherResultSchema = LegacyOtherResultBaseSchema.superRefine(
  (value, context) => {
    const hasHistoricalSummaryField = ["summary", "document_kind", "categories"]
      .some((field) => Object.prototype.hasOwnProperty.call(value, field));
    if (!hasHistoricalSummaryField) {
      addIssue(
        context,
        [],
        "legacy other requires an explicit historical summary field",
      );
    }
  },
);

export const LegacyOtherExtractionSchema = z.object({
  ...legacyForbiddenCurrentFields,
  identity_result: z.never().optional(),
  entities: z.never().optional(),
  relationships: z.never().optional(),
  other_result: LegacyOtherResultSchema,
}).strip();

export const LegacyExtractionSchema = z.union([
  LegacyCorporateExtractionSchema,
  LegacyIdentityExtractionSchema,
  LegacyOtherExtractionSchema,
]);

export const RawExtractionSchema = z.union([CurrentExtractionSchema, LegacyExtractionSchema]);

export const ExtractionContractUnionSchema = z.union([
  TypedCurrentExtractionSchema.transform((raw) => ({ contract: "current" as const, raw })),
  LegacyExtractionSchema.transform((raw) => ({ contract: "legacy" as const, raw })),
  UntypedCurrentExtractionSchema.transform((raw) => ({ contract: "current" as const, raw })),
]);

export type CurrentExtraction = z.infer<typeof CurrentExtractionSchema>;
export type LegacyExtraction = z.infer<typeof LegacyExtractionSchema>;
export type RawExtraction = z.infer<typeof RawExtractionSchema>;
export type RawEntity = z.infer<typeof CurrentEntitySchema> | z.infer<typeof LegacyEntitySchema>;
export type RawRelationship =
  | z.infer<typeof CurrentRelationshipSchema>
  | z.infer<typeof LegacyRelationshipSchema>;
export type RawUboAnalysis =
  | z.infer<typeof CurrentUboAnalysisSchema>
  | z.infer<typeof LegacyUboAnalysisSchema>;
export type RawQuality = z.infer<typeof CurrentQualitySchema> | z.infer<typeof LegacyQualitySchema>;
export type RawProcessingError = z.infer<typeof ProcessingErrorSchema>;
export type RawGraph = z.infer<typeof CurrentGraphSchema> | z.infer<typeof LegacyGraphSchema>;
export type RegistryCheck = z.infer<typeof RegistryCheckSchema>;
export type RawDegraded = z.infer<typeof DegradedSchema>;
export type CurrentCorporateResult = z.infer<typeof CorporateResultSchema>;
export type CurrentCorporateTarget = z.infer<typeof CorporateTargetSchema>;
export type CurrentCorporateDocument = z.infer<typeof CorporateDocumentSchema>;
export type CurrentCorporateDossier = z.infer<typeof CorporateDossierSchema>;
export type AIDocumentReview = z.infer<typeof AIDocumentReviewSchema>;
export type CurrentIdentityResult = z.infer<typeof IdentityResultSchema>;
export type CurrentOtherResult = z.infer<typeof OtherResultSchema>;
