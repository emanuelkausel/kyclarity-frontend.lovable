import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ShieldCheck, ShieldAlert, AlertTriangle, ChevronDown, ChevronUp, Info } from "lucide-react";
import { localizeConfidence } from "@/lib/resultLabels";
import { cn } from "@/lib/utils";
import { useLanguage } from "@/contexts/LanguageContext";
import type { QualityInfo, Severity } from "@/lib/quality";
import { deriveSeverity, getQualityLabels } from "@/lib/quality";

interface ResultQualityBannerProps {
  quality: QualityInfo;
  className?: string;
}

const severityStyles: Record<Severity, { border: string; bg: string; icon: string; badge: string }> = {
  normal: {
    border: "border-emerald-500/30",
    bg: "bg-emerald-500/5",
    icon: "text-emerald-600",
    badge: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  },
  warning: {
    border: "border-amber-500/30",
    bg: "bg-amber-500/5",
    icon: "text-amber-600",
    badge: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  },
  danger: {
    border: "border-destructive/30",
    bg: "bg-destructive/5",
    icon: "text-destructive",
    badge: "bg-destructive/10 text-destructive",
  },
};

const SeverityIcon = ({ severity }: { severity: Severity }) => {
  const cls = cn("w-5 h-5", severityStyles[severity].icon);
  switch (severity) {
    case "normal":
      return <ShieldCheck className={cls} />;
    case "warning":
      return <ShieldAlert className={cls} />;
    case "danger":
      return <AlertTriangle className={cls} />;
  }
};

export const ResultQualityBanner = ({ quality, className }: ResultQualityBannerProps) => {
  const { language } = useLanguage();
  const labels = getQualityLabels(language as "en" | "de");
  const severity = deriveSeverity(quality);
  const styles = severityStyles[severity];
  const [expanded, setExpanded] = useState(false);

  // Headline
  const headline =
    severity === "normal" && quality.confidence === "high"
      ? labels.highConfidence
      : severity === "warning"
        ? labels.partiallySupported
        : severity === "danger"
          ? labels.lowConfidence
          : language === "de"
            ? "Qualitätssignale"
            : "Quality signals";

  // Sub-messages
  const messages: string[] = [];
  if (quality.degraded_mode) messages.push(labels.degradedMode);
  if (quality.evidence_coverage === "partial") messages.push(labels.coveragePartial);
  if (quality.evidence_coverage === "minimal") messages.push(labels.coverageMinimal);
  if (severity === "danger" && !quality.degraded_mode && quality.evidence_coverage === "complete") {
    messages.push(labels.incompleteResult);
  }

  const hasAmbiguities = quality.ambiguity_flags.length > 0;

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35 }}
      className={cn(
        "rounded-xl border p-4",
        styles.border,
        styles.bg,
        className,
      )}
    >
      {/* Main row */}
      <div className="flex items-start gap-3">
        <div className={cn("w-9 h-9 rounded-lg flex items-center justify-center shrink-0", styles.bg)}>
          <SeverityIcon severity={severity} />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className={cn("text-sm font-semibold", styles.icon)}>{headline}</span>
            {quality.confidence && headline !== labels.highConfidence && (
              <span className={cn("text-[10px] px-2 py-0.5 rounded-full font-medium uppercase tracking-wide", styles.badge)}>
                {(language === "de" ? "Konfidenz " : "Confidence ") + localizeConfidence(quality.confidence, language === "de" ? "de" : "en")}
              </span>
            )}
            {quality.degraded_mode && (
              <span className="text-[10px] px-2 py-0.5 rounded-full font-medium bg-destructive/10 text-destructive uppercase tracking-wide">
                {language === "de" ? "eingeschränkt" : "degraded"}
              </span>
            )}
          </div>
          {messages.length > 0 && (
            <div className="mt-1 space-y-0.5">
              {messages.map((msg, i) => (
                <p key={i} className="text-xs text-muted-foreground flex items-center gap-1.5">
                  <Info className="w-3 h-3 shrink-0" />
                  {msg}
                </p>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Ambiguity flags */}
      {hasAmbiguities && (
        <div className="mt-3 pt-3 border-t border-border/50">
          <button
            onClick={() => setExpanded(!expanded)}
            className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors w-full"
          >
            <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
            {labels.ambiguityDetected} ({quality.ambiguity_flags.length})
            {expanded ? <ChevronUp className="w-3.5 h-3.5 ml-auto" /> : <ChevronDown className="w-3.5 h-3.5 ml-auto" />}
          </button>
          <AnimatePresence>
            {expanded && (
              <motion.ul
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.2 }}
                className="overflow-hidden mt-2 space-y-1 list-disc list-inside text-xs text-muted-foreground"
              >
                {quality.ambiguity_flags.map((flag, i) => (
                  <li key={i}>{flag}</li>
                ))}
              </motion.ul>
            )}
          </AnimatePresence>
        </div>
      )}
    </motion.div>
  );
};
