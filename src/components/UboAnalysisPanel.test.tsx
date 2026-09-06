import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LanguageProvider } from "@/contexts/LanguageContext";
import {
  adaptExtraction,
  RawUboAnalysisSchema,
  type CurrentRawUboAnalysis,
} from "@/lib/extractionAdapter";
import { UboAnalysisPanel, hasUboAnalysisContent } from "./UboAnalysisPanel";

function currentAnalysis(value: unknown): CurrentRawUboAnalysis {
  return RawUboAnalysisSchema.parse(value);
}

function renderCurrentAnalysis(analysis: CurrentRawUboAnalysis): string {
  return renderToStaticMarkup(
    <LanguageProvider>
      <UboAnalysisPanel analysis={analysis} contract="current" />
    </LanguageProvider>,
  );
}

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

  it("keeps fallback candidates out of the finalized UBO section", () => {
    const analysis = currentAnalysis({
      target_entity: "Synthetic Candidate Target",
      target_entity_id: "synthetic-candidate-target-1",
      fallback_candidates: [{
        person_name: "Synthetic Candidate Person",
        canonical_name: "synthetic candidate person",
        control_basis: ["managing_director_fallback"],
        is_fallback_ubo: false,
        confidence: "low",
        ubo_entity_id: "synthetic-candidate-person-1",
      }],
      direct_ownership_layer_complete: false,
      ultimate_ownership_chain_complete: false,
      resolved_direct_ownership_percent: 0,
      resolved_ultimate_ownership_percent: 0,
      unresolved_upstream_entities: [],
      ubo_resolution_status: "fallback_candidate",
    });

    const markup = renderCurrentAnalysis(analysis);

    expect(markup).toContain("Possible UBO candidates only");
    expect(markup).toContain("fallback candidates, not finalized UBOs");
    expect(markup).toContain("Possible candidates — not confirmed");
    expect(markup.match(/Synthetic Candidate Person/g)).toHaveLength(1);
    expect(markup).not.toContain("Ultimate Beneficial Owners (UBOs)");
  });

  it("labels a partial result and its open upstream chain as incomplete", () => {
    const analysis = currentAnalysis({
      target_entity: "Synthetic Partial Target",
      target_entity_id: "synthetic-partial-target-1",
      ubo_list: [{
        person_name: "Synthetic Supported Owner",
        canonical_name: "synthetic supported owner",
        total_effective_ownership_percent: 60,
        control_basis: ["direct_ownership"],
        confidence: "high",
        ubo_entity_id: "synthetic-supported-owner-1",
      }],
      ownership_ubos: [{
        person_name: "Synthetic Supported Owner",
        canonical_name: "synthetic supported owner",
        total_effective_ownership_percent: 60,
        control_basis: ["direct_ownership"],
        confidence: "high",
        ubo_entity_id: "synthetic-supported-owner-1",
      }],
      direct_ownership_layer_complete: true,
      ultimate_ownership_chain_complete: false,
      resolved_direct_ownership_percent: 100,
      resolved_ultimate_ownership_percent: 60,
      unresolved_upstream_entities: ["Synthetic Unresolved Parent SE"],
      ubo_resolution_status: "partial",
    });

    const markup = renderCurrentAnalysis(analysis);

    expect(markup).toContain("UBO partially determined");
    expect(markup).toContain("Supported UBOs (incomplete)");
    expect(markup).toContain("Open ownership chains");
    expect(markup).toContain("Synthetic Unresolved Parent SE");
    expect(markup).not.toContain(">UBO determined<");
  });

  it("does not present unresolved or historical-only states as final", () => {
    const unresolvedMarkup = renderCurrentAnalysis(currentAnalysis({
      target_entity: "Synthetic Unresolved Target",
      target_entity_id: "synthetic-unresolved-target-1",
      direct_ownership_layer_complete: true,
      ultimate_ownership_chain_complete: false,
      resolved_direct_ownership_percent: 100,
      resolved_ultimate_ownership_percent: 0,
      unresolved_upstream_entities: ["Synthetic Unknown Holding AG"],
      ubo_resolution_status: "unresolved",
    }));
    const historicalMarkup = renderCurrentAnalysis(currentAnalysis({
      target_entity: "Synthetic Historical Target",
      target_entity_id: "synthetic-historical-target-1",
      ubo_list: [{
        person_name: "Synthetic Historical Person",
        canonical_name: "synthetic historical person",
        control_basis: ["historical_ownership"],
        confidence: "medium",
        ubo_entity_id: "synthetic-historical-person-1",
      }],
      direct_ownership_layer_complete: false,
      ultimate_ownership_chain_complete: false,
      resolved_direct_ownership_percent: 0,
      resolved_ultimate_ownership_percent: 0,
      unresolved_upstream_entities: [],
      ubo_resolution_status: "historical_only",
    }));

    expect(unresolvedMarkup).toContain("UBO unresolved");
    expect(unresolvedMarkup).toContain("prevent a final UBO conclusion");
    expect(unresolvedMarkup).not.toContain("Ultimate Beneficial Owners (UBOs)");

    expect(historicalMarkup).toContain("Historical UBO information only");
    expect(historicalMarkup).toContain("does not establish the current UBO status");
    expect(historicalMarkup).toContain("Historical UBO information");
    expect(historicalMarkup).not.toContain("Ultimate Beneficial Owners (UBOs)");
    expect(historicalMarkup).not.toContain(">UBO determined<");
  });
});
