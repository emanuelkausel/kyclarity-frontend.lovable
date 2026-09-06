import {
  createContext,
  ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { clearExtractJobResumeReference } from "@/lib/extractJobResume";

interface AuthContextValue {
  user: User | null;
  session: Session | null;
  loading: boolean;
  authReady: boolean;
  sessionVerified: boolean;
  isAdmin: boolean;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [authReady, setAuthReady] = useState(false);
  const [sessionVerified, setSessionVerified] = useState(false);
  const activeUserIdRef = useRef<string | null>(null);
  const authGenerationRef = useRef(0);

  useEffect(() => {
    let mounted = true;

    const verifySession = (
      nextSession: Session | null,
      deferVerification: boolean,
    ) => {
      const generation = ++authGenerationRef.current;
      // A client-restored session is not an authentication decision. Hide it
      // until Supabase has verified the access token with the auth server.
      setLoading(true);
      setAuthReady(false);
      setSessionVerified(false);
      setSession(null);
      setUser(null);
      setIsAdmin(false);
      if (!nextSession) {
        activeUserIdRef.current = null;
        setLoading(false);
        setAuthReady(true);
        return;
      }

      const confirmWithServer = async () => {
        let verifiedUser: User | null = null;
        try {
          const { data, error } = await supabase.auth.getUser(
            nextSession.access_token,
          );
          if (!error) verifiedUser = data.user;
        } catch {
          // Network and malformed-session failures remain unauthenticated.
        }
        if (!mounted || authGenerationRef.current !== generation) return;
        const claimedUserId = nextSession.user.id;
        if (!verifiedUser || verifiedUser.id !== claimedUserId) {
          clearExtractJobResumeReference();
          activeUserIdRef.current = null;
          setLoading(false);
          setAuthReady(true);
          return;
        }

        const priorUserId = activeUserIdRef.current;
        if (priorUserId !== null && priorUserId !== verifiedUser.id) {
          clearExtractJobResumeReference();
        }
        activeUserIdRef.current = verifiedUser.id;
        setSession(nextSession);
        setUser(verifiedUser);
        setSessionVerified(true);
        setAuthReady(true);
        setLoading(false);

        void Promise.resolve(
          supabase
            .from("user_roles")
            .select("role")
            .eq("user_id", verifiedUser.id)
            .eq("role", "admin")
            .maybeSingle(),
        )
          .then(({ data }) => {
            if (
              mounted && authGenerationRef.current === generation &&
              activeUserIdRef.current === verifiedUser.id
            ) setIsAdmin(!!data);
          })
          .catch(() => undefined);
      };
      if (deferVerification) setTimeout(() => void confirmWithServer(), 0);
      else void confirmWithServer();
    };

    // Set up listener FIRST
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, newSession) => {
      if (event === "SIGNED_OUT") clearExtractJobResumeReference();
      verifySession(newSession, true);
    });

    // THEN check existing session
    const initialGeneration = authGenerationRef.current;
    void supabase.auth.getSession().then(({ data: { session: existing } }) => {
      if (!mounted) return;
      // An auth event that arrived first is authoritative over this older read.
      if (authGenerationRef.current === initialGeneration) {
        verifySession(existing, false);
      }
    }).catch(() => {
      if (mounted && authGenerationRef.current === initialGeneration) {
        verifySession(null, false);
      }
    });

    return () => {
      mounted = false;
      authGenerationRef.current += 1;
      subscription.unsubscribe();
    };
  }, []);

  const signOut = async () => {
    // Remove the account-bound technical reference synchronously; the auth
    // event is a second cross-tab-safe cleanup path.
    clearExtractJobResumeReference();
    authGenerationRef.current += 1;
    activeUserIdRef.current = null;
    setSession(null);
    setUser(null);
    setIsAdmin(false);
    setSessionVerified(false);
    setAuthReady(true);
    setLoading(false);
    await supabase.auth.signOut();
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        loading,
        authReady,
        sessionVerified,
        isAdmin,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
};
