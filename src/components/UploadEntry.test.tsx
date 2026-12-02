// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { LanguageProvider, useLanguage } from "@/contexts/LanguageContext";
import { UploadEntry, UPLOAD_SIGN_IN_PATH } from "./UploadEntry";
import { DropZone } from "./DropZone";
import Auth from "@/pages/Auth";

const auth = vi.hoisted(() => ({ login: vi.fn(), user: null as { id: string } | null }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { signInWithPassword: auth.login } } }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: auth.user, loading: false }) }));
vi.mock("@/lib/consent", () => ({ logConsent: vi.fn() }));
const pdf = new File(["synthetic document"], "synthetic.pdf", { type: "application/pdf" });
afterEach(() => { cleanup(); vi.clearAllMocks(); auth.user = null; });

function LanguageControl() {
  const { setLanguage } = useLanguage();
  return <button onClick={() => setLanguage("de")}>Deutsch</button>;
}
function Location() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname}{location.search}{location.hash}</output>;
}
function entry(props: Partial<React.ComponentProps<typeof UploadEntry>> = {}) {
  const onFilesSelected = vi.fn();
  const view = render(<MemoryRouter><LanguageProvider><LanguageControl /><Location />
    <UploadEntry authenticated={false} loading={false} isProcessing={false} estimatedSeconds={15} onFilesSelected={onFilesSelected} {...props} />
  </LanguageProvider></MemoryRouter>);
  return { ...view, onFilesSelected };
}
function drop(node: EventTarget, type = "drop") {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: { types: ["Files"], files: [pdf], dropEffect: "copy" } });
  node.dispatchEvent(event);
  return event;
}

describe("document upload authentication gate", () => {
  it("anonymous clicks go to existing auth with the uploader return destination, without file selection", () => {
    const { container, onFilesSelected } = entry();
    expect(container.querySelector('input[type="file"]')).toBeNull();
    fireEvent.click(screen.getByRole("link", { name: "Sign in to upload" }));
    expect(screen.getByTestId("location").textContent).toBe(UPLOAD_SIGN_IN_PATH);
    expect(onFilesSelected).not.toHaveBeenCalled();
  });
  it("anonymous drops anywhere cannot navigate or select files", () => {
    const { onFilesSelected } = entry();
    expect(drop(document.body, "dragover").defaultPrevented).toBe(true);
    expect(drop(document.body).defaultPrevented).toBe(true);
    expect(drop(screen.getByRole("region", { name: "Document upload" })).defaultPrevented).toBe(true);
    expect(onFilesSelected).not.toHaveBeenCalled();
    expect(screen.getByTestId("location").textContent).toBe("/");
  });
  it("loading remains locked even with an apparent authenticated session", () => {
    const { container, onFilesSelected } = entry({ authenticated: true, loading: true });
    expect(container.querySelector('input[type="file"]')).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    expect(drop(document.body).defaultPrevented).toBe(true);
    expect(onFilesSelected).not.toHaveBeenCalled();
  });
  it("German anonymous CTA keeps the same safe return destination", () => {
    entry();
    fireEvent.click(screen.getByText("Deutsch"));
    expect(screen.getByRole("link", { name: "Zum Hochladen anmelden" }).getAttribute("href")).toBe(UPLOAD_SIGN_IN_PATH);
  });
  it("verified sign-in permits synthetic file selection", () => {
    const { container, onFilesSelected } = entry({ authenticated: true });
    const input = container.querySelector('input[type="file"]');
    if (!input) throw new Error("Missing upload input");
    fireEvent.change(input, { target: { files: [pdf] } });
    expect(onFilesSelected).toHaveBeenCalledWith([pdf]);
  });
  it("verified sign-in permits synthetic drop and removes the global lock", () => {
    const { container, onFilesSelected } = entry({ authenticated: true });
    const zone = container.querySelector(".group");
    if (!zone) throw new Error("Missing drop zone");
    drop(zone);
    expect(onFilesSelected).toHaveBeenCalledWith([pdf]);
    expect(drop(document.body).defaultPrevented).toBe(false);
  });
  it("processing does not accept a file change even if dispatched programmatically", () => {
    const onFilesSelected = vi.fn();
    const { container } = render(<LanguageProvider><DropZone disabled isProcessing onFilesSelected={onFilesSelected} /></LanguageProvider>);
    const input = container.querySelector('input[type="file"]');
    if (!input) throw new Error("Missing upload input");
    fireEvent.change(input, { target: { files: [pdf] } });
    expect(onFilesSelected).not.toHaveBeenCalled();
  });
  it("successful password login returns to the uploader through existing auth", async () => {
    auth.login.mockResolvedValue({ error: null });
    render(<MemoryRouter initialEntries={[UPLOAD_SIGN_IN_PATH]}><LanguageProvider><Location /><Routes>
      <Route path="/auth" element={<Auth />} />
      <Route path="/" element={<UploadEntry authenticated loading={false} isProcessing={false} estimatedSeconds={15} onFilesSelected={vi.fn()} />} />
    </Routes></LanguageProvider></MemoryRouter>);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "synthetic@example.test" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "Synthetic-password-123" } });
    fireEvent.submit(screen.getByLabelText("Password").closest("form") as HTMLFormElement);
    await waitFor(() => expect(screen.getByTestId("location").textContent).toBe("/#uploader"));
    expect(auth.login).toHaveBeenCalledOnce();
    expect(screen.getByRole("region", { name: "Document upload" })).toBeTruthy();
  });
});