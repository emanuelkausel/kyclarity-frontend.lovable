import { toast } from "sonner";

/**
 * Wraps a download/export action behind authentication.
 * If user is not logged in (and not admin), redirects to /auth.
 * Admins always pass through.
 */
export function createDownloadGate(opts: {
  isAuthenticated: boolean;
  isAdmin: boolean;
  language: "de" | "en";
  navigate: (path: string) => void;
}) {
  return function gate<Args extends unknown[], Result>(
    action: (...args: Args) => Result,
  ): (...args: Args) => Result | undefined {
    return (...args: Args) => {
      if (opts.isAuthenticated || opts.isAdmin) {
        return action(...args);
      }
      toast.info(
        opts.language === "de"
          ? "Bitte anmelden, um herunterzuladen"
          : "Please sign in to download"
      );
      opts.navigate(`/auth?redirect=${encodeURIComponent(window.location.pathname)}`);
      return undefined;
    };
  };
}
