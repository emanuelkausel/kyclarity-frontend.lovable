import { describe, expect, it } from "vitest";
import { shouldResetForAccountChange } from "./accountReset";

describe("shouldResetForAccountChange", () => {
  it("keeps work done before sign-in verification finished", () => {
    expect(shouldResetForAccountChange(undefined, "user-a")).toBe(false);
  });
  it("wipes when another account signs in", () => {
    expect(shouldResetForAccountChange("user-a", "user-b")).toBe(true);
  });
  it("wipes on sign-out", () => {
    expect(shouldResetForAccountChange("user-a", null)).toBe(true);
  });
  it("keeps state for the same account", () => {
    expect(shouldResetForAccountChange("user-a", "user-a")).toBe(false);
  });
});
