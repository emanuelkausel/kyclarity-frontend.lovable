import { describe, expect, it } from "vitest";
import { deriveSeverity, type QualityInfo } from "./quality";

describe("deriveSeverity", () => {
  it("treats an explicit weak evidence signal as danger", () => {
    const quality: QualityInfo = {
      confidence: null,
      degraded_mode: false,
      evidence_strength: "weak",
      evidence_coverage: null,
      ambiguity_flags: [],
    };

    expect(deriveSeverity(quality)).toBe("danger");
  });
});
