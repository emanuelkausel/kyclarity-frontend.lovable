import { AlertTriangle, Building2, FileText, History } from "lucide-react";

import { useLanguage } from "@/contexts/LanguageContext";
import { localizeSourceLabel } from "@/lib/resultLabels";
import type {
  CanonicalDocument,
  CanonicalDossier,
  CanonicalTarget,
} from "@/lib/extractionAdapter";

interface CorporateScopePanelProps {
  dossier: CanonicalDossier | null;
  target: CanonicalTarget | null;
  documents: CanonicalDocument[];
}

const statusLabels = {
  de: {
    complete: "vollständig",
    partial: "teilweise",
    review: "Prüfung erforderlich",
    failed: "fehlgeschlagen",
    mixed: "gemischt",
    empty: "ohne Ergebnis",
    current: "aktuell",
    stale: "älterer Datenstand",
    historical: "historisch",
    future_dated: "zukünftig datiert",
    unknown: "Aktualität unbekannt",
  },
  en: {
    complete: "complete",
    partial: "partial",
    review: "review required",
    failed: "failed",
    mixed: "mixed",
    empty: "no result",
    current: "current",
    stale: "older data",
    historical: "historical",
    future_dated: "future-dated",
    unknown: "freshness unknown",
  },
} as const;

function displayStatus(
  value: string | null | undefined,
  language: "de" | "en",
): string {
  if (!value) return "–";
  return statusLabels[language][value as keyof typeof statusLabels.de] ?? value.replace(/_/g, " ");
}

function relationshipDocumentId(value: unknown): string | null {
  if (value == null || typeof value !== "object" || Array.isArray(value)) return null;
  const id = (value as Record<string, unknown>).source_document_id;
  return typeof id === "string" ? id : null;
}

function sourcePages(target: CanonicalTarget, sourceDocumentId: string): number[] {
  const pages = new Set<number>();
  for (const value of [...target.entities, ...target.relationships]) {
    if (value == null || typeof value !== "object" || Array.isArray(value)) continue;
    const fact = value as Record<string, unknown>;
    if (fact.source_document_id === sourceDocumentId &&
        typeof fact.page === "number" && Number.isInteger(fact.page)) {
      pages.add(fact.page);
    }
    if (Array.isArray(fact.evidence_references)) {
      for (const reference of fact.evidence_references) {
        if (reference == null || typeof reference !== "object" || Array.isArray(reference)) continue;
        const evidence = reference as Record<string, unknown>;
        if (evidence.source_document_id === sourceDocumentId &&
            typeof evidence.page === "number" && Number.isInteger(evidence.page)) {
          pages.add(evidence.page);
        }
      }
    }
  }
  return [...pages].sort((left, right) => left - right);
}

export const CorporateScopePanel = ({
  dossier,
  target,
  documents,
}: CorporateScopePanelProps) => {
  const { language } = useLanguage();
  const de = language === "de";
  const locale = de ? "de" : "en";

  if (!dossier && !target) return null;

  return (
    <section className="space-y-4" aria-label={de ? "Ergebnisumfang und Quellen" : "Result scope and sources"}>
      {dossier && (
        <div className="rounded-xl border border-border bg-card p-5">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
              <Building2 aria-hidden="true" className="h-5 w-5 text-primary" />
            </div>
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-semibold text-foreground">
                  {de ? "Dossierübersicht" : "Dossier overview"}
                </h2>
                {dossier.resultStatus && (
                  <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                    {displayStatus(dossier.resultStatus, locale)}
                  </span>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                {de
                  ? "Diese Werte fassen das gesamte Dossier zusammen; sie sind keine Qualitätsbewertung des ausgewählten Targets."
                  : "These values summarize the whole dossier; they are not a quality rating for the selected target."}
              </p>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span>{de ? "Targets" : "Targets"}: {dossier.targetCount}</span>
                {dossier.resultScopeCount != null && (
                  <span>{de ? "Ergebnisbereiche" : "Result scopes"}: {dossier.resultScopeCount}</span>
                )}
                <span>{de ? "Offene Dokumente" : "Unresolved documents"}: {dossier.unresolvedSourceDocumentIds.length}</span>
              </div>
              {dossier.resultCounts && (
                <p className="text-xs text-muted-foreground">
                  {de ? "Verteilung" : "Distribution"}: {dossier.resultCounts.complete ?? 0} {displayStatus("complete", locale)}, {dossier.resultCounts.partial ?? 0} {displayStatus("partial", locale)}, {dossier.resultCounts.review ?? 0} {displayStatus("review", locale)}, {dossier.resultCounts.failed ?? 0} {displayStatus("failed", locale)}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {target && (
        <div className="rounded-xl border border-border bg-card p-5" data-testid="active-target-sources">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="font-semibold text-foreground">
                {target.displayName ?? (de ? "Ausgewähltes Target" : "Selected target")}
              </h2>
              <p className="text-xs text-muted-foreground">
                {de
                  ? "Qualität, Beteiligungen, UBOs, Hinweise und Quellen beziehen sich nur auf dieses Target."
                  : "Quality, ownership, UBOs, notices and sources below apply only to this target."}
              </p>
            </div>
            {target.resultStatus && (
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                {de ? "Target-Status" : "Target status"}: {displayStatus(target.resultStatus, locale)}
              </span>
            )}
          </div>

          <h3 className="mb-2 text-sm font-medium text-foreground">
            {de ? "Quelldokumente" : "Source documents"}
          </h3>
          {documents.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {de ? "Keine Quelldokument-Metadaten verfügbar." : "No source-document metadata available."}
            </p>
          ) : (
            <div className="space-y-2">
              {documents.map((document) => {
                const relationCount = target.relationships.filter(
                  (relationship) => relationshipDocumentId(relationship) === document.sourceDocumentId,
                ).length;
                const pages = sourcePages(target, document.sourceDocumentId);
                return (
                  <article
                    key={document.sourceDocumentId}
                    className="rounded-lg border border-border bg-background p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 font-medium text-foreground">
                          {document.isHistorical ? (
                            <History aria-hidden="true" className="h-3.5 w-3.5 text-amber-600" />
                          ) : (
                            <FileText aria-hidden="true" className="h-3.5 w-3.5 text-primary" />
                          )}
                          <span className="break-all">
                            {localizeSourceLabel(document.sourceLabel, de ? "de" : "en") ?? document.sourceFile ?? document.sourceDocumentId}
                          </span>
                        </p>
                        {(document.sourceLabel || document.sourceFile) && (
                          <p className="mt-0.5 break-all font-mono text-[11px] text-muted-foreground">
                            {document.sourceDocumentId}
                          </p>
                        )}
                      </div>
                      {(document.documentKind || document.documentClass) && (
                        <span className="rounded bg-muted px-1.5 py-0.5 text-muted-foreground">
                          {(document.documentKind ?? document.documentClass)?.replace(/_/g, " ")}
                        </span>
                      )}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
                      {document.asOfDate && <span>{de ? "Stand" : "As of"}: {document.asOfDate}</span>}
                      {document.issuedAt && <span>{de ? "Dokumentdatum" : "Issued"}: {document.issuedAt}</span>}
                      {document.registrationDate && <span>{de ? "Registriert" : "Registered"}: {document.registrationDate}</span>}
                      {document.freshnessStatus && <span>{de ? "Aktualität" : "Freshness"}: {displayStatus(document.freshnessStatus, locale)}</span>}
                      {document.freshnessAgeDays != null && <span>{document.freshnessAgeDays} {de ? "Tage alt" : "days old"}</span>}
                      {relationCount > 0 && <span>{relationCount} {de ? "Strukturbeziehungen" : "structure relationships"}</span>}
                      {pages.length > 0 && (
                        <span>{de ? "Seite(n)" : "Page(s)"}: {pages.join(", ")}</span>
                      )}
                    </div>
                    {document.isHistorical && (
                      <p className="mt-2 flex items-start gap-1.5 text-amber-700 dark:text-amber-400">
                        <AlertTriangle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        {de
                          ? "Historische Angaben sind keine Aussage zur aktuellen Beteiligung oder zum aktuellen UBO-Status."
                          : "Historical facts are not a statement about current ownership or current UBO status."}
                      </p>
                    )}
                    {document.processingErrors.length > 0 && (
                      <p className="mt-2 text-destructive">
                        {de ? "Hinweise zur Verarbeitung" : "Processing notices"}: {document.processingErrors.length}
                      </p>
                    )}
                  </article>
                );
              })}
            </div>
          )}
          {documents.some((document) => document.freshnessAgeDays != null) && (
            <p className="mt-3 text-[11px] text-muted-foreground">
              {de
                ? "Das Dokumentalter beschreibt nur die Aktualität der Quelle und keine gesetzliche Gültigkeitsfrist."
                : "Document age describes source freshness only; it is not a statutory validity period."}
            </p>
          )}
        </div>
      )}
    </section>
  );
};
