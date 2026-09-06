import { describe, expect, it } from "vitest";

import {
  createSessionAuthStorage,
  readSupabaseProjectRef,
} from "./previewAuthStorage";

class MemoryStorage {
  private readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

const PROJECT_REF = "abcdefghijklmno";
const AUTH_KEY = `sb-${PROJECT_REF}-auth-token`;
const VERIFIER_KEY = `${AUTH_KEY}-code-verifier`;
const PROJECT_URL = `https://${PROJECT_REF}.supabase.co`;

describe("tab-scoped Supabase auth storage", () => {
  it("migrates only the current valid session and PKCE verifier", () => {
    const localStorage = new MemoryStorage();
    const sessionStorage = new MemoryStorage();
    const session = JSON.stringify({
      access_token: "SYNTHETIC_ACCESS_TOKEN",
      refresh_token: "SYNTHETIC_REFRESH_TOKEN",
      expires_at: 1,
    });
    localStorage.setItem(AUTH_KEY, session);
    localStorage.setItem(VERIFIER_KEY, "synthetic-code-verifier");

    const storage = createSessionAuthStorage({
      supabaseUrl: PROJECT_URL,
      sessionStorage,
      localStorage,
    });

    expect(storage.getItem(AUTH_KEY)).toBe(session);
    expect(storage.getItem(VERIFIER_KEY)).toBe("synthetic-code-verifier");
    expect(localStorage.getItem(AUTH_KEY)).toBeNull();
    expect(localStorage.getItem(VERIFIER_KEY)).toBeNull();
  });

  it("deletes malformed current-project values without migrating them", () => {
    const localStorage = new MemoryStorage();
    const sessionStorage = new MemoryStorage();
    localStorage.setItem(AUTH_KEY, "{malformed");
    localStorage.setItem(VERIFIER_KEY, "unsafe\nverifier");
    sessionStorage.setItem(AUTH_KEY, "[]");
    sessionStorage.setItem(VERIFIER_KEY, "unsafe\u007fverifier");

    const storage = createSessionAuthStorage({
      supabaseUrl: PROJECT_URL,
      sessionStorage,
      localStorage,
    });

    expect(storage.getItem(AUTH_KEY)).toBeNull();
    expect(storage.getItem(VERIFIER_KEY)).toBeNull();
    expect(localStorage.getItem(AUTH_KEY)).toBeNull();
    expect(localStorage.getItem(VERIFIER_KEY)).toBeNull();
    expect(sessionStorage.getItem(AUTH_KEY)).toBeNull();
    expect(sessionStorage.getItem(VERIFIER_KEY)).toBeNull();
  });

  it("keeps a current tab session authoritative and routes writes/removal to it", () => {
    const localStorage = new MemoryStorage();
    const sessionStorage = new MemoryStorage();
    const legacy = JSON.stringify({
      access_token: "SYNTHETIC_OLD_ACCESS_TOKEN",
      refresh_token: "SYNTHETIC_OLD_REFRESH_TOKEN",
    });
    const current = JSON.stringify({
      access_token: "SYNTHETIC_CURRENT_ACCESS_TOKEN",
      refresh_token: "SYNTHETIC_CURRENT_REFRESH_TOKEN",
    });
    const rotated = JSON.stringify({
      access_token: "SYNTHETIC_ROTATED_ACCESS_TOKEN",
      refresh_token: "SYNTHETIC_ROTATED_REFRESH_TOKEN",
    });
    localStorage.setItem(AUTH_KEY, legacy);
    sessionStorage.setItem(AUTH_KEY, current);

    const storage = createSessionAuthStorage({
      supabaseUrl: PROJECT_URL,
      sessionStorage,
      localStorage,
    });

    expect(storage.getItem(AUTH_KEY)).toBe(current);
    expect(localStorage.getItem(AUTH_KEY)).toBeNull();
    storage.setItem(AUTH_KEY, rotated);
    expect(sessionStorage.getItem(AUTH_KEY)).toBe(rotated);
    expect(localStorage.getItem(AUTH_KEY)).toBeNull();
    storage.removeItem(AUTH_KEY);
    expect(storage.getItem(AUTH_KEY)).toBeNull();
    expect(sessionStorage.getItem(AUTH_KEY)).toBeNull();
    expect(localStorage.getItem(AUTH_KEY)).toBeNull();
  });

  it("never reads, migrates, or deletes another project's sb keys", () => {
    const localStorage = new MemoryStorage();
    const sessionStorage = new MemoryStorage();
    const foreignKey = "sb-foreignproject-auth-token";
    const foreignValue = JSON.stringify({
      access_token: "FOREIGN_ACCESS_TOKEN",
      refresh_token: "FOREIGN_REFRESH_TOKEN",
    });
    localStorage.setItem(foreignKey, foreignValue);
    localStorage.setItem(`${foreignKey}-code-verifier`, "foreign-verifier");

    const storage = createSessionAuthStorage({
      supabaseUrl: PROJECT_URL,
      sessionStorage,
      localStorage,
    });

    expect(storage.getItem(foreignKey)).toBeNull();
    expect(localStorage.getItem(foreignKey)).toBe(foreignValue);
    expect(localStorage.getItem(`${foreignKey}-code-verifier`))
      .toBe("foreign-verifier");
    expect(readSupabaseProjectRef(PROJECT_URL)).toBe(PROJECT_REF);
    expect(readSupabaseProjectRef("https://not-supabase.example"))
      .toBeNull();
  });
});
