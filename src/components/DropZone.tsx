import { useState, useRef, useEffect, useMemo, DragEvent, ChangeEvent } from "react";
import { Upload, FileCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLanguage } from "@/contexts/LanguageContext";
import { ALLOWED_EXTENSIONS } from "@/lib/types";

interface DropZoneProps {
  onFilesSelected: (files: File[]) => void;
  isProcessing: boolean;
  disabled?: boolean;
  estimatedSeconds?: number;
}

/** Animated wave progress indicator */
const WaveTimer = ({ remaining, total, label }: { remaining: number; total: number; label: string }) => {
  const progress = Math.min(1, Math.max(0, 1 - remaining / total));
  const barCount = 5;

  return (
    <div className="flex flex-col items-center gap-3 w-full max-w-[240px]">
      {/* Wave bars */}
      <div className="flex items-end justify-center gap-[3px] h-8">
        {Array.from({ length: barCount }).map((_, i) => (
          <div
            key={i}
            className="w-[4px] rounded-full bg-primary"
            style={{
              animation: `dropzone-wave 1.2s ease-in-out ${i * 0.15}s infinite`,
            }}
          />
        ))}
      </div>
      {/* Progress bar */}
      <div className="w-full h-1 rounded-full bg-muted overflow-hidden">
        <div
          className="h-full rounded-full bg-primary transition-all duration-1000 ease-out"
          style={{ width: `${progress * 100}%` }}
        />
      </div>
      {/* Label */}
      <p className="text-sm font-medium text-muted-foreground">{label}</p>
    </div>
  );
};

export const DropZone = ({ onFilesSelected, isProcessing, disabled, estimatedSeconds = 45 }: DropZoneProps) => {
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

  const timerLabel = useMemo(() => {
    if (remainingSeconds <= 0) return t.dropzone.almostDone;
    if (remainingSeconds < 60) return `~${remainingSeconds}s`;
    return `~${Math.ceil(remainingSeconds / 60)} min`;
  }, [remainingSeconds, t]);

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
        {isProcessing ? (
          <WaveTimer remaining={remainingSeconds} total={estimatedSeconds} label={timerLabel} />
        ) : (
          <>
            <div className={cn(
              "flex items-center justify-center w-14 h-14 rounded-2xl transition-all duration-300",
              "bg-primary/10 group-hover:bg-primary/20",
              isDragOver && "bg-primary/20 scale-110"
            )}>
              {isDragOver ? (
                <FileCheck className="w-7 h-7 text-primary" />
              ) : (
                <Upload className="w-7 h-7 text-primary" />
              )}
            </div>

            <div className="space-y-1">
              <p className="text-base font-medium text-foreground">{t.dropzone.upload}</p>
              <p className="text-sm text-muted-foreground">{t.dropzone.dragHint}</p>
            </div>

            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <span className="px-2 py-1 rounded-md bg-muted">PDF</span>
              <span className="px-2 py-1 rounded-md bg-muted">JPG</span>
              <span className="px-2 py-1 rounded-md bg-muted">PNG</span>
              <span className="px-2 py-1 rounded-md bg-muted">DOC</span>
              <span className="px-2 py-1 rounded-md bg-muted">PPT</span>
            </div>
          </>
        )}
      </div>
    </div>
  );
};