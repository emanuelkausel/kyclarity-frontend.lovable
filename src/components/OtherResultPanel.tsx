import { motion } from "framer-motion";
import { FileQuestion, Tag } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLanguage } from "@/contexts/LanguageContext";
import type { CanonicalOther } from "@/lib/extractionAdapter";
import type { Severity } from "@/lib/quality";

interface OtherResultPanelProps {
  result: CanonicalOther;
  severity?: Severity;
}

/**
 * "other" documents are never interpreted as a corporate graph.
 * Only explicitly contracted, validated fields are rendered.
 */
export const OtherResultPanel = ({ result, severity = "normal" }: OtherResultPanelProps) => {
  const { language } = useLanguage();
  const de = language === "de";
  const subdued = severity === "danger";

  const hasContent =
    !!result.summary || !!result.documentKind || result.categories.length > 0 || result.notes.length > 0;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className={cn(
        "rounded-xl border border-border bg-card p-4 space-y-3",
        subdued && "border-dashed opacity-80",
      )}
    >
      <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
        <FileQuestion className="w-4 h-4 text-primary" />
        {de ? "Sonstiges Dokument" : "Other document"}
      </h3>

      {result.documentKind && (
        <p className="text-sm text-foreground">
          <span className="text-muted-foreground">{de ? "Dokumentart: " : "Document kind: "}</span>
          {result.documentKind}
        </p>
      )}

      {result.summary && <p className="text-sm text-muted-foreground">{result.summary}</p>}

      {result.categories.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {result.categories.map((category) => (
            <li
              key={category}
              className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground"
            >
              <Tag className="w-3 h-3" />
              {category}
            </li>
          ))}
        </ul>
      )}

      {result.notes.length > 0 && (
        <ul className="list-disc pl-5 space-y-1 text-xs text-muted-foreground">
          {result.notes.map((note, i) => (
            <li key={i}>{note}</li>
          ))}
        </ul>
      )}

      {!hasContent && (
        <p className="text-sm text-muted-foreground">
          {de
            ? "Das Dokument wurde als sonstiges Dokument eingestuft. Es liegen keine strukturierten Inhalte vor."
            : "The document was classified as an other document. No structured content was returned."}
        </p>
      )}
    </motion.div>
  );
};
