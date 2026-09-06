import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LanguageProvider } from "@/contexts/LanguageContext";
import {
  ResultMetaSignals,
  type ResultMetaSignalsData,
} from "./ResultMetaSignals";

function renderSignals(data: ResultMetaSignalsData): string {
  return renderToStaticMarkup(
    <LanguageProvider>
      <ResultMetaSignals data={data} />
    </LanguageProvider>,
  );
}

describe("ResultMetaSignals", () => {
  it("renders only explicit backend meta-signals", () => {
    const markup = renderSignals({
      partial: true,
      processing_errors: [{ code: "synthetic_processing_error" }],
      evidence_strength: "weak",
      degraded_mode: true,
    });

    expect(markup).toContain("incomplete");
    expect(markup).toContain("1 processing error(s)");
    expect(markup).toContain("Weak evidence");
    expect(markup).toContain("degraded mode");
  });

  it("does not reinterpret an unknown evidence value as moderate", () => {
    const markup = renderSignals({ evidence_strength: "synthetic_explicit_value" });

    expect(markup).toContain("Evidence: synthetic_explicit_value");
    expect(markup).not.toContain("Moderate evidence");
  });
});
