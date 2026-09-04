import { Building2, Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLanguage } from "@/contexts/LanguageContext";
import type { TargetOption } from "@/lib/extractionSelectors";

interface TargetSelectorProps {
  options: TargetOption[];
  /** `null` means: no target selected yet — the user must choose explicitly. */
  activeTargetScopeId: string | null;
  onSelect: (targetScopeId: string) => void;
}

/**
 * Target selection is keyed exclusively by `target_scope_id`.
 * Identically named companies therefore stay strictly separated.
 */
export const TargetSelector = ({ options, activeTargetScopeId, onSelect }: TargetSelectorProps) => {
  const { language } = useLanguage();
  const de = language === "de";

  if (options.length < 2) return null;

  return (
    <section className="rounded-xl border border-border bg-card p-4" aria-label={de ? "Zielunternehmen" : "Target companies"}>
      <div className="flex items-center gap-2 mb-1">
        <Building2 className="w-4 h-4 text-primary" />
        <h3 className="text-sm font-semibold text-foreground">
          {de ? "Zielunternehmen auswählen" : "Select target company"}
        </h3>
      </div>
      <p className="text-xs text-muted-foreground mb-3">
        {de
          ? `${options.length} Zielunternehmen in diesem Dossier. Bitte eines auswählen — die Auswertung bezieht sich immer auf genau ein Ziel.`
          : `${options.length} target companies in this dossier. Please select one — every result refers to exactly one target.`}
      </p>
      <ul className="grid gap-2 sm:grid-cols-2">
        {options.map((option) => {
          const active = option.targetScopeId === activeTargetScopeId;
          return (
            <li key={option.targetScopeId}>
              <button
                type="button"
                onClick={() => onSelect(option.targetScopeId)}
                aria-pressed={active}
                className={cn(
                  "w-full text-left rounded-lg border p-3 transition-colors",
                  active
                    ? "border-primary bg-primary/5"
                    : "border-border bg-background hover:border-primary/50",
                )}
              >
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-foreground truncate">
                      {option.label}
                    </span>
                    <span className="block text-xs text-muted-foreground truncate">
                      {[option.jurisdiction, option.registrationNumber]
                        .filter(Boolean)
                        .join(" · ") ||
                        (de ? "Keine weiteren Kennzeichen" : "No further identifiers")}
                    </span>
                    <span className="block text-[10px] font-mono text-muted-foreground/70 truncate mt-1">
                      {option.targetScopeId}
                    </span>
                  </span>
                  {active && <Check className="w-4 h-4 text-primary shrink-0" />}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
};
