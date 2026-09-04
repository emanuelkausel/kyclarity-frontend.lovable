import { motion } from "framer-motion";
import { User, CreditCard, Calendar, Globe, Shield, Landmark } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLanguage } from "@/contexts/LanguageContext";
import type { CanonicalIdentity } from "@/lib/extractionAdapter";
import type { Severity } from "@/lib/quality";

interface IdentityResultPanelProps {
  /** Canonical identity component — legacy aliases are resolved in the adapter. */
  identity: CanonicalIdentity;
  severity?: Severity;
}

export const IdentityResultPanel = ({ identity, severity = "normal" }: IdentityResultPanelProps) => {
  const { language } = useLanguage();
  const de = language === "de";
  const holders = identity.holders;
  const documents = identity.documents;
  const subdued = severity === "danger";

  return (
    <div className={cn("space-y-4", subdued && "opacity-80")}>
      {identity.minimized && (
        <p className="text-xs text-muted-foreground">
          {de
            ? "Aus Datenschutzgründen wurden für dieses Ergebnis nur reduzierte Identitätsfelder übermittelt."
            : "For data protection reasons this result contains a reduced set of identity fields."}
        </p>
      )}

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
                      {holder.birthDate && (
                        <span className="flex items-center gap-1">
                          <Calendar className="w-3 h-3" /> {holder.birthDate}
                        </span>
                      )}
                      {holder.jurisdiction && (
                        <span className="flex items-center gap-1">
                          <Globe className="w-3 h-3" /> {holder.jurisdiction}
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
                      {doc.name || (de ? "Dokument" : "Document")}
                    </p>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      {doc.documentNumber && <span>#{doc.documentNumber}</span>}
                      {doc.jurisdiction && (
                        <span className="flex items-center gap-1">
                          <Globe className="w-3 h-3" /> {doc.jurisdiction}
                        </span>
                      )}
                      {doc.issuingAuthority && (
                        <span className="flex items-center gap-1">
                          <Landmark className="w-3 h-3" /> {doc.issuingAuthority}
                        </span>
                      )}
                      {doc.validFrom && <span>{de ? "Gültig ab" : "Valid from"}: {doc.validFrom}</span>}
                      {doc.validUntil && <span>{de ? "Gültig bis" : "Valid until"}: {doc.validUntil}</span>}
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
