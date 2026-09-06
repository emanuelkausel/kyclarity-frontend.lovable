import { Copy, Check, Download, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { cn } from "@/lib/utils";
import { useLanguage } from "@/contexts/LanguageContext";
import { useAuth } from "@/contexts/AuthContext";
import { createDownloadGate } from "@/lib/downloadGate";
import type { RawExtraction } from "@/lib/extractionAdapter";

interface JsonOutputProps {
  /** Already validated by the Current/Legacy extraction contract boundary. */
  data: RawExtraction | null;
  isProcessing: boolean;
}

export const JsonOutput = ({ data, isProcessing }: JsonOutputProps) => {
  const [copied, setCopied] = useState(false);
  const { t, language } = useLanguage();
  const { user, isAdmin } = useAuth();
  const navigate = useNavigate();
  const gate = createDownloadGate({
    isAuthenticated: !!user,
    isAdmin,
    language,
    navigate,
  });

  const handleCopy = gate(async () => {
    if (data) {
      await navigator.clipboard.writeText(JSON.stringify(data, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  });

  const handleDownload = gate(() => {
    if (data) {
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "kyc-extracted-data.json";
      a.click();
      URL.revokeObjectURL(url);
    }
  });

  const locked = !user && !isAdmin;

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
              title={locked ? (language === "de" ? "Anmeldung erforderlich" : "Sign-in required") : undefined}
            >
              {locked ? <Lock className="w-4 h-4" /> : <Download className="w-4 h-4" />}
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
            : JSON.stringify(data, null, 2)
          }
        </pre>
      </div>
    </div>
  );
};
