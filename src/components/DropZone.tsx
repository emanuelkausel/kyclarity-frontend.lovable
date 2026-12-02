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
  /** Slim single-row variant once files are selected. */
  compact?: boolean;
}

export const DropZone = ({ onFilesSelected, isProcessing, disabled, estimatedSeconds = 45, compact = false }: DropZoneProps) => {
  const [isDragOver, setIsDragOver] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { t } = useLanguage();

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

  const remainingSeconds = Math.max(0, estimatedSeconds - elapsedSeconds);
  const progress = estimatedSeconds > 0 ? Math.min(100, (elapsedSeconds / estimatedSeconds) * 100) : 0;

  const formatTime = (s: number) => {
    if (s <= 0) return t.dropzone.almostDone;
    const mins = Math.floor(s / 60);
    const secs = s % 60;
    if (mins > 0) return `${mins}:${String(secs).padStart(2, "0")}`;
    return `0:${String(secs).padStart(2, "0")}`;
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
    if (!disabled && !isProcessing && files.length > 0) {
      onFilesSelected(files);
    }
    // Reset so same file can be re-selected
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const acceptStr = ALLOWED_EXTENSIONS.join(",");

  if (compact && !isProcessing) {
    return (
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        data-testid="dropzone-compact"
        onClick={handleClick}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); handleClick(); } }}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={cn(
          "flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border border-dashed px-4 py-2 text-sm transition-colors",
          "bg-card hover:bg-accent/50",
          isDragOver ? "border-primary" : "border-border hover:border-primary/50",
          disabled && "pointer-events-none opacity-70",
        )}
      >
        <input ref={fileInputRef} type="file" multiple disabled={disabled} className="hidden" onChange={handleFileChange} accept={acceptStr} />
        <Upload className="h-4 w-4 shrink-0 text-primary" />
        <span className="font-medium text-foreground">{t.dropzone.addMore}</span>
        <span className="hidden text-muted-foreground sm:inline">{t.dropzone.dragHint}</span>
      </div>
    );
  }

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
        disabled={disabled || isProcessing}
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
          {isProcessing ? (
            <div className="space-y-2 w-48">
              <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                <div
                  className="h-full rounded-full bg-primary transition-all duration-1000 ease-linear"
                  style={{ width: `${Math.min(progress, 95)}%` }}
                />
              </div>
              <p className="text-sm font-mono text-muted-foreground tabular-nums">
                {formatTime(remainingSeconds)}
              </p>
            </div>
          ) : (
            <p className="text-base font-medium text-foreground">
              {t.dropzone.upload}
            </p>
          )}
          {!isProcessing && (
            <p className="text-sm text-muted-foreground">
              {t.dropzone.dragHint}
            </p>
          )}
        </div>
        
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
