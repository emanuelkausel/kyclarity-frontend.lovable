import { X, FileText, FileImage, FileSpreadsheet, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatFileSize, validateFile, getFileExtension } from "@/lib/types";
import { useLanguage } from "@/contexts/LanguageContext";

interface FileListProps {
  files: File[];
  /** Omit for a read-only list (e.g. files of a finished analysis). */
  onRemove?: (index: number) => void;
}

const FILE_ICONS: Record<string, React.ElementType> = {
  ".pdf": FileText,
  ".jpg": FileImage,
  ".jpeg": FileImage,
  ".png": FileImage,
  ".tif": FileImage,
  ".tiff": FileImage,
  ".bmp": FileImage,
  ".csv": FileSpreadsheet,
};

export const FileList = ({ files, onRemove }: FileListProps) => {
  const { t } = useLanguage();

  if (files.length === 0) return null;

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium text-foreground">
        {files.length} {files.length === 1 ? t.fileList.file : t.fileList.files}
      </p>
      <div className="space-y-1.5">
        {files.map((file, index) => {
          const error = validateFile(file);
          const ext = getFileExtension(file.name);
          const Icon = FILE_ICONS[ext] || FileText;

          return (
            <div
              key={`${file.name}-${file.size}-${index}`}
              className={cn(
                "flex items-center gap-3 px-3 py-2 rounded-lg border text-sm",
                error
                  ? "border-destructive/50 bg-destructive/5"
                  : "border-border bg-muted/30"
              )}
            >
              <Icon className="w-4 h-4 shrink-0 text-muted-foreground" />
              <span className="flex-1 min-w-0 truncate text-foreground">
                {file.name}
              </span>
              <span className="text-xs text-muted-foreground shrink-0">
                {formatFileSize(file.size)}
              </span>
              {error && (
                <span className="flex items-center gap-1 text-xs text-destructive shrink-0">
                  <AlertCircle className="w-3 h-3" />
                  {error}
                </span>
              )}
              {onRemove && (<Button
                variant="ghost"
                size="icon"
                className="h-6 w-6 shrink-0"
                onClick={(e) => {
                  e.stopPropagation();
                  onRemove(index);
                }}
              >
                <X className="w-3.5 h-3.5" />
              </Button>)}
            </div>
          );
        })}
      </div>
    </div>
  );
};
