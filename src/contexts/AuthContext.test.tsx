import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createExtractJobResumeReference,
  writeExtractJobResumeReference,
} from "@/lib/extractJobResume";

const authHarness = vi.hoisted(() => ({
  listener: null as null | ((event: string, session: unknown) => void),
  getSession: vi.fn(),
  getUser: vi.fn(),
  signOut: vi.fn(async () => ({ error: null })),
  roleQueries: [] as Array<{
    userId: string;
    resolve: (value: { data: unknown }) => void;
  }>,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: authHarness.getSession,
      getUser: authHarness.getUser,
      onAuthStateChange: vi.fn((listener: (event: string, session: unknown) => void) => {
        authHarness.listener = listener;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      }),
      signOut: authHarness.signOut,
    },
    from: vi.fn(() => {
      let userId = "";
      const query = {
        select: () => query,
        eq: (column: string, value: string) => {
          if (column === "user_id") userId = value;
          return query;
        },
        maybeSingle: () => new Promise<{ data: unknown }>((resolve) => {
          authHarness.roleQueries.push({ userId, resolve });
        }),
      };
      return query;
    }),
  },
}));

import { AuthProvider, useAuth } from "./AuthContext";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const CLIENT_REQUEST_ID = "22222222-2222-4222-8222-222222222222";
const JOB_ID = "33333333-3333-4333-8333-333333333333";
const USER_B_ID = "44444444-4444-4444-8444-444444444444";

function sessionFor(userId: string, accessToken = `token-${userId}`) {
  return { access_token: accessToken, user: { id: userId } };
}

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>();
  get length(): number { return this.values.size; }
  clear(): void { this.values.clear(); }
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  key(index: number): string | null { return [...this.values.keys()][index] ?? null; }
  removeItem(key: string): void { this.values.delete(key); }
  setItem(key: string, value: string): void { this.values.set(key, value); }
}

const SignOutProbe = () => {
  const { signOut } = useAuth();
  return <button onClick={() => void signOut()}>sign out</button>;
};

const AuthStateProbe = () => {
  const {
    user,
    isAdmin,
    authReady,
    sessionVerified,
    loading,
  } = useAuth();
  return (
    <span>
      {`${user?.id ?? "none"}|${isAdmin}|${authReady}|${sessionVerified}|${loading}`}
    </span>
  );
};

function seed(storage: Storage): void {
  expect(writeExtractJobResumeReference(createExtractJobResumeReference({
    userId: USER_ID,
    clientRequestId: CLIENT_REQUEST_ID,
    jobId: JOB_ID,
    intentDigest: "ab".repeat(32),
  }), storage)).toBe(true);
}

beforeEach(() => {
  authHarness.roleQueries.length = 0;
  authHarness.getSession.mockReset();
  authHarness.getSession.mockResolvedValue({ data: { session: null } });
  authHarness.getUser.mockReset();
  authHarness.getUser.mockImplementation(async (accessToken: string) => {
    const userId = accessToken.startsWith("token-")
      ? accessToken.slice("token-".length)
      : null;
    return { data: { user: userId ? { id: userId } : null }, error: null };
  });
  authHarness.signOut.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  authHarness.listener = null;
});

describe("AuthContext extraction reference cleanup", () => {
  it("keeps a copied opener/sessionStorage session unverified until late getUser succeeds", async () => {
    const storage = new MemoryStorage();
    const copiedSessionStorage = new MemoryStorage();
    copiedSessionStorage.setItem(
      "sb-synthetic-auth-token",
      JSON.stringify(sessionFor(USER_ID, "copied-tab-token")),
    );
    vi.stubGlobal("window", {
      localStorage: storage,
      sessionStorage: copiedSessionStorage,
      opener: {},
    });
    seed(storage);
    let resolveUser!: (value: {
      data: { user: { id: string } | null };
      error: null;
    }) => void;
    authHarness.getSession.mockResolvedValue({
      data: { session: sessionFor(USER_ID, "copied-tab-token") },
    });
    authHarness.getUser.mockReturnValue(new Promise((resolve) => {
      resolveUser = resolve;
    }));

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<AuthProvider><AuthStateProbe /></AuthProvider>);
      await Promise.resolve();
    });
    expect(authHarness.getUser).toHaveBeenCalledWith("copied-tab-token");
    expect(renderer.root.findByType("span").children.join(""))
      .toBe("none|false|false|false|true");
    expect(storage.length).toBe(1);

    await act(async () => {
      resolveUser({ data: { user: { id: USER_ID } }, error: null });
      await Promise.resolve();
    });
    expect(renderer.root.findByType("span").children.join(""))
      .toBe(`${USER_ID}|false|true|true|false`);
    expect(storage.length).toBe(1);
    renderer.unmount();
  });

  it("rejects a locally present session when getUser is invalid", async () => {
    const storage = new MemoryStorage();
    vi.stubGlobal("window", { localStorage: storage });
    seed(storage);
    authHarness.getSession.mockResolvedValue({
      data: { session: sessionFor(USER_ID, "invalid-token") },
    });
    authHarness.getUser.mockResolvedValue({
      data: { user: null },
      error: { message: "synthetic invalid" },
    });

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<AuthProvider><AuthStateProbe /></AuthProvider>);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(renderer.root.findByType("span").children.join(""))
      .toBe("none|false|true|false|false");
    expect(storage.length).toBe(0);
    expect(authHarness.roleQueries).toHaveLength(0);
    renderer.unmount();
  });

  it("rejects a getUser account that differs from the restored session", async () => {
    const storage = new MemoryStorage();
    vi.stubGlobal("window", { localStorage: storage });
    seed(storage);
    authHarness.getSession.mockResolvedValue({
      data: { session: sessionFor(USER_ID, "mismatched-token") },
    });
    authHarness.getUser.mockResolvedValue({
      data: { user: { id: USER_B_ID } },
      error: null,
    });

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<AuthProvider><AuthStateProbe /></AuthProvider>);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(renderer.root.findByType("span").children.join(""))
      .toBe("none|false|true|false|false");
    expect(storage.length).toBe(0);
    expect(authHarness.roleQueries).toHaveLength(0);
    renderer.unmount();
  });

  it("removes the reference synchronously when signOut is requested", async () => {
    const storage = new MemoryStorage();
    vi.stubGlobal("window", { localStorage: storage });
    seed(storage);
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <AuthProvider><SignOutProbe /></AuthProvider>,
      );
    });

    await act(async () => {
      renderer.root.findByType("button").props.onClick();
      await Promise.resolve();
    });
    expect(storage.length).toBe(0);
    expect(authHarness.signOut).toHaveBeenCalledOnce();
    renderer.unmount();
  });

  it("also removes it when Supabase broadcasts SIGNED_OUT", async () => {
    const storage = new MemoryStorage();
    vi.stubGlobal("window", { localStorage: storage });
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <AuthProvider><SignOutProbe /></AuthProvider>,
      );
    });
    seed(storage);

    await act(async () => {
      authHarness.listener?.("SIGNED_OUT", null);
    });
    expect(storage.length).toBe(0);
    renderer.unmount();
  });

  for (const event of ["SIGNED_IN", "USER_UPDATED"]) {
    it(`clears an old account on ${event} and ignores its late admin role`, async () => {
      vi.useFakeTimers();
      const storage = new MemoryStorage();
      vi.stubGlobal("window", { localStorage: storage });
      let renderer!: ReactTestRenderer;
      await act(async () => {
        renderer = create(
          <AuthProvider><AuthStateProbe /></AuthProvider>,
        );
        await Promise.resolve();
      });

      await act(async () => {
        authHarness.listener?.("SIGNED_IN", sessionFor(USER_ID));
        vi.runAllTimers();
        await Promise.resolve();
      });
      expect(authHarness.roleQueries.map((query) => query.userId))
        .toEqual([USER_ID]);
      seed(storage);

      await act(async () => {
        authHarness.listener?.(event, sessionFor(USER_B_ID));
        vi.runAllTimers();
        await Promise.resolve();
      });
      expect(storage.length).toBe(0);
      expect(authHarness.roleQueries.map((query) => query.userId))
        .toEqual([USER_ID, USER_B_ID]);

      await act(async () => {
        authHarness.roleQueries[1].resolve({ data: null });
        authHarness.roleQueries[0].resolve({ data: { role: "admin" } });
        await Promise.resolve();
      });
      expect(renderer.root.findByType("span").children.join(""))
        .toBe(`${USER_B_ID}|false|true|true|false`);
      renderer.unmount();
    });
  }
});
