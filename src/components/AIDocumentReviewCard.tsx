import { AlertTriangle, BrainCircuit, CheckCircle2, CircleSlash2 } from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useLanguage } from "@/contexts/LanguageContext";
import type { AIDocumentReview } from "@/lib/extractionContract";
import { cn } from "@/lib/utils";

interface Props {
  review: AIDocumentReview;
}

const copy = {
  de: {
    title: "KI-Dokumentenprüfung",
    disclaimer:
      "Ein zweiter KI-Lauf hat ausgewählte, datenschutzminimierte Ausschnitte des Dokumenttexts mit den extrahierten Fakten verglichen. Das ist keine unabhängige Registerbestätigung und ändert keine Dokument-, Beteiligungs- oder UBO-Fakten.",
    completed: "Ausgeführt",
    partial: "Teilweise ausgeführt",
    not_executed: "Nicht ausgeführt",
    failed: "Fehlgeschlagen",
    no_supported_discrepancy: "Keine belegte Auffälligkeit im geprüften Ausschnitt",
    attention_required: "Auffälligkeiten zur Prüfung",
    inconclusive: "Kein belastbares Prüfergebnis",
    pages: "Geprüfte Seiten",
    reasons: {
      disabled: "Die KI-Dokumentenprüfung ist in dieser Laufzeit nicht aktiviert.",
      job_review_budget_exhausted: "Das begrenzte Prüfkontingent dieses Laufs war ausgeschöpft.",
      extraction_incomplete: "Die Dokumentextraktion war unvollständig.",
      no_safe_relevant_text: "Es stand kein sicher versendbarer relevanter Text zur Verfügung.",
      upstream_unavailable: "Der KI-Dienst war nicht verfügbar.",
      privacy_guard: "Der Datenschutzfilter hat den Prüflauf blockiert.",
      invalid_upstream_response: "Die Modellantwort war nicht sicher an Dokumentbelege bindbar.",
      partial_document_reviews: "Nicht alle Quelldokumente konnten belastbar geprüft werden.",
    },
    categories: {
      document_type: "Dokumentart",
      date_binding: "Datumsbindung",
      person_or_shareholder: "Person / Gesellschafter",
      ownership_or_contribution: "Beteiligung / Stammeinlage",
      capital_or_payment: "Kapital / Einzahlung",
      registration_number: "Register- bzw. Firmenbuchnummer",
      role: "Rolle",
    },
    results: {
      potential_missing_fact: "Möglicherweise fehlender Fakt",
      potential_mismatch: "Mögliche Abweichung",
      insufficient_evidence: "Beleg nicht ausreichend",
    },
  },
  en: {
    title: "AI document review",
    disclaimer:
      "A second AI pass compared selected privacy-minimized excerpts from document text with the extracted facts. This is not independent registry verification and does not change document, ownership, or UBO facts.",
    completed: "Completed",
    partial: "Partially completed",
    not_executed: "Not performed",
    failed: "Failed",
    no_supported_discrepancy: "No supported issue in the reviewed excerpt",
    attention_required: "Issues to review",
    inconclusive: "No conclusive review result",
    pages: "Reviewed pages",
    reasons: {
      disabled: "AI document review is not enabled in this runtime.",
      job_review_budget_exhausted: "This run's bounded review budget was exhausted.",
      extraction_incomplete: "Document extraction was incomplete.",
      no_safe_relevant_text: "No relevant text could be sent safely.",
      upstream_unavailable: "The AI service was unavailable.",
      privacy_guard: "The privacy guard blocked the review.",
      invalid_upstream_response: "The model response could not be bound safely to document evidence.",
      partial_document_reviews: "Not all source documents could be reviewed conclusively.",
    },
    categories: {
      document_type: "Document type",
      date_binding: "Date binding",
      person_or_shareholder: "Person / shareholder",
      ownership_or_contribution: "Ownership / contribution",
      capital_or_payment: "Capital / payment",
      registration_number: "Registry number",
      role: "Role",
    },
    results: {
      potential_missing_fact: "Potential missing fact",
      potential_mismatch: "Potential mismatch",
      insufficient_evidence: "Insufficient evidence",
    },
  },
} as const;

export function AIDocumentReviewCard({ review }: Props) {
  const { language } = useLanguage();
  const t = copy[language === "de" ? "de" : "en"];
  const successful = review.execution_status === "completed" &&
    review.outcome === "no_supported_discrepancy";
  const hasFindings = review.outcome === "attention_required";
  const Icon = hasFindings
    ? AlertTriangle
    : successful
      ? CheckCircle2
      : CircleSlash2;

  return (
    <Card data-testid="ai-document-review">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-lg">
            <BrainCircuit aria-hidden="true" className="h-5 w-5 text-primary" />
            {t.title}
          </CardTitle>
          <span
            data-review-tone={hasFindings ? "warning" : successful ? "success" : "neutral"}
            className={cn(
              "rounded-full border px-2 py-0.5 text-xs font-medium",
              hasFindings
                ? "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                : successful
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
                  : "border-border bg-muted text-muted-foreground",
            )}
          >
            {t[review.execution_status]}
          </span>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-start gap-2 text-sm">
          <Icon
            aria-hidden="true"
            className={cn(
              "mt-0.5 h-4 w-4 shrink-0",
              hasFindings ? "text-amber-600" : successful ? "text-emerald-600" : "text-muted-foreground",
            )}
          />
          <div>
            <p className="font-medium text-foreground">{t[review.outcome]}</p>
            {review.reason && (
              <p className="mt-1 text-xs text-muted-foreground">{t.reasons[review.reason]}</p>
            )}
          </div>
        </div>

        {review.sources.some((source) => source.reviewed_pages.length > 0) && (
          <div className="space-y-1 text-xs text-muted-foreground">
            {review.sources.map((source) => (
              <p key={source.source_document_id}>
                <span className="font-mono">{source.source_document_id}</span>
                {source.reviewed_pages.length > 0 && ` · ${t.pages}: ${source.reviewed_pages.join(", ")}`}
              </p>
            ))}
          </div>
        )}

        {review.findings.length > 0 && (
          <div className="space-y-2">
            {review.findings.map((finding, index) => (
              <article
                key={`${finding.source_document_id}-${finding.page_number}-${index}`}
                className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-3"
              >
                <div className="flex flex-wrap gap-2 text-xs font-medium text-amber-800 dark:text-amber-300">
                  <span>{t.categories[finding.fact_category]}</span>
                  <span aria-hidden="true">·</span>
                  <span>{t.results[finding.review_result]}</span>
                </div>
                <p className="mt-1 text-sm text-foreground">{finding.summary}</p>
                <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                  {finding.source_document_id} · {language === "de" ? "Seite" : "Page"} {finding.page_number}
                </p>
              </article>
            ))}
          </div>
        )}

        <p className="text-xs text-muted-foreground">{t.disclaimer}</p>
      </CardContent>
    </Card>
  );
}
