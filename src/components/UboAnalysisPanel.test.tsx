import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LanguageProvider } from "@/contexts/LanguageContext";
import { adaptExtraction } from "@/lib/extractionAdapter";
import { UboAnalysisPanel, hasUboAnalysisContent } from "./UboAnalysisPanel";

function loadBackendValidatedOtherAnalysis() {
  const input = JSON.parse(
    readFileSync(
      new URL("../../tests/fixtures/current_contract/other.json", import.meta.url),
      "utf8",
    ),
  ) as unknown;
  const adapted = adaptExtraction(input);
  if (!adapted.ok || adapted.model.other?.contract !== "current" || !adapted.model.other.uboAnalysis) {
    throw new Error("backend-validated Current fixture rejected by frontend contract");
  }
  return adapted.model.other.uboAnalysis;
}

function loadBackendValidatedMetadataOnlyAnalysis() {
  const input = JSON.parse(
    readFileSync(
      new URL(
        "../../tests/fixtures/public_contract/other_ubo_metadata_only.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ) as unknown;
  const adapted = adaptExtraction(input);
  if (!adapted.ok || adapted.model.other?.contract !== "current" || !adapted.model.other.uboAnalysis) {
    throw new Error("backend-validated UBO metadata fixture rejected by frontend contract");
  }
  return adapted.model.other.uboAnalysis;
}

describe("UboAnalysisPanel Current contract content", () => {
  it("renders every structured uncertainty field from the backend-validated fixture", () => {
    const analysis = loadBackendValidatedOtherAnalysis();

    expect(analysis.ubo_list).toEqual([]);
    expect(analysis.chains).toEqual([]);
    expect(hasUboAnalysisContent(analysis, "current")).toBe(true);

    const markup = renderToStaticMarkup(
      <LanguageProvider>
        <UboAnalysisPanel analysis={analysis} contract="current" />
      </LanguageProvider>,
    );
    expect(markup).toContain("No UBO conclusion is made for this non-corporate synthetic graph.");
    expect(markup).toContain("synthetic_other_graph_ambiguity");
    expect(markup).toContain("ambiguous_entities");
    expect(markup).toContain("ambiguous_edges");
    expect(markup).toContain("unresolved_percentages");
    expect(markup).toContain("unresolved_directions");
    expect(markup).toContain("unsupported_regions");
    expect(markup).toContain("weak_evidence_flags");
    expect(markup).toContain("ambiguity_details");
    expect(markup).toContain("other-person-synthetic-1");
    expect(markup).toContain("other-relationship-synthetic-1");
    expect(markup).toContain("XY-SYNTHETIC-UNSUPPORTED");
    expect(markup).toContain("synthetic_other_weak_evidence");
    expect(markup).toContain("Synthetic ambiguity retained for offline contract coverage.");
  });

  it("renders target and methodology when no UBO or uncertainty list has content", () => {
    const analysis = loadBackendValidatedMetadataOnlyAnalysis();

    expect(analysis.ubo_list).toBeUndefined();
    expect(analysis.ambiguity_details).toBeUndefined();
    expect(hasUboAnalysisContent(analysis, "current")).toBe(true);

    const markup = renderToStaticMarkup(
      <LanguageProvider>
        <UboAnalysisPanel analysis={analysis} contract="current" />
      </LanguageProvider>,
    );
    expect(markup).toContain("Synthetic Metadata Target");
    expect(markup).toContain("other-metadata-target-synthetic-1");
    expect(markup).toContain("synthetic-metadata-only-v1");
  });
});
