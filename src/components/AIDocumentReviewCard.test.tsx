import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { LanguageProvider } from "@/contexts/LanguageContext";
import type { AIDocumentReview } from "@/lib/extractionContract";
import { AIDocumentReviewCard } from "./AIDocumentReviewCard";

function render(review: AIDocumentReview) {
  return renderToStaticMarkup(
    <LanguageProvider>
      <AIDocumentReviewCard review={review} />
    </LanguageProvider>,
  );
}

describe("AIDocumentReviewCard", () => {
  it("shows source-bound findings without claiming register verification", () => {
    const html = render({
      method: "openai_document_review_v1",
      execution_status: "completed",
      outcome: "attention_required",
      sources: [{ source_document_id: "document_0001", reviewed_pages: [2] }],
      findings: [{
        fact_category: "registration_number",
        review_result: "potential_missing_fact",
        source_document_id: "document_0001",
        page_number: 2,
        extracted_fact_path: "entities",
        summary: "A synthetic registry identifier may be missing.",
      }],
      reason: null,
    });

    expect(html).toContain("AI document review");
    expect(html).toContain("A synthetic registry identifier may be missing.");
    expect(html).toContain("document_0001");
    expect(html).toContain("not independent registry verification");
    expect(html).toContain("privacy-minimized excerpts from document text");
    expect(html).not.toContain("original-text pages");
  });

  it("shows an explicit non-run reason as inconclusive", () => {
    const html = render({
      method: "openai_document_review_v1",
      execution_status: "not_executed",
      outcome: "inconclusive",
      sources: [{ source_document_id: "document_0002", reviewed_pages: [] }],
      findings: [],
      reason: "disabled",
    });

    expect(html).toContain("Not performed");
    expect(html).toContain("not enabled");
    expect(html).not.toContain("No supported issue");
  });

  it("uses success styling only for a completed no-discrepancy outcome", () => {
    const successful = render({
      method: "openai_document_review_v1",
      execution_status: "completed",
      outcome: "no_supported_discrepancy",
      sources: [{ source_document_id: "document_0001", reviewed_pages: [1] }],
      findings: [],
      reason: null,
    });
    const inconclusive = render({
      method: "openai_document_review_v1",
      execution_status: "completed",
      outcome: "inconclusive",
      sources: [{ source_document_id: "document_0001", reviewed_pages: [1] }],
      findings: [],
      reason: null,
    });

    expect(successful).toContain('data-review-tone="success"');
    expect(successful).toContain("border-emerald-500/30");
    expect(inconclusive).toContain('data-review-tone="neutral"');
    expect(inconclusive).not.toContain("border-emerald-500/30");
  });
});
