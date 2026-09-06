import { AlertCircle, Copy, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useState } from "react";
import { useLanguage } from "@/contexts/LanguageContext";
import type { ExtractError } from "@/lib/api";

interface ErrorDisplayProps {
  error: ExtractError;
}

export const ErrorDisplay = ({ error }: ErrorDisplayProps) => {
  const [copied, setCopied] = useState(false);
  const { t, language } = useLanguage();
  const message = error.code === "incompatible_result"
    ? language === "de"
      ? "Das gespeicherte Ergebnis ist nicht mehr kompatibel. Bitte starte die Verarbeitung der Dokumente erneut."
      : "The stored result is no longer compatible. Please process the documents again."
    : error.message;

  const handleCopyRequestId = async () => {
    if (error.requestId) {
      await navigator.clipboard.writeText(error.requestId);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-6 space-y-3">
      <div className="flex items-start gap-3">
        <AlertCircle className="w-5 h-5 text-destructive shrink-0 mt-0.5" />
        <div className="flex-1 space-y-2">
          <p className="font-medium text-foreground">{message}</p>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span>
              {t.errorDisplay.code}: <code className="px-1 py-0.5 rounded bg-muted font-mono">{error.code}</code>
            </span>
            {error.requestId && (
              <span className="flex items-center gap-1.5">
                Request ID: <code className="px-1 py-0.5 rounded bg-muted font-mono">{error.requestId}</code>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-5 w-5"
                  onClick={handleCopyRequestId}
                >
                  {copied ? (
                    <Check className="w-3 h-3 text-emerald-500" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                </Button>
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
