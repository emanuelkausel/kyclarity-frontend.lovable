import { useState, useRef } from "react";
import { Header } from "@/components/Header";
import { DropZone } from "@/components/DropZone";
import { JsonOutput } from "@/components/JsonOutput";
import { OrgChart } from "@/components/OrgChart";
import { StatusBadge } from "@/components/StatusBadge";
import { FileText, Zap, Lock, FileJson } from "lucide-react";
import { useLanguage } from "@/contexts/LanguageContext";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";

type ProcessingStatus = "idle" | "processing" | "success" | "error";

const Index = () => {
  const [status, setStatus] = useState<ProcessingStatus>("idle");
  const [extractedData, setExtractedData] = useState<object | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>("");
  const { t } = useLanguage();
  const jsonInputRef = useRef<HTMLInputElement>(null);

  const handleFilesSelected = async (files: File[]) => {
    setStatus("processing");
    setStatusMessage(`${files.length} ${t.status.processingFiles}`);
    setExtractedData(null);

    const formData = new FormData();
    files.forEach((file) => formData.append("files", file));

    try {
      const response = await fetch("https://kyclarity-backend.onrender.com/extract", {
        method: "POST",
        body: formData,
      });

      if (!response.ok) {
        throw new Error(`${t.errors.serverError}: ${response.status}`);
      }

      const data = await response.json();
      
      // Unwrap if API returns { json: "<string>" } format
      const extractedResult = typeof data?.json === "string" 
        ? JSON.parse(data.json) 
        : data;
      
      setExtractedData(extractedResult);
      setStatus("success");
      setStatusMessage(t.status.extractionSuccess);
    } catch (error) {
      console.error("Extraction error:", error);
      setStatus("error");
      setStatusMessage(error instanceof Error ? error.message : t.errors.processingError);
    }
  };

  const handleJsonImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      const json = JSON.parse(text);
      
      if (!json.entities || !json.relationships) {
        throw new Error("JSON muss 'entities' und 'relationships' enthalten");
      }
      
      setExtractedData(json);
      setStatus("success");
      setStatusMessage("JSON erfolgreich geladen");
      toast.success("JSON-Datei erfolgreich importiert");
    } catch (error) {
      console.error("JSON import error:", error);
      toast.error(error instanceof Error ? error.message : "Fehler beim Laden der JSON-Datei");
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
              JSON importieren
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
