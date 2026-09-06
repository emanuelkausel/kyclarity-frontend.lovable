import { Building2 } from "lucide-react";

import { useLanguage } from "@/contexts/LanguageContext";
import type { CanonicalDossier, CanonicalExtraction } from "@/lib/extractionAdapter";
import { getVisibleResultComponents } from "@/lib/extractionSelectors";

interface CorporateResultPresenceProps {
  dossier: CanonicalDossier | null;
}

export function shouldShowCorporateResultPresence(
  model: CanonicalExtraction | null,
): boolean {
  return getVisibleResultComponents(model).corporate && (model?.targets.length ?? 0) === 0;
}

/**
 * Explicit presence state for a substantive Corporate result without a
 * target-scoped view. It reports only contract facts and never synthesizes a
 * target, graph, count, or quality value.
 */
export const CorporateResultPresence = ({ dossier }: CorporateResultPresenceProps) => {
  const { language } = useLanguage();
  const de = language === "de";

  return (
    <section
      aria-label={de ? "Unternehmensergebnis" : "Corporate result"}
      className="rounded-xl border border-border bg-card p-5"
      data-testid="corporate-result-presence"
    >
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
          <Building2 aria-hidden="true" className="h-5 w-5 text-primary" />
        </div>
        <div className="space-y-1">
          <h2 className="font-semibold text-foreground">
            {de ? "Unternehmensergebnis vorhanden" : "Corporate result available"}
          </h2>
          <p className="text-sm text-muted-foreground">
            {de
              ? "Das Backend hat ein substantielles Unternehmensergebnis ohne zielspezifische Ansicht geliefert."
              : "The backend returned a substantive corporate result without a target-scoped view."}
          </p>
          {dossier && (
            <p className="text-xs text-muted-foreground">
              {de ? "Dossier-Scope" : "Dossier scope"}: {dossier.scope}
            </p>
          )}
        </div>
      </div>
    </section>
  );
};
