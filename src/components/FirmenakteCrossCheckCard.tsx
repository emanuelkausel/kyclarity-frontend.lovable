import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Info,
  Loader2,
  Search,
  ShieldQuestion,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { useLanguage } from "@/contexts/LanguageContext";
import {
  buildDisplayRows,
  classifyResponse,
  isValidRegistrationNumber,
  rowTone,
  validateRegistryInput,
  type DisplayField,
  type DisplayRow,
} from "@/lib/firmenakte";
import { checkFirmenakte, isRegistryEdgeError } from "@/lib/firmenakteApi";
import { createFirmenakteRequestGuard } from "@/lib/firmenakteRequestGuard";
import { createRegistryInputFingerprint } from "@/lib/firmenakteRequestIdentity";
import type {
  ComparisonType,
  FailureClassification,
  LegacyComparisonStatus,
  RegistryCheckInput,
  RegistryCheckResponse,
} from "@/lib/firmenakteTypes";

interface Props {
  /** Prefilled target company resolved from the extraction result. */
  target: RegistryCheckInput;
  /** Canonical extraction-contract/scope/request identity from the selector. */
  resetKey: string;
}

type Lang = "en" | "de";

const copy = {
  de: {
    title: "Firmenakte-Quercheck",
    source: "Firmenakte – kommerzielle externe Datenquelle",
    intro:
      "Optionaler, manuell ausgelöster Abgleich der extrahierten Firmendaten mit einer externen kommerziellen Datenquelle.",
    companyLabel: "Firmenname",
    extractedNumberLabel: "Aus Dokument extrahierte Firmenbuchnummer",
    lookupNumberLabel: "Für Firmenakte-Suche verwendete Nummer",
    numberHint: "Bitte prüfen Sie insbesondere den letzten Buchstaben der Firmenbuchnummer.",
    lookupExplainer:
      "Eine Korrektur in diesem Feld ändert nur die Suche. Der aus dem Dokument extrahierte Wert bleibt unverändert und wird mit Firmenakte verglichen.",
    numberInvalid:
      "Eine gültige österreichische Firmenbuchnummer einschließlich Prüfbuchstaben ist erforderlich.",
    missingCompany: "Firmenname oder Firmenbuchnummer erforderlich.",
    invalidField: "Eingabe enthält ungültige Zeichen oder ist zu lang.",
    run: "Quercheck starten",
    rerun: "Erneut prüfen",
    loading: "Quercheck läuft…",
    extracted: "Aus Dokument extrahiert",
    observed: "Von Firmenakte beobachtet",
    fieldHeader: "Feld",
    crawl: "Datenstand der Quelle",
    crawlNote:
      "Zeitpunkt der Datenerhebung des Anbieters – kein rechtlich wirksamer Stichtag.",
    reviewNote: "Abweichung – manuelle Prüfung erforderlich. Daten werden nicht überschrieben.",
    empty: "—",
    partial: "Nur teilweise Daten verfügbar. Fehlende Felder:",
    fields: {
      registration_number: "Firmenbuchnummer",
      company_name: "Firmenname",
      legal_form: "Rechtsform",
      status: "Status",
      address: "Eingetragene Adresse",
      managing_directors: "Geschäftsführung",
    } as Record<DisplayField, string>,
    statusValues: { active: "Aktiv", inactive: "Inaktiv" } as Record<string, string>,
    legacy: {
      confirmed: "Übereinstimmung",
      mismatch: "Abweichung",
      missing_in_extraction: "Im Dokument nicht vorhanden",
      missing_in_registry: "In externer Quelle fehlend",
    } as Record<LegacyComparisonStatus, string>,
    contradiction: {
      agreement: "Übereinstimmung",
      missing_from_one_source: "In einer Quelle fehlend",
      value_mismatch: "Wertabweichung",
      temporal_difference: "Abweichender Datenstand",
      identity_ambiguity: "Identität nicht eindeutig",
      stale_observation: "Veralteter Datenstand",
      source_unavailable: "Quelle nicht verfügbar",
      incomparable_values: "Werte nicht vergleichbar",
    } as Record<ComparisonType, string>,
    failure: {
      not_configured: "Nicht konfiguriert",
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
      unknown: "Quercheck derzeit nicht möglich",
    } as Record<FailureClassification, string>,
    disabled: "Quercheck derzeit nicht verfügbar.",
    edgeError: {
      unauthorized: "Bitte melden Sie sich erneut an.",
      invalid_input: "Die übermittelten Firmendaten sind ungültig. Bitte prüfen Sie die Eingaben.",
      rate_limited: "Limit erreicht. Bitte später erneut versuchen.",
      access_denied: "Zugriff verweigert.",
      timeout: "Zeitüberschreitung. Bitte erneut versuchen.",
      network_error: "Verbindung fehlgeschlagen. Bitte erneut versuchen.",
      invalid_response: "Unerwartete Antwort. Bitte erneut versuchen.",
      not_configured: "Nicht konfiguriert.",
      upstream_error: "Quercheck derzeit nicht möglich. Bitte erneut versuchen.",
    } as Record<string, string>,
  },
  en: {
    title: "Firmenakte cross-check",
    source: "Firmenakte – commercial external data source",
    intro:
      "Optional, manually triggered comparison of the extracted company data against an external commercial data source.",
    companyLabel: "Company name",
    extractedNumberLabel: "Registration number extracted from document",
    lookupNumberLabel: "Registration number used for Firmenakte lookup",
    numberHint: "Please verify the final letter of the registration number.",
    lookupExplainer:
      "A correction in this field changes only the lookup. The value extracted from the document remains unchanged and is compared with Firmenakte.",
    numberInvalid:
      "A valid Austrian registration number including its check letter is required.",
    missingCompany: "Company name or registration number required.",
    invalidField: "Input contains invalid characters or is too long.",
    run: "Run cross-check",
    rerun: "Check again",
    loading: "Cross-check running…",
    extracted: "Extracted from document",
    observed: "Observed by Firmenakte",
    fieldHeader: "Field",
    crawl: "Provider crawl timestamp",
    crawlNote: "Provider data timestamp – not a legal effective date.",
    reviewNote: "Mismatch – manual review required. Extracted data is never overwritten.",
    empty: "—",
    partial: "Only partial data available. Missing fields:",
    fields: {
      registration_number: "Registration number",
      company_name: "Company name",
      legal_form: "Legal form",
      status: "Status",
      address: "Registered address",
      managing_directors: "Managing directors",
    } as Record<DisplayField, string>,
    statusValues: {} as Record<string, string>,
    legacy: {
      confirmed: "Agreement",
      mismatch: "Mismatch",
      missing_in_extraction: "Missing from submitted data",
      missing_in_registry: "Missing from external source",
    } as Record<LegacyComparisonStatus, string>,
    contradiction: {
      agreement: "Agreement",
      missing_from_one_source: "Missing from one source",
      value_mismatch: "Value mismatch",
      temporal_difference: "Different effective time",
      identity_ambiguity: "Identity ambiguity",
      stale_observation: "Stale observation",
      source_unavailable: "Source unavailable",
      incomparable_values: "Incomparable values",
    } as Record<ComparisonType, string>,
    failure: {
      not_configured: "Not configured",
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
      unknown: "Cross-check not available right now",
    } as Record<FailureClassification, string>,
    disabled: "Cross-check is currently unavailable.",
    edgeError: {
      unauthorized: "Please sign in again.",
      invalid_input: "The submitted company data is invalid. Please review your input.",
      rate_limited: "Rate limit reached. Please try again later.",
      access_denied: "Access denied.",
      timeout: "The request timed out. Please try again.",
      network_error: "Connection failed. Please try again.",
      invalid_response: "Unexpected response. Please try again.",
      not_configured: "Not configured.",
      upstream_error: "Cross-check not possible right now. Please try again.",
    } as Record<string, string>,
  },
} satisfies Record<Lang, unknown>;

const toneStyles: Record<ReturnType<typeof rowTone>, string> = {
  success: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30",
  info: "bg-blue-500/15 text-blue-700 dark:text-blue-400 border-blue-500/30",
  warning: "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30",
  neutral: "bg-muted text-muted-foreground border-border",
};

/** Localize known status vocabulary; unknown values are shown untouched. */
function localizeValue(
  field: DisplayField,
  value: string | null,
  statusValues: Record<string, string>,
): string | null {
  if (!value || field !== "status") return value;
  return statusValues[value.trim().toLowerCase()] ?? value;
}

function formatTimestamp(value: string | null | undefined, lang: Lang): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString(lang === "de" ? "de-AT" : "en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export function FirmenakteCrossCheckCard({ target, resetKey }: Props) {
  const { language } = useLanguage();
  const lang: Lang = language === "de" ? "de" : "en";
  const t = copy[lang];

  // The selector key carries extraction/registry contract and scope. Include a
  // second, locally computed identity so direct prop changes can never retain
  // state even if a caller accidentally supplies an obsolete selector key.
  const requestKey = JSON.stringify([
    resetKey,
    createRegistryInputFingerprint(target),
  ]);
  const targetCompanyName = target.company_name ?? "";
  const targetExtractedNumber = target.extracted_registration_number ?? "";
  const [storedCompanyName, setStoredCompanyName] = useState({
    requestKey,
    value: targetCompanyName,
  });
  // The extracted value is evidence: read-only and never mutated by the lookup field.
  const extractedNumber = targetExtractedNumber;
  const [storedLookupNumber, setStoredLookupNumber] = useState({
    requestKey,
    value: extractedNumber,
  });
  const [loadingRequestKey, setLoadingRequestKey] = useState<string | null>(null);
  const [storedResult, setStoredResult] = useState<{
    requestKey: string;
    response: RegistryCheckResponse;
  } | null>(null);
  const [storedError, setStoredError] = useState<{
    requestKey: string;
    text: string;
  } | null>(null);
  const requestGuard = useRef(createFirmenakteRequestGuard());
  const committedRequestKey = useRef(requestKey);
  // Keying display state closes the pre-effect render window on a prop change:
  // an old response is hidden synchronously, before the reset effect aborts it.
  const result = storedResult?.requestKey === requestKey ? storedResult.response : null;
  const errorText = storedError?.requestKey === requestKey ? storedError.text : null;
  const companyName = storedCompanyName.requestKey === requestKey
    ? storedCompanyName.value
    : targetCompanyName;
  const lookupNumber = storedLookupNumber.requestKey === requestKey
    ? storedLookupNumber.value
    : extractedNumber;
  const loading = loadingRequestKey === requestKey;

  // Clear any previous result when the extraction result / target changes.
  useLayoutEffect(() => {
    const guard = requestGuard.current;
    // Layout effects run during commit before paint. Promise callbacks cannot
    // publish under a newly committed subject before this key and generation
    // barrier move together.
    committedRequestKey.current = requestKey;
    guard.invalidate();
    setLoadingRequestKey(null);
    setStoredResult(null);
    setStoredError(null);
    setStoredCompanyName({ requestKey, value: targetCompanyName });
    setStoredLookupNumber({
      requestKey,
      value: targetExtractedNumber,
    });
    return () => guard.invalidate();
  }, [requestKey, targetCompanyName, targetExtractedNumber]);

  const lookupNumberIsValid = isValidRegistrationNumber(lookupNumber);

  // A changed lookup identifier invalidates any previous result.
  const handleLookupChange = (value: string) => {
    requestGuard.current.invalidate();
    setLoadingRequestKey(null);
    setStoredLookupNumber({ requestKey, value });
    setStoredResult(null);
    setStoredError(null);
  };

  // Editing the company changes the request identity just like editing the
  // lookup number. Never leave an old match visible under new input.
  const handleCompanyChange = (value: string) => {
    requestGuard.current.invalidate();
    setLoadingRequestKey(null);
    setStoredCompanyName({ requestKey, value });
    setStoredResult(null);
    setStoredError(null);
  };

  const handleRun = async () => {
    // The provider detail path is Austrian-FN-only. Keep this guard in the
    // handler as well as on the button so no synthetic click can bypass it.
    if (loading || !lookupNumberIsValid) return;
    const validation = validateRegistryInput({
      ...target,
      company_name: companyName,
      extracted_registration_number: extractedNumber,
      lookup_registration_number: lookupNumber,
    });
    if (!validation.valid) {
      const reason = "reason" in validation ? validation.reason : "invalid_field";
      setStoredError({
        requestKey,
        text: reason === "invalid_registration_number"
          ? t.numberInvalid
          : reason === "missing_company"
            ? t.missingCompany
            : t.invalidField,
      });
      return;
    }


    const ticket = requestGuard.current.begin();
    if (!ticket) return;
    const startedRequestKey = requestKey;
    setLoadingRequestKey(startedRequestKey);
    setStoredError(null);
    setStoredResult(null);
    try {
      const response = await checkFirmenakte(validation.value, ticket.signal);
      if (
        requestGuard.current.isCurrent(ticket) &&
        committedRequestKey.current === startedRequestKey
      ) {
        setStoredResult({ requestKey: startedRequestKey, response });
      }
    } catch (err) {
      if (
        !requestGuard.current.isCurrent(ticket) ||
        committedRequestKey.current !== startedRequestKey
      ) return;
      const code = isRegistryEdgeError(err) ? err.code : "upstream_error";
      setStoredError({
        requestKey: startedRequestKey,
        text: t.edgeError[code] ?? t.edgeError.upstream_error,
      });
    } finally {
      if (
        committedRequestKey.current === startedRequestKey &&
        requestGuard.current.settle(ticket)
      ) setLoadingRequestKey(null);
    }
  };

  const state = result ? classifyResponse(result) : null;
  const rows: DisplayRow[] = useMemo(
    () =>
      result
        ? buildDisplayRows(result, {
            ...target,
            company_name: companyName,
            extracted_registration_number: extractedNumber,
          })
        : [],
    [companyName, extractedNumber, result, target],
  );
  const crawledAt = formatTimestamp(result?.source_snapshot?.effective_at, lang);
  const hasMismatch = rows.some((r) => rowTone(r) === "warning");

  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}>
      <Card className="overflow-hidden">
        <CardHeader className="pb-4">
          <CardTitle className="text-base font-semibold flex items-center gap-2">
            <ShieldQuestion className="w-4 h-4 text-primary" />
            {t.title}
          </CardTitle>
          <p className="text-xs text-muted-foreground">{t.source}</p>
          <p className="text-sm text-muted-foreground">{t.intro}</p>
        </CardHeader>

        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="fa-company" className="text-xs">{t.companyLabel}</Label>
              <Input
                id="fa-company"
                value={companyName}
                maxLength={300}
                onChange={(e) => handleCompanyChange(e.target.value)}
                autoComplete="off"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fa-extracted-number" className="text-xs">
                {t.extractedNumberLabel}
              </Label>
              <Input
                id="fa-extracted-number"
                value={extractedNumber || t.empty}
                readOnly
                disabled
                aria-readonly="true"
                className="bg-muted/50 text-muted-foreground"
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="fa-lookup-number" className="text-xs">
                {t.lookupNumberLabel}
              </Label>
              <Input
                id="fa-lookup-number"
                value={lookupNumber}
                maxLength={64}
                onChange={(e) => handleLookupChange(e.target.value)}
                autoComplete="off"
                aria-invalid={!lookupNumberIsValid}
                aria-describedby={!lookupNumberIsValid ? "fa-lookup-number-error" : undefined}
                className={cn(
                  "sm:max-w-xs",
                  !lookupNumberIsValid && "border-amber-500 focus-visible:ring-amber-500",
                )}
              />
              <p className="text-xs text-muted-foreground">{t.numberHint}</p>
              {!lookupNumberIsValid && (
                <p id="fa-lookup-number-error" className="text-xs text-amber-700 dark:text-amber-400">
                  {t.numberInvalid}
                </p>
              )}
              <p className="text-xs text-muted-foreground">{t.lookupExplainer}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={handleRun} disabled={loading || !lookupNumberIsValid} size="sm">
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  {t.loading}
                </>
              ) : (
                <>
                  <Search className="w-4 h-4 mr-2" />
                  {result || errorText ? t.rerun : t.run}
                </>
              )}
            </Button>
            {errorText && (
              <span className="text-sm text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                {errorText}
              </span>
            )}
          </div>

          {result && state?.kind === "disabled" && (
            <div className="flex items-center gap-2 rounded-md border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
              <Info className="w-4 h-4" />
              {t.disabled}
            </div>
          )}

          {result && state?.kind === "failure" && (
            <div className="flex items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              {t.failure[state.classification]}
            </div>
          )}

          {result && (state?.kind === "result" || state?.kind === "partial") && (
            <div className="space-y-3">
              {state.kind === "partial" && (
                <div className="flex items-start gap-2 rounded-md border border-blue-500/30 bg-blue-500/10 p-3 text-sm text-blue-800 dark:text-blue-300">
                  <Info className="w-4 h-4 mt-0.5 shrink-0" />
                  <span>
                    {t.partial}{" "}
                    {state.missingFields
                      .map((f) => t.fields[f as DisplayField] ?? f)
                      .join(", ") || t.empty}
                  </span>
                </div>
              )}

              <div className="rounded-lg border border-border overflow-hidden">
                <div className="hidden sm:grid grid-cols-[1.1fr_1.3fr_1.3fr_auto] gap-4 px-4 py-2 bg-muted/40 text-[11px] font-medium uppercase tracking-wide text-muted-foreground border-b border-border">
                  <div>{t.fieldHeader}</div>
                  <div>{t.extracted}</div>
                  <div>{t.observed}</div>
                  <div className="text-right">Status</div>
                </div>
                {rows.map((row) => {
                  const tone = rowTone(row);
                  const label =
                    (row.comparisonType && t.contradiction[row.comparisonType]) ||
                    (row.status && t.legacy[row.status]) ||
                    t.empty;
                  return (
                    <div
                      key={row.field}
                      className="grid grid-cols-1 sm:grid-cols-[1.1fr_1.3fr_1.3fr_auto] gap-1.5 sm:gap-4 px-4 py-3 border-b border-border last:border-b-0 items-start sm:items-center"
                    >
                      <div className="text-sm font-medium text-foreground">{t.fields[row.field]}</div>
                      <div className="text-sm break-words text-foreground">
                        <span className="sm:hidden text-[11px] uppercase tracking-wide text-muted-foreground mr-2">
                          {t.extracted}
                        </span>
                        {localizeValue(row.field, row.extracted, t.statusValues) || t.empty}
                      </div>
                      <div className="text-sm break-words text-foreground">
                        <span className="sm:hidden text-[11px] uppercase tracking-wide text-muted-foreground mr-2">
                          {t.observed}
                        </span>
                        {localizeValue(row.field, row.observed, t.statusValues) || t.empty}
                      </div>
                      <div className="justify-self-start sm:justify-self-end">
                        <span
                          className={cn(
                            "inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap",
                            toneStyles[tone],
                          )}
                        >
                          {tone === "success" && <CheckCircle2 className="w-3 h-3 mr-1" />}
                          {label}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {hasMismatch && (
                <p className="text-sm text-amber-700 dark:text-amber-400 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                  {t.reviewNote}
                </p>
              )}

              {crawledAt && (
                <div className="flex items-start gap-2 text-xs text-muted-foreground">
                  <Clock className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  <span>
                    {t.crawl}: {crawledAt} — {t.crawlNote}
                  </span>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </motion.div>
  );
}
