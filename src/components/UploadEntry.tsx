import { useEffect } from "react";
import { Link } from "react-router-dom";
import { Lock, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/contexts/LanguageContext";
import { DropZone } from "./DropZone";

export const UPLOAD_SIGN_IN_PATH = "/auth?redirect=%2F%23uploader";

interface UploadEntryProps {
  authenticated: boolean;
  loading: boolean;
  isProcessing: boolean;
  estimatedSeconds: number;
  onFilesSelected: (files: File[]) => void;
  compact?: boolean;
}

export function UploadEntry({ authenticated, loading, isProcessing, estimatedSeconds, onFilesSelected, compact = false }: UploadEntryProps) {
  const { language } = useLanguage();
  const de = language === "de";
  const locked = loading || !authenticated;

  useEffect(() => {
    if (!locked) return;
    // Capture document drops anywhere, including outside the uploader, before
    // the browser can navigate to a local file or another handler can accept it.
    const preventFileDrop = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "none";
    };
    window.addEventListener("dragover", preventFileDrop, true);
    window.addEventListener("drop", preventFileDrop, true);
    return () => {
      window.removeEventListener("dragover", preventFileDrop, true);
      window.removeEventListener("drop", preventFileDrop, true);
    };
  }, [locked]);

  return (
    <section id="uploader" aria-label={de ? "Dokumentupload" : "Document upload"} className="scroll-mt-24">
      {locked ? (
        <div className="border border-border rounded-lg bg-card px-6 py-10 flex justify-center">
          {loading ? (
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="w-4 h-4 animate-spin motion-reduce:animate-none" />
              {de ? "Anmeldung wird geprüft…" : "Checking sign-in…"}
            </p>
          ) : (
            <Button asChild size="lg" className="gap-2 whitespace-normal h-auto min-h-11 text-center">
              <Link to={UPLOAD_SIGN_IN_PATH}>
                <Lock className="w-4 h-4 shrink-0" />
                {de ? "Zum Hochladen anmelden" : "Sign in to upload"}
              </Link>
            </Button>
          )}
        </div>
      ) : (
        <DropZone
          onFilesSelected={(files) => { if (!locked && !isProcessing) onFilesSelected(files); }}
          isProcessing={isProcessing}
          disabled={isProcessing}
          estimatedSeconds={estimatedSeconds}
          compact={compact}
        />
      )}
    </section>
  );
}