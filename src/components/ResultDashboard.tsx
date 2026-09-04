import { motion } from "framer-motion";
import { Building2, Users, TrendingUp, AlertTriangle, HelpCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLanguage } from "@/contexts/LanguageContext";
import type { DashboardMetrics } from "@/lib/extractionSelectors";
import type { Severity } from "@/lib/quality";

interface ResultDashboardProps {
  /** Metrics of the ACTIVE target only. */
  metrics: DashboardMetrics;
  severity?: Severity;
}

export const ResultDashboard = ({ metrics, severity = "normal" }: ResultDashboardProps) => {
  const { language } = useLanguage();
  const de = language === "de";

  const entityCount = metrics.entityCount;
  const relationshipCount = metrics.relationshipCount;
  const uboCount = metrics.uboCount;

  // Use backend-provided confidence directly — no client-side aggregation
  const backendConfidence = metrics.confidence ?? undefined;
  const confidenceLabel = backendConfidence === "high" ? (de ? "Hoch" : "High")
    : backendConfidence === "medium" ? (de ? "Mittel" : "Medium")
    : backendConfidence === "low" ? (de ? "Niedrig" : "Low")
    : "–";
  const confidenceColor = backendConfidence === "high" ? "text-emerald-600"
    : backendConfidence === "medium" ? "text-amber-600"
    : backendConfidence === "low" ? "text-destructive"
    : "text-muted-foreground";


  const cards = [
    {
      label: de ? "Entitäten" : "Entities",
      value: entityCount,
      icon: Building2,
      color: "text-primary",
      bg: "bg-primary/10",
    },
    {
      label: de ? "UBOs" : "UBOs",
      value: uboCount,
      icon: Users,
      color: "text-emerald-600",
      bg: "bg-emerald-500/10",
    },
    {
      label: de ? "Verbindungen" : "Connections",
      value: relationshipCount,
      icon: TrendingUp,
      color: "text-primary",
      bg: "bg-primary/10",
    },
    {
      label: de ? "Konfidenz" : "Confidence",
      value: confidenceLabel,
      icon: !backendConfidence ? HelpCircle : backendConfidence === "low" ? AlertTriangle : TrendingUp,
      color: confidenceColor,
      bg: !backendConfidence ? "bg-muted" : backendConfidence === "high" ? "bg-emerald-500/10" : backendConfidence === "medium" ? "bg-amber-500/10" : "bg-destructive/10",
    },
  ];

  const subdued = severity === "danger";

  return (
    <div className={cn("grid grid-cols-2 md:grid-cols-4 gap-3", subdued && "opacity-70")}>
      {cards.map((card, i) => (
        <motion.div
          key={card.label}
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: i * 0.08, duration: 0.35 }}
          className={cn(
            "rounded-xl border border-border bg-card p-4 flex flex-col gap-2",
            subdued && "border-dashed",
          )}
        >
          <div className="flex items-center gap-2">
            <div className={`w-8 h-8 rounded-lg ${card.bg} flex items-center justify-center`}>
              <card.icon className={`w-4 h-4 ${card.color}`} />
            </div>
            <span className="text-xs font-medium text-muted-foreground">{card.label}</span>
          </div>
          <span className={`text-2xl font-bold ${card.color}`}>{card.value}</span>
        </motion.div>
      ))}
    </div>
  );
};
