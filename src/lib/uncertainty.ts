// Uncertainty-aware rendering guard.
// Frontend MUST reflect backend signals 1:1. If the backend says "ambiguous"
// or "low confidence" or "noisy partial extraction", we are not allowed to
// render a clean organigram.

export type UncertaintyMode = "clean" | "warning" | "safe";

export interface UncertaintyAssessment {
  /** True if a normal, clean organigram MUST NOT be rendered. */
  block: boolean;
  /** Specific backend reasons that triggered the block. */
  reasons: string[];
  /** Counts surfaced to the user. */
  weakEvidenceFlags: number;
  unresolvedPercentages: number;
  /** Optional ids of relationships that are "noisy partial chart survivors". */
  noisyRelationshipIds: string[];
  /** Whether the backend reported degraded mode. */
  degradedMode: boolean;
  /** Number of processing errors reported by backend. */
  processingErrorCount: number;
  /** Whether backend marked result as partial. */
  partial: boolean;
}

interface MinimalRelationship {
  id?: string;
  provenance?: string;
  ownership_percent?: number | null;
  percentage?: number | null;
  evidence_strength?: string;
  weak_evidence?: boolean;
  [k: string]: unknown;
}

interface MinimalGraph {
  target_resolution_status?: string;
  relationship_resolution_confidence?: string;
  [k: string]: unknown;
}

interface MinimalData {
  graph?: MinimalGraph;
  relationships?: MinimalRelationship[];
  partial?: boolean;
  processing_errors?: unknown[];
  degraded_mode?: boolean;
  weak_evidence_flags?: unknown[] | number;
  unresolved_percentages?: unknown[] | number;
  [k: string]: unknown;
}

const NOISY_PROVENANCE = "partial_noisy_chart_survivor";

function countOrLength(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return Math.max(0, Math.trunc(value));
  if (Array.isArray(value)) return value.length;
  return 0;
}

/**
 * Inspect backend response and decide whether the organigram must be blocked.
 *
 * P0 hard rules — block normal rendering if ANY:
 *  - graph.target_resolution_status != "resolved"  (and field is present)
 *  - graph.relationship_resolution_confidence == "low"
 *  - any relationship.provenance == "partial_noisy_chart_survivor"
 */
export function assessUncertainty(data: MinimalData | null | undefined): UncertaintyAssessment {
  const reasons: string[] = [];
  const noisyRelationshipIds: string[] = [];

  if (!data) {
    return {
      block: false,
      reasons,
      weakEvidenceFlags: 0,
      unresolvedPercentages: 0,
      noisyRelationshipIds,
      degradedMode: false,
      processingErrorCount: 0,
      partial: false,
    };
  }

  const graph = data.graph || {};
  const targetStatus = typeof graph.target_resolution_status === "string"
    ? graph.target_resolution_status.toLowerCase()
    : undefined;
  const relConfidence = typeof graph.relationship_resolution_confidence === "string"
    ? graph.relationship_resolution_confidence.toLowerCase()
    : undefined;

  if (targetStatus !== undefined && targetStatus !== "resolved") {
    reasons.push(`target_resolution_status=${targetStatus}`);
  }
  if (relConfidence === "low") {
    reasons.push("relationship_resolution_confidence=low");
  }

  const relationships = Array.isArray(data.relationships) ? data.relationships : [];
  let weakCount = 0;
  let unresolvedPct = 0;
  for (const rel of relationships) {
    if (typeof rel?.provenance === "string" && rel.provenance.toLowerCase() === NOISY_PROVENANCE) {
      if (rel.id) noisyRelationshipIds.push(rel.id);
      else noisyRelationshipIds.push(`${rel.from ?? "?"}→${rel.to ?? "?"}`);
    }
    if (rel?.weak_evidence === true || (typeof rel?.evidence_strength === "string" && rel.evidence_strength.toLowerCase() === "weak")) {
      weakCount++;
    }
    const pct = (rel?.ownership_percent ?? rel?.percentage);
    if (pct === null || pct === undefined) unresolvedPct++;
  }

  if (noisyRelationshipIds.length > 0) {
    reasons.push(`provenance=${NOISY_PROVENANCE} (${noisyRelationshipIds.length})`);
  }

  const weakEvidenceFlags = Math.max(weakCount, countOrLength(data.weak_evidence_flags));
  const unresolvedPercentages = Math.max(unresolvedPct, countOrLength(data.unresolved_percentages));
  const processingErrorCount = countOrLength(data.processing_errors);
  const degradedMode = data.degraded_mode === true;
  const partial = data.partial === true;

  return {
    block: reasons.length > 0,
    reasons,
    weakEvidenceFlags,
    unresolvedPercentages,
    noisyRelationshipIds,
    degradedMode,
    processingErrorCount,
    partial,
  };
}

/** Returns true if the relationship was flagged as a noisy survivor. */
export function isNoisyRelationship(rel: MinimalRelationship | null | undefined): boolean {
  if (!rel) return false;
  return typeof rel.provenance === "string" && rel.provenance.toLowerCase() === NOISY_PROVENANCE;
}
