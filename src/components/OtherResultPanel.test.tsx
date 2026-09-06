import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LanguageProvider } from "@/contexts/LanguageContext";
import { adaptExtraction } from "@/lib/extractionAdapter";
import { OtherResultPanel } from "./OtherResultPanel";

function renderOther(input: unknown): string {
  const adapted = adaptExtraction(input);
  if (!adapted.ok || !adapted.model.other) {
    throw new Error("other-result fixture rejected by extraction contract");
  }
  return renderToStaticMarkup(
    <LanguageProvider>
      <OtherResultPanel result={adapted.model.other} />
    </LanguageProvider>,
  );
}

describe("OtherResultPanel contract branches", () => {
  it("renders the backend-validated Current graph, entities, relationships and quality", () => {
    const current = JSON.parse(
      readFileSync(
        new URL("../../tests/fixtures/current_contract/other.json", import.meta.url),
        "utf8",
      ),
    ) as unknown;
    const markup = renderOther(current);

    expect(markup).toContain("Structured other result");
    expect(markup).toContain("Synthetic Other Person");
    expect(markup).toContain("associated_with");
    expect(markup).toContain("Graph type");
    expect(markup).toContain("Evidence strength");
    expect(markup).toContain("Scope");
    expect(markup).not.toContain("Other document (legacy)");
  });

  it("keeps legacy summary fields on the explicit Legacy branch", () => {
    const markup = renderOther({
      other_result: {
        summary: "Synthetic legacy summary",
        document_kind: "synthetic_note",
        categories: ["synthetic_category"],
        notes: ["Synthetic legacy note"],
      },
    });

    expect(markup).toContain("Other document (legacy)");
    expect(markup).toContain("Synthetic legacy summary");
    expect(markup).toContain("synthetic_category");
    expect(markup).not.toContain("Structured other result");
  });
});
