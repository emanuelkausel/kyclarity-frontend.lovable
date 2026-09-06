import { Users, User, AlertTriangle, Info, ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLanguage } from "@/contexts/LanguageContext";
import type {
  CurrentRawUboAnalysis,
  ExtractionContractKind,
  RawUboAnalysis,
} from "@/lib/extractionAdapter";
import type { Severity } from "@/lib/quality";
import { getQualityLabels } from "@/lib/quality";

interface UboAnalysisPanelProps {
  analysis: RawUboAnalysis;
  contract: ExtractionContractKind;
  severity?: Severity;
}

/** All backend UBO fields are valid entry points for the matching explicit branch. */
export function hasUboAnalysisContent(
  analysis: RawUboAnalysis,
  contract: ExtractionContractKind,
): boolean {
  const current = contract === "current" ? analysis as CurrentRawUboAnalysis : null;
  const hasMetadata = [
    analysis.target_entity,
    analysis.target_entity_id,
    analysis.methodology_version,
  ].some((value) => typeof value === "string" && value.trim().length > 0);
  return [
    analysis.ubo_list,
    analysis.ownership_ubos,
    analysis.foundation_ubos,
    analysis.control_ubos,
    analysis.fallback_ubos,
    analysis.chains,
    analysis.notes,
    analysis.unresolved_ambiguities,
    current?.ambiguous_entities,
    current?.ambiguous_edges,
    current?.unresolved_percentages,
    current?.unresolved_directions,
    current?.unsupported_regions,
    current?.weak_evidence_flags,
    current?.ambiguity_details,
  ].some((items) => (items?.length ?? 0) > 0) || hasMetadata;
}

const confidenceColor = (c: string) => {
  switch (c) {
    case "high": return "text-emerald-600 bg-emerald-500/10";
    case "medium": return "text-amber-600 bg-amber-500/10";
    case "low": return "text-destructive bg-destructive/10";
    default: return "text-muted-foreground bg-muted";
  }
};

export const UboAnalysisPanel = ({ analysis, contract, severity = "normal" }: UboAnalysisPanelProps) => {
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
  const chains = analysis.chains ?? [];
  const notes = analysis.notes ?? [];
  const unresolvedAmbiguities = analysis.unresolved_ambiguities ?? [];
  const currentAnalysis = contract === "current" ? analysis as CurrentRawUboAnalysis : null;
  const structuredUncertainty = currentAnalysis
    ? [
        ["ambiguous_entities", currentAnalysis.ambiguous_entities ?? []],
        ["ambiguous_edges", currentAnalysis.ambiguous_edges ?? []],
        ["unresolved_percentages", currentAnalysis.unresolved_percentages ?? []],
        ["unresolved_directions", currentAnalysis.unresolved_directions ?? []],
        ["unsupported_regions", currentAnalysis.unsupported_regions ?? []],
        ["weak_evidence_flags", currentAnalysis.weak_evidence_flags ?? []],
      ] as const
    : [];
  const ambiguityDetails = currentAnalysis?.ambiguity_details ?? [];
  const metadata = [
    [de ? "Ziel" : "Target", analysis.target_entity],
    [de ? "Ziel-ID" : "Target ID", analysis.target_entity_id],
    [de ? "Methodenversion" : "Methodology version", analysis.methodology_version],
  ].filter((entry): entry is [string, string] =>
    typeof entry[1] === "string" && entry[1].trim().length > 0
  );
  const hasStructuredUncertainty =
    structuredUncertainty.some(([, values]) => values.length > 0) || ambiguityDetails.length > 0;

  const hasNoUbos = uboList.length === 0;
  const hasContent = hasUboAnalysisContent(analysis, contract);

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
    {metadata.length > 0 && (
      <div className="rounded-xl border border-border bg-card p-5">
        <h3 className="mb-3 font-semibold text-foreground">
          {de ? "UBO-Bezug" : "UBO context"}
        </h3>
        <dl className="space-y-2 text-xs">
          {metadata.map(([label, value]) => (
            <div key={label}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="break-words text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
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
                  <span className="font-semibold text-foreground">{ubo.person_name ?? "–"}</span>
                  {typeof ubo.total_effective_ownership_percent === "number" && (
                    <span className="text-sm font-medium text-primary">
                      {ubo.total_effective_ownership_percent % 1 === 0
                        ? `${ubo.total_effective_ownership_percent}%`
                        : `${ubo.total_effective_ownership_percent.toFixed(2)}%`}
                    </span>
                  )}
                  <span className={cn("text-xs px-1.5 py-0.5 rounded-full font-medium", confidenceColor(ubo.confidence ?? ""))}>
                    {ubo.confidence ?? "–"}
                  </span>
                </div>
                {(ubo.control_basis?.length ?? 0) > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {(ubo.control_basis ?? []).map((basis, j) => (
                      <span key={j} className="text-xs px-2 py-0.5 rounded-full bg-muted text-muted-foreground">
                        {basis.replace(/_/g, " ")}
                      </span>
                    ))}
                  </div>
                )}
                {(ubo.chains?.length ?? 0) > 0 && (
                  <div className="text-xs text-muted-foreground space-y-0.5">
                    {(ubo.chains ?? []).map((chain, j) => (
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
      {chains.length > 0 && (
        <div className="rounded-xl border border-border bg-card p-5">
          <h4 className="font-semibold text-sm text-foreground mb-3">
            {de ? "Beteiligungsketten" : "Ownership Chains"}
          </h4>
          <div className="space-y-2">
            {chains.map((chain, i) => (
              <div key={i} className="flex items-center gap-2 text-sm flex-wrap">
                {(chain.path ?? []).map((step, j) => (
                  <span key={j} className="flex items-center gap-1.5">
                    {j > 0 && <ArrowRight className="w-3 h-3 text-muted-foreground shrink-0" />}
                    <span className="px-2 py-0.5 rounded bg-muted text-foreground text-xs">
                      {step}
                    </span>
                  </span>
                ))}
                {typeof chain.effective_ownership_percent === "number" && (
                  <span className="text-xs font-medium text-primary ml-1">
                    ({chain.effective_ownership_percent.toFixed(2)}% – {chain.basis ?? "–"})
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Notes & Ambiguities */}
      {(notes.length > 0 || unresolvedAmbiguities.length > 0 || hasStructuredUncertainty) && (
        <div className="rounded-xl border border-border bg-card p-5 space-y-3">
          {notes.length > 0 && (
            <div>
              <div className="flex items-center gap-1.5 mb-2">
                <Info className="w-4 h-4 text-muted-foreground" />
                <h4 className="text-sm font-medium text-foreground">
                  {de ? "Hinweise" : "Notes"}
                </h4>
              </div>
              <ul className="text-xs text-muted-foreground space-y-1 list-disc list-inside">
                {notes.map((note, i) => <li key={i}>{note}</li>)}
              </ul>
            </div>
          )}
          {unresolvedAmbiguities.length > 0 && (
            <div>
              <div className="flex items-center gap-1.5 mb-2">
                <AlertTriangle className="w-4 h-4 text-amber-500" />
                <h4 className="text-sm font-medium text-foreground">
                  {de ? "Offene Unklarheiten" : "Unresolved Ambiguities"}
                </h4>
              </div>
              <ul className="text-xs text-muted-foreground space-y-1 list-disc list-inside">
                {unresolvedAmbiguities.map((a, i) => <li key={i}>{a}</li>)}
              </ul>
            </div>
          )}
          {structuredUncertainty.map(([field, values]) => values.length > 0 && (
            <div key={field}>
              <h4 className="mb-2 text-sm font-medium text-foreground">{field}</h4>
              <ul className="list-disc space-y-1 list-inside text-xs text-muted-foreground">
                {values.map((value, index) => <li key={`${value}:${index}`}>{value}</li>)}
              </ul>
            </div>
          ))}
          {ambiguityDetails.length > 0 && (
            <div>
              <h4 className="mb-2 text-sm font-medium text-foreground">ambiguity_details</h4>
              <dl className="space-y-2 text-xs text-muted-foreground">
                {ambiguityDetails.map((detail, index) => (
                  <div key={`${detail.code}:${index}`}>
                    <dt className="font-medium text-foreground">{detail.code}</dt>
                    <dd>{detail.message}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
