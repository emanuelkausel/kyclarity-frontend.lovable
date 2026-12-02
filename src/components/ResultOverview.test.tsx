// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useEffect } from "react";
import { LanguageProvider, useLanguage } from "@/contexts/LanguageContext";
import type { CanonicalDocument, CanonicalTarget } from "@/lib/extractionAdapter";
import { describeDocument, getNextSteps, resolveEvidenceSource, summarizeTarget, targetStatus } from "@/lib/resultSummary";
import { isSuspectAddress, localizeCountry } from "@/lib/resultLabels";
import { ProcessedSummary } from "./ProcessedSummary";
import { NextStepsCard, ParticipationList, TargetOverview } from "./ResultOverview";

afterEach(() => {
  cleanup();
});

function target(partial: Partial<CanonicalTarget> & { targetScopeId: string }): CanonicalTarget {
  return {
    contract: "current",
    targetEntityId: null,
    sourceDocumentIds: [],
    aliases: [],
    displayName: null,
    jurisdiction: null,
    registrationNumber: null,
    resultStatus: null,
    entities: [],
    relationships: [],
    uboAnalysis: null,
    graph: null,
    registrySubject: null,
    registryCheck: null,
    aiDocumentReview: null,
    quality: null,
    raw: null,
    ...partial,
  } as CanonicalTarget;
}

const doc = (id: string, file: string | null) => ({ sourceDocumentId: id, sourceFile: file }) as CanonicalDocument;

const gmbh = target({
  targetScopeId: "scope-gmbh-0001",
  targetEntityId: "co-1",
  displayName: "Alpha Test GmbH",
  sourceDocumentIds: ["doc-a"],
  entities: [
    { id: "co-1", type: "company", name: "Alpha Test GmbH" },
    { id: "p-1", type: "person", name: "Erika Muster" },
  ] as never,
  relationships: [
    {
      id: "r1", from_entity_id: "p-1", to_entity_id: "co-1", type: "owns", ownership_percent: 100,
      amount: 35000, currency: "EUR", amount_kind: "stammeinlage", source_document_id: "doc-a",
      source_file: "alpha.pdf", page: 2, evidence_text: "Erika Muster 100 %",
    },
  ] as never,
  uboAnalysis: { ubo_list: [{ person_name: "Erika Muster" }] } as never,
});

const kg = target({
  targetScopeId: "scope-kg-0002",
  targetEntityId: "kg-1",
  displayName: "Beta Test KG",
  sourceDocumentIds: ["doc-b"],
  entities: [
    { id: "kg-1", type: "company", name: "Beta Test KG" },
    { id: "p-2", type: "person", name: "Max Kommandit" },
  ] as never,
  relationships: [
    {
      id: "r2", from_entity_id: "p-2", to_entity_id: "kg-1", type: "limited_partner_of",
      amount: 5000, currency: "EUR", amount_kind: "liability_amount", source_document_id: "doc-b",
      source_file: "beta.pdf", page: 1, evidence_text: "Haftsumme EUR 5.000",
    },
  ] as never,
});

const partialChain = target({
  targetScopeId: "scope-partial-0003",
  targetEntityId: "co-3",
  displayName: "Gamma Test GmbH",
  entities: [
    { id: "co-3", type: "company", name: "Gamma Test GmbH" },
    { id: "co-h", type: "company", name: "Holding Test AG" },
  ] as never,
  relationships: [
    { id: "r3", from_entity_id: "co-h", to_entity_id: "co-3", type: "owns", ownership_percent: 100 },
  ] as never,
  uboAnalysis: {
    ultimate_ownership_chain_complete: false,
    ubo_resolution_status: "partial",
    unresolved_upstream_entities: ["co-h", "entity-unknown-9f3a-77"],
  } as never,
});

const German = ({ children }: { children: React.ReactNode }) => {
  const { language, setLanguage } = useLanguage();
  useEffect(() => setLanguage("de"), [setLanguage]);
  return language === "de" ? <>{children}</> : null;
};
const renderDe = (ui: React.ReactElement) =>
  render(<LanguageProvider><German>{ui}</German></LanguageProvider>);

describe("result summary rules", () => {
  it("single GmbH with full evidence has no open point", () => {
    const s = summarizeTarget(gmbh, "en");
    expect(s.openPoint).toBe(false);
    expect(s.sentence).toBe("All 1 shareholdings are evidenced; beneficial owners: Erika Muster.");
    expect(getNextSteps(gmbh, "en")).toEqual([]);
  });

  it("KG liability amount is never treated as an ownership share", () => {
    const s = summarizeTarget(kg, "de");
    expect(s.resolved).toBe(0);
    expect(s.openPoint).toBe(true);
    expect(getNextSteps(kg, "de")[0]).toContain("Gesellschaftsvertrag von Beta Test KG prüfen");
    expect(getNextSteps(kg, "de")[0]).toContain("nur die Haftsumme belegt");
  });

  it("partial chain names the known parent and never leaks unnamed IDs", () => {
    const steps = getNextSteps(partialChain, "en");
    expect(steps[0]).toContain("Clarify who owns Holding Test AG");
    expect(steps.join(" ")).not.toContain("entity-unknown-9f3a-77");
    expect(steps.join(" ")).toContain("One parent company is not named");
  });
});

describe("evidence source resolution", () => {
  const pdf = new File(["x"], "alpha.pdf", { type: "application/pdf" });
  it("resolves only documents of the same target", () => {
    const ev = { sourceDocumentId: "doc-a", sourceFile: "alpha.pdf", page: 2, text: null };
    expect(resolveEvidenceSource(ev, [doc("doc-a", "alpha.pdf")], [pdf])).toEqual({ label: "alpha.pdf", file: pdf });
    expect(resolveEvidenceSource(ev, [doc("doc-b", "beta.pdf")], [pdf])).toEqual({ label: null, file: null });
  });
  it("refuses mismatched names, placeholders and ambiguous session files", () => {
    const ev = { sourceDocumentId: "doc-a", sourceFile: "other.pdf", page: 1, text: null };
    expect(resolveEvidenceSource(ev, [doc("doc-a", "alpha.pdf")], [pdf]).label).toBeNull();
    const red = { sourceDocumentId: "doc-a", sourceFile: null, page: 1, text: null };
    expect(resolveEvidenceSource(red, [doc("doc-a", "[REDACTED]")], [pdf]).label).toBeNull();
    const dup = new File(["y"], "alpha.pdf", { type: "application/pdf" });
    expect(resolveEvidenceSource(red, [doc("doc-a", "alpha.pdf")], [pdf, dup])).toEqual({ label: "alpha.pdf", file: null });
  });
});

describe("result overview interaction", () => {
  it("multi-target overview lists names and sentences without IDs and opens a target", () => {
    const onOpen = vi.fn();
    renderDe(<TargetOverview targets={[gmbh, kg, partialChain]} onOpen={onOpen} />);
    expect(screen.getByText("3 Gesellschaften im Dossier")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/scope-|co-1|kg-1|mixed/);
    fireEvent.click(screen.getByRole("button", { name: /Beta Test KG/ }));
    expect(onOpen).toHaveBeenCalledWith("scope-kg-0002");
  });

  it("shows exactly one next step, and none when nothing is open", () => {
    const { unmount } = renderDe(<NextStepsCard target={partialChain} />);
    expect(screen.getByText("Nächster Schritt")).toBeTruthy();
    expect(screen.getAllByText(/Holding Test AG|nicht namentlich/).length).toBe(1);
    unmount();
    renderDe(<NextStepsCard target={gmbh} />);
    expect(screen.queryByText("Nächster Schritt")).toBeNull();
  });

  it("KG participation shows liability, not a share, and no foreign file names", () => {
    renderDe(<ParticipationList target={kg} files={[]} documents={[doc("doc-a", "alpha.pdf")]} />);
    fireEvent.click(screen.getByRole("button", { name: /Max Kommandit/ }));
    expect(screen.getByText("Haftsumme")).toBeTruthy();
    expect(screen.getByText("nicht belegt – die Haftsumme ist keine Quote")).toBeTruthy();
    expect(document.body.textContent).not.toContain("beta.pdf");
    expect(document.body.textContent).not.toContain("alpha.pdf");
    expect(screen.queryByText("Im Original-PDF öffnen")).toBeNull();
  });

  it("offers the original PDF only for a verified file of this target", () => {
    const pdf = new File(["x"], "alpha.pdf", { type: "application/pdf" });
    renderDe(<ParticipationList target={gmbh} files={[pdf]} documents={[doc("doc-a", "alpha.pdf")]} />);
    fireEvent.click(screen.getByRole("button", { name: /Erika Muster/ }));
    expect(screen.getByText("Im Original-PDF öffnen")).toBeTruthy();
  });
});

describe("role duplicates", () => {
  it("does not flag a role-only duplicate when the share is evidenced", () => {
    const dup = target({
      ...gmbh,
      relationships: [
        ...(gmbh.relationships as never[]),
        { id: "r1b", from_entity_id: "p-1", to_entity_id: "co-1", type: "shareholder_of" },
      ] as never,
    });
    expect(getNextSteps(dup, "en")).toEqual([]);
  });
});

describe("withheld file names", () => {
  const withheld = "[source file withheld by retention policy]";
  const ev = { sourceDocumentId: "doc-a", sourceFile: withheld, page: 2, text: null };
  const only = new File(["x"], "upload.pdf", { type: "application/pdf" });
  const second = new File(["y"], "second.pdf", { type: "application/pdf" });
  it("links the original only for a single-file upload with a single result document", () => {
    expect(resolveEvidenceSource(ev, [doc("doc-a", withheld)], [only], 1)).toEqual({ label: "upload.pdf", file: only });
  });
  it("never guesses by order when several files were uploaded", () => {
    expect(resolveEvidenceSource(ev, [doc("doc-a", withheld)], [only, second], 3)).toEqual({ label: null, file: null });
    expect(resolveEvidenceSource(ev, [doc("doc-a", withheld)], [only], 2)).toEqual({ label: null, file: null });
  });
});

describe("several open parent companies", () => {
  it("names every unresolved parent in the one next step", () => {
    const t = target({ ...partialChain, uboAnalysis: { unresolved_upstream_entities: ["Alpha Test GmbH", "Beta Test GmbH"] } } as never);
    const step = getNextSteps(t, "de")[0];
    expect(step).toContain("Alpha Test GmbH");
    expect(step).toContain("Beta Test GmbH");
  });
});

describe("company picker status", () => {
  it("counts open ownership chains", () => {
    expect(targetStatus(partialChain, "de")).toEqual({ label: "2 Eigentümerketten offen", tone: "open" });
  });
  it("flags open shares for liability-only KG partners", () => {
    expect(targetStatus(kg, "de").label).toBe("Beteiligungsquoten offen");
  });
  it("says complete only when everything is evidenced and quality is normal", () => {
    expect(targetStatus(gmbh, "de")).toEqual({ label: "Vollständig belegt", tone: "complete" });
    const low = { ...gmbh, quality: { confidence: "low" } } as CanonicalTarget;
    expect(targetStatus(low, "de").tone).toBe("review");
  });
  it("picker rows show the short status, not the long sentence", () => {
    renderDe(<TargetOverview targets={[gmbh, partialChain]} onOpen={() => {}} />);
    expect(screen.getAllByTestId("target-status").map((n) => n.textContent)).toEqual(["Vollständig belegt", "2 Eigentümerketten offen"]);
    expect(document.body.textContent).not.toContain("Clarify");
  });
});

describe("labels and addresses", () => {
  it("localizes the English register source label in German only for display", () => {
    const d = { sourceDocumentId: "d", sourceFile: null, sourceLabel: "Austrian commercial register excerpt", asOfDate: null } as unknown as CanonicalDocument;
    expect(describeDocument(d, "de")).toBe("Firmenbuchauszug (Österreich)");
    expect(describeDocument(d, "en")).toBe("Austrian commercial register excerpt");
    expect(d.sourceLabel).toBe("Austrian commercial register excerpt");
  });
  it("localizes known countries and keeps unknown ones", () => {
    expect(localizeCountry("Austria", "de")).toBe("Österreich");
    expect(localizeCountry("Narnia", "de")).toBe("Narnia");
  });
  it("flags a leading fragment like 'T, Schreibergasse' without changing it", () => {
    expect(isSuspectAddress("T, Schreibergasse, 1/2/3 1230 Wien")).toBe(true);
    expect(isSuspectAddress("Lorettostraße 26, 6060 Hall in Tirol")).toBe(false);
  });
});

describe("processed summary", () => {
  it("shows the true upload count with file list and new analysis", () => {
    const files = Array.from({ length: 5 }, (_, i) => new File(["x"], `doc-${i}.pdf`, { type: "application/pdf" }));
    const onNew = vi.fn();
    renderDe(<ProcessedSummary files={files} documentCount={7} imported={false} onNewAnalysis={onNew} />);
    expect(screen.getByText("5 Dokumente verarbeitet")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Dateien/ }));
    expect(screen.getByText("doc-4.pdf")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Neue Analyse/ }));
    expect(onNew).toHaveBeenCalled();
  });
});
