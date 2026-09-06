import { describe, expect, it, vi } from "vitest";
import { createMemoryRouter } from "react-router-dom";

import { createDownloadGate } from "./downloadGate";
import { toSafeInternalRedirect } from "./safeRedirect";

describe("authentication redirects", () => {
  it.each([
    ["/", "/"],
    ["/admin", "/admin"],
    ["/results?tab=ubo#chart", "/results?tab=ubo#chart"],
    ["/files/Synthetic%20Document", "/files/Synthetic%20Document"],
    ["/files/100%25", "/files/100%25"],
    ["/results?ratio=100%25", "/results?ratio=100%25"],
  ])("keeps the internal route %s", (candidate, expected) => {
    expect(toSafeInternalRedirect(candidate)).toBe(expected);
  });

  it.each([
    null,
    "",
    "admin",
    "https://example.invalid/steal",
    "javascript:alert(1)",
    "//example.invalid/steal",
    "///example.invalid/steal",
    "/\\example.invalid/steal",
    "/%5cexample.invalid/steal",
    "/%2fexample.invalid/steal",
    "/%252fexample.invalid/steal",
    "/%25252fexample.invalid/steal",
    "/safe\\@example.invalid/steal",
    "/%00unsafe",
    " /admin",
  ])("rejects an external or ambiguous redirect: %s", (candidate) => {
    expect(toSafeInternalRedirect(candidate)).toBe("/");
  });

  it("navigates through the real Router 7 API only after validation", async () => {
    const router = createMemoryRouter(
      [{ path: "*", element: null }],
      { initialEntries: ["/auth"] },
    );

    try {
      await router.navigate(
        toSafeInternalRedirect("/results?tab=ubo#synthetic-chart"),
      );
      expect(router.state.location).toMatchObject({
        pathname: "/results",
        search: "?tab=ubo",
        hash: "#synthetic-chart",
      });

      for (const candidate of [
        "//example.invalid/steal",
        "/\\example.invalid/steal",
        "/%252fexample.invalid/steal",
      ]) {
        await router.navigate("/auth");
        await router.navigate(toSafeInternalRedirect(candidate));
        expect(router.state.location.pathname).toBe("/");
      }
    } finally {
      router.dispose();
    }
  });

  it("encodes the current app pathname when the download gate navigates", () => {
    const navigate = vi.fn();
    vi.stubGlobal("window", { location: { pathname: "/synthetic results/ubo" } });

    const gated = createDownloadGate({
      isAuthenticated: false,
      isAdmin: false,
      language: "en",
      navigate,
    })(vi.fn());

    gated();

    expect(navigate).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith(
      "/auth?redirect=%2Fsynthetic%20results%2Fubo",
    );
    vi.unstubAllGlobals();
  });
});
