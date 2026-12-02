import { useState } from "react";
import { CheckCircle2, ChevronDown, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useLanguage } from "@/contexts/LanguageContext";
import { FileList } from "./FileList";

/** Compact replacement for the uploader once an analysis or import is done. */
export function ProcessedSummary({
  files,
  documentCount,
  imported,
  onNewAnalysis,
}: {
  /** Uploads of this analysis; empty for JSON imports and resumed jobs. */
  files: File[];
  /** Documents in the result, used when the uploads are not known here. */
  documentCount: number;
  imported: boolean;
  onNewAnalysis: () => void;
}) {
  const de = useLanguage().language === "de";
  const [open, setOpen] = useState(false);
  const count = files.length > 0 ? files.length : documentCount;
  const label = imported
    ? de ? "JSON-Ergebnis importiert" : "JSON result imported"
    : de
      ? `${count} ${count === 1 ? "Dokument" : "Dokumente"} verarbeitet`
      : `${count} ${count === 1 ? "document" : "documents"} processed`;
  return (
    <section
      aria-label={de ? "Verarbeitete Dokumente" : "Processed documents"}
      className="rounded-lg border border-border bg-card"
      data-testid="processed-summary"
    >
      <div className="flex flex-wrap items-center gap-2 px-4 py-2">
        <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        <span className="flex-1 text-sm font-medium text-foreground">{label}</span>
        {files.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            className="min-h-10 gap-1"
            aria-expanded={open}
            aria-controls="processed-file-list"
            onClick={() => setOpen((v) => !v)}
          >
            {de ? "Dateien" : "Files"}
            <ChevronDown className={cn("h-4 w-4 transition-transform", open && "rotate-180")} />
          </Button>
        )}
        <Button variant="outline" size="sm" className="min-h-10 gap-1" onClick={onNewAnalysis}>
          <RotateCcw className="h-4 w-4" />
          {de ? "Neue Analyse" : "New analysis"}
        </Button>
      </div>
      {open && files.length > 0 && (
        <div id="processed-file-list" className="border-t border-border px-4 py-3">
          <FileList files={files} />
        </div>
      )}
    </section>
  );
}
