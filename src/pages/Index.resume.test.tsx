import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  attachJobToResumeReference,
  createExtractJobResumeReference,
  readExtractJobResumeReference,
  writeExtractJobResumeReference,
} from "@/lib/extractJobResume";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const CLIENT_REQUEST_ID = "22222222-2222-4222-8222-222222222222";
const JOB_ID = "33333333-3333-4333-8333-333333333333";

const harness = vi.hoisted(() => {
  const user = { id: "11111111-1111-4111-8111-111111111111" };
  const session = { access_token: "SYNTHETIC_ACCESS_TOKEN", user };
  return {
    user,
    session,
    auth: {
      user: user as { id: string } | null,
      session: session as { access_token: string; user: { id: string } } | null,
      loading: false,
      authReady: true,
      sessionVerified: true,
    },
    resume: vi.fn(),
    extract: vi.fn(),
    logConsent: vi.fn(async (
      _userId: string,
      _event: string,
      _context: Record<string, unknown>,
    ) => true),
  };
});

const translations = vi.hoisted(() => ({
  hero: { title: "Hero", description: "Description" },
  status: {
    uploading: "UploadingUploading",
    queued: "QueuedQueued",
    extracting: "ExtractingExtracting",
    extractionSuccess: "SuccessSuccess",
  },
  errors: { processingError: "ProcessingProcessing" },
  actions: { analyze: "Analyze", reset: "Reset" },
  jsonImport: {
    button: "Import",
    success: "Imported",
    successToast: "Imported toast",
    error: "Import error",
  },
  features: {
    fast: { title: "Fast", description: "Fast desc" },
    formats: { title: "Formats", description: "Formats desc" },
    gdpr: { title: "Privacy", description: "Privacy desc" },
  },
  footer: "Footer",
}));

vi.mock("framer-motion", () => ({
  motion: { div: "div" },
  AnimatePresence: "div",
}));
vi.mock("react-router-dom", () => ({
  Link: ({ children }: { children?: React.ReactNode }) => <span>{children}</span>,
}));
vi.mock("@/contexts/LanguageContext", () => ({
  useLanguage: () => ({ t: translations, language: "de" }),
}));
vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({
    ...harness.auth,
    isAdmin: false,
    signOut: vi.fn(),
  }),
}));
vi.mock("@/lib/api", () => ({
  extractDocuments: harness.extract,
  resumeExtractDocuments: harness.resume,
  isExtractError: (value: unknown) =>
    typeof value === "object" && value !== null && "code" in value &&
    "message" in value && "requestId" in value,
}));
vi.mock("@/lib/consent", () => ({ logConsent: harness.logConsent }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

vi.mock("@/components/Header", () => ({ Header: () => null }));
vi.mock("@/components/DropZone", () => ({
  DropZone: ({ onFilesSelected }: { onFilesSelected: (files: File[]) => void }) => (
    <button onClick={() => onFilesSelected([
      new File(["synthetic"], "synthetic.pdf", { type: "application/pdf" }),
    ])}>select synthetic file</button>
  ),
}));
vi.mock("@/components/FileList", () => ({ FileList: () => null }));
vi.mock("@/components/JsonOutput", () => ({ JsonOutput: () => null }));
vi.mock("@/components/OrgChart", () => ({ OrgChart: () => null }));
vi.mock("@/components/UboAnalysisPanel", () => ({
  UboAnalysisPanel: () => null,
  hasUboAnalysisContent: () => false,
}));
vi.mock("@/components/IdentityResultPanel", () => ({ IdentityResultPanel: () => null }));
vi.mock("@/components/OtherResultPanel", () => ({ OtherResultPanel: () => null }));
vi.mock("@/components/CorporateResultPresence", () => ({
  CorporateResultPresence: () => null,
  shouldShowCorporateResultPresence: () => false,
}));
vi.mock("@/components/TargetSelector", () => ({ TargetSelector: () => null }));
vi.mock("@/components/ErrorDisplay", () => ({ ErrorDisplay: () => null }));
vi.mock("@/components/ProgressStepper", () => ({
  ProgressStepper: ({ status, message }: { status: string; message?: string }) =>
    <div>{`${status}|${message ?? ""}`}</div>,
}));
vi.mock("@/components/ResultDashboard", () => ({ ResultDashboard: () => null }));
vi.mock("@/components/ResultMetaSignals", () => ({ ResultMetaSignals: () => null }));
vi.mock("@/components/FirmenakteCrossCheckCard", () => ({ FirmenakteCrossCheckCard: () => null }));
vi.mock("@/components/AutomaticFirmenakteCard", () => ({ AutomaticFirmenakteCard: () => null }));
vi.mock("@/components/ResultQualityBanner", () => ({ ResultQualityBanner: () => null }));
vi.mock("@/components/UploadConsent", () => ({
  UploadConsent: ({ onChange }: {
    onChange: (value: { dataResponsibility: boolean; aiAcknowledgement: boolean }) => void;
  }) => (
    <button onClick={() => onChange({
      dataResponsibility: true,
      aiAcknowledgement: true,
    })}>accept synthetic consent</button>
  ),
}));
vi.mock("@/components/ui/button", () => ({
  Button: ({ children, onClick }: {
    children?: React.ReactNode;
    onClick?: () => void | Promise<void>;
  }) => <button onClick={onClick}>{children}</button>,
}));

import Index from "./Index";

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>();
  readCount = 0;
  get length(): number {
    this.readCount += 1;
    return this.values.size;
  }
  clear(): void { this.values.clear(); }
  getItem(key: string): string | null {
    this.readCount += 1;
    return this.values.get(key) ?? null;
  }
  key(index: number): string | null {
    this.readCount += 1;
    return [...this.values.keys()][index] ?? null;
  }
  removeItem(key: string): void { this.values.delete(key); }
  setItem(key: string, value: string): void { this.values.set(key, value); }
  resetReads(): void { this.readCount = 0; }
}

class BrowserWindow extends EventTarget {
  constructor(readonly localStorage: Storage) { super(); }
}

class BrowserDocument extends EventTarget {
  visibilityState: "visible" | "hidden" = "visible";
}

function textOf(value: unknown): string {
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map(textOf).join(" ");
  if (value && typeof value === "object" && "children" in value) {
    return textOf((value as { children?: unknown }).children);
  }
  return "";
}

function seed(storage: Storage): void {
  const reference = attachJobToResumeReference(createExtractJobResumeReference({
    userId: USER_ID,
    clientRequestId: CLIENT_REQUEST_ID,
    jobId: JOB_ID,
    intentDigest: "ab".repeat(32),
  }), JOB_ID);
  expect(writeExtractJobResumeReference(reference, storage)).toBe(true);
}

beforeEach(() => {
  const storage = new MemoryStorage();
  vi.stubGlobal("window", new BrowserWindow(storage));
  vi.stubGlobal("document", new BrowserDocument());
  seed(storage);
  harness.resume.mockReset();
  harness.extract.mockReset();
  harness.logConsent.mockReset();
  harness.logConsent.mockResolvedValue(true);
  harness.auth.user = harness.user;
  harness.auth.session = harness.session;
  harness.auth.loading = false;
  harness.auth.authReady = true;
  harness.auth.sessionVerified = true;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Index resumable observation lifecycle", () => {
  it("does not inspect a duplicated-tab resume reference before server verification", async () => {
    harness.resume.mockResolvedValue(null);
    harness.auth.user = null;
    harness.auth.session = null;
    harness.auth.loading = true;
    harness.auth.authReady = false;
    harness.auth.sessionVerified = false;
    const storage = window.localStorage as MemoryStorage;
    storage.resetReads();
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<Index />);
      await Promise.resolve();
    });

    expect(harness.resume).not.toHaveBeenCalled();
    expect(storage.readCount).toBe(0);

    harness.auth.user = harness.user;
    harness.auth.session = harness.session;
    harness.auth.loading = false;
    harness.auth.authReady = true;
    harness.auth.sessionVerified = true;
    await act(async () => {
      renderer.update(<Index />);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(harness.resume).toHaveBeenCalledOnce();
    expect(storage.readCount).toBeGreaterThan(0);
    const call = harness.resume.mock.calls[0] as unknown as [
      unknown,
      unknown,
      { userId: string },
    ];
    expect(call[2].userId).toBe(USER_ID);
    await act(async () => renderer.unmount());
  });

  it("returns to idle when an authoritative expired lookup removes the reference", async () => {
    harness.resume.mockResolvedValue(null);
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<Index />);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(harness.resume).toHaveBeenCalledOnce();
    expect(textOf(renderer.toJSON())).toContain("idle|");
    await act(async () => renderer.unmount());
  });

  it("automatically resumes on reload and exposes a manual retry for unknown status", async () => {
    harness.resume
      .mockRejectedValueOnce({
        code: "status_unknown",
        message: "Status derzeit unbekannt. Bitte erneut prüfen.",
        requestId: JOB_ID,
      })
      .mockRejectedValueOnce({
        code: "timeout",
        message: "Die Analyse hat das Zeitlimit überschritten. Bitte erneut versuchen.",
        requestId: JOB_ID,
      });
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<Index />);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(harness.resume).toHaveBeenCalledOnce();
    expect(textOf(renderer.toJSON())).toContain(
      "status_unknown|Status derzeit unbekannt. Bitte erneut prüfen.",
    );
    const retry = renderer.root.findAllByType("button")
      .find((button) => textOf(button.props.children).includes("Status erneut prüfen"));
    expect(retry).toBeDefined();

    await act(async () => {
      await retry!.props.onClick();
    });
    expect(harness.resume).toHaveBeenCalledTimes(2);
    expect(textOf(renderer.toJSON())).toContain(
      "error|Die Analyse hat das Zeitlimit überschritten.",
    );
    await act(async () => renderer.unmount());
  });

  it("retries an unknown observation when the browser comes online", async () => {
    harness.resume
      .mockRejectedValueOnce({
        code: "status_unknown",
        message: "Status derzeit unbekannt. Bitte erneut prüfen.",
        requestId: JOB_ID,
      })
      .mockRejectedValueOnce({
        code: "status_unknown",
        message: "Status derzeit unbekannt. Bitte erneut prüfen.",
        requestId: JOB_ID,
      });
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<Index />);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(harness.resume).toHaveBeenCalledOnce();

    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(harness.resume).toHaveBeenCalledTimes(2);
    expect(readExtractJobResumeReference(USER_ID, window.localStorage)).not.toBeNull();
    await act(async () => renderer.unmount());
  });

  it("retries an unknown observation when a hidden tab becomes visible", async () => {
    harness.resume
      .mockRejectedValueOnce({
        code: "status_unknown",
        message: "Status derzeit unbekannt. Bitte erneut prüfen.",
        requestId: JOB_ID,
      })
      .mockRejectedValueOnce({
        code: "status_unknown",
        message: "Status derzeit unbekannt. Bitte erneut prüfen.",
        requestId: JOB_ID,
      });
    const browserDocument = document as unknown as BrowserDocument;
    browserDocument.visibilityState = "hidden";
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<Index />);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(harness.resume).toHaveBeenCalledOnce();

    await act(async () => {
      browserDocument.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
    });
    expect(harness.resume).toHaveBeenCalledOnce();

    await act(async () => {
      browserDocument.visibilityState = "visible";
      browserDocument.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(harness.resume).toHaveBeenCalledTimes(2);
    await act(async () => renderer.unmount());
  });

  it("never resumes user A's stored job after switching to user B", async () => {
    harness.resume.mockRejectedValue({
      code: "status_unknown",
      message: "Status derzeit unbekannt. Bitte erneut prüfen.",
      requestId: JOB_ID,
    });
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<Index />);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(harness.resume).toHaveBeenCalledOnce();
    const firstResumeCall = harness.resume.mock.calls[0] as unknown as [
      unknown,
      unknown,
      { userId: string },
    ];
    expect(firstResumeCall[2]).toMatchObject({ userId: USER_ID });

    const userB = { id: "77777777-7777-4777-8777-777777777777" };
    harness.auth.user = userB;
    harness.auth.session = { access_token: "SYNTHETIC_ACCESS_TOKEN_B", user: userB };
    await act(async () => {
      renderer.update(<Index />);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(harness.resume).toHaveBeenCalledOnce();
    expect(readExtractJobResumeReference(userB.id, window.localStorage)).toBeNull();
    expect(readExtractJobResumeReference(USER_ID, window.localStorage)).not.toBeNull();
    expect(textOf(renderer.toJSON())).toContain("idle|");
    await act(async () => renderer.unmount());
  });

  it("keeps one observation alive across a same-user token rotation", async () => {
    let releaseResume!: (value: null) => void;
    const pendingResume = new Promise<null>((resolve) => {
      releaseResume = resolve;
    });
    harness.resume.mockReturnValue(pendingResume);
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<Index />);
      await Promise.resolve();
    });
    expect(harness.resume).toHaveBeenCalledOnce();
    const firstResumeCall = harness.resume.mock.calls[0] as unknown as [
      unknown,
      unknown,
      { signal: AbortSignal },
    ];
    const signal = firstResumeCall[2].signal;

    harness.auth.session = {
      access_token: "SYNTHETIC_ACCESS_TOKEN_ROTATED",
      user: harness.user,
    };
    await act(async () => {
      renderer.update(<Index />);
      await Promise.resolve();
    });

    expect(harness.resume).toHaveBeenCalledOnce();
    expect(signal.aborted).toBe(false);
    releaseResume(null);
    await act(async () => {
      await pendingResume;
    });
    await act(async () => renderer.unmount());
  });

  it("does not pair user A's consent attempt with user B's session", async () => {
    window.localStorage.clear();
    let releaseConsent!: (value: boolean) => void;
    const pendingConsent = new Promise<boolean>((resolve) => {
      releaseConsent = resolve;
    });
    harness.logConsent.mockReturnValue(pendingConsent);
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<Index />);
      await Promise.resolve();
    });

    await act(async () => {
      renderer.root.findAllByType("button")
        .find((button) => textOf(button.props.children).includes("select synthetic file"))!
        .props.onClick();
    });
    await act(async () => {
      renderer.root.findAllByType("button")
        .find((button) => textOf(button.props.children).includes("accept synthetic consent"))!
        .props.onClick();
    });
    const analyze = renderer.root.findAllByType("button")
      .find((button) => textOf(button.props.children).includes("Analyze"));
    expect(analyze).toBeDefined();
    act(() => {
      void analyze!.props.onClick();
    });
    await vi.waitFor(() => expect(harness.logConsent).toHaveBeenCalledTimes(2));

    const userB = { id: "77777777-7777-4777-8777-777777777777" };
    harness.auth.user = userB;
    harness.auth.session = { access_token: "SYNTHETIC_ACCESS_TOKEN_B", user: userB };
    await act(async () => {
      renderer.update(<Index />);
      await Promise.resolve();
    });
    releaseConsent(true);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(harness.logConsent.mock.calls.every(([userId]) => userId === USER_ID)).toBe(true);
    expect(harness.extract).not.toHaveBeenCalled();
    expect(window.localStorage.length).toBe(0);
    await act(async () => renderer.unmount());
  });
});
