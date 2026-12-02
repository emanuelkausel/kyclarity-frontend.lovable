import { useState, useEffect } from "react";
import { useNavigate, useSearchParams, Link } from "react-router-dom";
import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useLanguage } from "@/contexts/LanguageContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card } from "@/components/ui/card";
import { toast } from "sonner";
import { Shield, ArrowLeft } from "lucide-react";
import { logConsent } from "@/lib/consent";
import { toSafeInternalRedirect } from "@/lib/safeRedirect";

const emailSchema = z.string().trim().email().max(255);
const passwordSchema = z.string().min(8, "Min. 8 Zeichen / Min. 8 chars").max(128);
const nameSchema = z.string().trim().min(1).max(100);

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

const Auth = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const redirect = toSafeInternalRedirect(searchParams.get("redirect"));
  const { user, loading } = useAuth();
  const { language } = useLanguage();
  const de = language === "de";

  const [submitting, setSubmitting] = useState(false);
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [signupEmail, setSignupEmail] = useState("");
  const [signupPassword, setSignupPassword] = useState("");
  const [signupName, setSignupName] = useState("");
  const [signupCompany, setSignupCompany] = useState("");
  const [signupConsent, setSignupConsent] = useState(false);

  useEffect(() => {
    if (!loading && user) navigate(redirect, { replace: true });
  }, [user, loading, redirect, navigate]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      emailSchema.parse(loginEmail);
      passwordSchema.parse(loginPassword);
      const { error } = await supabase.auth.signInWithPassword({
        email: loginEmail,
        password: loginPassword,
      });
      if (error) throw error;
      toast.success(de ? "Angemeldet" : "Signed in");
      navigate(redirect, { replace: true });
    } catch (error: unknown) {
      toast.error(errorMessage(error, de ? "Anmeldung fehlgeschlagen" : "Sign-in failed"));
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotPassword = async () => {
    try {
      emailSchema.parse(loginEmail);
    } catch {
      toast.error(
        de
          ? "Bitte gib zuerst deine E-Mail-Adresse ein."
          : "Please enter your email address first.",
      );
      return;
    }
    setSubmitting(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(loginEmail, {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (error) throw error;
      toast.success(
        de
          ? "E-Mail zum Zurücksetzen gesendet – bitte Postfach prüfen."
          : "Reset email sent – please check your inbox.",
      );
    } catch (error: unknown) {
      toast.error(errorMessage(error, de ? "Zurücksetzen fehlgeschlagen" : "Reset failed"));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!signupConsent) {
      toast.error(
        de
          ? "Bitte bestätigen Sie die erforderlichen Zustimmungen."
          : "Please confirm the required consents.",
      );
      return;
    }
    setSubmitting(true);
    try {
      emailSchema.parse(signupEmail);
      passwordSchema.parse(signupPassword);
      nameSchema.parse(signupName);
      const { data, error } = await supabase.auth.signUp({
        email: signupEmail,
        password: signupPassword,
        options: {
          emailRedirectTo: `${window.location.origin}/`,
          data: { full_name: signupName, company: signupCompany || null },
        },
      });
      if (error) throw error;
      // Log consent (best-effort; only works if a session exists immediately,
      // which it does when email confirmation is disabled).
      const userId = data.user?.id;
      if (userId && data.session) {
        await logConsent(userId, "signup_terms_privacy");
      }
      toast.success(de ? "Account erstellt" : "Account created");
      navigate(redirect, { replace: true });
    } catch (error: unknown) {
      toast.error(errorMessage(error, de ? "Registrierung fehlgeschlagen" : "Sign-up failed"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-background flex flex-col items-center justify-center px-6 py-12">
      <Link to="/" className="absolute top-6 left-6 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="w-4 h-4" /> {de ? "Zurück" : "Back"}
      </Link>
      <div className="w-full max-w-md">
        <div className="flex items-center gap-3 mb-8 justify-center">
          <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
            <Shield className="w-5 h-5 text-primary" />
          </div>
          <div>
            <h1 className="text-lg font-semibold">{de ? "Konto" : "Account"}</h1>
            <p className="text-xs text-muted-foreground">
              {de ? "Anmeldung erforderlich für Dokumentupload und Analyse" : "Sign-in required for document upload and analysis"}
            </p>
          </div>
        </div>

        <Card className="p-6">
          <Tabs defaultValue="login">
            <TabsList className="grid grid-cols-2 w-full mb-6">
              <TabsTrigger value="login">{de ? "Anmelden" : "Sign in"}</TabsTrigger>
              <TabsTrigger value="signup">{de ? "Registrieren" : "Sign up"}</TabsTrigger>
            </TabsList>

            <TabsContent value="login">
              <form onSubmit={handleLogin} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="login-email">Email</Label>
                  <Input id="login-email" type="email" required value={loginEmail} onChange={(e) => setLoginEmail(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="login-password">{de ? "Passwort" : "Password"}</Label>
                  <Input id="login-password" type="password" required value={loginPassword} onChange={(e) => setLoginPassword(e.target.value)} />
                </div>
                <Button type="submit" className="w-full" disabled={submitting}>
                  {submitting ? "..." : de ? "Anmelden" : "Sign in"}
                </Button>
                <button
                  type="button"
                  onClick={handleForgotPassword}
                  disabled={submitting}
                  className="w-full text-center text-xs text-muted-foreground underline hover:text-foreground"
                >
                  {de ? "Passwort vergessen?" : "Forgot password?"}
                </button>
              </form>
            </TabsContent>

            <TabsContent value="signup">
              <form onSubmit={handleSignup} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="signup-name">{de ? "Name" : "Name"}</Label>
                  <Input id="signup-name" required value={signupName} onChange={(e) => setSignupName(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="signup-company">{de ? "Firma (optional)" : "Company (optional)"}</Label>
                  <Input id="signup-company" value={signupCompany} onChange={(e) => setSignupCompany(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="signup-email">Email</Label>
                  <Input id="signup-email" type="email" required value={signupEmail} onChange={(e) => setSignupEmail(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="signup-password">{de ? "Passwort (min. 8)" : "Password (min. 8)"}</Label>
                  <Input id="signup-password" type="password" required value={signupPassword} onChange={(e) => setSignupPassword(e.target.value)} />
                </div>
                <div className="flex items-start gap-2 pt-1">
                  <Checkbox
                    id="signup-consent"
                    checked={signupConsent}
                    onCheckedChange={(v) => setSignupConsent(v === true)}
                    className="mt-0.5"
                  />
                  <Label
                    htmlFor="signup-consent"
                    className="text-xs leading-relaxed text-muted-foreground font-normal cursor-pointer"
                  >
                    {de ? (
                      <>
                        Ich akzeptiere die{" "}
                        <Link to="/datenschutz" target="_blank" className="underline hover:text-foreground">
                          Datenschutzerklärung
                        </Link>{" "}
                        und die{" "}
                        <Link to="/agb" target="_blank" className="underline hover:text-foreground">
                          Nutzungsbedingungen
                        </Link>
                        .
                      </>
                    ) : (
                      <>
                        I accept the{" "}
                        <Link to="/privacy" target="_blank" className="underline hover:text-foreground">
                          Privacy Policy
                        </Link>{" "}
                        and the{" "}
                        <Link to="/terms" target="_blank" className="underline hover:text-foreground">
                          Terms of Service
                        </Link>
                        .
                      </>
                    )}
                  </Label>
                </div>
                <Button type="submit" className="w-full" disabled={submitting || !signupConsent}>
                  {submitting ? "..." : de ? "Account erstellen" : "Create account"}
                </Button>
              </form>
            </TabsContent>
          </Tabs>
        </Card>
      </div>
    </div>
  );
};

export default Auth;
