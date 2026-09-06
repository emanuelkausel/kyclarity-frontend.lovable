import { describe, expect, it } from "vitest";
import {
  assignParallelOrgChartEdgeLanes,
  assignParallelOrgChartLabelOffsets,
  deduplicateOrgChartRelationships,
  formatOrgChartEdgeLabel,
  formatOrgChartRelationshipLabel,
  mergeOrgChartRelationships,
} from "./orgChartRelationships";

describe("assignParallelOrgChartEdgeLanes", () => {
  it("separates owns and shareholder_of labels with identical endpoints", () => {
    const lanes = assignParallelOrgChartEdgeLanes([
      { fromId: "owner-1", toId: "company-1", type: "owns" },
      { fromId: "owner-1", toId: "company-1", type: "shareholder_of" },
      { fromId: "owner-2", toId: "company-1", type: "owns" },
    ]);

    expect(lanes).toEqual([-0.5, 0.5, 0]);
  });

  it("keeps parallel owns and shareholder_of facts visibly distinct", () => {
    expect(formatOrgChartEdgeLabel("owns", 100, "de")).toBe("Besitzt · 100%");
    expect(formatOrgChartEdgeLabel("shareholder_of", undefined, "de")).toBe(
      "Gesellschafter",
    );
    expect(formatOrgChartEdgeLabel("owns", 100, "en")).not.toBe(
      formatOrgChartEdgeLabel("shareholder_of", 100, "en"),
    );
    expect(formatOrgChartRelationshipLabel("future_backend_fact", "de")).toBe(
      "future_backend_fact",
    );

    const offsets = assignParallelOrgChartLabelOffsets(
      [
        { fromId: "owner-1", toId: "company-1" },
        { fromId: "owner-1", toId: "company-1" },
      ],
      [100, 128],
      16,
    );
    expect(offsets).toEqual([-72, 72]);
    expect(offsets[1] - 128 / 2).toBeGreaterThan(offsets[0] + 100 / 2);
  });
});

describe("deduplicateOrgChartRelationships", () => {
  it("keeps owns and shareholder_of separate for identical endpoints", () => {
    const relationships = deduplicateOrgChartRelationships([
      { from: "owner-1", to: "company-1", type: "owns" },
      { from: "owner-1", to: "company-1", type: "shareholder_of" },
    ]);

    expect(relationships.map((relationship) => relationship.type)).toEqual([
      "owns",
      "shareholder_of",
    ]);
  });

  it("still removes an exact duplicate render edge", () => {
    const first = { from: "owner-1", to: "company-1", type: "owns" };
    const relationships = deduplicateOrgChartRelationships([
      first,
      { from: "owner-1", to: "company-1", type: "owns" },
      { from: "company-1", to: "owner-1", type: "owns", id: "reverse" },
    ]);

    expect(relationships).toEqual([
      first,
      { from: "company-1", to: "owner-1", type: "owns", id: "reverse" },
    ]);
  });

  it("keeps distinct backend facts with distinct relationship ids", () => {
    const relationships = deduplicateOrgChartRelationships([
      { id: "fact-1", from: "owner-1", to: "company-1", type: "owns" },
      { id: "fact-2", from: "owner-1", to: "company-1", type: "owns" },
    ]);

    expect(relationships).toHaveLength(2);
  });

  it("keeps all backend facts while suppressing a chain-derived edge for the same endpoints", () => {
    const relationships = mergeOrgChartRelationships(
      [
        { id: "fact-owns", from: "owner-1", to: "company-1", type: "owns" },
        { id: "fact-role", from: "owner-1", to: "company-1", type: "shareholder_of" },
      ],
      [{ from: "owner-1", to: "company-1", type: "ownership" }],
    );

    expect(relationships.map((relationship) => relationship.type)).toEqual([
      "owns",
      "shareholder_of",
    ]);
  });
});
