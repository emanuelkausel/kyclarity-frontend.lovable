import { useState, useRef } from "react";
import { Header } from "@/components/Header";
import { DropZone } from "@/components/DropZone";
import { FileList } from "@/components/FileList";
import { JsonOutput } from "@/components/JsonOutput";
import { OrgChart } from "@/components/OrgChart";
import { UboAnalysisPanel } from "@/components/UboAnalysisPanel";
import { ErrorDisplay } from "@/components/ErrorDisplay";
import { StatusBadge } from "@/components/StatusBadge";
import { FileText, Zap, Lock, FileJson, Play, RotateCcw } from "lucide-react";
import { useLanguage } from "@/contexts/LanguageContext";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { extractDocuments, isExtractError } from "@/lib/api";
import type { ExtractError, AnalysisPhase } from "@/lib/api";
import { validateKycData } from "@/lib/validation";
import type { ExtractResponse, ProcessingStatus } from "@/lib/types";
import { validateFile } from "@/lib/types";

/** Estimate processing time based on total file size: 30s base + 15s per MB, min 30s */
function getEstimatedSeconds(files: File[]): number {
  const totalMB = files.reduce((sum, f) => sum + f.size, 0) / (1024 * 1024);
  return Math.max(30, Math.round(30 + totalMB * 15));
}

const Index = () => {
  const [status, setStatus] = useState<ProcessingStatus>("idle");
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [extractedData, setExtractedData] = useState<ExtractResponse | null>(null);
  const [error, setError] = useState<ExtractError | null>(null);
  const [statusMessage, setStatusMessage] = useState("");
  const { t, language } = useLanguage();
  const jsonInputRef = useRef<HTMLInputElement>(null);

  const hasValidFiles = selectedFiles.length > 0 && selectedFiles.every((f) => validateFile(f) === null);

  const handleFilesSelected = (files: File[]) => {
    setSelectedFiles((prev) => [...prev, ...files]);
    setStatus("files_selected");
    setError(null);
  };

  const handleRemoveFile = (index: number) => {
    setSelectedFiles((prev) => {
      const next = prev.filter((_, i) => i !== index);
      if (next.length === 0) setStatus("idle");
      return next;
    });
  };

  const handlePhaseChange = (phase: AnalysisPhase) => {
    switch (phase) {
      case "uploading":
        setStatusMessage(t.status.uploading);
        break;
      case "queued":
        setStatusMessage(t.status.queued);
        break;
      case "processing":
        setStatusMessage(t.status.extracting);
        break;
    }
  };

  const handleAnalyze = async () => {
    if (!hasValidFiles) return;

    setStatus("analyzing");
    setStatusMessage(t.status.uploading);
    setExtractedData(null);
    setError(null);

    try {
      const result = await extractDocuments(selectedFiles, handlePhaseChange);
      setExtractedData(result.data);
      setStatus("success");
      setStatusMessage(t.status.extractionSuccess);
    } catch (err) {
      setStatus("error");
      if (isExtractError(err)) {
        setError(err);
        setStatusMessage(err.message);
      } else {
        const message = err instanceof Error ? err.message : t.errors.processingError;
        setError({ code: "unknown", message, requestId: null });
        setStatusMessage(message);
      }
    }
  };

  const handleReset = () => {
    setStatus("idle");
    setSelectedFiles([]);
    setExtractedData(null);
    setError(null);
    setStatusMessage("");
  };

  const handleJsonImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const validated = validateKycData(parsed);

      setExtractedData(validated as ExtractResponse);
      setStatus("success");
      setStatusMessage(t.jsonImport.success);
      toast.success(t.jsonImport.successToast);
    } catch (err) {
      console.error("JSON import failed");
      const message = err instanceof Error ? err.message : t.jsonImport.error;
      toast.error(message);
    }

    if (jsonInputRef.current) jsonInputRef.current.value = "";
  };

  // Map internal status to StatusBadge status
  const badgeStatus = status === "files_selected" ? "idle" : status === "analyzing" ? "processing" : status;

  return (
    <div className="min-h-screen bg-background">
      <Header />
      
      <main className="container mx-auto px-6 py-12 max-w-4xl">
        {/* Hero Section */}
        <div className="text-center mb-12">
          <h2 className="text-3xl font-semibold text-foreground mb-3">
            {t.hero.title}
          </h2>
          <p className="text-muted-foreground text-lg max-w-2xl mx-auto">
            {t.hero.description}
          </p>
        </div>

        {/* Status */}
        <div className="flex justify-center mb-8">
          <StatusBadge status={badgeStatus} message={statusMessage || undefined} />
        </div>

        {/* Drop Zone */}
        <div className="mb-6">
          <DropZone 
            onFilesSelected={handleFilesSelected} 
            isProcessing={status === "analyzing"} 
            disabled={status === "analyzing"}
            estimatedSeconds={getEstimatedSeconds(selectedFiles)}
          />
        </div>

        {/* File List */}
        {selectedFiles.length > 0 && status !== "analyzing" && (
          <div className="mb-6">
            <FileList files={selectedFiles} onRemove={handleRemoveFile} />
          </div>
        )}

        {/* Action Buttons */}
        <div className="flex justify-center gap-3 mb-8">
          {(status === "files_selected" || (status === "error" && selectedFiles.length > 0)) && (
            <Button
              onClick={handleAnalyze}
              disabled={!hasValidFiles}
              size="lg"
              className="gap-2"
            >
              <Play className="w-4 h-4" />
              {t.actions.analyze}
            </Button>
          )}

          {(status === "success" || status === "error") && (
            <Button
              variant="outline"
              onClick={handleReset}
              size="lg"
              className="gap-2"
            >
              <RotateCcw className="w-4 h-4" />
              {t.actions.reset}
            </Button>
          )}

          {status !== "analyzing" && (
            <>
              <input
                ref={jsonInputRef}
                type="file"
                accept=".json"
                onChange={handleJsonImport}
                className="hidden"
              />
              <Button
                variant="outline"
                onClick={() => jsonInputRef.current?.click()}
                className="gap-2"
              >
                <FileJson className="w-4 h-4" />
                {t.jsonImport.button}
              </Button>
            </>
          )}
        </div>

        {/* Error Display */}
        {status === "error" && error && (
          <div className="mb-8">
            <ErrorDisplay error={error} />
          </div>
        )}

        {/* UBO Analysis */}
        {extractedData?.ubo_analysis && (
          <div className="mb-8">
            <UboAnalysisPanel analysis={extractedData.ubo_analysis} />
          </div>
        )}

        {/* Org Chart */}
        {extractedData && extractedData.entities.length > 0 && (
          <div className="mb-8">
            <OrgChart data={extractedData} />
          </div>
        )}

        {/* JSON Output */}
        <JsonOutput 
          data={extractedData} 
          isProcessing={status === "analyzing"} 
        />

        {/* Features */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mt-16">
          <FeatureCard 
            icon={Zap}
            title={t.features.fast.title}
            description={t.features.fast.description}
          />
          <FeatureCard 
            icon={FileText}
            title={t.features.formats.title}
            description={t.features.formats.description}
          />
          <FeatureCard 
            icon={Lock}
            title={t.features.gdpr.title}
            description={t.features.gdpr.description}
          />
        </div>
      </main>

      {/* Footer */}
      <footer className="border-t border-border mt-24 py-8">
        <div className="container mx-auto px-6 text-center space-y-2">
          <p className="text-sm text-muted-foreground">{t.footer}</p>
          <p className="text-xs text-muted-foreground/70">
            {language === "de"
              ? "Hochgeladene Dokumente werden ausschließlich zur Analyse verarbeitet und unmittelbar nach Abschluss gelöscht. Es erfolgt keine dauerhafte Speicherung personenbezogener Daten."
              : "Uploaded documents are processed solely for analysis and deleted immediately after completion. No personal data is stored permanently."}
          </p>
        </div>
      </footer>
    </div>
  );
};

interface FeatureCardProps {
  icon: React.ElementType;
  title: string;
  description: string;
}

const FeatureCard = ({ icon: Icon, title, description }: FeatureCardProps) => (
  <div className="p-6 rounded-xl border border-border bg-card hover:shadow-card transition-all duration-200">
    <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center mb-4">
      <Icon className="w-5 h-5 text-primary" />
    </div>
    <h3 className="font-medium text-foreground mb-2">{title}</h3>
    <p className="text-sm text-muted-foreground">{description}</p>
  </div>
);

export default Index;
