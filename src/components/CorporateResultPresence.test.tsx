import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { LanguageProvider } from "@/contexts/LanguageContext";
import { adaptExtraction, type CanonicalExtraction } from "@/lib/extractionAdapter";
import { getVisibleResultComponents } from "@/lib/extractionSelectors";
import {
  CorporateResultPresence,
  shouldShowCorporateResultPresence,
} from "./CorporateResultPresence";

function loadBackendValidatedFixture(relativePath: string): CanonicalExtraction {
  const input = JSON.parse(
    readFileSync(new URL(relativePath, import.meta.url), "utf8"),
  ) as unknown;
  const adapted = adaptExtraction(input);
  if (!adapted.ok) throw new Error("backend-validated Current fixture was rejected");
  return adapted.model;
}

describe("Corporate result presence gate", () => {
  it("rejects a default-only dossier and renders an explicit substantive no-target state", () => {
    const defaultOnly = JSON.parse(
      readFileSync(
        new URL(
          "../../tests/fixtures/public_contract/minimal_current_corporate_dossier.json",
          import.meta.url,
        ),
        "utf8",
      ),
    ) as unknown;
    expect(adaptExtraction(defaultOnly).ok).toBe(false);

    const populated = loadBackendValidatedFixture(
      "../../tests/fixtures/current_contract/corporate.json",
    );
    const model = {
      ...populated,
      targets: [],
      activeTargetScopeId: null,
      activeSourceDocumentId: null,
      dossier: null,
    };

    expect(getVisibleResultComponents(model)).toEqual({
      corporate: true,
      identity: false,
      other: false,
    });
    expect(shouldShowCorporateResultPresence(model)).toBe(true);

    const markup = renderToStaticMarkup(
      <LanguageProvider>
        <CorporateResultPresence dossier={model.dossier} />
      </LanguageProvider>,
    );
    expect(markup).toContain("Corporate result available");
    expect(markup).toContain("without a target-scoped view");
    expect(markup).not.toContain("Dossier scope");
  });

  it("does not replace a real target view or a non-Corporate result", () => {
    const corporate = loadBackendValidatedFixture(
      "../../tests/fixtures/current_contract/corporate.json",
    );
    const identity = loadBackendValidatedFixture(
      "../../tests/fixtures/current_contract/identity.json",
    );

    expect(corporate.targets).toHaveLength(1);
    expect(shouldShowCorporateResultPresence(corporate)).toBe(false);
    expect(getVisibleResultComponents(identity).corporate).toBe(false);
    expect(shouldShowCorporateResultPresence(identity)).toBe(false);
  });
});
