import { useState, useRef, useEffect, DragEvent, ChangeEvent } from "react";
import { Upload, FileCheck, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLanguage } from "@/contexts/LanguageContext";
import { ALLOWED_EXTENSIONS } from "@/lib/types";

interface DropZoneProps {
  onFilesSelected: (files: File[]) => void;
  isProcessing: boolean;
  disabled?: boolean;
  estimatedSeconds?: number;
}

export const DropZone = ({ onFilesSelected, isProcessing, disabled }: DropZoneProps) => {
  const [isDragOver, setIsDragOver] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { t } = useLanguage();

  const ESTIMATED_SECONDS = 45;

  useEffect(() => {
    if (!isProcessing) {
      setElapsedSeconds(0);
      return;
    }
    const interval = setInterval(() => {
      setElapsedSeconds((s) => s + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [isProcessing]);

  const remainingSeconds = Math.max(0, ESTIMATED_SECONDS - elapsedSeconds);

  const formatTime = (s: number) => {
    if (s <= 0) return t.dropzone.almostDone;
    if (s < 60) return `~${s}s`;
    return `~${Math.ceil(s / 60)} min`;
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!disabled) setIsDragOver(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    if (disabled) return;
    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) {
      onFilesSelected(files);
    }
  };

  const handleClick = () => {
    if (!disabled) fileInputRef.current?.click();
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length > 0) {
      onFilesSelected(files);
    }
    // Reset so same file can be re-selected
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const acceptStr = ALLOWED_EXTENSIONS.join(",");

  return (
    <div
      onClick={handleClick}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={cn(
        "relative group cursor-pointer rounded-xl border-2 border-dashed transition-all duration-300",
        "bg-card hover:bg-accent/50",
        "p-10 text-center",
        isDragOver && "dropzone-active border-primary",
        !isDragOver && "border-border hover:border-primary/50",
        (isProcessing || disabled) && "pointer-events-none opacity-70"
      )}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={handleFileChange}
        accept={acceptStr}
      />
      
      <div className="flex flex-col items-center gap-3">
        <div className={cn(
          "flex items-center justify-center w-14 h-14 rounded-2xl transition-all duration-300",
          "bg-primary/10 group-hover:bg-primary/20",
          isDragOver && "bg-primary/20 scale-110"
        )}>
          {isProcessing ? (
            <Loader2 className="w-7 h-7 text-primary animate-spin" />
          ) : isDragOver ? (
            <FileCheck className="w-7 h-7 text-primary" />
          ) : (
            <Upload className="w-7 h-7 text-primary" />
          )}
        </div>
        
        <div className="space-y-1">
          <p className="text-base font-medium text-foreground">
            {isProcessing ? t.dropzone.processing : t.dropzone.upload}
          </p>
          <p className="text-sm text-muted-foreground">
            {isProcessing ? t.dropzone.processingHint : t.dropzone.dragHint}
          </p>
        </div>

        {isProcessing && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="w-3 h-3 animate-spin" />
            <span>{t.status.analyzing}</span>
            <span>({formatTime(remainingSeconds)})</span>
          </div>
        )}
        
        {!isProcessing && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="px-2 py-1 rounded-md bg-muted">PDF</span>
            <span className="px-2 py-1 rounded-md bg-muted">JPG</span>
            <span className="px-2 py-1 rounded-md bg-muted">PNG</span>
            <span className="px-2 py-1 rounded-md bg-muted">DOC</span>
            <span className="px-2 py-1 rounded-md bg-muted">PPT</span>
          </div>
        )}
      </div>
    </div>
  );
};
