import { createContext, useContext, useState, ReactNode } from "react";

type Language = "en" | "de";

interface Translations {
  header: {
    title: string;
    subtitle: string;
    tagline: string;
  };
  hero: {
    title: string;
    description: string;
  };
  status: {
    idle: string;
    processing: string;
    success: string;
    error: string;
    processingFiles: string;
    extractionSuccess: string;
    uploading: string;
    queued: string;
    extracting: string;
    scannedHint: string;
    analyzing: string;
  };
  dropzone: {
    upload: string;
    processing: string;
    dragHint: string;
    processingHint: string;
    almostDone: string;
    addMore: string;
  };
  output: {
    placeholder: string;
    processing: string;
    extracted: string;
    analyzing: string;
    copy: string;
    copied: string;
    download: string;
  };
  features: {
    fast: { title: string; description: string };
    formats: { title: string; description: string };
    gdpr: { title: string; description: string };
  };
  footer: string;
  errors: {
    serverError: string;
    processingError: string;
  };
  orgChart: {
    title: string;
    placeholder: string;
    entities: string;
    connections: string;
    foundation: string;
    company: string;
    person: string;
    subsidiary: string;
    subsidiaries: string;
    uboTitle: string;
    download: string;
    downloadSuccess: string;
    downloadError: string;
    expandAll: string;
    collapseAll: string;
    noStructure: string;
    horizontal: string;
    vertical: string;
  };
  jsonImport: {
    success: string;
    successToast: string;
    error: string;
    button: string;
  };
  fileList: {
    file: string;
    files: string;
  };
  errorDisplay: {
    code: string;
  };
  actions: {
    analyze: string;
    reset: string;
  };
}

const translations: Record<Language, Translations> = {
  en: {
    header: {
      title: "KYClarity",
      subtitle: "Document Extractor",
      tagline: "Enterprise KYC Solution",
    },
    hero: {
      title: "KYC Document Extraction",
      description: "Upload your documents and extract structured data automatically with AI-powered analysis.",
    },
    status: {
      idle: "Ready",
      processing: "Processing",
      success: "Success",
      error: "Error",
      processingFiles: "file(s) being processed…",
      extractionSuccess: "Extraction completed successfully",
      uploading: "Uploading documents…",
      queued: "Analysis queued…",
      extracting: "Extracting data – scanned PDFs may take several minutes…",
      scannedHint: "Scanned PDFs may take several minutes.",
      analyzing: "Documents are being analyzed…",
    },
    dropzone: {
      upload: "Upload documents",
      processing: "Processing documents…",
      dragHint: "Drag files here or click to select",
      processingHint: "Please wait while the documents are being analyzed",
      almostDone: "almost done…",
      addMore: "Add more documents",
    },
    output: {
      placeholder: "Extracted data will appear here",
      processing: "Processing…",
      extracted: "Extracted Data",
      analyzing: "Analyzing documents…",
      copy: "Copy",
      copied: "Copied",
      download: "Download JSON",
    },
    features: {
      fast: {
        title: "Fast Processing",
        description: "Documents are analyzed in seconds and structured data is extracted.",
      },
      formats: {
        title: "Multiple Formats",
        description: "Supports PDF, images, and Office documents for maximum flexibility.",
      },
      gdpr: {
        title: "GDPR Compliant",
        description: "Your data is processed securely and not stored.",
      },
    },
    footer: "© 2026 KYClarity. Enterprise KYC Document Processing.",
    errors: {
      serverError: "Server error",
      processingError: "Error during processing",
    },
    orgChart: {
      title: "Corporate Structure",
      placeholder: "Organizational chart will appear here",
      entities: "Entities",
      connections: "Connections",
      foundation: "Foundation",
      company: "Company",
      person: "Person",
      subsidiary: "subsidiary",
      subsidiaries: "subsidiaries",
      uboTitle: "Ultimate Beneficial Owners (UBOs)",
      download: "Download PNG",
      downloadSuccess: "Download successful!",
      downloadError: "Error during download",
      expandAll: "Expand All",
      collapseAll: "Collapse All",
      noStructure: "No ownership structure found",
      horizontal: "Horizontal",
      vertical: "Vertical",
    },
    jsonImport: {
      success: "JSON loaded successfully",
      successToast: "JSON file imported successfully",
      error: "Error loading JSON file",
      button: "Import JSON",
    },
    fileList: {
      file: "file selected",
      files: "files selected",
    },
    errorDisplay: {
      code: "Error code",
    },
    actions: {
      analyze: "Analyze Documents",
      reset: "New Analysis",
    },
  },
  de: {
    header: {
      title: "KYClarity",
      subtitle: "Document Extractor",
      tagline: "Enterprise KYC Solution",
    },
    hero: {
      title: "KYC Dokument Extraktion",
      description: "Laden Sie Ihre Dokumente hoch und extrahieren Sie strukturierte Daten automatisch mit KI-gestützter Analyse.",
    },
    status: {
      idle: "Bereit",
      processing: "Verarbeitung",
      success: "Erfolgreich",
      error: "Fehler",
      processingFiles: "Datei(en) werden verarbeitet…",
      extractionSuccess: "Extraktion erfolgreich abgeschlossen",
      uploading: "Dokumente werden hochgeladen…",
      queued: "Analyse in Warteschlange…",
      extracting: "Daten werden extrahiert – bei gescannten PDFs kann das mehrere Minuten dauern…",
      scannedHint: "Bei gescannten PDFs kann die Analyse mehrere Minuten dauern.",
      analyzing: "Dokumente werden analysiert…",
    },
    dropzone: {
      upload: "Dokumente hochladen",
      processing: "Verarbeite Dokumente…",
      dragHint: "Dateien hierher ziehen oder klicken zum Auswählen",
      processingHint: "Bitte warten Sie, während die Dokumente analysiert werden",
      almostDone: "fast fertig…",
      addMore: "Weitere Dokumente hinzufügen",
    },
    output: {
      placeholder: "Extrahierte Daten erscheinen hier",
      processing: "Verarbeitung…",
      extracted: "Extrahierte Daten",
      analyzing: "Dokumente werden analysiert…",
      copy: "Kopieren",
      copied: "Kopiert",
      download: "Download JSON",
    },
    features: {
      fast: {
        title: "Schnelle Verarbeitung",
        description: "Dokumente werden in Sekunden analysiert und strukturierte Daten extrahiert.",
      },
      formats: {
        title: "Mehrere Formate",
        description: "Unterstützt PDF, Bilder und Office-Dokumente für maximale Flexibilität.",
      },
      gdpr: {
        title: "DSGVO-konform",
        description: "Ihre Daten werden sicher verarbeitet und nicht gespeichert.",
      },
    },
    footer: "© 2026 KYClarity. Enterprise KYC Document Processing.",
    errors: {
      serverError: "Server-Fehler",
      processingError: "Fehler bei der Verarbeitung",
    },
    orgChart: {
      title: "Gesellschaftsstruktur",
      placeholder: "Organigramm erscheint hier",
      entities: "Entitäten",
      connections: "Verbindungen",
      foundation: "Stiftung",
      company: "Gesellschaft",
      person: "Person",
      subsidiary: "Tochtergesellschaft",
      subsidiaries: "Tochtergesellschaften",
      uboTitle: "Wirtschaftlich Berechtigte (UBOs)",
      download: "Download PNG",
      downloadSuccess: "Download erfolgreich!",
      downloadError: "Fehler beim Download",
      expandAll: "Alle aufklappen",
      collapseAll: "Alle einklappen",
      noStructure: "Keine Eigentümerstruktur gefunden",
      horizontal: "Horizontal",
      vertical: "Vertikal",
    },
    jsonImport: {
      success: "JSON erfolgreich geladen",
      successToast: "JSON-Datei erfolgreich importiert",
      error: "Fehler beim Laden der JSON-Datei",
      button: "JSON importieren",
    },
    fileList: {
      file: "Datei ausgewählt",
      files: "Dateien ausgewählt",
    },
    errorDisplay: {
      code: "Fehlercode",
    },
    actions: {
      analyze: "Dokumente analysieren",
      reset: "Neue Analyse",
    },
  },
};

interface LanguageContextType {
  language: Language;
  setLanguage: (lang: Language) => void;
  t: Translations;
}

const LanguageContext = createContext<LanguageContextType | undefined>(undefined);

export const LanguageProvider = ({ children }: { children: ReactNode }) => {
  const [language, setLanguage] = useState<Language>("en");

  return (
    <LanguageContext.Provider value={{ language, setLanguage, t: translations[language] }}>
      {children}
    </LanguageContext.Provider>
  );
};

export const useLanguage = () => {
  const context = useContext(LanguageContext);
  if (!context) {
    throw new Error("useLanguage must be used within a LanguageProvider");
  }
  return context;
};
