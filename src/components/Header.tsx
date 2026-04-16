import { FileText, LogIn, LogOut, UserCog } from "lucide-react";
import { Link } from "react-router-dom";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { ThemeToggle } from "@/components/ThemeToggle";
import { useLanguage } from "@/contexts/LanguageContext";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";

const OrgChartLogo = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className="w-5 h-5 text-primary"
    aria-hidden="true"
  >
    <path
      d="M12 7.5V11M12 11H6.5V13M12 11H17.5V13"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <rect x="8" y="3" width="8" height="4.5" rx="1" stroke="currentColor" strokeWidth="1.5" />
    <rect x="3" y="13" width="7" height="4.5" rx="1" stroke="currentColor" strokeWidth="1.5" />
    <rect x="14" y="13" width="7" height="4.5" rx="1" stroke="currentColor" strokeWidth="1.5" />
  </svg>
);

export const Header = () => {
  const { t, language } = useLanguage();
  const { user, isAdmin, signOut } = useAuth();
  const de = language === "de";

  return (
    <header className="border-b border-border bg-card/80 backdrop-blur-sm sticky top-0 z-50">
      <div className="container mx-auto px-6 py-4">
        <div className="flex items-center justify-between">
          <Link to="/" className="flex items-center gap-3">
            <div className="flex items-center justify-center w-10 h-10 rounded-lg bg-primary/10">
              <OrgChartLogo />
            </div>
            <div>
              <h1 className="text-lg font-semibold text-foreground">{t.header.title}</h1>
              <p className="text-xs text-muted-foreground">{t.header.subtitle}</p>
            </div>
          </Link>
          <div className="flex items-center gap-2">
            <div className="hidden sm:flex items-center gap-2 text-sm text-muted-foreground mr-2">
              <FileText className="w-4 h-4" />
              <span>{t.header.tagline}</span>
            </div>
            {isAdmin && (
              <Link to="/admin">
                <Button variant="ghost" size="sm" className="gap-1.5">
                  <UserCog className="w-4 h-4" />
                  <span className="hidden sm:inline">Admin</span>
                </Button>
              </Link>
            )}
            {user ? (
              <Button variant="ghost" size="sm" onClick={signOut} className="gap-1.5">
                <LogOut className="w-4 h-4" />
                <span className="hidden sm:inline">{de ? "Abmelden" : "Sign out"}</span>
              </Button>
            ) : (
              <Link to="/auth">
                <Button variant="ghost" size="sm" className="gap-1.5">
                  <LogIn className="w-4 h-4" />
                  <span className="hidden sm:inline">{de ? "Anmelden" : "Sign in"}</span>
                </Button>
              </Link>
            )}
            <ThemeToggle />
            <LanguageSwitcher />
          </div>
        </div>
      </div>
    </header>
  );
};
