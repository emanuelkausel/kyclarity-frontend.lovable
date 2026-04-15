import { motion } from "framer-motion";
import { Building2, Users, TrendingUp, AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLanguage } from "@/contexts/LanguageContext";
import type { ExtractResponse } from "@/lib/types";
import type { Severity } from "@/lib/quality";

interface ResultDashboardProps {
  data: ExtractResponse;
  severity?: Severity;
}

export const ResultDashboard = ({ data, severity = "normal" }: ResultDashboardProps) => {
  const { language } = useLanguage();
  const de = language === "de";

  const entityCount = data.entities.length;
  const relationshipCount = data.relationships.length;
  const uboCount = data.ubo_analysis?.ubo_list?.length ?? 0;

  // Average confidence
  const confidenceScores = data.entities.map((e) => {
    switch (e.confidence) {
      case "high": return 3;
      case "medium": return 2;
      case "low": return 1;
      default: return 2;
    }
  });
  const avgConfidence = confidenceScores.length > 0
    ? confidenceScores.reduce((a, b) => a + b, 0) / confidenceScores.length
    : 0;
  const confidenceLabel = avgConfidence >= 2.5 ? (de ? "Hoch" : "High")
    : avgConfidence >= 1.5 ? (de ? "Mittel" : "Medium")
    : (de ? "Niedrig" : "Low");
  const confidenceColor = avgConfidence >= 2.5 ? "text-emerald-600"
    : avgConfidence >= 1.5 ? "text-amber-600"
    : "text-destructive";

  const hasWarnings = (data.ubo_analysis?.unresolved_ambiguities?.length ?? 0) > 0 || data.partial;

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
      icon: hasWarnings ? AlertTriangle : TrendingUp,
      color: hasWarnings ? "text-amber-600" : confidenceColor,
      bg: hasWarnings ? "bg-amber-500/10" : (avgConfidence >= 2.5 ? "bg-emerald-500/10" : avgConfidence >= 1.5 ? "bg-amber-500/10" : "bg-destructive/10"),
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
