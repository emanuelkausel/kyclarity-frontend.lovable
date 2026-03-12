import { useState, useRef, useMemo } from "react";
import { Header } from "@/components/Header";
import { DropZone } from "@/components/DropZone";
import { JsonOutput } from "@/components/JsonOutput";
import { OrgChart } from "@/components/OrgChart";
import { StatusBadge } from "@/components/StatusBadge";
import { FileText, Zap, Lock, FileJson } from "lucide-react";
import { useLanguage } from "@/contexts/LanguageContext";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { parseAndValidateKycResponse, validateKycData, safeJsonParse, type KycData } from "@/lib/validation";
import { supabase } from "@/integrations/supabase/client";

type ProcessingStatus = "idle" | "processing" | "success" | "error";
type StatusMessageKey = "" | "processingFiles" | "extractionSuccess" | "jsonSuccess" | "error";

const Index = () => {
  const [status, setStatus] = useState<ProcessingStatus>("idle");
  const [extractedData, setExtractedData] = useState<KycData | null>(null);
  const [statusMessageKey, setStatusMessageKey] = useState<StatusMessageKey>("");
  const [statusExtra, setStatusExtra] = useState<string>("");
  const { t } = useLanguage();
  const jsonInputRef = useRef<HTMLInputElement>(null);

  // Compute status message reactively based on current language
  const statusMessage = useMemo(() => {
    switch (statusMessageKey) {
      case "processingFiles": return `${statusExtra} ${t.status.processingFiles}`;
      case "extractionSuccess": return t.status.extractionSuccess;
      case "jsonSuccess": return t.jsonImport.success;
      case "error": return statusExtra || t.errors.processingError;
      default: return "";
    }
  }, [statusMessageKey, statusExtra, t]);

  const handleFilesSelected = async (files: File[]) => {
    setStatus("processing");
    setStatusMessage(`${files.length} ${t.status.processingFiles}`);
    setExtractedData(null);

    const formData = new FormData();
    files.forEach((file) => formData.append("files", file));

    try {
      const { data, error } = await supabase.functions.invoke("extract", {
        body: formData,
      });

      if (error) {
        const errorBody = typeof error === 'object' && 'message' in error ? error.message : String(error);
        if (errorBody.includes("401") || errorBody.includes("API-Key")) {
          throw new Error(t.errors.serverError + " (API-Key)");
        }
        throw new Error(`${t.errors.serverError}`);
      }

      // Parse and validate the response with zod schema
      const validatedData = parseAndValidateKycResponse(data);
      
      setExtractedData(validatedData);
      setStatus("success");
      setStatusMessage(t.status.extractionSuccess);
    } catch (error) {
      // Log generic error without sensitive details
      console.error("Extraction failed");
      setStatus("error");
      const errorMessage = error instanceof Error ? error.message : t.errors.processingError;
      // Don't expose internal error details - use generic message for unexpected errors
      setStatusMessage(errorMessage.includes('Invalid') ? errorMessage : t.errors.processingError);
    }
  };

  const handleJsonImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      
      // Safe parse and validate with zod
      const parsed = safeJsonParse(text);
      const validatedData = validateKycData(parsed);
      
      setExtractedData(validatedData);
      setStatus("success");
      setStatusMessage(t.jsonImport.success);
      toast.success(t.jsonImport.successToast);
    } catch (error) {
      // Log generic error without exposing details
      console.error("JSON import failed");
      const errorMessage = error instanceof Error ? error.message : t.jsonImport.error;
      toast.error(errorMessage);
    }
    
    // Reset input
    if (jsonInputRef.current) {
      jsonInputRef.current.value = "";
    }
  };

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
          <StatusBadge status={status} message={statusMessage} />
        </div>

        {/* Drop Zone */}
        <div className="mb-8">
          <DropZone 
            onFilesSelected={handleFilesSelected} 
            isProcessing={status === "processing"} 
          />
          
          {/* JSON Import Button */}
          <div className="mt-4 text-center">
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
          </div>
        </div>

        {/* Org Chart */}
        {extractedData && (extractedData as any).entities && (
          <div className="mb-8">
            <OrgChart data={extractedData as any} />
          </div>
        )}

        {/* JSON Output */}
        <JsonOutput 
          data={extractedData} 
          isProcessing={status === "processing"} 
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
        <div className="container mx-auto px-6 text-center text-sm text-muted-foreground">
          {t.footer}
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
