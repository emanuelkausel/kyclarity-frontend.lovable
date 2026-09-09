import { useState, useEffect } from "react";
import { useNavigate, Link } from "react-router-dom";
import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";
import { useLanguage } from "@/contexts/LanguageContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { toast } from "sonner";
import { Shield, ArrowLeft } from "lucide-react";

const passwordSchema = z.string().min(8, "Min. 8 Zeichen / Min. 8 chars").max(128);

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

const ResetPassword = () => {
  const navigate = useNavigate();
  const { language } = useLanguage();
  const de = language === "de";

  const [submitting, setSubmitting] = useState(false);
  const [password, setPassword] = useState("");
  const [passwordConfirm, setPasswordConfirm] = useState("");
  const [recoveryReady, setRecoveryReady] = useState(false);
  const [invalidLink, setInvalidLink] = useState(false);

  useEffect(() => {
    // Recovery links carry their tokens in the URL hash (type=recovery).
    const hash = window.location.hash;
    if (hash.includes("type=recovery")) {
      setRecoveryReady(true);
      return;
    }
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") setRecoveryReady(true);
    });
    // If the user already has a session (e.g. landed here after the event
    // fired earlier), allow the form as well.
    void supabase.auth.getSession().then(({ data: { session } }) => {
      if (session) setRecoveryReady(true);
    });
    const timer = setTimeout(() => setInvalidLink((prev) => prev || false), 0);
    return () => {
      subscription.unsubscribe();
      clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (!recoveryReady) {
      const timer = setTimeout(() => setInvalidLink(true), 4000);
      return () => clearTimeout(timer);
    }
  }, [recoveryReady]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      passwordSchema.parse(password);
      if (password !== passwordConfirm) {
        toast.error(
          de ? "Die Passwörter stimmen nicht überein." : "Passwords do not match.",
        );
        setSubmitting(false);
        return;
      }
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      toast.success(de ? "Passwort aktualisiert" : "Password updated");
      navigate("/", { replace: true });
    } catch (error: unknown) {
      toast.error(
        errorMessage(
          error,
          de ? "Passwort konnte nicht gesetzt werden" : "Could not update password",
        ),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-background flex flex-col items-center justify-center px-6 py-12">
      <Link to="/auth" className="absolute top-6 left-6 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="w-4 h-4" /> {de ? "Zurück" : "Back"}
      </Link>
      <div className="w-full max-w-md">
        <div className="flex items-center gap-3 mb-8 justify-center">
          <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
            <Shield className="w-5 h-5 text-primary" />
          </div>
          <div>
            <h1 className="text-lg font-semibold">
              {de ? "Neues Passwort" : "New password"}
            </h1>
            <p className="text-xs text-muted-foreground">
              {de ? "Passwort zurücksetzen" : "Reset your password"}
            </p>
          </div>
        </div>

        <Card className="p-6">
          {recoveryReady ? (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="new-password">
                  {de ? "Neues Passwort (min. 8)" : "New password (min. 8)"}
                </Label>
                <Input
                  id="new-password"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="new-password-confirm">
                  {de ? "Passwort wiederholen" : "Repeat password"}
                </Label>
                <Input
                  id="new-password-confirm"
                  type="password"
                  required
                  value={passwordConfirm}
                  onChange={(e) => setPasswordConfirm(e.target.value)}
                />
              </div>
              <Button type="submit" className="w-full" disabled={submitting}>
                {submitting ? "..." : de ? "Passwort speichern" : "Save password"}
              </Button>
            </form>
          ) : (
            <p className="text-sm text-muted-foreground">
              {invalidLink
                ? de
                  ? "Dieser Link ist ungültig oder abgelaufen. Bitte fordere einen neuen Link an."
                  : "This link is invalid or has expired. Please request a new one."
                : de
                  ? "Link wird geprüft…"
                  : "Verifying link…"}
            </p>
          )}
        </Card>
      </div>
    </div>
  );
};

export default ResetPassword;
