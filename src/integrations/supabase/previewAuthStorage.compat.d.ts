import type { PreviewAuthStorage } from "./previewAuthStorage";

// Generated client versions pass an optional URL; the current broker ignores
// arguments and derives its trusted project identity from the preview host.
// Keep both generated versions compatible without editing generated files.
declare module "./previewAuthStorage" {
  export function brokeredPreviewStorage(supabaseUrl?: string): PreviewAuthStorage | undefined;
}