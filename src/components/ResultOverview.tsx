import { useState } from "react";
import { ArrowLeft, ArrowRight, Building2, ChevronDown, ExternalLink, FileText, ListChecks } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useLanguage } from "@/contexts/LanguageContext";
import type { CanonicalDocument, CanonicalTarget } from "@/lib/extractionAdapter";
import { formatOrgChartRelationshipLabel } from "@/lib/orgChartRelationships";
import {
  formatAmount,
  getNextSteps,
  getParticipations,
  resolveEvidenceSource,
  describeDocument,
  formatPercent,
  summarizeTarget,
  targetStatus,
  type EvidenceRef,
  type ParticipationFact,
} from "@/lib/resultSummary";

const useLang = () => (useLanguage().language === "de" ? "de" : "en");

/** Step 1: compact, clickable list of all targets. No IDs, no status codes. */
export const TargetOverview = ({
  targets,
  onOpen,
}: {
  targets: CanonicalTarget[];
  onOpen: (targetScopeId: string) => void;
}) => {
  const lang = useLang();
  const de = lang === "de";
  return (
    <section className="rounded-xl border border-border bg-card" aria-label={de ? "Gesellschaften" : "Companies"}>
      <div className="flex items-center gap-2 px-4 pt-4 pb-2">
        <Building2 className="w-4 h-4 text-primary" />
        <h3 className="text-sm font-semibold text-foreground">
          {de ? `${targets.length} Gesellschaften im Dossier` : `${targets.length} companies in this dossier`}
        </h3>
      </div>
      <p className="px-4 pb-3 text-xs text-muted-foreground">
        {de ? "Gesellschaft antippen, um Organigramm und Details zu öffnen." : "Tap a company to open its org chart and details."}
      </p>
      <ul className="divide-y divide-border border-t border-border">
        {targets.map((target) => {
          const s = summarizeTarget(target, lang);
          const st = targetStatus(target, lang);
          return (
            <li key={target.targetScopeId}>
              <button
                type="button"
                onClick={() => onOpen(target.targetScopeId)}
                className="w-full min-h-12 text-left px-4 py-3 flex items-center gap-3 hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none"
              >
                <span
                  aria-hidden="true"
                  className={cn("w-2 h-2 rounded-full shrink-0", st.tone === "complete" ? "bg-primary" : "bg-warning")}
                />
                <span className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-3">
                  <span className="block text-sm font-medium text-foreground break-words sm:flex-1">{s.name}</span>
                  <span data-testid="target-status" className="block text-xs text-muted-foreground sm:text-right sm:shrink-0">{st.label}</span>
                </span>
                <ArrowRight className="w-4 h-4 text-muted-foreground shrink-0" />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
};

export const BackToOverview = ({ onBack, name }: { onBack: () => void; name: string | null }) => {
  const de = useLang() === "de";
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button variant="outline" size="sm" onClick={onBack} className="gap-2 min-h-10">
        <ArrowLeft className="w-4 h-4" />
        {de ? "Zur Übersicht" : "Back to overview"}
      </Button>
      {name && <h2 className="text-base font-semibold text-foreground break-words">{name}</h2>}
    </div>
  );
};

/** Shown below the org chart only when something concrete is open. */
export const NextStepsCard = ({ target }: { target: CanonicalTarget }) => {
  const lang = useLang();
  // Exactly one actionable step: the most specific open point first.
  const step = getNextSteps(target, lang)[0];
  if (!step) return null;
  return (
    <section className="rounded-xl border border-warning/40 bg-warning-muted p-4" aria-label={lang === "de" ? "Nächster Schritt" : "Next step"}>
      <div className="flex items-center gap-2 mb-2">
        <ListChecks className="w-4 h-4 text-warning-foreground" />
        <h3 className="text-sm font-semibold text-foreground">
          {lang === "de" ? "Nächster Schritt" : "Next step"}
        </h3>
      </div>
      <p className="text-sm text-foreground">{step}</p>
    </section>
  );
};

function roleLines(f: ParticipationFact, lang: "de" | "en"): { label: string; value: string }[] {
  const de = lang === "de";
  const lines: { label: string; value: string }[] = [];
  if (f.percent !== null) {
    lines.push({ label: de ? "Eigentum" : "Ownership", value: formatPercent(f.percent, lang) });
  } else {
    lines.push({
      label: de ? "Beteiligungsquote" : "Ownership share",
      value: f.amountRole === "liability"
        ? de ? "nicht belegt – die Haftsumme ist keine Quote" : "not evidenced – the liability amount is not a share"
        : de ? "unbekannt (nicht belegt)" : "unknown (not evidenced)",
    });
  }
  if (f.amount !== null) {
    const label = f.amountRole === "liability"
      ? de ? "Haftsumme" : "Liability amount"
      : f.amountRole === "capital"
        ? de ? "Stammeinlage" : "Capital contribution"
        : de ? "Betrag" : "Amount";
    lines.push({ label, value: formatAmount(f.amount, f.currency, lang) });
  }
  if (f.paidAmount !== null) {
    lines.push({ label: de ? "davon eingezahlt" : "of which paid in", value: formatAmount(f.paidAmount, f.currency, lang) });
  }
  const basis = f.basis === "direct" ? (de ? "direkt" : "direct") : f.basis === "indirect" ? (de ? "indirekt" : "indirect") : null;
  const kind = f.amountKind === "subscribed_capital"
    ? de ? "aus Stammeinlage am Stammkapital" : "from capital contribution vs. share capital"
    : f.amountKind === "liability_amount"
      ? de ? "nur Haftsumme – keine Quotenberechnung möglich" : "liability amount only – no share can be calculated"
      : null;
  lines.push({
    label: de ? "Berechnungsbasis" : "Calculation basis",
    value: [basis, kind].filter(Boolean).join(" · ") || (de ? "nicht angegeben" : "not stated"),
  });
  return lines;
}

function openPdf(file: File, page: number | null) {
  const url = URL.createObjectURL(file);
  window.open(page ? `${url}#page=${page}` : url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const EvidenceItem = ({ ev, files, documents, dossierDocumentCount }: { ev: EvidenceRef; files: File[]; documents: CanonicalDocument[]; dossierDocumentCount: number }) => {
  const lang = useLang();
  const de = lang === "de";
  const resolved = resolveEvidenceSource(ev, documents, files, dossierDocumentCount);
  const file = resolved.file;
  const label = resolved.label ?? describeDocument(documents.find((d) => d.sourceDocumentId === ev.sourceDocumentId), lang);
  return (
    <li className="rounded-lg border border-border bg-background p-3 space-y-1">
      <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
        <FileText className="w-3.5 h-3.5" />
        <span className="break-all">{label ?? (de ? "Dokument nicht angegeben" : "Document not stated")}</span>
        <span>· {ev.page ? `${de ? "Seite" : "Page"} ${ev.page}` : de ? "Seite nicht angegeben" : "Page not stated"}</span>
      </div>
      {ev.text && <p className="text-sm text-foreground italic">„{ev.text}“</p>}
      {file && (
        <Button variant="link" size="sm" className="h-auto p-0 gap-1" onClick={() => openPdf(file, ev.page)}>
          <ExternalLink className="w-3.5 h-3.5" />
          {de ? "Im Original-PDF öffnen" : "Open in original PDF"}
        </Button>
      )}
    </li>
  );
};

/** Clickable shareholdings with amounts, basis and source pages. */
export const ParticipationList = ({
  target,
  files,
  documents,
  dossierDocumentCount = 0,
}: {
  target: CanonicalTarget;
  files: File[];
  /** Documents of THIS target only. */
  documents: CanonicalDocument[];
  /** Documents in the whole result (all targets). */
  dossierDocumentCount?: number;
}) => {
  const lang = useLang();
  const de = lang === "de";
  const facts = getParticipations(target);
  const [open, setOpen] = useState<string | null>(null);
  if (facts.length === 0) return null;
  return (
    <section className="rounded-xl border border-border bg-card" aria-label={de ? "Beteiligungen" : "Shareholdings"}>
      <h3 className="px-4 pt-4 pb-2 text-sm font-semibold text-foreground">{de ? "Beteiligungen" : "Shareholdings"}</h3>
      <ul className="divide-y divide-border border-t border-border">
        {facts.map((f) => {
          const expanded = open === f.key;
          const role = formatOrgChartRelationshipLabel(f.type ?? undefined, lang);
          return (
            <li key={f.key}>
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() => setOpen(expanded ? null : f.key)}
                className="w-full min-h-12 text-left px-4 py-3 flex items-center gap-3 hover:bg-muted/50"
              >
                <span className="min-w-0 flex-1 text-sm text-foreground break-words">
                  <span className="font-medium">{f.holderName}</span>
                  <span className="text-muted-foreground"> → </span>
                  {f.ownedName}
                  <span className="block text-xs text-muted-foreground">
                    {[role, f.percent !== null ? formatPercent(f.percent, de ? "de" : "en") : de ? "Quote offen" : "share open"].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <ChevronDown className={cn("w-4 h-4 text-muted-foreground shrink-0 transition-transform", expanded && "rotate-180")} />
              </button>
              {expanded && (
                <div className="px-4 pb-4 space-y-3">
                  <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                    {roleLines(f, lang).map((l) => (
                      <div key={l.label} className="contents">
                        <dt className="text-muted-foreground">{l.label}</dt>
                        <dd className="text-foreground break-words">{l.value}</dd>
                      </div>
                    ))}
                  </dl>
                  {f.evidence.length > 0 ? (
                    <ul className="space-y-2">
                      {f.evidence.map((ev, i) => <EvidenceItem key={i} ev={ev} files={files} documents={documents} dossierDocumentCount={dossierDocumentCount} />)}
                    </ul>
                  ) : (
                    <p className="text-sm text-warning-foreground">
                      {de ? "Für diese Beteiligung liegt kein Beleg im Dokument vor." : "No evidence in the document for this shareholding."}
                    </p>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
};
