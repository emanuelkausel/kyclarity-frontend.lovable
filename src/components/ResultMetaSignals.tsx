import { AlertTriangle, Info, ShieldAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLanguage } from "@/contexts/LanguageContext";
import type { CanonicalGraphView } from "@/lib/extractionAdapter";

export type ResultMetaSignalsData = Pick<
  CanonicalGraphView,
  "partial" | "processing_errors" | "evidence_strength" | "degraded_mode"
>;

interface ResultMetaSignalsProps {
  data: ResultMetaSignalsData;
}

/** Surfaces backend meta-signals: partial, processing_errors, evidence_strength */
export const ResultMetaSignals = ({ data }: ResultMetaSignalsProps) => {
  const { language } = useLanguage();
  const de = language === "de";

  const signals: { icon: typeof Info; text: string; variant: "warning" | "danger" | "info" }[] = [];

  // Partial result
  if (data.partial) {
    signals.push({
      icon: ShieldAlert,
      text: de
        ? "Dieses Ergebnis ist unvollständig. Nicht alle Dokumente konnten vollständig verarbeitet werden."
        : "This result is incomplete. Not all documents could be fully processed.",
      variant: "warning",
    });
  }

  // Processing errors
  if (Array.isArray(data.processing_errors) && data.processing_errors.length > 0) {
    signals.push({
      icon: AlertTriangle,
      text: de
        ? `${data.processing_errors.length} Verarbeitungsfehler aufgetreten`
        : `${data.processing_errors.length} processing error(s) occurred`,
      variant: "danger",
    });
  }

  // Evidence strength (only show an explicit non-strong backend value)
  if (data.evidence_strength && data.evidence_strength !== "strong") {
    const strengthLabel =
      data.evidence_strength === "weak"
        ? (de ? "Schwache Evidenz" : "Weak evidence")
        : data.evidence_strength === "moderate"
          ? (de ? "Moderate Evidenz" : "Moderate evidence")
          : `${de ? "Evidenz" : "Evidence"}: ${data.evidence_strength}`;
    signals.push({
      icon: Info,
      text: strengthLabel,
      variant: data.evidence_strength === "weak" ? "danger" : "info",
    });
  }

  // Degraded mode
  if (data.degraded_mode) {
    signals.push({
      icon: ShieldAlert,
      text: de ? "Eingeschränkter Analysemodus" : "Processed in degraded mode",
      variant: "danger",
    });
  }

  if (signals.length === 0) return null;

  const variantStyles = {
    warning: "border-amber-500/30 bg-amber-500/5 text-amber-700 dark:text-amber-400",
    danger: "border-destructive/30 bg-destructive/5 text-destructive",
    info: "border-border bg-muted/50 text-muted-foreground",
  };

  return (
    <div className="space-y-2">
      {signals.map((signal, i) => (
        <div
          key={i}
          className={cn(
            "rounded-lg border px-4 py-2.5 text-xs flex items-center gap-2",
            variantStyles[signal.variant],
          )}
        >
          <signal.icon className="w-4 h-4 shrink-0" />
          {signal.text}
        </div>
      ))}
    </div>
  );
};
