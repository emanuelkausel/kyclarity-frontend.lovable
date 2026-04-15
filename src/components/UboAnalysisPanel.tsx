import { Users, User, AlertTriangle, Info, ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLanguage } from "@/contexts/LanguageContext";
import type { UboAnalysis } from "@/lib/types";
import type { Severity } from "@/lib/quality";
import { getQualityLabels } from "@/lib/quality";

interface UboAnalysisPanelProps {
  analysis: UboAnalysis;
  severity?: Severity;
}

const confidenceColor = (c: string) => {
  switch (c) {
    case "high": return "text-emerald-600 bg-emerald-500/10";
    case "medium": return "text-amber-600 bg-amber-500/10";
    case "low": return "text-destructive bg-destructive/10";
    default: return "text-muted-foreground bg-muted";
  }
};

export const UboAnalysisPanel = ({ analysis, severity = "normal" }: UboAnalysisPanelProps) => {
  const { t, language } = useLanguage();
  const de = language === "de";

  // Use ubo_list if available, otherwise merge category lists
  const uboList = (analysis.ubo_list && analysis.ubo_list.length > 0)
    ? analysis.ubo_list
    : [
        ...(analysis.ownership_ubos || []),
        ...(analysis.foundation_ubos || []),
        ...(analysis.control_ubos || []),
        ...(analysis.fallback_ubos || []),
      ];

  const hasNoUbos = uboList.length === 0;
  const hasContent = !hasNoUbos || analysis.chains.length > 0 || analysis.notes.length > 0 || analysis.unresolved_ambiguities.length > 0;

  if (!hasContent) return null;

  const isDanger = severity === "danger";
  const isWarning = severity === "warning";
  const qualityLabels = getQualityLabels(language as "en" | "de");

  return (
    <div className="space-y-4">
    {/* Severity disclaimer for UBO section */}
    {(isDanger || isWarning) && (
      <div className={cn(
        "rounded-lg border px-4 py-3 text-xs flex items-center gap-2",
        isDanger ? "border-destructive/30 bg-destructive/5 text-destructive" : "border-amber-500/30 bg-amber-500/5 text-amber-700 dark:text-amber-400",
      )}>
        <AlertTriangle className="w-4 h-4 shrink-0" />
        {isDanger ? qualityLabels.incompleteResult : qualityLabels.notFullyResolved}
        {" — "}
        {isDanger ? qualityLabels.possiblyIncomplete : qualityLabels.coveragePartial}
      </div>
    )}
    {!hasNoUbos && (
      <div className={cn(
        "rounded-xl border p-5",
        isDanger ? "border-destructive/20 bg-destructive/[0.02] opacity-80" : "border-primary/30 bg-primary/5",
      )}>
        <div className="flex items-center gap-2 mb-4">
          <Users className="w-5 h-5 text-primary" />
          <h3 className="font-semibold text-foreground">
            {t.orgChart.uboTitle}
          </h3>
          {analysis.target_entity && (
            <span className="text-xs text-muted-foreground ml-auto">
              {analysis.target_entity}
            </span>
          )}
        </div>
        <div className="grid gap-3">
          {uboList.map((ubo, i) => (
            <div
              key={i}
              className="flex items-start gap-3 p-3 rounded-lg bg-background border border-border"
            >
              <User className="w-5 h-5 text-primary shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0 space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-foreground">{ubo.person_name}</span>
                  {ubo.total_effective_ownership_percent !== null && (
                    <span className="text-sm font-medium text-primary">
                      {ubo.total_effective_ownership_percent % 1 === 0
                        ? `${ubo.total_effective_ownership_percent}%`
                        : `${ubo.total_effective_ownership_percent.toFixed(2)}%`}
                    </span>
                  )}
                  <span className={cn("text-xs px-1.5 py-0.5 rounded-full font-medium", confidenceColor(ubo.confidence))}>
                    {ubo.confidence}
                  </span>
                </div>
                {ubo.control_basis.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {ubo.control_basis.map((basis, j) => (
                      <span key={j} className="text-xs px-2 py-0.5 rounded-full bg-muted text-muted-foreground">
                        {basis.replace(/_/g, " ")}
                      </span>
                    ))}
                  </div>
                )}
                {ubo.chains.length > 0 && (
                  <div className="text-xs text-muted-foreground space-y-0.5">
                    {ubo.chains.map((chain, j) => (
                      <p key={j} className="flex items-center gap-1">
                        <ArrowRight className="w-3 h-3 shrink-0" />
                        {chain}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    )}

      {/* Ownership Chains */}
      {analysis.chains.length > 0 && (
        <div className="rounded-xl border border-border bg-card p-5">
          <h4 className="font-semibold text-sm text-foreground mb-3">
            {de ? "Beteiligungsketten" : "Ownership Chains"}
          </h4>
          <div className="space-y-2">
            {analysis.chains.map((chain, i) => (
              <div key={i} className="flex items-center gap-2 text-sm flex-wrap">
                {chain.path.map((step, j) => (
                  <span key={j} className="flex items-center gap-1.5">
                    {j > 0 && <ArrowRight className="w-3 h-3 text-muted-foreground shrink-0" />}
                    <span className="px-2 py-0.5 rounded bg-muted text-foreground text-xs">
                      {step}
                    </span>
                  </span>
                ))}
                {chain.effective_ownership_percent !== null && (
                  <span className="text-xs font-medium text-primary ml-1">
                    ({chain.effective_ownership_percent.toFixed(2)}% – {chain.basis})
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Notes & Ambiguities */}
      {(analysis.notes.length > 0 || analysis.unresolved_ambiguities.length > 0) && (
        <div className="rounded-xl border border-border bg-card p-5 space-y-3">
          {analysis.notes.length > 0 && (
            <div>
              <div className="flex items-center gap-1.5 mb-2">
                <Info className="w-4 h-4 text-muted-foreground" />
                <h4 className="text-sm font-medium text-foreground">
                  {de ? "Hinweise" : "Notes"}
                </h4>
              </div>
              <ul className="text-xs text-muted-foreground space-y-1 list-disc list-inside">
                {analysis.notes.map((note, i) => <li key={i}>{note}</li>)}
              </ul>
            </div>
          )}
          {analysis.unresolved_ambiguities.length > 0 && (
            <div>
              <div className="flex items-center gap-1.5 mb-2">
                <AlertTriangle className="w-4 h-4 text-amber-500" />
                <h4 className="text-sm font-medium text-foreground">
                  {de ? "Offene Unklarheiten" : "Unresolved Ambiguities"}
                </h4>
              </div>
              <ul className="text-xs text-muted-foreground space-y-1 list-disc list-inside">
                {analysis.unresolved_ambiguities.map((a, i) => <li key={i}>{a}</li>)}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
