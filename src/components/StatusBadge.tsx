import { CheckCircle2, Clock, AlertCircle } from "lucide-react";
import { cn } from "@/lib/utils";

type Status = "idle" | "processing" | "success" | "error";

interface StatusBadgeProps {
  status: Status;
  message?: string;
}

const statusConfig = {
  idle: {
    icon: Clock,
    label: "Bereit",
    className: "bg-muted text-muted-foreground",
  },
  processing: {
    icon: Clock,
    label: "Verarbeitung",
    className: "bg-primary/10 text-primary",
  },
  success: {
    icon: CheckCircle2,
    label: "Erfolgreich",
    className: "bg-emerald-500/10 text-emerald-600",
  },
  error: {
    icon: AlertCircle,
    label: "Fehler",
    className: "bg-destructive/10 text-destructive",
  },
};

export const StatusBadge = ({ status, message }: StatusBadgeProps) => {
  const config = statusConfig[status];
  const Icon = config.icon;

  return (
    <div className={cn(
      "inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-sm font-medium transition-all",
      config.className
    )}>
      <Icon className={cn(
        "w-4 h-4",
        status === "processing" && "animate-spin"
      )} />
      <span>{message || config.label}</span>
    </div>
  );
};
