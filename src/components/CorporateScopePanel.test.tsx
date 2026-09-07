import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { LanguageProvider } from "@/contexts/LanguageContext";
import type {
  CanonicalDocument,
  CanonicalDossier,
  CanonicalTarget,
} from "@/lib/extractionAdapter";
import { CorporateScopePanel } from "./CorporateScopePanel";

const activeTarget: CanonicalTarget = {
  contract: "current",
  targetScopeId: "synthetic-active-scope-1",
  targetEntityId: "synthetic-active-entity-1",
  sourceDocumentIds: ["synthetic-current-document-1", "synthetic-history-document-1"],
  aliases: [],
  displayName: "Synthetic Active Target GmbH",
  jurisdiction: "AT",
  registrationNumber: "123456a",
  resultStatus: "review",
  entities: [],
  relationships: [],
  uboAnalysis: null,
  graph: null,
  registrySubject: null,
  registryCheck: null,
  aiDocumentReview: null,
  quality: null,
  raw: null,
};

const dossier: CanonicalDossier = {
  scope: "all_documents",
  sourceDocumentIds: [
    "synthetic-current-document-1",
    "synthetic-history-document-1",
    "synthetic-unrelated-document-1",
  ],
  targetEntityIds: ["synthetic-active-entity-1", "synthetic-unrelated-entity-1"],
  targetScopeIds: ["synthetic-active-scope-1", "synthetic-unrelated-scope-1"],
  unresolvedSourceDocumentIds: [],
  targetCount: 2,
  entityCount: 4,
  relationshipCount: 2,
  resultScopeCount: 2,
  resultStatus: "mixed",
  resultCounts: { complete: 1, partial: 0, review: 1, failed: 0 },
  confidenceCounts: { high: 1, medium: 0, low: 1, unknown: 0 },
  raw: {},
};

const historicalDocument: CanonicalDocument = {
  sourceDocumentId: "synthetic-history-document-1",
  sourceFile: "synthetic-formation-record.pdf",
  documentClass: "formation_deed",
  documentKind: "formation_deed",
  issuedAt: "2018-04-12",
  asOfDate: null,
  registrationDate: "2018-04-20",
  isHistorical: true,
  freshnessStatus: "historical",
  freshnessAgeDays: 3068,
  sourceLabel: "Synthetic formation record",
  pipeline: "corporate",
  targetEntityIds: ["synthetic-active-entity-1"],
  targetScopeIds: ["synthetic-active-scope-1"],
  quality: null,
  processingErrors: [],
  aiDocumentReview: null,
  raw: {
    source_document_id: "synthetic-history-document-1",
    source_file: "synthetic-formation-record.pdf",
    document_class: "formation_deed",
    document_kind: "formation_deed",
    issued_at: "2018-04-12",
    as_of_date: null,
    registration_date: "2018-04-20",
    is_historical: true,
    freshness_status: "historical",
    freshness_age_days: 3068,
    source_label: "Synthetic formation record",
    pipeline: "corporate",
    target_entity_ids: ["synthetic-active-entity-1"],
    target_scope_ids: ["synthetic-active-scope-1"],
    quality: null,
    processing_errors: [],
  },
};

const currentDocument: CanonicalDocument = {
  sourceDocumentId: "synthetic-current-document-1",
  sourceFile: "synthetic-current-register.pdf",
  documentClass: "commercial_register_extract",
  documentKind: "commercial_register_extract",
  issuedAt: "2026-08-15",
  asOfDate: "2026-08-14",
  registrationDate: null,
  isHistorical: false,
  freshnessStatus: "stale",
  freshnessAgeDays: 22,
  sourceLabel: "Synthetic current register extract",
  pipeline: "corporate",
  targetEntityIds: ["synthetic-active-entity-1"],
  targetScopeIds: ["synthetic-active-scope-1"],
  quality: null,
  processingErrors: [],
  aiDocumentReview: null,
  raw: {
    source_document_id: "synthetic-current-document-1",
    source_file: "synthetic-current-register.pdf",
    document_class: "commercial_register_extract",
    document_kind: "commercial_register_extract",
    issued_at: "2026-08-15",
    as_of_date: "2026-08-14",
    registration_date: null,
    is_historical: false,
    freshness_status: "stale",
    freshness_age_days: 22,
    source_label: "Synthetic current register extract",
    pipeline: "corporate",
    target_entity_ids: ["synthetic-active-entity-1"],
    target_scope_ids: ["synthetic-active-scope-1"],
    quality: null,
    processing_errors: [],
  },
};

describe("CorporateScopePanel", () => {
  it("separates dossier status and binds metadata to the supplied active-target documents", () => {
    const markup = renderToStaticMarkup(
      <LanguageProvider>
        <CorporateScopePanel
          dossier={dossier}
          target={activeTarget}
          documents={[currentDocument, historicalDocument]}
        />
      </LanguageProvider>,
    );

    expect(markup).toContain("Dossier overview");
    expect(markup).toContain("These values summarize the whole dossier");
    expect(markup).toContain("they are not a quality rating for the selected target");
    expect(markup).toContain("mixed");
    expect(markup).toContain("Target status");
    expect(markup).toContain("review required");

    expect(markup).toContain("Synthetic current register extract");
    expect(markup).toContain("2026-08-15");
    expect(markup).toContain("2026-08-14");
    expect(markup).toContain("older data");
    expect(markup).toContain("Synthetic formation record");
    expect(markup).toContain("2018-04-12");
    expect(markup).toContain("2018-04-20");
    expect(markup).toContain("Historical facts are not a statement about current ownership or current UBO status");
    expect(markup).toContain("Document age describes source freshness only; it is not a statutory validity period");

    expect(markup).not.toContain("synthetic-unrelated-document-1");
    expect(markup).not.toContain("synthetic-unrelated-entity-1");
    expect(markup).not.toContain("synthetic-unrelated-scope-1");
  });
});
