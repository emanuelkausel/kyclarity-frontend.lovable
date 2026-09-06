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
    current?.fallback_candidates,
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
    current?.unresolved_upstream_entities,
  ].some((items) => (items?.length ?? 0) > 0) || hasMetadata || Boolean(
    current?.ubo_resolution_status ||
    current?.direct_ownership_layer_complete ||
    current?.ultimate_ownership_chain_complete ||
    current?.resolved_direct_ownership_percent ||
    current?.resolved_ultimate_ownership_percent
  );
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
  const resolutionStatus = currentAnalysis?.ubo_resolution_status ?? null;
  const fallbackCandidates = currentAnalysis?.fallback_candidates ?? [];
  const unresolvedUpstream = currentAnalysis?.unresolved_upstream_entities ?? [];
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
  const resolutionCopy = resolutionStatus ? {
    determined: {
      title: de ? "UBO ermittelt" : "UBO determined",
      detail: de
        ? "Das Backend hat eine abschließende UBO-Basis ermittelt."
        : "The backend determined a final UBO basis.",
    },
    partial: {
      title: de ? "UBO teilweise ermittelt" : "UBO partially determined",
      detail: de
        ? "Mindestens ein UBO ist belegt, die Beteiligungskette ist jedoch noch nicht vollständig aufgelöst."
        : "At least one UBO is supported, but the ownership chain is not fully resolved.",
    },
    unresolved: {
      title: de ? "UBO noch nicht geklärt" : "UBO unresolved",
      detail: de
        ? "Offene Beteiligungsketten verhindern derzeit eine abschließende UBO-Aussage."
        : "Open ownership chains currently prevent a final UBO conclusion.",
    },
    fallback_candidate: {
      title: de ? "Nur mögliche UBO-Kandidaten" : "Possible UBO candidates only",
      detail: de
        ? "Die genannten Personen sind Fallback-Kandidaten und keine abschließend festgestellten UBOs."
        : "The listed people are fallback candidates, not finalized UBOs.",
    },
    historical_only: {
      title: de ? "Nur historische UBO-Angaben" : "Historical UBO information only",
      detail: de
        ? "Diese Angaben erlauben keine Aussage zum aktuellen UBO-Status."
        : "This information does not establish the current UBO status.",
    },
    not_applicable: {
      title: de ? "UBO-Ermittlung nicht anwendbar" : "UBO determination not applicable",
      detail: de
        ? "Das Backend hat für diese belegte Struktur keine anwendbare UBO-Grundlage festgestellt."
        : "The backend found no applicable UBO basis for this documented structure.",
    },
  }[resolutionStatus] : null;
  const resolutionOpen = resolutionStatus === "partial" ||
    resolutionStatus === "unresolved" ||
    resolutionStatus === "fallback_candidate" ||
    resolutionStatus === "historical_only";
  const directCoverage = currentAnalysis?.resolved_direct_ownership_percent;
  const ultimateCoverage = currentAnalysis?.resolved_ultimate_ownership_percent;
  const hasOwnershipCoverage = (currentAnalysis?.ownership_ubos?.length ?? 0) > 0 ||
    unresolvedUpstream.length > 0 ||
    currentAnalysis?.direct_ownership_layer_complete === true ||
    currentAnalysis?.ultimate_ownership_chain_complete === true ||
    (directCoverage ?? 0) > 0 ||
    (ultimateCoverage ?? 0) > 0;

  return (
    <div className="space-y-4">
    {resolutionCopy && (
      <div className={cn(
        "rounded-lg border px-4 py-3 text-sm",
        resolutionOpen
          ? "border-amber-500/30 bg-amber-500/5 text-amber-700 dark:text-amber-400"
          : "border-border bg-muted/40 text-foreground",
      )} data-testid="ubo-resolution-status">
        <p className="font-medium">{resolutionCopy.title}</p>
        <p className="mt-1 text-xs opacity-90">{resolutionCopy.detail}</p>
        {hasOwnershipCoverage && (typeof directCoverage === "number" || typeof ultimateCoverage === "number") &&
          resolutionStatus !== "not_applicable" && (
          <p className="mt-2 text-xs">
            {typeof directCoverage === "number" && (
              <span className="mr-4">
                {de ? "Direkte Ebene aufgelöst" : "Direct layer resolved"}: {directCoverage.toFixed(2)}%
                {currentAnalysis?.direct_ownership_layer_complete ? " ✓" : ""}
              </span>
            )}
            {typeof ultimateCoverage === "number" && (
              <span>
                {de ? "Gesamtkette aufgelöst" : "Ultimate chain resolved"}: {ultimateCoverage.toFixed(2)}%
                {currentAnalysis?.ultimate_ownership_chain_complete ? " ✓" : ""}
              </span>
            )}
          </p>
        )}
      </div>
    )}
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
            {resolutionStatus === "historical_only"
              ? de ? "Historische UBO-Angaben" : "Historical UBO information"
              : resolutionStatus === "partial"
                ? de ? "Belegte UBOs (unvollständig)" : "Supported UBOs (incomplete)"
                : t.orgChart.uboTitle}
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

    {fallbackCandidates.length > 0 && (
      <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-5" data-testid="ubo-fallback-candidates">
        <div className="mb-2 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 text-amber-600" />
          <h3 className="font-semibold text-foreground">
            {de ? "Mögliche Kandidaten – nicht bestätigt" : "Possible candidates — not confirmed"}
          </h3>
        </div>
        <div className="grid gap-2">
          {fallbackCandidates.map((candidate, index) => (
            <div key={`${candidate.ubo_entity_id ?? candidate.person_name ?? "candidate"}:${index}`} className="rounded-lg border border-border bg-background p-3">
              <p className="font-medium text-foreground">{candidate.person_name ?? "–"}</p>
              {(candidate.control_basis?.length ?? 0) > 0 && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {(candidate.control_basis ?? []).map((basis) => basis.replace(/_/g, " ")).join(", ")}
                </p>
              )}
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
      {(notes.length > 0 || unresolvedAmbiguities.length > 0 || unresolvedUpstream.length > 0 || hasStructuredUncertainty) && (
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
          {unresolvedUpstream.length > 0 && (
            <div>
              <div className="mb-2 flex items-center gap-1.5">
                <AlertTriangle className="h-4 w-4 text-amber-500" />
                <h4 className="text-sm font-medium text-foreground">
                  {de ? "Offene Beteiligungsketten" : "Open ownership chains"}
                </h4>
              </div>
              <ul className="list-inside list-disc space-y-1 text-xs text-muted-foreground">
                {unresolvedUpstream.map((entity, index) => <li key={`${entity}:${index}`}>{entity}</li>)}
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
