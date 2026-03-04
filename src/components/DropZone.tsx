import { useState, useRef, useEffect, DragEvent, ChangeEvent } from "react";
import { Upload, FileCheck, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLanguage } from "@/contexts/LanguageContext";
import { Progress } from "@/components/ui/progress";

interface DropZoneProps {
  onFilesSelected: (files: File[]) => void;
  isProcessing: boolean;
}

export const DropZone = ({ onFilesSelected, isProcessing }: DropZoneProps) => {
  const [isDragOver, setIsDragOver] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { t } = useLanguage();

  const ESTIMATED_SECONDS = 30;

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

  const progressPercent = isProcessing
    ? Math.min(95, (elapsedSeconds / ESTIMATED_SECONDS) * 100)
    : 0;

  const remainingSeconds = Math.max(0, ESTIMATED_SECONDS - elapsedSeconds);

  const formatTime = (s: number) => {
    if (s <= 0) return "fast fertig…";
    if (s < 60) return `~${s}s`;
    return `~${Math.ceil(s / 60)} min`;
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) {
      onFilesSelected(files);
    }
  };

  const handleClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length > 0) {
      onFilesSelected(files);
    }
  };

  return (
    <div
      onClick={handleClick}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={cn(
        "relative group cursor-pointer rounded-xl border-2 border-dashed transition-all duration-300",
        "bg-card hover:bg-accent/50",
        "p-12 text-center",
        isDragOver && "dropzone-active border-primary",
        !isDragOver && "border-border hover:border-primary/50",
        isProcessing && "pointer-events-none opacity-70"
      )}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={handleFileChange}
        accept=".pdf,.jpg,.jpeg,.png,.doc,.docx"
      />
      
      <div className="flex flex-col items-center gap-4">
        <div className={cn(
          "flex items-center justify-center w-16 h-16 rounded-2xl transition-all duration-300",
          "bg-primary/10 group-hover:bg-primary/20",
          isDragOver && "bg-primary/20 scale-110"
        )}>
          {isProcessing ? (
            <Loader2 className="w-8 h-8 text-primary animate-spin" />
          ) : isDragOver ? (
            <FileCheck className="w-8 h-8 text-primary" />
          ) : (
            <Upload className="w-8 h-8 text-primary" />
          )}
        </div>
        
        <div className="space-y-2">
          <p className="text-lg font-medium text-foreground">
            {isProcessing ? t.dropzone.processing : t.dropzone.upload}
          </p>
          <p className="text-sm text-muted-foreground">
            {isProcessing ? t.dropzone.processingHint : t.dropzone.dragHint}
          </p>
        </div>

        {isProcessing && (
          <div className="w-full max-w-xs space-y-2">
            <Progress value={progressPercent} className="h-2" />
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>{Math.round(progressPercent)}%</span>
              <span>{formatTime(remainingSeconds)}</span>
            </div>
          </div>
        )}
        
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="px-2 py-1 rounded-md bg-muted">PDF</span>
          <span className="px-2 py-1 rounded-md bg-muted">JPG</span>
          <span className="px-2 py-1 rounded-md bg-muted">PNG</span>
          <span className="px-2 py-1 rounded-md bg-muted">DOC</span>
        </div>
      </div>
    </div>
  );
};
