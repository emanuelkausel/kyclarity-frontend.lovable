// Quality assessment helpers for extraction results

export interface QualityInfo {
  confidence: string | null;
  degraded_mode: boolean;
  evidence_strength: string | null;
  evidence_coverage: string | null;
  ambiguity_flags: string[];
}

export type Severity = "normal" | "warning" | "danger";

/** Map backend quality fields into a single UI severity level */
export function deriveSeverity(q: QualityInfo | null | undefined): Severity {
  if (!q) return "normal";
  if (
    q.confidence === "low" ||
    q.degraded_mode ||
    q.evidence_coverage === "minimal" ||
    q.evidence_strength === "weak"
  ) {
    return "danger";
  }
  if (
    q.confidence === "medium" ||
    q.evidence_coverage === "partial" ||
    q.evidence_strength === "moderate" ||
    q.ambiguity_flags.length > 0
  ) {
    return "warning";
  }
  return "normal";
}

/** Extract QualityInfo from a raw API result object (top-level or sub-result) */
export function extractQuality(obj: Record<string, unknown> | null | undefined): QualityInfo | null {
  if (!obj) return null;
  const confidence = typeof obj.confidence === "string" ? obj.confidence : null;
  const evidenceStrength =
    typeof obj.evidence_strength === "string" ? obj.evidence_strength : null;
  const evidenceCoverage =
    typeof obj.evidence_coverage === "string" ? obj.evidence_coverage : null;
  const ambiguityFlags = Array.isArray(obj.ambiguity_flags)
    ? obj.ambiguity_flags.filter((flag): flag is string => typeof flag === "string")
    : [];
  if (
    confidence == null &&
    evidenceStrength == null &&
    evidenceCoverage == null &&
    obj.degraded_mode !== true &&
    ambiguityFlags.length === 0
  ) {
    return null;
  }
  return {
    confidence,
    degraded_mode: obj.degraded_mode === true,
    evidence_strength: evidenceStrength,
    evidence_coverage: evidenceCoverage,
    ambiguity_flags: ambiguityFlags,
  };
}

/** i18n labels for quality states */
export function getQualityLabels(lang: "en" | "de") {
  const de = lang === "de";
  return {
    highConfidence: de ? "Hohe Konfidenz" : "High confidence",
    partiallySupported: de ? "Teilweise gestützt" : "Partially supported",
    lowConfidence: de ? "Niedrige Konfidenz" : "Low confidence",
    degradedMode: de ? "Eingeschränkter Analysemodus" : "Processed in degraded mode",
    coveragePartial: de
      ? "Nicht alle relevanten Informationen konnten sicher ausgewertet werden"
      : "Not all relevant information could be evaluated confidently",
    coverageMinimal: de
      ? "Nur eine eingeschränkte Aussage ist möglich"
      : "Only a limited conclusion is possible",
    ambiguityDetected: de ? "Mehrdeutigkeiten erkannt" : "Ambiguities detected",
    possiblyIncomplete: de ? "Möglicherweise unvollständig" : "Possibly incomplete",
    notFullyResolved: de ? "Nicht vollständig aufgelöst" : "Not fully resolved",
    incompleteResult: de ? "Unvollständiges Ergebnis" : "Incomplete result",
  };
}
