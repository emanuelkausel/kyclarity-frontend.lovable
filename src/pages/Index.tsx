import { useState, useRef, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Header } from "@/components/Header";
import { DropZone } from "@/components/DropZone";
import { FileList } from "@/components/FileList";
import { JsonOutput } from "@/components/JsonOutput";
import { OrgChart } from "@/components/OrgChart";
import { UboAnalysisPanel } from "@/components/UboAnalysisPanel";
import { IdentityResultPanel } from "@/components/IdentityResultPanel";
import { OtherResultPanel } from "@/components/OtherResultPanel";
import { TargetSelector } from "@/components/TargetSelector";
import { ErrorDisplay } from "@/components/ErrorDisplay";
import { ProgressStepper } from "@/components/ProgressStepper";
import { ResultDashboard } from "@/components/ResultDashboard";
import { ResultMetaSignals } from "@/components/ResultMetaSignals";
import { FirmenakteCrossCheckCard } from "@/components/FirmenakteCrossCheckCard";
import { AutomaticFirmenakteCard } from "@/components/AutomaticFirmenakteCard";

import { ResultQualityBanner } from "@/components/ResultQualityBanner";
import { UploadConsent } from "@/components/UploadConsent";
import { FileText, Zap, Lock, FileJson, Play, RotateCcw } from "lucide-react";
import { Link } from "react-router-dom";
import { useLanguage } from "@/contexts/LanguageContext";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { extractDocuments, isExtractError } from "@/lib/api";
import type { ExtractError, AnalysisPhase } from "@/lib/api";
import { validateExtraction } from "@/lib/validation";
import type { CanonicalExtraction } from "@/lib/extractionAdapter";
import {
  getActiveCorporateView,
  getActiveRegistryCheck,
  getActiveTarget,
  getDashboardMetrics,
  getFirmenakteSubject,
  getTargetOptions,
  hasMultipleTargets,
  selectTarget,
} from "@/lib/extractionSelectors";
import type { ExtractResponse, ProcessingStatus } from "@/lib/types";
import { extractEmbeddedRegistryCheck } from "@/lib/firmenakte";

import { validateFile } from "@/lib/types";
import { extractQuality, deriveSeverity } from "@/lib/quality";
import type { QualityInfo, Severity } from "@/lib/quality";
import { logConsent } from "@/lib/consent";

/** Estimate processing time based on total file size */
function getEstimatedSeconds(files: File[]): number {
  const totalMB = files.reduce((sum, f) => sum + f.size, 0) / (1024 * 1024);
  const fileCount = files.length;
  // Base: 15s overhead + 8s per MB + 5s per additional file
  return Math.max(15, Math.round(15 + totalMB * 8 + Math.max(0, fileCount - 1) * 5));
}

const fadeUp = {
  initial: { opacity: 0, y: 16 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -8 },
  transition: { duration: 0.4, ease: [0.25, 0.46, 0.45, 0.94] },
};

const stagger = {
  animate: { transition: { staggerChildren: 0.1 } },
};

const Index = () => {
  const [status, setStatus] = useState<ProcessingStatus>("idle");
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [model, setModel] = useState<CanonicalExtraction | null>(null);
  const [error, setError] = useState<ExtractError | null>(null);
  const [statusMessage, setStatusMessage] = useState("");
  const [currentPhase, setCurrentPhase] = useState<AnalysisPhase | undefined>();
  const { t, language } = useLanguage();
  const { user } = useAuth();
  const jsonInputRef = useRef<HTMLInputElement>(null);
  const [uploadConsent, setUploadConsent] = useState({
    dataResponsibility: false,
    aiAcknowledgement: false,
  });

  const activeTarget = useMemo(() => getActiveTarget(model), [model]);
  const corporateView = useMemo(() => getActiveCorporateView(model), [model]);
  const targetOptions = useMemo(() => getTargetOptions(model), [model]);
  const showTargetSelector = hasMultipleTargets(model);
  const dashboardMetrics = useMemo(() => getDashboardMetrics(model), [model]);

  const showCorporate =
    !!model && (model.documentResultType === "corporate" || model.documentResultType === "mixed") &&
    model.components.corporate;
  const showIdentity = !!model?.identity;
  const showOther = !!model?.other;

  // Derive quality info from the active target (falls back to root quality)
  const quality: QualityInfo | null = useMemo(() => {
    if (!model) return null;
    const source = activeTarget?.quality ?? model.rootQuality;
    return extractQuality(source as Record<string, unknown> | null);
  }, [model, activeTarget]);

  const severity: Severity = useMemo(() => deriveSeverity(quality), [quality]);

  // Automatic Firmenakte verification embedded in the completed job result.
  // Read-only: no frontend or edge-function request is ever triggered for it.
  const automaticRegistryCheck = useMemo(() => {
    const embedded = getActiveRegistryCheck(model);
    return embedded ? extractEmbeddedRegistryCheck({ registry_check: embedded }) : null;
  }, [model]);

  // Firmenakte lookup subject of the ACTIVE target — never a name-based guess.
  const firmenakteTarget = useMemo(() => getFirmenakteSubject(model), [model]);

  const handleSelectTarget = (targetScopeId: string) => {
    setModel((prev) => (prev ? selectTarget(prev, targetScopeId) : prev));
  };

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
    setCurrentPhase(phase);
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
    if (!user) {
      toast.error(language === "de" ? "Bitte zuerst anmelden." : "Please sign in first.");
      return;
    }
    if (!uploadConsent.dataResponsibility || !uploadConsent.aiAcknowledgement) {
      toast.error(
        language === "de"
          ? "Bitte bestätigen Sie die erforderlichen Zustimmungen."
          : "Please confirm the required consents.",
      );
      return;
    }

    setStatus("analyzing");
    setCurrentPhase("uploading");
    setStatusMessage(t.status.uploading);
    setModel(null);
    setError(null);

    // Log both consents BEFORE upload (immutable audit trail)
    const fileMeta = selectedFiles.map((f) => ({ name: f.name, size: f.size }));
    const [okData, okAi] = await Promise.all([
      logConsent(user.id, "upload_data_responsibility", { files: fileMeta }),
      logConsent(user.id, "upload_ai_acknowledgement", { files: fileMeta }),
    ]);
    if (!okData || !okAi) {
      setStatus("files_selected");
      toast.error(
        language === "de"
          ? "Zustimmung konnte nicht gespeichert werden. Bitte erneut versuchen."
          : "Consent could not be saved. Please try again.",
      );
      return;
    }

    try {
      const result = await extractDocuments(selectedFiles, handlePhaseChange);
      setModel(result.model);
      setStatus("success");
      setCurrentPhase("completed");
      setStatusMessage(t.status.extractionSuccess);
      setUploadConsent({ dataResponsibility: false, aiAcknowledgement: false });
    } catch (err) {
      setStatus("error");
      setUploadConsent({ dataResponsibility: false, aiAcknowledgement: false });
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
    setModel(null);
    setError(null);
    setStatusMessage("");
    setCurrentPhase(undefined);
    setUploadConsent({ dataResponsibility: false, aiAcknowledgement: false });
  };

  const handleJsonImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      // JSON import uses the exact same adapter as the API path.
      const canonical = validateExtraction(parsed);

      setModel(canonical);
      setStatus("success");
      setStatusMessage(t.jsonImport.success);
      toast.success(t.jsonImport.successToast);
    } catch (err) {
      console.error("JSON import rejected");
      const incompatible = err instanceof Error && err.name === "IncompatibleResultError";
      toast.error(
        incompatible
          ? language === "de"
            ? "Diese Datei entspricht nicht dem unterstützten Backend-Vertrag."
            : "This file does not match the supported backend contract."
          : t.jsonImport.error,
      );
    }

    if (jsonInputRef.current) jsonInputRef.current.value = "";
  };

  return (
    <div className="min-h-screen bg-background">
      <Header />

      <main className="container mx-auto px-6 py-12 max-w-4xl">
        {/* Hero Section */}
        <div className="relative mb-12">

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, ease: [0.25, 0.46, 0.45, 0.94] }}
            className="relative text-center"
          >
            <h2 className="text-3xl md:text-4xl font-bold text-foreground mb-3 tracking-tight">
              {t.hero.title}
            </h2>
            <p className="text-muted-foreground text-lg max-w-2xl mx-auto leading-relaxed">
              {t.hero.description}
            </p>
          </motion.div>
        </div>

        {/* Progress Stepper (replaces StatusBadge) */}
        <div className="mb-8">
          <ProgressStepper status={status} phase={currentPhase} message={statusMessage || undefined} />
        </div>

        {/* Drop Zone */}
        <motion.div {...fadeUp} className="mb-6">
          <DropZone
            onFilesSelected={handleFilesSelected}
            isProcessing={status === "analyzing"}
            disabled={status === "analyzing"}
            estimatedSeconds={getEstimatedSeconds(selectedFiles)}
          />
        </motion.div>

        {/* File List */}
        <AnimatePresence>
          {selectedFiles.length > 0 && status !== "analyzing" && (
            <motion.div {...fadeUp} className="mb-6">
              <FileList files={selectedFiles} onRemove={handleRemoveFile} />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Upload Consent (mandatory before analyze, reset after each upload) */}
        <AnimatePresence>
          {(status === "files_selected" ||
            (status === "error" && selectedFiles.length > 0)) && (
            <motion.div {...fadeUp} className="mb-6">
              <UploadConsent
                dataResponsibility={uploadConsent.dataResponsibility}
                aiAcknowledgement={uploadConsent.aiAcknowledgement}
                onChange={setUploadConsent}
              />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Action Buttons */}
        <motion.div {...fadeUp} className="flex justify-center gap-3 mb-8">
          {(status === "files_selected" || (status === "error" && selectedFiles.length > 0)) && (
            <Button
              onClick={handleAnalyze}
              disabled={
                !hasValidFiles ||
                !uploadConsent.dataResponsibility ||
                !uploadConsent.aiAcknowledgement
              }
              size="lg"
              className="gap-2"
            >
              <Play className="w-4 h-4" />
              {t.actions.analyze}
            </Button>
          )}

          {(status === "success" || status === "error") && (
            <Button variant="outline" onClick={handleReset} size="lg" className="gap-2">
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
              <Button variant="outline" onClick={() => jsonInputRef.current?.click()} className="gap-2">
                <FileJson className="w-4 h-4" />
                {t.jsonImport.button}
              </Button>
            </>
          )}
        </motion.div>

        {/* Error Display */}
        <AnimatePresence>
          {status === "error" && error && (
            <motion.div {...fadeUp} className="mb-8">
              <ErrorDisplay error={error} />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Result Quality Banner */}
        <AnimatePresence>
          {model && status === "success" && quality && (
            <motion.div {...fadeUp} className="mb-6">
              <ResultQualityBanner quality={quality} />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Backend Meta Signals (partial, processing_errors, evidence_strength) */}
        <AnimatePresence>
          {model && status === "success" && (
            <motion.div {...fadeUp} className="mb-6">
              <ResultMetaSignals
                data={
                  {
                    partial: model.rootQuality?.partial,
                    processing_errors: model.processingErrors,
                    evidence_strength: model.rootQuality?.evidence_strength,
                    degraded_mode: model.degradedState || model.rootQuality?.degraded_mode,
                  } as ExtractResponse
                }
              />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Target selection — mandatory whenever the dossier has several targets */}
        <AnimatePresence>
          {model && status === "success" && showTargetSelector && (
            <motion.div {...fadeUp} className="mb-6">
              <TargetSelector
                options={targetOptions}
                activeTargetScopeId={model.activeTargetScopeId}
                onSelect={handleSelectTarget}
              />
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {model && status === "success" && showCorporate && activeTarget && (
            <motion.div {...fadeUp} className="mb-8">
              <ResultDashboard metrics={dashboardMetrics} severity={severity} />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Firmenakte verification — automatic result is the normal workflow;
            the manual cross-check is only an explicit fallback. */}
        <AnimatePresence>
          {status === "success" && (automaticRegistryCheck || firmenakteTarget) && (
            <motion.div {...fadeUp} className="mb-8">
              {automaticRegistryCheck ? (
                <AutomaticFirmenakteCard
                  data={automaticRegistryCheck}
                  manualFallback={
                    firmenakteTarget ? (
                      <FirmenakteCrossCheckCard
                        target={firmenakteTarget.input}
                        resetKey={firmenakteTarget.key}
                      />
                    ) : undefined
                  }
                />
              ) : (
                firmenakteTarget && (
                  <FirmenakteCrossCheckCard
                    target={firmenakteTarget.input}
                    resetKey={firmenakteTarget.key}
                  />
                )
              )}
            </motion.div>
          )}
        </AnimatePresence>


        {/* Identity Result */}
        <AnimatePresence>
          {model?.identity && showIdentity && status === "success" && (
            <motion.div {...fadeUp} className="mb-8">
              <IdentityResultPanel identity={model.identity} severity={severity} />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Other Result */}
        <AnimatePresence>
          {model?.other && showOther && status === "success" && (
            <motion.div {...fadeUp} className="mb-8">
              <OtherResultPanel result={model.other} severity={severity} />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Multiple targets without an explicit selection */}
        {model && status === "success" && showCorporate && !activeTarget && (
          <p className="mb-8 text-sm text-muted-foreground text-center">
            {language === "de"
              ? "Bitte oben ein Zielunternehmen auswählen, um Beteiligungen, UBOs und Organigramm anzuzeigen."
              : "Please select a target company above to display ownership, UBOs and the org chart."}
          </p>
        )}

        {/* UBO Analysis — active target only */}
        <AnimatePresence>
          {showCorporate && corporateView?.ubo_analysis &&
            (corporateView.ubo_analysis.ubo_list?.length > 0 ||
              corporateView.ubo_analysis.chains?.length > 0) && (
              <motion.div {...fadeUp} className="mb-8">
                <UboAnalysisPanel analysis={corporateView.ubo_analysis} severity={severity} />
              </motion.div>
            )}
        </AnimatePresence>

        {/* Org Chart — active target only */}
        <AnimatePresence>
          {showCorporate && corporateView && corporateView.entities.length > 0 && (
            <motion.div {...fadeUp} className="mb-8">
              <OrgChart data={corporateView} severity={severity} />
            </motion.div>
          )}
        </AnimatePresence>

        {/* JSON Output — validated raw contract only */}
        <motion.div {...fadeUp}>
          <JsonOutput
            data={(model?.raw ?? null) as ExtractResponse | null}
            isProcessing={status === "analyzing"}
          />
        </motion.div>


        {/* Features */}
        <motion.div
          variants={stagger}
          initial="initial"
          whileInView="animate"
          viewport={{ once: true, amount: 0.3 }}
          className="grid grid-cols-1 md:grid-cols-3 gap-6 mt-16"
        >
          <FeatureCard icon={Zap} title={t.features.fast.title} description={t.features.fast.description} delay={0} />
          <FeatureCard icon={FileText} title={t.features.formats.title} description={t.features.formats.description} delay={0.1} />
          <FeatureCard icon={Lock} title={t.features.gdpr.title} description={t.features.gdpr.description} delay={0.2} />
        </motion.div>
      </main>

      {/* Footer */}
      <footer className="border-t border-border mt-24 py-8">
        <div className="container mx-auto px-6 text-center space-y-3">
          <p className="text-sm text-muted-foreground">{t.footer}</p>
          <nav className="flex items-center justify-center gap-4 text-xs text-muted-foreground">
            <Link
              to={language === "de" ? "/impressum" : "/imprint"}
              className="hover:text-foreground transition-colors"
            >
              {language === "de" ? "Impressum" : "Imprint"}
            </Link>
            <span aria-hidden="true">·</span>
            <Link
              to={language === "de" ? "/datenschutz" : "/privacy"}
              className="hover:text-foreground transition-colors"
            >
              {language === "de" ? "Datenschutz" : "Privacy"}
            </Link>
            <span aria-hidden="true">·</span>
            <Link
              to={language === "de" ? "/agb" : "/terms"}
              className="hover:text-foreground transition-colors"
            >
              {language === "de" ? "Nutzungsbedingungen" : "Terms"}
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
};

interface FeatureCardProps {
  icon: React.ElementType;
  title: string;
  description: string;
  delay?: number;
}

const FeatureCard = ({ icon: Icon, title, description, delay = 0 }: FeatureCardProps) => (
  <motion.div
    initial={{ opacity: 0, y: 16 }}
    whileInView={{ opacity: 1, y: 0 }}
    viewport={{ once: true }}
    transition={{ duration: 0.4, delay, ease: [0.25, 0.46, 0.45, 0.94] }}
    whileHover={{ y: -4, transition: { duration: 0.2 } }}
    className="p-6 rounded-xl border border-border bg-card hover:shadow-card-hover transition-shadow duration-200"
  >
    <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center mb-4">
      <Icon className="w-5 h-5 text-primary" />
    </div>
    <h3 className="font-medium text-foreground mb-2">{title}</h3>
    <p className="text-sm text-muted-foreground">{description}</p>
  </motion.div>
);

export default Index;
