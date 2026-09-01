import { useMemo, useState, type ReactNode } from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowRight,
  BadgeCheck,
  ChevronDown,
  ChevronRight,
  Clock,
  FileText,
  Info,
  ShieldCheck,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useLanguage } from "@/contexts/LanguageContext";
import {
  buildFactRows,
  classifyAutomatic,
  requiresManualReviewWarning,
  type FactField,
  type FactRow,
} from "@/lib/firmenakte";
import type { FailureClassification, RegistryCheckResponse } from "@/lib/firmenakteTypes";

interface Props {
  /** Automatic result embedded in the completed job. Never re-requested. */
  data: RegistryCheckResponse;
  /** Manual cross-check, rendered only as an explicit fallback. */
  manualFallback?: ReactNode;
}

type Lang = "en" | "de";

const copy = {
  de: {
    title: "Automatischer Firmenakte-Abgleich",
    source: "Firmenakte – kommerzielle externe Datenquelle",
    intro:
      "Der Abgleich wurde automatisch als Teil der Dokumentenanalyse durchgeführt. Es werden keine weiteren Abfragen ausgelöst.",
    resolvedTitle: "Geprüfte Firmendaten",
    resolvedNote:
      "Ergebnis des automatischen Abgleichs zwischen Dokument und externer kommerzieller Quelle.",
    evidenceTitle: "Belegebenen",
    extracted: "Aus Dokument extrahiert",
    observed: "Von Firmenakte beobachtet (kommerzielle Quelle)",
    resolved: "Geprüfter Wert",
    fieldHeader: "Feld",
    correctionsTitle: "Automatisch korrigierte Werte",
    correctionNote:
      "Automatisch aufgelöst durch die deterministische Identitätsregel. Der Wert aus dem Dokument bleibt als Beleg erhalten und wird nicht überschrieben.",
    badgeConfirmed: "Bestätigt",
    badgeCorrected: "Korrigiert",
    badgeNormalized: "Normalisiert",
    badgeDivergent: "Abweichung",
    badgeOneSource: "Nur eine Quelle",
    badgeOpen: "Offen",
    notAttempted: "Für dieses Dokument wurde kein automatischer Firmenakte-Abgleich durchgeführt.",
    unavailableTitle: "Automatischer Abgleich nicht möglich",
    unavailableNote:
      "Die extrahierten Dokumentdaten bleiben unverändert gültig. Es erfolgt kein automatischer erneuter Versuch.",
    ambiguousTitle: "Unternehmen nicht eindeutig bestimmbar",
    ambiguousNote:
      "Es konnte kein eindeutiger Treffer bestätigt werden. Es werden keine Werte übernommen oder korrigiert.",
    reviewTitle: "Manuelle Prüfung empfohlen",
    reviewNote:
      "Der Abgleich hat Punkte ergeben, die eine menschliche Prüfung erfordern. Daten werden nicht überschrieben.",
    resolvedTitleBanner: "Firmenidentität eindeutig bestätigt",
    contradictionNote:
      "Offene Widersprüche zwischen Dokument und externer Quelle – bitte manuell prüfen.",
    policy: "Prüfregel",
    reasonLabel: "Begründung",
    genericReason: "Ergebnis der automatischen Prüfung (Details liegen nicht in lesbarer Form vor).",
    crawl: "Datenstand der Quelle",
    crawlNote: "Zeitpunkt der Datenerhebung des Anbieters – kein rechtlich wirksamer Stichtag.",
    requests: "Anbieter-Abfragen",
    privacy:
      "Ergebnisse werden nur in dieser Ansicht angezeigt – keine Speicherung, keine Überschreibung extrahierter Daten.",
    showEvidence: "Belegebenen anzeigen",
    hideEvidence: "Belegebenen ausblenden",
    showManual: "Manuellen Quercheck anzeigen (Fallback)",
    hideManual: "Manuellen Quercheck ausblenden",
    manualHint:
      "Nur nötig, wenn der automatische Abgleich nicht eindeutig war oder die Suchnummer korrigiert werden muss.",
    empty: "—",
    missingInExtraction: "Im Dokument nicht vorhanden",
    missingInSource: "In externer Quelle fehlend",
    fields: {
      registration_number: "Firmenbuchnummer",
      company_name: "Firmenname",
      legal_form: "Rechtsform",
      status: "Status",
      address_or_seat: "Adresse / Sitz",
    } as Record<FactField, string>,
    statusValues: { active: "Aktiv", inactive: "Inaktiv" } as Record<string, string>,
    failure: {
      not_configured: "Externe Quelle nicht konfiguriert",
      not_found: "Kein Eintrag gefunden",
      timeout: "Zeitüberschreitung bei der externen Quelle",
      access_denied: "Zugriff verweigert",
      unauthorized: "Anbieter-Authentifizierung fehlgeschlagen",
      rate_limited: "Anbieter-Limit erreicht",
      provider_unavailable: "Externe Quelle nicht verfügbar",
      provider_error: "Fehler bei der externen Quelle",
      invalid_response: "Ungültige Anbieterantwort",
      unexpected_provider_response: "Unerwartete Anbieterantwort",
      unsupported_schema: "Nicht unterstütztes Antwortformat",
      incomplete_identity: "Unternehmensidentität unvollständig",
      unknown: "Abgleich derzeit nicht möglich",
    } as Record<FailureClassification, string>,
    policies: {
      firmenakte_unique_exact_identity_v1:
        "Eindeutige, exakte Identitätsübereinstimmung (Firmenakte)",
    } as Record<string, string>,
    reasons: {
      provider_not_configured: "Die externe Quelle ist nicht konfiguriert.",
      valid_fnr_identity_consistent:
        "Gültige Firmenbuchnummer, Identität konsistent bestätigt.",
      direct_lookup_unavailable: "Direkte Abfrage über die Nummer war nicht verfügbar.",
      direct_lookup_identity_conflict:
        "Die direkte Abfrage ergab einen Identitätskonflikt.",
      company_name_missing: "Kein Firmenname für die Suche vorhanden.",
      search_unavailable: "Die Suche der externen Quelle war nicht verfügbar.",
      search_pagination_incomplete: "Die Trefferliste war unvollständig.",
      search_pagination_inconsistent: "Die Trefferliste war inkonsistent.",
      search_pagination_completeness_unproven:
        "Die Vollständigkeit der Trefferliste konnte nicht nachgewiesen werden.",
      identity_ambiguous_or_conflicting: "Identität mehrdeutig oder widersprüchlich.",
      unique_exact_name_no_identity_conflict:
        "Eindeutiger exakter Namenstreffer ohne Identitätskonflikt.",
      prior_attempt_outcome_unknown: "Ergebnis eines früheren Versuchs unbekannt.",
      idempotency_state_unavailable: "Prüfstatus konnte nicht ermittelt werden.",
    } as Record<string, string>,
  },
  en: {
    title: "Automatic Firmenakte verification",
    source: "Firmenakte – commercial external data source",
    intro:
      "This cross-check ran automatically as part of the document analysis. No further requests are triggered.",
    resolvedTitle: "Verified company data",
    resolvedNote:
      "Result of the automatic comparison between the document and the external commercial source.",
    evidenceTitle: "Evidence layers",
    extracted: "Extracted from document",
    observed: "Observed by Firmenakte (commercial source)",
    resolved: "Verified value",
    fieldHeader: "Field",
    correctionsTitle: "Automatically corrected values",
    correctionNote:
      "Automatically resolved by the deterministic identity policy. The document value is preserved as evidence and is never overwritten.",
    badgeConfirmed: "Confirmed",
    badgeCorrected: "Corrected",
    badgeNormalized: "Normalized",
    badgeDivergent: "Divergent",
    badgeOneSource: "Single source",
    badgeOpen: "Open",
    notAttempted: "No automatic Firmenakte verification was performed for this document.",
    unavailableTitle: "Automatic verification not possible",
    unavailableNote:
      "The extracted document data remains valid and unchanged. No automatic retry is performed.",
    ambiguousTitle: "Company could not be uniquely identified",
    ambiguousNote:
      "No unique match could be confirmed. No values are adopted or corrected.",
    reviewTitle: "Manual review recommended",
    reviewNote:
      "The comparison raised points that require human review. Data is never overwritten.",
    resolvedTitleBanner: "Company identity uniquely confirmed",
    contradictionNote:
      "Open contradictions between document and external source – please review manually.",
    policy: "Verification policy",
    reasonLabel: "Reason",
    genericReason: "Outcome of the automatic verification (no readable detail available).",
    crawl: "Provider crawl timestamp",
    crawlNote: "Provider data timestamp – not a legal effective date.",
    requests: "Provider requests",
    privacy:
      "Results are shown in this view only – no storage, no overwriting of extracted data.",
    showEvidence: "Show evidence layers",
    hideEvidence: "Hide evidence layers",
    showManual: "Show manual cross-check (fallback)",
    hideManual: "Hide manual cross-check",
    manualHint:
      "Only needed when the automatic check was inconclusive or the lookup number must be corrected.",
    empty: "—",
    missingInExtraction: "Not present in document",
    missingInSource: "Missing from external source",
    fields: {
      registration_number: "Registration number",
      company_name: "Company name",
      legal_form: "Legal form",
      status: "Status",
      address_or_seat: "Address / seat",
    } as Record<FactField, string>,
    statusValues: {} as Record<string, string>,
    failure: {
      not_configured: "External source not configured",
      not_found: "Not found",
      timeout: "External source timed out",
      access_denied: "Access denied",
      unauthorized: "Provider authentication failed",
      rate_limited: "Provider rate limit reached",
      provider_unavailable: "External source unavailable",
      provider_error: "External source error",
      invalid_response: "Invalid provider response",
      unexpected_provider_response: "Unexpected provider response",
      unsupported_schema: "Unsupported response format",
      incomplete_identity: "Incomplete company identity",
      unknown: "Verification not available right now",
    } as Record<FailureClassification, string>,
    policies: {
      firmenakte_unique_exact_identity_v1:
        "Unique exact identity match (Firmenakte)",
    } as Record<string, string>,
    reasons: {
      provider_not_configured: "The external source is not configured.",
      valid_fnr_identity_consistent: "Valid registration number, identity consistently confirmed.",
      direct_lookup_unavailable: "Direct lookup by registration number was unavailable.",
      direct_lookup_identity_conflict: "The direct lookup returned an identity conflict.",
      company_name_missing: "No company name available for the search.",
      search_unavailable: "The external source search was unavailable.",
      search_pagination_incomplete: "The result list was incomplete.",
      search_pagination_inconsistent: "The result list was inconsistent.",
      search_pagination_completeness_unproven:
        "Completeness of the result list could not be proven.",
      identity_ambiguous_or_conflicting: "Identity ambiguous or conflicting.",
      unique_exact_name_no_identity_conflict:
        "Unique exact name match with no identity conflict.",
      prior_attempt_outcome_unknown: "Outcome of a previous attempt is unknown.",
      idempotency_state_unavailable: "Verification state could not be determined.",
    } as Record<string, string>,
  },
} satisfies Record<Lang, unknown>;

type Copy = (typeof copy)["de"];

function formatTimestamp(value: string | null | undefined, lang: Lang): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString(lang === "de" ? "de-AT" : "en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

/** Localize known status vocabulary; unknown values are shown untouched. */
function localizeValue(field: FactField, value: string | null, t: Copy): string | null {
  if (!value) return value;
  if (field !== "status") return value;
  return t.statusValues[value.trim().toLowerCase()] ?? value;
}

function Banner({
  tone,
  icon: Icon,
  title,
  note,
}: {
  tone: "success" | "warning" | "info";
  icon: typeof Info;
  title: string;
  note?: string;
}) {
  const styles = {
    success: "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300",
    warning: "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300",
    info: "border-border bg-muted/40 text-muted-foreground",
  } as const;
  return (
    <div className={cn("flex items-start gap-2 rounded-md border p-3 text-sm", styles[tone])}>
      <Icon className="w-4 h-4 mt-0.5 shrink-0" />
      <div className="space-y-1">
        <div className="font-medium">{title}</div>
        {note && <p className="text-xs opacity-90">{note}</p>}
      </div>
    </div>
  );
}

function StatusPill({ label, tone }: { label: string; tone: "success" | "warning" | "info" | "neutral" }) {
  const styles = {
    success: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30",
    warning: "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30",
    info: "bg-blue-500/15 text-blue-700 dark:text-blue-400 border-blue-500/30",
    neutral: "bg-muted text-muted-foreground border-border",
  } as const;
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap",
        styles[tone],
      )}
    >
      {label}
    </span>
  );
}

export function AutomaticFirmenakteCard({ data, manualFallback }: Props) {
  const { language } = useLanguage();
  const lang: Lang = language === "de" ? "de" : "en";
  const t = copy[lang];

  const [showEvidence, setShowEvidence] = useState(false);
  const [showManual, setShowManual] = useState(false);

  const state = useMemo(() => classifyAutomatic(data), [data]);
  const rows: FactRow[] = useMemo(() => buildFactRows(data), [data]);
  const corrections = rows.filter((r) => r.corrected);
  const crawledAt = formatTimestamp(data.source_snapshot?.retrieved_at, lang);
  const openContradiction = requiresManualReviewWarning(data);
  const showResolvedTable = state.kind === "resolved" || state.kind === "review";

  const reasonText = data.resolution_reason
    ? (t.reasons[data.resolution_reason] ?? t.genericReason)
    : null;
  const policyText = data.resolution_policy_id
    ? (t.policies[data.resolution_policy_id] ?? data.resolution_policy_id)
    : null;

  const rowTonePill = (row: FactRow) => {
    if (row.normalized) return { label: t.badgeConfirmed, tone: "success" as const };
    if (row.corrected) return { label: t.badgeCorrected, tone: "info" as const };
    if (row.divergent) return { label: t.badgeDivergent, tone: "warning" as const };
    if (row.onlyOneSource) return { label: t.badgeOneSource, tone: "neutral" as const };
    if (row.extracted && row.observed) return { label: t.badgeConfirmed, tone: "success" as const };
    return { label: t.badgeOpen, tone: "neutral" as const };
  };

  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}>
      <Card className="overflow-hidden">
        <CardHeader className="pb-4">
          <CardTitle className="text-base font-semibold flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-primary" />
            {t.title}
          </CardTitle>
          <p className="text-xs text-muted-foreground">{t.source}</p>
          <p className="text-sm text-muted-foreground">{t.intro}</p>
        </CardHeader>

        <CardContent className="space-y-4">
          {state.kind === "not_attempted" && (
            <Banner tone="info" icon={Info} title={t.notAttempted} />
          )}
          {state.kind === "unavailable" && (
            <Banner
              tone="warning"
              icon={AlertTriangle}
              title={`${t.unavailableTitle}: ${t.failure[state.classification]}`}
              note={t.unavailableNote}
            />
          )}
          {state.kind === "ambiguous" && (
            <Banner
              tone="warning"
              icon={AlertTriangle}
              title={t.ambiguousTitle}
              note={t.ambiguousNote}
            />
          )}
          {state.kind === "review" && (
            <Banner tone="warning" icon={AlertTriangle} title={t.reviewTitle} note={t.reviewNote} />
          )}
          {state.kind === "resolved" && (
            <Banner
              tone="success"
              icon={BadgeCheck}
              title={t.resolvedTitleBanner}
              note={t.resolvedNote}
            />
          )}

          {openContradiction && state.kind !== "not_attempted" && (
            <p className="flex items-start gap-2 text-sm text-amber-700 dark:text-amber-400">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
              {t.contradictionNote}
            </p>
          )}

          {/* Primary: resolved / verified facts */}
          {showResolvedTable && rows.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-sm font-semibold text-foreground">{t.resolvedTitle}</h4>
              <div className="rounded-lg border border-border overflow-hidden">
                <div className="hidden sm:grid grid-cols-[1.1fr_1.6fr_auto] gap-4 px-4 py-2 bg-muted/40 text-[11px] font-medium uppercase tracking-wide text-muted-foreground border-b border-border">
                  <div>{t.fieldHeader}</div>
                  <div>{t.resolved}</div>
                  <div className="text-right">Status</div>
                </div>
                {rows.map((row) => {
                  const pill = rowTonePill(row);
                  const value =
                    localizeValue(row.field, row.resolved ?? row.extracted, t) ?? t.empty;
                  return (
                    <div
                      key={row.field}
                      className="grid grid-cols-1 sm:grid-cols-[1.1fr_1.6fr_auto] gap-1.5 sm:gap-4 px-4 py-3 border-b border-border last:border-b-0 items-start sm:items-center"
                    >
                      <div className="text-sm font-medium text-foreground">{t.fields[row.field]}</div>
                      <div className="text-sm break-words text-foreground">{value}</div>
                      <div className="justify-self-start sm:justify-self-end">
                        <StatusPill label={pill.label} tone={pill.tone} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Transparent explanation of automatic corrections */}
          {corrections.length > 0 && (
            <div className="rounded-lg border border-blue-500/30 bg-blue-500/10 p-3 space-y-2">
              <h4 className="text-sm font-semibold text-blue-800 dark:text-blue-300">
                {t.correctionsTitle}
              </h4>
              <ul className="space-y-1.5">
                {corrections.map((row) => (
                  <li
                    key={row.field}
                    className="flex flex-wrap items-center gap-2 text-sm text-foreground"
                  >
                    <span className="font-medium">{t.fields[row.field]}:</span>
                    <span className="line-through text-muted-foreground break-words">
                      {localizeValue(row.field, row.extracted, t) ?? t.empty}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                    <span className="break-words">
                      {localizeValue(row.field, row.resolved, t) ?? t.empty}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-blue-800/90 dark:text-blue-300/90">{t.correctionNote}</p>
            </div>
          )}

          {/* Evidence layers: extracted document evidence + commercial observations */}
          {rows.length > 0 && (
            <div className="space-y-2">
              <Button
                variant="ghost"
                size="sm"
                className="px-0 h-auto text-sm text-muted-foreground hover:bg-transparent hover:text-foreground"
                onClick={() => setShowEvidence((v) => !v)}
                aria-expanded={showEvidence}
              >
                {showEvidence ? (
                  <ChevronDown className="w-4 h-4 mr-1.5" />
                ) : (
                  <ChevronRight className="w-4 h-4 mr-1.5" />
                )}
                <FileText className="w-3.5 h-3.5 mr-1.5" />
                {showEvidence ? t.hideEvidence : t.showEvidence}
              </Button>

              {showEvidence && (
                <div className="space-y-2">
                  <h4 className="text-sm font-semibold text-foreground">{t.evidenceTitle}</h4>
                  <div className="rounded-lg border border-border overflow-hidden">
                    <div className="hidden sm:grid grid-cols-[1.1fr_1.3fr_1.3fr] gap-4 px-4 py-2 bg-muted/40 text-[11px] font-medium uppercase tracking-wide text-muted-foreground border-b border-border">
                      <div>{t.fieldHeader}</div>
                      <div>{t.extracted}</div>
                      <div>{t.observed}</div>
                    </div>
                    {rows.map((row) => (
                      <div
                        key={row.field}
                        className="grid grid-cols-1 sm:grid-cols-[1.1fr_1.3fr_1.3fr] gap-1.5 sm:gap-4 px-4 py-3 border-b border-border last:border-b-0 items-start"
                      >
                        <div className="text-sm font-medium text-foreground">
                          {t.fields[row.field]}
                        </div>
                        <div className="text-sm break-words text-foreground">
                          <span className="sm:hidden text-[11px] uppercase tracking-wide text-muted-foreground mr-2">
                            {t.extracted}
                          </span>
                          {localizeValue(row.field, row.extracted, t) ?? (
                            <span className="text-muted-foreground">{t.missingInExtraction}</span>
                          )}
                        </div>
                        <div className="text-sm break-words text-foreground">
                          <span className="sm:hidden text-[11px] uppercase tracking-wide text-muted-foreground mr-2">
                            {t.observed}
                          </span>
                          {localizeValue(row.field, row.observed, t) ?? (
                            <span className="text-muted-foreground">{t.missingInSource}</span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Provenance */}
          <div className="space-y-1.5 text-xs text-muted-foreground">
            {policyText && (
              <div>
                {t.policy}: {policyText}
              </div>
            )}
            {reasonText && (
              <div>
                {t.reasonLabel}: {reasonText}
              </div>
            )}
            {crawledAt && (
              <div className="flex items-start gap-2">
                <Clock className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                <span>
                  {t.crawl}: {crawledAt} — {t.crawlNote}
                </span>
              </div>
            )}
            <div>{t.privacy}</div>
          </div>

          {/* Manual cross-check demoted to an explicit fallback */}
          {manualFallback && (
            <div className="pt-2 border-t border-border space-y-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowManual((v) => !v)}
                aria-expanded={showManual}
              >
                {showManual ? (
                  <ChevronDown className="w-4 h-4 mr-1.5" />
                ) : (
                  <ChevronRight className="w-4 h-4 mr-1.5" />
                )}
                {showManual ? t.hideManual : t.showManual}
              </Button>
              <p className="text-xs text-muted-foreground">{t.manualHint}</p>
              {showManual && <div className="pt-2">{manualFallback}</div>}
            </div>
          )}
        </CardContent>
      </Card>
    </motion.div>
  );
}
