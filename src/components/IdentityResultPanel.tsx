import { motion } from "framer-motion";
import { User, CreditCard, Calendar, Globe, Shield } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLanguage } from "@/contexts/LanguageContext";
import type { IdentityResult } from "@/lib/types";
import type { Severity } from "@/lib/quality";

interface IdentityResultPanelProps {
  result: IdentityResult;
  severity?: Severity;
}

export const IdentityResultPanel = ({ result, severity = "normal" }: IdentityResultPanelProps) => {
  const { language } = useLanguage();
  const de = language === "de";
  const holders = result.holders ?? [];
  const documents = result.documents ?? [];
  const subdued = severity === "danger";

  return (
    <div className={cn("space-y-4", subdued && "opacity-80")}>
      {/* Holders */}
      {holders.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold text-muted-foreground mb-3 flex items-center gap-2">
            <User className="w-4 h-4" />
            {de ? "Identifizierte Personen" : "Identified Holders"}
          </h3>
          <div className="grid gap-3">
            {holders.map((holder, i) => (
              <motion.div
                key={i}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.06 }}
                className={cn(
                  "rounded-xl border border-border bg-card p-4",
                  subdued && "border-dashed"
                )}
              >
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                    <User className="w-4 h-4 text-primary" />
                  </div>
                  <div className="space-y-1 min-w-0">
                    <p className="font-medium text-foreground">{holder.name || (de ? "Unbekannt" : "Unknown")}</p>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      {holder.date_of_birth && (
                        <span className="flex items-center gap-1">
                          <Calendar className="w-3 h-3" /> {holder.date_of_birth}
                        </span>
                      )}
                      {holder.nationality && (
                        <span className="flex items-center gap-1">
                          <Globe className="w-3 h-3" /> {holder.nationality}
                        </span>
                      )}
                      {holder.gender && <span>{holder.gender}</span>}
                    </div>
                  </div>
                </div>
              </motion.div>
            ))}
          </div>
        </div>
      )}

      {/* Documents */}
      {documents.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold text-muted-foreground mb-3 flex items-center gap-2">
            <CreditCard className="w-4 h-4" />
            {de ? "Erkannte Dokumente" : "Detected Documents"}
          </h3>
          <div className="grid gap-3">
            {documents.map((doc, i) => (
              <motion.div
                key={i}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.06 }}
                className={cn(
                  "rounded-xl border border-border bg-card p-4",
                  subdued && "border-dashed"
                )}
              >
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-emerald-500/10 flex items-center justify-center shrink-0">
                    <Shield className="w-4 h-4 text-emerald-600" />
                  </div>
                  <div className="space-y-1 min-w-0">
                    <p className="font-medium text-foreground">
                      {doc.document_type || (de ? "Dokument" : "Document")}
                    </p>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      {doc.document_number && <span>#{doc.document_number}</span>}
                      {doc.issuing_country && (
                        <span className="flex items-center gap-1">
                          <Globe className="w-3 h-3" /> {doc.issuing_country}
                        </span>
                      )}
                      {doc.issue_date && <span>{de ? "Ausgestellt" : "Issued"}: {doc.issue_date}</span>}
                      {doc.expiry_date && <span>{de ? "Gültig bis" : "Expires"}: {doc.expiry_date}</span>}
                    </div>
                  </div>
                </div>
              </motion.div>
            ))}
          </div>
        </div>
      )}

      {holders.length === 0 && documents.length === 0 && (
        <div className="text-center py-8 text-muted-foreground text-sm">
          {de
            ? "Identitätsdaten wurden erkannt, aber keine strukturierten Details extrahiert."
            : "Identity data was recognized, but no structured details were extracted."}
        </div>
      )}
    </div>
  );
};
