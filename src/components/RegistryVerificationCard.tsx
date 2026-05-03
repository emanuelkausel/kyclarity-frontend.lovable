import { motion } from "framer-motion";
import {
  CheckCircle2,
  AlertTriangle,
  XCircle,
  HelpCircle,
  Search,
  Plus,
  Loader2,
  Info,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useLanguage } from "@/contexts/LanguageContext";
import type {
  RegistryCheckResult,
  RegistryOverallStatus,
  FieldComparison,
  FieldComparisonStatus,
  SuggestedEnrichment,
} from "@/lib/registryTypes";

interface Props {
  data: RegistryCheckResult;
  onApplyEnrichment?: (enrichment: SuggestedEnrichment) => void;
}

interface Copy {
  title: string;
  loading: string;
  unavailable: string;
  noMatch: string;
  errorMsg: string;
  empty: string;
  fieldHeader: string;
  yourDocs: string;
  registry: string;
  enrichmentsTitle: string;
  apply: string;
  status: Record<RegistryOverallStatus, string>;
  field: Record<FieldComparisonStatus, string>;
}

const copyMap: Record<"en" | "de", Copy> = {
  de: {
    title: "Firmenbuch-Abgleich",
    loading: "Firmenbuch wird geprüft…",
    unavailable: "Registerdaten aktuell nicht verfügbar",
    noMatch: "Kein eindeutiger Registereintrag gefunden",
    errorMsg: "Registerprüfung aktuell nicht möglich",
    empty: "—",
    fieldHeader: "Feld",
    yourDocs: "Aus Dokument",
    registry: "Aus Firmenbuch",
    enrichmentsTitle: "Zusätzliche Daten aus dem Firmenbuch",
    apply: "Übernehmen (Vorschau)",
    status: {
      verified: "Verifiziert",
      partially_verified: "Teilweise verifiziert",
      mismatch_found: "Widersprüche gefunden",
      insufficient_data: "Unzureichende Daten",
      no_match: "Kein Eintrag gefunden",
      error: "Prüfung nicht möglich",
    },
    field: {
      confirmed: "Bestätigt",
      mismatch: "Abweichung",
      missing_in_extraction: "Kann ergänzt werden",
      missing_in_registry: "Nicht im Register",
    },
  },
  en: {
    title: "Registry Verification",
    loading: "Checking registry…",
    unavailable: "Registry data currently unavailable",
    noMatch: "No matching registry entry found",
    errorMsg: "Registry check not available right now",
    empty: "—",
    fieldHeader: "Field",
    yourDocs: "From document",
    registry: "From registry",
    enrichmentsTitle: "Additional data from the registry",
    apply: "Add (preview)",
    status: {
      verified: "Verified",
      partially_verified: "Partially verified",
      mismatch_found: "Discrepancies found",
      insufficient_data: "Insufficient data",
      no_match: "No entry found",
      error: "Check unavailable",
    },
    field: {
      confirmed: "Confirmed",
      mismatch: "Mismatch",
      missing_in_extraction: "Can be added",
      missing_in_registry: "Not in registry",
    },
  },
};

const statusStyles: Record<
  RegistryOverallStatus,
  { icon: typeof CheckCircle2; bar: string; bg: string; text: string; iconColor: string }
> = {
  verified: {
    icon: CheckCircle2,
    bar: "bg-emerald-500",
    bg: "bg-emerald-500/10 border-emerald-500/30",
    text: "text-emerald-700 dark:text-emerald-400",
    iconColor: "text-emerald-600 dark:text-emerald-400",
  },
  partially_verified: {
    icon: AlertTriangle,
    bar: "bg-amber-500",
    bg: "bg-amber-500/10 border-amber-500/30",
    text: "text-amber-700 dark:text-amber-400",
    iconColor: "text-amber-600 dark:text-amber-400",
  },
  mismatch_found: {
    icon: XCircle,
    bar: "bg-red-500",
    bg: "bg-red-500/10 border-red-500/30",
    text: "text-red-700 dark:text-red-400",
    iconColor: "text-red-600 dark:text-red-400",
  },
  insufficient_data: {
    icon: HelpCircle,
    bar: "bg-muted-foreground",
    bg: "bg-muted/40 border-border",
    text: "text-muted-foreground",
    iconColor: "text-muted-foreground",
  },
  no_match: {
    icon: Search,
    bar: "bg-muted-foreground",
    bg: "bg-muted/40 border-border",
    text: "text-muted-foreground",
    iconColor: "text-muted-foreground",
  },
  error: {
    icon: AlertTriangle,
    bar: "bg-muted-foreground",
    bg: "bg-muted/40 border-border",
    text: "text-muted-foreground",
    iconColor: "text-muted-foreground",
  },
};

function FieldStatusBadge({ status, label }: { status: FieldComparisonStatus; label: string }) {
  const styles: Record<FieldComparisonStatus, string> = {
    confirmed:
      "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30",
    mismatch: "bg-red-500/15 text-red-700 dark:text-red-400 border-red-500/30",
    missing_in_extraction:
      "bg-blue-500/15 text-blue-700 dark:text-blue-400 border-blue-500/30",
    missing_in_registry: "bg-muted text-muted-foreground border-border",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap",
        styles[status],
      )}
    >
      {label}
    </span>
  );
}

function FieldComparisonRow({
  comparison,
  copy,
}: {
  comparison: FieldComparison;
  copy: Copy;
}) {
  const label = comparison.label || comparison.field;
  const left = comparison.extracted_value?.toString().trim() || copy.empty;
  const right = comparison.registry_value?.toString().trim() || copy.empty;
  const isMismatch = comparison.status === "mismatch";

  return (
    <div
      className={cn(
        "grid grid-cols-1 sm:grid-cols-[1.2fr_1.4fr_1.4fr_auto] gap-1.5 sm:gap-4 py-3 px-3 sm:px-4 border-b border-border last:border-b-0 items-start sm:items-center transition-colors",
        isMismatch && "bg-red-500/[0.04]",
      )}
    >
      <div className="text-sm font-medium text-foreground">{label}</div>
      <div
        className={cn(
          "text-sm break-words",
          left === copy.empty ? "text-muted-foreground/70" : "text-foreground",
        )}
      >
        <span className="sm:hidden text-[11px] uppercase tracking-wide text-muted-foreground/80 mr-2 font-medium">
          {copy.yourDocs}
        </span>
        {left}
      </div>
      <div
        className={cn(
          "text-sm break-words",
          right === copy.empty ? "text-muted-foreground/70" : "text-foreground",
          isMismatch && "text-red-700 dark:text-red-400 font-medium",
        )}
      >
        <span className="sm:hidden text-[11px] uppercase tracking-wide text-muted-foreground/80 mr-2 font-medium">
          {copy.registry}
        </span>
        {right}
      </div>
      <div className="justify-self-start sm:justify-self-end mt-1 sm:mt-0">
        <FieldStatusBadge status={comparison.status} label={copy.field[comparison.status]} />
      </div>
    </div>
  );
}

export function RegistryVerificationCard({ data, onApplyEnrichment }: Props) {
  const { language } = useLanguage();
  const copy = copyMap[language];

  // Loading
  if (data.loading) {
    return (
      <Card>
        <CardContent className="flex items-center gap-3 py-6">
          <Loader2 className="w-5 h-5 animate-spin text-primary" />
          <span className="text-sm text-muted-foreground">{copy.loading}</span>
        </CardContent>
      </Card>
    );
  }

  // Registry not available
  if (!data.registry_check_available) {
    return (
      <Card>
        <CardContent className="flex items-center gap-3 py-6">
          <Info className="w-5 h-5 text-muted-foreground" />
          <span className="text-sm text-muted-foreground">{copy.unavailable}</span>
        </CardContent>
      </Card>
    );
  }

  // Error
  if (data.error || data.overall_status === "error") {
    return (
      <Card className="border-amber-500/30 bg-amber-500/5">
        <CardContent className="flex items-center gap-3 py-6">
          <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400" />
          <span className="text-sm">{data.error || copy.errorMsg}</span>
        </CardContent>
      </Card>
    );
  }

  const overall = data.overall_status || "insufficient_data";
  const styles = statusStyles[overall] || statusStyles.insufficient_data;
  const StatusIcon = styles.icon;

  // Defensive: field_comparisons may be missing, null, or non-array
  const comparisons: FieldComparison[] = Array.isArray(data.field_comparisons)
    ? data.field_comparisons.filter((c): c is FieldComparison => !!c && typeof c === "object")
    : [];

  // Defensive: suggested_enrichments may arrive as array OR object/map { field: value }
  const enrichments: SuggestedEnrichment[] = Array.isArray(data.suggested_enrichments)
    ? data.suggested_enrichments.filter((e): e is SuggestedEnrichment => !!e && typeof e === "object")
    : data.suggested_enrichments && typeof data.suggested_enrichments === "object"
      ? Object.entries(data.suggested_enrichments as Record<string, unknown>).map(
          ([field, value]) => ({
            field,
            value:
              value == null
                ? ""
                : typeof value === "string"
                  ? value
                  : JSON.stringify(value),
          }),
        )
      : [];

  // No match
  if (overall === "no_match") {
    return (
      <Card>
        <CardContent className="flex items-center gap-3 py-6">
          <Search className="w-5 h-5 text-muted-foreground" />
          <span className="text-sm text-muted-foreground">{copy.noMatch}</span>
        </CardContent>
      </Card>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4 }}
    >
      <Card className="overflow-hidden">
        {/* Status header */}
        <div className={cn("border-b", styles.bg)}>
          <div className="flex items-center gap-3 px-6 py-4">
            <StatusIcon className={cn("w-6 h-6 shrink-0", styles.iconColor)} />
            <div className="min-w-0 flex-1">
              <div className="text-xs uppercase tracking-wide text-muted-foreground">
                {copy.title}
              </div>
              <div className={cn("text-base font-semibold", styles.text)}>
                {copy.status[overall]}
                {data.subject ? (
                  <span className="text-muted-foreground font-normal ml-2">
                    · {data.subject}
                  </span>
                ) : null}
              </div>
            </div>
          </div>
        </div>

        {/* Field comparisons */}
        {comparisons.length > 0 && (
          <div>
            <div className="hidden sm:grid grid-cols-[1.2fr_1.4fr_1.4fr_auto] gap-4 px-4 py-2 bg-muted/40 text-[11px] font-medium uppercase tracking-wide text-muted-foreground border-b border-border">
              <div>{copy.fieldHeader}</div>
              <div>{copy.yourDocs}</div>
              <div>{copy.registry}</div>
              <div className="text-right">Status</div>
            </div>
            <div className="divide-y divide-border">
              {comparisons.map((c, i) => (
                <FieldComparisonRow key={`${c.field}-${i}`} comparison={c} copy={copy} />
              ))}
            </div>
          </div>
        )}

        {/* Suggested enrichments */}
        {enrichments.length > 0 && (
          <div className="border-t border-border bg-muted/20">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <Plus className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                {copy.enrichmentsTitle}
                <Badge variant="secondary" className="ml-1">
                  {enrichments.length}
                </Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-0 space-y-2">
              {enrichments.map((e, i) => (
                <div
                  key={`${e.field}-${i}`}
                  className="flex flex-col sm:flex-row sm:items-start gap-3 p-3 rounded-md border border-border bg-background"
                >
                  <div className="flex items-start gap-3 flex-1 min-w-0">
                    <Plus className="w-4 h-4 mt-0.5 text-blue-600 dark:text-blue-400 shrink-0" />
                    <div className="flex-1 min-w-0">
                      <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-medium">
                        {e.label || e.field}
                      </div>
                      <div className="text-sm text-foreground break-words mt-0.5">
                        {e.value || copy.empty}
                      </div>
                      {e.note && (
                        <div className="text-xs text-muted-foreground mt-1">{e.note}</div>
                      )}
                    </div>
                  </div>
                  {onApplyEnrichment && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="shrink-0 text-blue-700 dark:text-blue-400 hover:bg-blue-500/10 self-start sm:self-center"
                      onClick={() => onApplyEnrichment(e)}
                    >
                      <Plus className="w-3.5 h-3.5 mr-1" />
                      {copy.apply}
                    </Button>
                  )}
                </div>
              ))}
            </CardContent>
          </div>
        )}
      </Card>
    </motion.div>
  );
}
