import { Upload, Clock, Cpu, CheckCircle2, AlertCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLanguage } from "@/contexts/LanguageContext";
import { motion } from "framer-motion";
import type { AnalysisPhase } from "@/lib/api";
import type { ProcessingStatus } from "@/lib/types";

interface ProgressStepperProps {
  status: ProcessingStatus;
  phase?: AnalysisPhase;
  message?: string;
}

type StepState = "pending" | "active" | "completed" | "error";

interface Step {
  id: string;
  label: string;
  icon: React.ElementType;
}

function getStepStates(status: ProcessingStatus, phase?: AnalysisPhase): StepState[] {
  if (status === "idle" || status === "files_selected") {
    return ["pending", "pending", "pending", "pending"];
  }
  if (status === "error") {
    if (!phase || phase === "uploading") return ["error", "pending", "pending", "pending"];
    if (phase === "queued") return ["completed", "error", "pending", "pending"];
    return ["completed", "completed", "error", "pending"];
  }
  if (status === "success") {
    return ["completed", "completed", "completed", "completed"];
  }
  // analyzing or a non-terminal locally unknown observation state
  if (phase === "uploading") return ["active", "pending", "pending", "pending"];
  if (phase === "queued") return ["completed", "active", "pending", "pending"];
  if (phase === "processing") return ["completed", "completed", "active", "pending"];
  if (phase === "completed") return ["completed", "completed", "completed", "completed"];
  return ["active", "pending", "pending", "pending"];
}

export const ProgressStepper = ({ status, phase, message }: ProgressStepperProps) => {
  const { t, language } = useLanguage();
  const de = language === "de";

  // Phase hints are derived at render time so they always match the current UI language.
  const phaseMessage =
    phase === "uploading" ? t.status.uploading :
    phase === "queued" ? t.status.queued :
    phase === "processing" ? t.status.extracting :
    undefined;
  const displayMessage =
    message ?? (status === "analyzing" || status === "status_unknown" ? phaseMessage : undefined);

  const steps: Step[] = [
    { id: "upload", label: de ? "Upload" : "Upload", icon: Upload },
    { id: "queue", label: de ? "Warteschlange" : "Queue", icon: Clock },
    { id: "analysis", label: de ? "Analyse" : "Analysis", icon: Cpu },
    { id: "done", label: de ? "Fertig" : "Done", icon: CheckCircle2 },
  ];

  const states = getStepStates(status, phase);

  // Don't render if idle
  if (status === "idle" || status === "files_selected") return null;

  return (
    <motion.div
      initial={{ opacity: 0, y: -10 }}
      animate={{ opacity: 1, y: 0 }}
      className="w-full max-w-lg mx-auto"
    >
      <div className="flex items-center justify-between relative">
        {/* Connecting line */}
        <div className="absolute top-5 left-8 right-8 h-0.5 bg-border" />
        <div
          className="absolute top-5 left-8 h-0.5 bg-primary transition-all duration-500"
          style={{
            width: `${(states.filter((s) => s === "completed").length / (steps.length - 1)) * 100}%`,
            maxWidth: "calc(100% - 4rem)",
          }}
        />

        {steps.map((step, i) => {
          const state = states[i];
          const Icon = state === "error" ? AlertCircle : step.icon;

          return (
            <div key={step.id} className="flex flex-col items-center gap-1.5 relative z-10">
              <motion.div
                animate={state === "active" ? { scale: [1, 1.1, 1] } : {}}
                transition={state === "active" ? { repeat: Infinity, duration: 1.5 } : {}}
                className={cn(
                  "w-10 h-10 rounded-full flex items-center justify-center border-2 transition-all duration-300",
                  state === "completed" && "bg-primary border-primary text-primary-foreground",
                  state === "active" && "bg-card border-primary text-primary",
                  state === "pending" && "bg-card border-border text-muted-foreground",
                  state === "error" && "bg-card border-destructive text-destructive"
                )}
              >
                <Icon className="w-4 h-4" />
              </motion.div>
              <span
                className={cn(
                  "text-xs font-medium transition-colors",
                  state === "completed" && "text-primary",
                  state === "active" && "text-foreground",
                  state === "pending" && "text-muted-foreground",
                  state === "error" && "text-destructive"
                )}
              >
                {step.label}
              </span>
            </div>
          );
        })}
      </div>
      {displayMessage && (
        <p
          className="mt-3 text-center text-sm text-muted-foreground"
          role={status === "status_unknown" ? "status" : undefined}
        >
          {displayMessage}
        </p>
      )}
    </motion.div>
  );
};
