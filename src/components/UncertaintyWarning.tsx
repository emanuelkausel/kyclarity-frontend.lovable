import { AlertTriangle, Eye, EyeOff } from "lucide-react";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import type { UncertaintyAssessment } from "@/lib/uncertainty";

interface Props {
  assessment: UncertaintyAssessment;
  language: "de" | "en";
  safeModeActive: boolean;
  onToggleSafeMode: () => void;
}

/**
 * Warning view rendered when the backend signals ambiguous / low-confidence
 * extraction. Replaces the normal organigram. A user toggle allows opting
 * into a "safe mode" visualization with strong uncertainty styling.
 */
export const UncertaintyWarning = ({ assessment, language, safeModeActive, onToggleSafeMode }: Props) => {
  const de = language === "de";
  const title = de ? "Teilweise / unsichere Chart-Erkennung" : "Partial / uncertain chart extraction";
  const description = de
    ? "Das Quelldokument ist ein komplexes Organigramm. Die aktuelle Ausgabe enthält nur einen unvollständig validierten Teilbefund."
    : "The source document is a complex organigram. The current output contains only a partially validated fragment.";

  const badgeCls = "border-warning/60 text-warning-foreground bg-warning-muted";

  return (
    <div className="space-y-4 animate-fade-in" data-testid="uncertainty-warning">
      <Alert className="border-warning/60 bg-warning-muted text-warning-foreground [&>svg]:text-warning">
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle className="font-semibold">{title}</AlertTitle>
        <AlertDescription className="space-y-3 mt-2">
          <p className="leading-relaxed">{description}</p>

          <div className="flex flex-wrap gap-2 pt-1">
            {assessment.partial && (
              <Badge variant="outline" className={badgeCls}>{de ? "Partiell" : "Partial"}</Badge>
            )}
            {assessment.degradedMode && (
              <Badge variant="outline" className={badgeCls}>{de ? "Degradierter Modus" : "Degraded mode"}</Badge>
            )}
            {assessment.weakEvidenceFlags > 0 && (
              <Badge variant="outline" className={badgeCls}>
                {de ? "Schwache Evidenz" : "Weak evidence"}: {assessment.weakEvidenceFlags}
              </Badge>
            )}
            {assessment.unresolvedPercentages > 0 && (
              <Badge variant="outline" className={badgeCls}>
                {de ? "Ungelöste Prozente" : "Unresolved %"}: {assessment.unresolvedPercentages}
              </Badge>
            )}
            {assessment.processingErrorCount > 0 && (
              <Badge variant="outline" className={badgeCls}>
                {de ? "Verarbeitungsfehler" : "Processing errors"}: {assessment.processingErrorCount}
              </Badge>
            )}
            {assessment.noisyRelationshipIds.length > 0 && (
              <Badge variant="outline" className={badgeCls}>
                {de ? "Verrauschte Kanten" : "Noisy edges"}: {assessment.noisyRelationshipIds.length}
              </Badge>
            )}
          </div>

          {assessment.reasons.length > 0 && (
            <details className="text-xs opacity-90">
              <summary className="cursor-pointer font-medium">
                {de ? "Backend-Signale anzeigen" : "Show backend signals"}
              </summary>
              <ul className="mt-2 list-disc pl-5 space-y-0.5 font-mono">
                {assessment.reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </details>
          )}

          <div className="pt-2">
            <Button
              variant="outline"
              size="sm"
              onClick={onToggleSafeMode}
              className="gap-2 border-warning/60 bg-transparent hover:bg-warning/10"
              data-testid="safe-mode-toggle"
            >
              {safeModeActive ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              {safeModeActive
                ? (de ? "Unsichere Ansicht ausblenden" : "Hide uncertain view")
                : (de ? "Trotzdem anzeigen (unsicher)" : "Show anyway (uncertain)")}
            </Button>
          </div>
        </AlertDescription>
      </Alert>
    </div>
  );
};
