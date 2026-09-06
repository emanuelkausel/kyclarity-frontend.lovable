interface AuthStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

interface SessionAuthStorageOptions {
  supabaseUrl: string;
  sessionStorage: AuthStorage | null;
  localStorage: AuthStorage | null;
}

const memoryFallback = new Map<string, string>();
const memoryStorage: AuthStorage = {
  getItem: (key) => memoryFallback.get(key) ?? null,
  setItem: (key, value) => memoryFallback.set(key, value),
  removeItem: (key) => memoryFallback.delete(key),
};

function safeBrowserStorage(kind: "sessionStorage" | "localStorage"):
  | AuthStorage
  | null {
  try {
    if (typeof window === "undefined") return null;
    return window[kind];
  } catch {
    return null;
  }
}

/** Extract only the current hosted Supabase project reference. */
export function readSupabaseProjectRef(supabaseUrl: string): string | null {
  try {
    const url = new URL(supabaseUrl);
    const match = /^([a-z0-9]{8,64})\.supabase\.co$/.exec(url.hostname);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

function validLegacySession(value: string): boolean {
  if (value.length === 0 || value.length > 64 * 1024) return false;
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === "object" && parsed !== null &&
      !Array.isArray(parsed) &&
      typeof (parsed as Record<string, unknown>).access_token === "string" &&
      typeof (parsed as Record<string, unknown>).refresh_token === "string";
  } catch {
    return false;
  }
}

function validCodeVerifier(value: string): boolean {
  if (value.length === 0 || value.length > 4_096) return false;
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint <= 31 || codePoint === 127) return false;
  }
  return true;
}

/**
 * Keep Supabase credentials tab-scoped. Only the current project's historical
 * auth key and PKCE verifier may cross the localStorage -> sessionStorage
 * boundary; malformed data is deleted and foreign project keys are untouched.
 */
export function createSessionAuthStorage(
  options: SessionAuthStorageOptions,
): AuthStorage {
  const target = options.sessionStorage ?? memoryStorage;
  const projectRef = readSupabaseProjectRef(options.supabaseUrl);
  const authKey = projectRef ? `sb-${projectRef}-auth-token` : null;
  const migratable = authKey
    ? new Map<string, (value: string) => boolean>([
      [authKey, validLegacySession],
      [`${authKey}-code-verifier`, validCodeVerifier],
    ])
    : new Map<string, (value: string) => boolean>();

  for (const [key, validate] of migratable) {
    let legacy: string | null = null;
    let current: string | null = null;
    try {
      legacy = options.localStorage?.getItem(key) ?? null;
      current = target.getItem(key);
    } catch {
      // Storage errors fail closed into the in-memory/session value below.
    }
    if (current !== null && !validate(current)) {
      try {
        target.removeItem(key);
      } catch {
        // The wrapper revalidates every read even if browser deletion fails.
      }
      memoryStorage.removeItem(key);
      current = null;
    }
    if (legacy === null) continue;
    try {
      if (current === null && validate(legacy)) {
        try {
          target.setItem(key, legacy);
          if (target.getItem(key) !== legacy) {
            target.removeItem(key);
            memoryStorage.setItem(key, legacy);
          } else {
            memoryStorage.removeItem(key);
          }
        } catch {
          memoryStorage.setItem(key, legacy);
        }
      }
    } finally {
      // Never retain an old current-project credential in persistent storage.
      try {
        options.localStorage?.removeItem(key);
      } catch {
        // Browser policy can make deletion unavailable; no raw value is logged.
      }
    }
  }

  return {
    getItem(key) {
      let value: string | null;
      try {
        value = target.getItem(key) ?? memoryStorage.getItem(key);
      } catch {
        value = memoryStorage.getItem(key);
      }
      const validate = migratable.get(key);
      if (value !== null && validate && !validate(value)) {
        try {
          target.removeItem(key);
          options.localStorage?.removeItem(key);
        } catch {
          // Invalid current-project credentials are still hidden from callers.
        }
        memoryStorage.removeItem(key);
        return null;
      }
      return value;
    },
    setItem(key, value) {
      try {
        target.setItem(key, value);
        if (target.getItem(key) === value) {
          memoryStorage.removeItem(key);
        } else {
          memoryStorage.setItem(key, value);
        }
      } catch {
        memoryStorage.setItem(key, value);
      }
      if (migratable.has(key)) {
        try {
          options.localStorage?.removeItem(key);
        } catch {
          // Best-effort cleanup without exposing credentials.
        }
      }
    },
    removeItem(key) {
      try {
        target.removeItem(key);
      } catch {
        // The in-memory copy is still cleared below.
      }
      memoryStorage.removeItem(key);
      if (migratable.has(key)) {
        try {
          options.localStorage?.removeItem(key);
        } catch {
          // Best-effort cleanup without exposing credentials.
        }
      }
    },
  };
}

/** Backwards-compatible factory name used by the generated Supabase client. */
export function brokeredPreviewStorage(
  supabaseUrl = "",
): AuthStorage | undefined {
  if (typeof window === "undefined") return undefined;
  return createSessionAuthStorage({
    supabaseUrl,
    sessionStorage: safeBrowserStorage("sessionStorage"),
    localStorage: safeBrowserStorage("localStorage"),
  });
}
