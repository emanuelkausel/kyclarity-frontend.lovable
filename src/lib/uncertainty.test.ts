import { describe, it, expect } from "vitest";
import { assessUncertainty, isNoisyRelationship } from "./uncertainty";

describe("assessUncertainty — P0 hard rendering guard", () => {
  it("blocks rendering when target_resolution_status != resolved", () => {
    const a = assessUncertainty({
      graph: { target_resolution_status: "ambiguous", relationship_resolution_confidence: "high" },
      relationships: [],
    });
    expect(a.block).toBe(true);
    expect(a.reasons.some((r) => r.includes("target_resolution_status"))).toBe(true);
  });

  it("blocks rendering when relationship_resolution_confidence is low", () => {
    const a = assessUncertainty({
      graph: { target_resolution_status: "resolved", relationship_resolution_confidence: "low" },
      relationships: [],
    });
    expect(a.block).toBe(true);
    expect(a.reasons).toContain("relationship_resolution_confidence=low");
  });

  it("blocks rendering when ANY relationship has provenance=partial_noisy_chart_survivor", () => {
    const a = assessUncertainty({
      graph: { target_resolution_status: "resolved", relationship_resolution_confidence: "high" },
      relationships: [
        { id: "r1", provenance: "ocr_clean" },
        { id: "r2", provenance: "partial_noisy_chart_survivor" },
      ],
    });
    expect(a.block).toBe(true);
    expect(a.noisyRelationshipIds).toEqual(["r2"]);
  });

  it("does NOT block when target resolved + confidence high + no noisy survivors", () => {
    const a = assessUncertainty({
      graph: { target_resolution_status: "resolved", relationship_resolution_confidence: "high" },
      relationships: [
        { id: "r1", provenance: "ocr_clean", ownership_percent: 100 },
      ],
    });
    expect(a.block).toBe(false);
    expect(a.reasons).toHaveLength(0);
  });

  it("does NOT block when graph metadata is missing entirely (backwards compat)", () => {
    const a = assessUncertainty({ relationships: [{ id: "r1", ownership_percent: 50 }] });
    expect(a.block).toBe(false);
  });

  it("counts weak evidence flags and unresolved percentages", () => {
    const a = assessUncertainty({
      relationships: [
        { id: "r1", evidence_strength: "weak", ownership_percent: null },
        { id: "r2", weak_evidence: true, ownership_percent: 25 },
        { id: "r3", ownership_percent: null },
      ],
    });
    expect(a.weakEvidenceFlags).toBe(2);
    expect(a.unresolvedPercentages).toBe(2);
  });

  it("propagates degraded_mode, partial, and processing_errors count", () => {
    const a = assessUncertainty({
      partial: true,
      degraded_mode: true,
      processing_errors: ["err1", "err2", "err3"],
      relationships: [],
    });
    expect(a.partial).toBe(true);
    expect(a.degradedMode).toBe(true);
    expect(a.processingErrorCount).toBe(3);
  });

  it("returns safe defaults for null input", () => {
    const a = assessUncertainty(null);
    expect(a.block).toBe(false);
    expect(a.reasons).toEqual([]);
  });
});

describe("isNoisyRelationship", () => {
  it("identifies noisy survivors case-insensitively", () => {
    expect(isNoisyRelationship({ provenance: "PARTIAL_NOISY_CHART_SURVIVOR" })).toBe(true);
    expect(isNoisyRelationship({ provenance: "ocr_clean" })).toBe(false);
    expect(isNoisyRelationship(null)).toBe(false);
  });
});
