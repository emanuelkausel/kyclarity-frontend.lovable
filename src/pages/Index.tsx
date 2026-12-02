import { shouldResetForAccountChange } from "@/lib/accountReset";
import { useCallback, useEffect, useState, useRef, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Header } from "@/components/Header";
import { UploadEntry } from "@/components/UploadEntry";
import { FileList } from "@/components/FileList";
import { ProcessedSummary } from "@/components/ProcessedSummary";
import { JsonOutput } from "@/components/JsonOutput";
import { OrgChart } from "@/components/OrgChart";
import { UboAnalysisPanel, hasUboAnalysisContent } from "@/components/UboAnalysisPanel";
import { IdentityResultPanel } from "@/components/IdentityResultPanel";
import { OtherResultPanel } from "@/components/OtherResultPanel";
import {
  CorporateResultPresence,
  shouldShowCorporateResultPresence,
} from "@/components/CorporateResultPresence";
import { CorporateScopePanel } from "@/components/CorporateScopePanel";
import { ErrorDisplay } from "@/components/ErrorDisplay";
import { ProgressStepper } from "@/components/ProgressStepper";
import { ResultDashboard } from "@/components/ResultDashboard";
import { ResultMetaSignals } from "@/components/ResultMetaSignals";
import { FirmenakteCrossCheckCard } from "@/components/FirmenakteCrossCheckCard";
import { AutomaticFirmenakteCard } from "@/components/AutomaticFirmenakteCard";
import { AIDocumentReviewCard } from "@/components/AIDocumentReviewCard";

import { ResultQualityBanner } from "@/components/ResultQualityBanner";
import { UploadConsent } from "@/components/UploadConsent";
import { FileText, Zap, Lock, FileJson, Play, RotateCcw } from "lucide-react";
import { Link } from "react-router-dom";
import { useLanguage } from "@/contexts/LanguageContext";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { extractDocuments, isExtractError, resumeExtractDocuments } from "@/lib/api";
import type { ExtractError, AnalysisPhase } from "@/lib/api";
import { validateExtraction } from "@/lib/validation";
import {
  validatedExtractionExport,
  type CanonicalExtraction,
  type RawExtraction,
} from "@/lib/extractionAdapter";
import {
  getActiveCorporateView,
  getActiveRegistryCheck,
  getActiveTarget,
  getActiveTargetDocuments,
  getDashboardMetrics,
  getFirmenakteSubject,
  getVisibleResultComponents,
  hasMultipleTargets,
  selectTarget,
  clearTargetSelection,
} from "@/lib/extractionSelectors";
import { TargetOverview, BackToOverview, NextStepsCard, ParticipationList } from "@/components/ResultOverview";
import { targetName } from "@/lib/resultSummary";
import { ChevronDown } from "lucide-react";
import type { ProcessingStatus } from "@/lib/types";
import { extractEmbeddedRegistryCheck } from "@/lib/firmenakte";

import { validateFile } from "@/lib/types";
import { extractQuality, deriveSeverity } from "@/lib/quality";
import type { QualityInfo, Severity } from "@/lib/quality";
import { logConsent } from "@/lib/consent";
import {
  readExtractJobResumeReference,
} from "@/lib/extractJobResume";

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
  const selectedFilesRef = useRef<File[]>([]);
  selectedFilesRef.current = selectedFiles;
  // Original uploads of THIS analysis only; empty for JSON imports and resumes.
  const [resultFiles, setResultFiles] = useState<File[]>([]);
  const [resultImported, setResultImported] = useState(false);
  const [model, setModel] = useState<CanonicalExtraction | null>(null);
  const [error, setError] = useState<ExtractError | null>(null);
  const [statusMessage, setStatusMessage] = useState("");
  const [currentPhase, setCurrentPhase] = useState<AnalysisPhase | undefined>();
  const { t, language } = useLanguage();
  const {
    user,
    session,
    loading: authLoading,
    authReady,
    sessionVerified,
  } = useAuth();
  const authenticatedUserId = user?.id ?? null;
  const hasAuthenticatedSession = Boolean(
    authReady &&
    sessionVerified &&
    authenticatedUserId &&
    session?.access_token &&
    session.user.id === authenticatedUserId,
  );
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const userIdRef = useRef<string | null>(user?.id ?? null);
  userIdRef.current = user?.id ?? null;
  const sessionVerifiedRef = useRef(sessionVerified);
  sessionVerifiedRef.current = sessionVerified;
  // undefined = account not yet resolved; see shouldResetForAccountChange.
  const activeAccountRef = useRef<string | null | undefined>(undefined);
  const observationControllerRef = useRef<AbortController | null>(null);
  const jsonInputRef = useRef<HTMLInputElement>(null);
  const [uploadConsent, setUploadConsent] = useState({
    dataResponsibility: false,
    aiAcknowledgement: false,
  });

  const accessTokenForUser = useCallback((expectedUserId: string) => {
    const currentSession = sessionRef.current;
    if (
      !sessionVerifiedRef.current ||
      userIdRef.current !== expectedUserId ||
      currentSession?.user?.id !== expectedUserId
    ) return null;
    return currentSession.access_token;
  }, []);

  const activeTarget = useMemo(() => getActiveTarget(model), [model]);
  const activeTargetDocuments = useMemo(() => getActiveTargetDocuments(model), [model]);
  const corporateView = useMemo(() => getActiveCorporateView(model), [model]);

  const showTargetSelector = hasMultipleTargets(model);
  const dashboardMetrics = useMemo(() => getDashboardMetrics(model), [model]);
  const validatedRaw: RawExtraction | null = useMemo(() => {
    if (!model) return null;
    try {
      return validatedExtractionExport(model);
    } catch {
      return null;
    }
  }, [model]);

  // The selector exposes the adapter's one backend-equivalent Current
  // substance decision. Object presence alone must never create a panel.
  const visibleComponents = getVisibleResultComponents(model);
  const showCorporate = visibleComponents.corporate;
  const showIdentity = visibleComponents.identity;
  const showOther = visibleComponents.other;
  const showCorporatePresence = shouldShowCorporateResultPresence(model);

  // Corporate quality is target-local. The dossier/root rating is never used
  // as a substitute while a target selection is pending.
  const quality: QualityInfo | null = useMemo(() => {
    if (!model) return null;
    const source = model.components.corporate && model.targets.length > 0
      ? activeTarget?.quality ?? (activeTarget?.contract === "legacy" ? model.rootQuality : null)
      : model.rootQuality;
    return extractQuality(source as Record<string, unknown> | null);
  }, [model, activeTarget]);

  const resultMetaSignals = useMemo(() => {
    if (!model) return null;
    if (model.components.corporate && model.targets.length > 0) {
      if (!activeTarget || !corporateView) return null;
      return {
        partial: activeTarget.resultStatus === "partial",
        processing_errors: corporateView.processing_errors,
        evidence_strength: activeTarget.quality?.evidence_strength ?? null,
        degraded_mode: activeTarget.quality?.degraded_mode === true,
      };
    }
    return {
      partial: model.partial,
      processing_errors: model.processingErrors,
      evidence_strength: model.evidenceStrength,
      degraded_mode: model.degradedState,
    };
  }, [activeTarget, corporateView, model]);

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
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const handleBackToOverview = () => {
    setModel((prev) => (prev ? clearTargetSelection(prev) : prev));
  };

  const hasValidFiles = selectedFiles.length > 0 && selectedFiles.every((f) => validateFile(f) === null);


  const handleFilesSelected = (files: File[]) => {
    if (authLoading || !hasAuthenticatedSession || status === "analyzing") return;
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

  // Phase hints are derived in ProgressStepper from the current language, so
  // this callback only tracks the phase itself and never stores text.
  const handlePhaseChange = useCallback((phase: AnalysisPhase) => {
    setCurrentPhase(phase);
  }, []);

  const acceptExtractionResult = useCallback((result: Awaited<ReturnType<typeof extractDocuments>>) => {
    // Several targets: always start at the compact overview.
    setModel(hasMultipleTargets(result.model) ? clearTargetSelection(result.model) : result.model);
    setResultFiles(selectedFilesRef.current);
    setResultImported(false);
    setStatus("success");
    setCurrentPhase("completed");
    setStatusMessage(t.status.extractionSuccess);
    setError(null);
    setUploadConsent({ dataResponsibility: false, aiAcknowledgement: false });
  }, [t.status.extractionSuccess]);

  const acceptExtractionError = useCallback((err: unknown) => {
    if (isExtractError(err) && err.code === "observation_paused") return;
    if (isExtractError(err)) {
      const observationCanResume = err.code === "status_unknown" ||
        (err.code === "unauthorized" && err.requestId !== null);
      if (!observationCanResume) {
        setUploadConsent({ dataResponsibility: false, aiAcknowledgement: false });
      }
      setStatus(observationCanResume ? "status_unknown" : "error");
      setError(err);
      setStatusMessage(err.message);
      return;
    }
    setUploadConsent({ dataResponsibility: false, aiAcknowledgement: false });
    const message = t.errors.processingError;
    setStatus("error");
    setError({ code: "unknown", message, requestId: null });
    setStatusMessage(message);
  }, [t.errors.processingError]);
  const handlePhaseChangeRef = useRef(handlePhaseChange);
  handlePhaseChangeRef.current = handlePhaseChange;
  const acceptExtractionResultRef = useRef(acceptExtractionResult);
  acceptExtractionResultRef.current = acceptExtractionResult;
  const acceptExtractionErrorRef = useRef(acceptExtractionError);
  acceptExtractionErrorRef.current = acceptExtractionError;

  // Auth is resolved before reading the account-bound reference. A reload or
  // a newly opened tab therefore resumes only the matching owner's job.
  useEffect(() => {
    observationControllerRef.current?.abort();
    observationControllerRef.current = null;
    if (authLoading || !authReady) return;
    const accountId = authenticatedUserId;
    const previousAccount = activeAccountRef.current;
    activeAccountRef.current = accountId;
    if (shouldResetForAccountChange(previousAccount, accountId)) {
      setStatus("idle");
      setSelectedFiles([]);
      setModel(null);
      setError(null);
      setStatusMessage("");
      setCurrentPhase(undefined);
      setUploadConsent({ dataResponsibility: false, aiAcknowledgement: false });
    }
    if (!authenticatedUserId || !hasAuthenticatedSession) return;
    const reference = readExtractJobResumeReference(authenticatedUserId);
    if (!reference) return;

    const controller = new AbortController();
    observationControllerRef.current = controller;
    setStatus("analyzing");
    setCurrentPhase(reference.jobId ? "queued" : "uploading");
    setError(null);
    void resumeExtractDocuments(
      (phase) => handlePhaseChangeRef.current(phase),
      () => accessTokenForUser(authenticatedUserId),
      { userId: authenticatedUserId, signal: controller.signal },
    ).then((result) => {
      if (controller.signal.aborted) return;
      if (result) {
        acceptExtractionResultRef.current(result);
      } else {
        setStatus("idle");
        setCurrentPhase(undefined);
        setStatusMessage("");
      }
    }).catch((err: unknown) => {
      if (!controller.signal.aborted) acceptExtractionErrorRef.current(err);
    }).finally(() => {
      if (observationControllerRef.current === controller) {
        observationControllerRef.current = null;
      }
    });
    return () => controller.abort();
  }, [
    accessTokenForUser,
    authenticatedUserId,
    authLoading,
    authReady,
    hasAuthenticatedSession,
  ]);

  const handleResume = useCallback(async (replayUpload = false) => {
    if (
      !authReady || !sessionVerified || !user ||
      !accessTokenForUser(user.id) || observationControllerRef.current
    ) return;
    const expectedUserId = user.id;
    const controller = new AbortController();
    observationControllerRef.current = controller;
    setStatus("analyzing");
    setError(null);
    try {
      const reference = readExtractJobResumeReference(user.id);
      const result = replayUpload && (reference?.state === "starting" ||
          reference?.state === "start_retry_required" ||
          reference?.state === "repost_authorized") && selectedFiles.length > 0
        ? await extractDocuments(
            selectedFiles,
            handlePhaseChange,
            () => accessTokenForUser(expectedUserId),
            { userId: expectedUserId, signal: controller.signal },
          )
        : await resumeExtractDocuments(
            handlePhaseChange,
            () => accessTokenForUser(expectedUserId),
            { userId: expectedUserId, signal: controller.signal },
          );
      if (result && !controller.signal.aborted) acceptExtractionResult(result);
      if (!result && !controller.signal.aborted) {
        setStatus(selectedFiles.length > 0 ? "files_selected" : "idle");
        setStatusMessage("");
      }
    } catch (err) {
      if (!controller.signal.aborted) acceptExtractionError(err);
    } finally {
      if (observationControllerRef.current === controller) {
        observationControllerRef.current = null;
      }
    }
  }, [
    acceptExtractionError,
    acceptExtractionResult,
    accessTokenForUser,
    handlePhaseChange,
    selectedFiles,
    authReady,
    sessionVerified,
    user,
  ]);

  // Once a bounded observation has yielded an explicitly non-terminal
  // unknown state, restored connectivity or a visible tab initiates one new
  // bounded observation. The button below is the equivalent manual trigger.
  useEffect(() => {
    if (status !== "status_unknown") return;
    const onOnline = () => void handleResume(false);
    const onVisible = () => {
      if (document.visibilityState === "visible") void handleResume(false);
    };
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [handleResume, status]);

  const handleAnalyze = async () => {
    if (!hasValidFiles) return;
    if (
      !authReady || !sessionVerified || !user ||
      !accessTokenForUser(user.id)
    ) {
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

    if (observationControllerRef.current) return;
    const expectedUserId = user.id;
    const filesForAttempt = [...selectedFiles];
    const controller = new AbortController();
    observationControllerRef.current = controller;

    setStatus("analyzing");
    setCurrentPhase("uploading");
    setStatusMessage(t.status.uploading);
    setModel(null);
    setError(null);

    // Log both consents BEFORE upload (immutable audit trail)
    const consentContext = {
      file_count: filesForAttempt.length,
      total_size_bytes: filesForAttempt.reduce((total, file) => total + file.size, 0),
    };
    try {
      const [okData, okAi] = await Promise.all([
        logConsent(expectedUserId, "upload_data_responsibility", consentContext),
        logConsent(expectedUserId, "upload_ai_acknowledgement", consentContext),
      ]);
      if (controller.signal.aborted || !accessTokenForUser(expectedUserId)) return;
      if (!okData || !okAi) {
        setStatus("files_selected");
        toast.error(
          language === "de"
            ? "Zustimmung konnte nicht gespeichert werden. Bitte erneut versuchen."
            : "Consent could not be saved. Please try again.",
        );
        return;
      }
      const result = await extractDocuments(
        filesForAttempt,
        handlePhaseChange,
        () => accessTokenForUser(expectedUserId),
        { userId: expectedUserId, signal: controller.signal },
      );
      if (!controller.signal.aborted) acceptExtractionResult(result);
    } catch (err) {
      if (!controller.signal.aborted) acceptExtractionError(err);
    } finally {
      if (observationControllerRef.current === controller) {
        observationControllerRef.current = null;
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

      setModel(hasMultipleTargets(canonical) ? clearTargetSelection(canonical) : canonical);
      setResultFiles([]);
      setResultImported(true);
      setStatus("success");
      setStatusMessage(t.jsonImport.success);
      toast.success(t.jsonImport.successToast);
    } catch (err) {
      console.error("JSON import rejected");
      const incompatible = err instanceof Error && err.name === "IncompatibleResultError";
      toast.error(
        incompatible
          ? language === "de"
            ? "Diese Datei ist nicht kompatibel. Bitte verarbeite die Originaldokumente erneut."
            : "This file is not compatible. Please process the original documents again."
          : t.jsonImport.error,
      );
    }

    if (jsonInputRef.current) jsonInputRef.current.value = "";
  };

  return (
    <div className="min-h-screen bg-background">
      <Header />

      <main className="container mx-auto px-6 py-12 max-w-4xl">
        {/* Hero Section — hidden once results are shown, so they come first. */}
        {status !== "success" && <div className="relative mb-12">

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
        </div>}

        {/* Progress Stepper (replaces StatusBadge) */}
        {status !== "success" && (
          <div className="mb-8">
            <ProgressStepper status={status} phase={currentPhase} message={statusMessage || undefined} />
          </div>
        )}

        {status === "success" && model && (
          <div className="mb-6">
            <ProcessedSummary
              files={resultFiles}
              documentCount={model.documents.length}
              imported={resultImported}
              onNewAnalysis={handleReset}
            />
          </div>
        )}

        {/* Drop Zone */}
        {status !== "success" && <motion.div {...fadeUp} className="mb-6">
          <UploadEntry
            compact={selectedFiles.length > 0}
            authenticated={hasAuthenticatedSession}
            loading={authLoading || !authReady}
            onFilesSelected={handleFilesSelected}
            isProcessing={status === "analyzing"}
            estimatedSeconds={getEstimatedSeconds(selectedFiles)}
          />
        </motion.div>}

        {/* File List */}
        <AnimatePresence>
          {selectedFiles.length > 0 && status !== "analyzing" && status !== "success" && (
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
        {status !== "success" && <motion.div {...fadeUp} className="flex justify-center gap-3 mb-8">
          {(status === "files_selected" || (status === "error" && selectedFiles.length > 0)) && (
            <Button
              onClick={handleAnalyze}
              disabled={
                authLoading || !hasAuthenticatedSession || !hasValidFiles ||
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

          {status === "error" && (
            <Button variant="outline" onClick={handleReset} size="lg" className="gap-2">
              <RotateCcw className="w-4 h-4" />
              {t.actions.reset}
            </Button>
          )}

          {status === "status_unknown" && (
            <Button
              variant="outline"
              onClick={() => void handleResume(true)}
              size="lg"
              className="gap-2"
            >
              <RotateCcw className="w-4 h-4" />
              {selectedFiles.length > 0
                ? language === "de" ? "Upload erneut versuchen" : "Retry upload"
                : language === "de" ? "Status erneut prüfen" : "Check status again"}
            </Button>
          )}

          {status !== "analyzing" && status !== "status_unknown" && status !== "success" && (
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
        </motion.div>}

        {/* Error Display */}
        <AnimatePresence>
          {status === "error" && error && (
            <motion.div {...fadeUp} className="mb-8">
              <ErrorDisplay error={error} />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Step 1 (several targets): compact overview, nothing else. */}
        {model && status === "success" && showCorporate && showTargetSelector && !activeTarget && (
          <motion.div {...fadeUp} className="mb-8">
            <TargetOverview targets={model.targets} onOpen={handleSelectTarget} />
          </motion.div>
        )}

        {model && status === "success" && showCorporate && showTargetSelector && activeTarget && (
          <div className="mb-6 space-y-3">
            <BackToOverview onBack={handleBackToOverview} name={targetName(activeTarget)} />
          </div>
        )}

        {/* Uncertainty guard stays visible above the chart. */}
        {model && status === "success" && quality && (!showTargetSelector || activeTarget || !showCorporate) && (
          <motion.div {...fadeUp} className="mb-6">
            <ResultQualityBanner quality={quality} />
          </motion.div>
        )}

        {/* Step 2: org chart first — active target only */}
        <AnimatePresence>
          {showCorporate && corporateView && corporateView.entities.length > 0 && (
            <motion.div {...fadeUp} className="mb-6">
              <OrgChart data={corporateView} severity={severity} />
            </motion.div>
          )}
        </AnimatePresence>

        {status === "success" && showCorporate && activeTarget && (
          <div className="mb-8 space-y-4">
            <NextStepsCard target={activeTarget} />
            <ParticipationList target={activeTarget} files={resultFiles} documents={activeTargetDocuments} dossierDocumentCount={model?.documents.length ?? 0} />
          </div>
        )}

        {/* Identity Result */}
        <AnimatePresence>
          {model && showIdentity && status === "success" && (
            <motion.div {...fadeUp} className="mb-8">
              <IdentityResultPanel identity={model.identity!} severity={severity} />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Other Result */}
        <AnimatePresence>
          {model && showOther && status === "success" && (
            <motion.div {...fadeUp} className="mb-8">
              <OtherResultPanel result={model.other!} severity={severity} />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Technical details — collapsed by default. */}
        {model && status === "success" && (!showCorporate || !showTargetSelector || activeTarget) && (
          <details className="group mb-8 rounded-xl border border-border bg-card" data-testid="technical-details">
            <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-medium text-foreground">
              {language === "de" ? "Details: UBO-Analyse, Prüfprotokolle, Registerabgleich und JSON" : "Details: UBO analysis, audit logs, registry check and JSON"}
              <ChevronDown className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180" />
            </summary>
            <div className="space-y-6 border-t border-border p-4">
              {resultMetaSignals && <ResultMetaSignals data={resultMetaSignals} />}
              {showCorporate && corporateView?.ubo_analysis &&
                hasUboAnalysisContent(corporateView.ubo_analysis, corporateView.contract) && (
                  <UboAnalysisPanel
                    analysis={corporateView.ubo_analysis}
                    contract={corporateView.contract}
                    severity={severity}
                  />
                )}
              {showCorporate && activeTarget && (
                <ResultDashboard metrics={dashboardMetrics} severity={severity} />
              )}
              {showCorporate && (model.dossier || activeTarget) && (
                <CorporateScopePanel
                  dossier={model.dossier}
                  target={activeTarget}
                  documents={activeTargetDocuments}
                />
              )}
              {showCorporatePresence && !model.dossier && (
                <CorporateResultPresence dossier={model.dossier} />
              )}
              {automaticRegistryCheck ? (
                <AutomaticFirmenakteCard
                  data={automaticRegistryCheck}
                  manualFallback={
                    firmenakteTarget ? (
                      <FirmenakteCrossCheckCard target={firmenakteTarget.input} resetKey={firmenakteTarget.key} />
                    ) : undefined
                  }
                />
              ) : (
                firmenakteTarget && (
                  <FirmenakteCrossCheckCard target={firmenakteTarget.input} resetKey={firmenakteTarget.key} />
                )
              )}
              {activeTarget?.aiDocumentReview && (
                <AIDocumentReviewCard review={activeTarget.aiDocumentReview} />
              )}
              <JsonOutput data={validatedRaw} isProcessing={false} />
            </div>
          </details>
        )}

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
