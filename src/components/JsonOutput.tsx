import { Copy, Check, Download, Shield, ShieldOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { useLanguage } from "@/contexts/LanguageContext";
import { sanitizeForExport } from "@/lib/gdpr";
import type { ExtractResponse } from "@/lib/types";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

interface JsonOutputProps {
  data: ExtractResponse | null;
  isProcessing: boolean;
}

export const JsonOutput = ({ data, isProcessing }: JsonOutputProps) => {
  const [copied, setCopied] = useState(false);
  const [privacyMode, setPrivacyMode] = useState(true);
  const { t, language } = useLanguage();
  const de = language === "de";

  const displayData = data && privacyMode ? sanitizeForExport(data) : data;

  const handleCopy = async () => {
    if (displayData) {
      await navigator.clipboard.writeText(JSON.stringify(displayData, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleDownload = () => {
    if (displayData) {
      const blob = new Blob([JSON.stringify(displayData, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "kyc-extracted-data.json";
      a.click();
      URL.revokeObjectURL(url);
    }
  };

  if (!data && !isProcessing) {
    return (
      <div className="rounded-xl border border-border bg-card p-8 text-center">
        <div className="flex flex-col items-center gap-3 text-muted-foreground">
          <div className="w-12 h-12 rounded-xl bg-muted flex items-center justify-center">
            <span className="text-2xl font-mono">{"{}"}</span>
          </div>
          <p className="text-sm">{t.output.placeholder}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-border bg-card overflow-hidden animate-fade-in">
      <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-muted/50">
        <div className="flex items-center gap-2">
          <div className="flex gap-1.5">
            <div className="w-3 h-3 rounded-full bg-destructive/60" />
            <div className="w-3 h-3 rounded-full bg-yellow-500/60" />
            <div className="w-3 h-3 rounded-full bg-emerald-500/60" />
          </div>
          <span className="text-sm font-medium text-muted-foreground ml-2">
            {isProcessing ? t.output.processing : t.output.extracted}
          </span>
        </div>
        
        {data && !isProcessing && (
          <div className="flex items-center gap-2">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant={privacyMode ? "default" : "outline"}
                  size="sm"
                  onClick={() => setPrivacyMode(!privacyMode)}
                  className="h-8 px-3 gap-1.5"
                >
                  {privacyMode ? (
                    <Shield className="w-4 h-4" />
                  ) : (
                    <ShieldOff className="w-4 h-4" />
                  )}
                  <span className="text-xs">
                    {de ? "DSGVO" : "GDPR"}
                  </span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                <p className="max-w-[220px] text-xs">
                  {privacyMode
                    ? (de
                        ? "DSGVO-Modus aktiv: Personenbezogene Daten (Adressen, Evidenztexte, Quelldateien) werden ausgeblendet."
                        : "GDPR mode active: Personal data (addresses, evidence texts, source files) are hidden.")
                    : (de
                        ? "DSGVO-Modus deaktiviert: Alle Felder werden angezeigt. Achtung bei Weitergabe!"
                        : "GDPR mode off: All fields are shown. Be careful when sharing!")}
                </p>
              </TooltipContent>
            </Tooltip>

            <Button
              variant="ghost"
              size="sm"
              onClick={handleCopy}
              className="h-8 px-3"
            >
              {copied ? (
                <>
                  <Check className="w-4 h-4 text-emerald-500" />
                  <span className="text-emerald-500">{t.output.copied}</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4" />
                  <span>{t.output.copy}</span>
                </>
              )}
            </Button>
            <Button
              variant="default"
              size="sm"
              onClick={handleDownload}
              className="h-8 px-3"
            >
              <Download className="w-4 h-4" />
              <span>{t.output.download}</span>
            </Button>
          </div>
        )}
      </div>
      
      <div className={cn(
        "p-4 overflow-auto max-h-96",
        isProcessing && "animate-pulse-soft"
      )}>
        <pre className="text-sm font-mono text-foreground whitespace-pre-wrap">
          {isProcessing 
            ? t.output.analyzing
            : JSON.stringify(displayData, null, 2)
          }
        </pre>
      </div>

      {data && !isProcessing && privacyMode && (
        <div className="px-4 py-2 border-t border-border bg-primary/5 flex items-center gap-2">
          <Shield className="w-3.5 h-3.5 text-primary shrink-0" />
          <p className="text-xs text-muted-foreground">
            {de
              ? "Personenbezogene Felder (Adressen, Evidenztexte, Quelldateien) wurden gemäß DSGVO-Datenminimierung entfernt."
              : "Personal data fields (addresses, evidence texts, source files) removed per GDPR data minimization."}
          </p>
        </div>
      )}
    </div>
  );
};
