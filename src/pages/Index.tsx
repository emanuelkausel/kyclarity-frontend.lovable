import { useState } from "react";
import { Header } from "@/components/Header";
import { DropZone } from "@/components/DropZone";
import { JsonOutput } from "@/components/JsonOutput";
import { StatusBadge } from "@/components/StatusBadge";
import { FileText, Zap, Lock } from "lucide-react";

type ProcessingStatus = "idle" | "processing" | "success" | "error";

const Index = () => {
  const [status, setStatus] = useState<ProcessingStatus>("idle");
  const [extractedData, setExtractedData] = useState<object | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>("");

  const handleFilesSelected = async (files: File[]) => {
    setStatus("processing");
    setStatusMessage(`${files.length} Datei(en) werden verarbeitet...`);
    setExtractedData(null);

    // Simulate API call - replace with actual backend integration
    const formData = new FormData();
    files.forEach((file) => formData.append("files", file));

    try {
      // Simulated response for demo
      await new Promise((resolve) => setTimeout(resolve, 2000));
      
      const mockData = {
        documentType: "Personalausweis",
        extractedFields: {
          vorname: "Max",
          nachname: "Mustermann",
          geburtsdatum: "1990-01-15",
          dokumentennummer: "L01X00T47",
          gueltigBis: "2030-01-14",
          staatsangehoerigkeit: "DEUTSCH",
        },
        confidence: 0.97,
        processedAt: new Date().toISOString(),
      };

      setExtractedData(mockData);
      setStatus("success");
      setStatusMessage("Extraktion erfolgreich abgeschlossen");
    } catch (error) {
      setStatus("error");
      setStatusMessage("Fehler bei der Verarbeitung");
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <Header />
      
      <main className="container mx-auto px-6 py-12 max-w-4xl">
        {/* Hero Section */}
        <div className="text-center mb-12">
          <h2 className="text-3xl font-semibold text-foreground mb-3">
            KYC Dokument Extraktion
          </h2>
          <p className="text-muted-foreground text-lg max-w-2xl mx-auto">
            Laden Sie Ihre Dokumente hoch und extrahieren Sie strukturierte Daten 
            automatisch mit KI-gestützter Analyse.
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
        </div>

        {/* Output */}
        <JsonOutput 
          data={extractedData} 
          isProcessing={status === "processing"} 
        />

        {/* Features */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mt-16">
          <FeatureCard 
            icon={Zap}
            title="Schnelle Verarbeitung"
            description="Dokumente werden in Sekunden analysiert und strukturierte Daten extrahiert."
          />
          <FeatureCard 
            icon={FileText}
            title="Mehrere Formate"
            description="Unterstützt PDF, Bilder und Office-Dokumente für maximale Flexibilität."
          />
          <FeatureCard 
            icon={Lock}
            title="DSGVO-konform"
            description="Ihre Daten werden sicher verarbeitet und nicht gespeichert."
          />
        </div>
      </main>

      {/* Footer */}
      <footer className="border-t border-border mt-24 py-8">
        <div className="container mx-auto px-6 text-center text-sm text-muted-foreground">
          © 2024 KYClarity. Enterprise KYC Document Processing.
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
