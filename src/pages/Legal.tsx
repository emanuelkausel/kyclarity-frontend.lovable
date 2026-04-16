import { useEffect } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { Header } from "@/components/Header";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/contexts/LanguageContext";

type Section = "imprint" | "privacy";

const OWNER = {
  name: "Emanuel Kausel",
  street: "Albertgasse 8/15",
  city: "1080 Wien",
  country: { de: "Österreich", en: "Austria" },
  email: "emanuel.kausel@gmail.com",
  activity: { de: "IT-Dienstleistungen / Software", en: "IT services / software" },
};

const Legal = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { language } = useLanguage();
  const de = language === "de";

  const path = location.pathname.toLowerCase();
  const active: Section =
    path.includes("datenschutz") || path.includes("privacy") ? "privacy" : "imprint";

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  }, [location.pathname]);

  const handleTabChange = (value: string) => {
    const path =
      value === "privacy"
        ? de ? "/datenschutz" : "/privacy"
        : de ? "/impressum" : "/imprint";
    navigate(path);
  };

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="container mx-auto px-6 py-10 max-w-3xl">
        <Link to="/">
          <Button variant="ghost" size="sm" className="mb-6 gap-1.5">
            <ArrowLeft className="w-4 h-4" />
            {de ? "Zurück" : "Back"}
          </Button>
        </Link>

        <Tabs value={active} onValueChange={handleTabChange} className="w-full">
          <TabsList className="grid w-full grid-cols-2 mb-8">
            <TabsTrigger value="imprint">{de ? "Impressum" : "Imprint"}</TabsTrigger>
            <TabsTrigger value="privacy">
              {de ? "Datenschutz" : "Privacy Policy"}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="imprint">
            {de ? <ImprintDe /> : <ImprintEn />}
          </TabsContent>
          <TabsContent value="privacy">
            {de ? <PrivacyDe /> : <PrivacyEn />}
          </TabsContent>
        </Tabs>
      </main>
    </div>
  );
};

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="mb-8">
    <h2 className="text-lg font-semibold text-foreground mb-2">{title}</h2>
    <div className="text-sm text-muted-foreground leading-relaxed space-y-2">
      {children}
    </div>
  </section>
);

/* ───────────────────────── DE ───────────────────────── */

const ImprintDe = () => (
  <article>
    <h1 className="text-2xl font-semibold text-foreground mb-6">Impressum</h1>
    <Section title="Angaben gemäß § 5 ECG / § 25 MedienG">
      <p>{OWNER.name}</p>
      <p>{OWNER.street}</p>
      <p>{OWNER.city}, {OWNER.country.de}</p>
    </Section>
    <Section title="Kontakt">
      <p>E-Mail: <a href={`mailto:${OWNER.email}`} className="underline hover:text-foreground">{OWNER.email}</a></p>
    </Section>
    <Section title="Unternehmensgegenstand">
      <p>{OWNER.activity.de}</p>
    </Section>
    <Section title="Anwendbare Rechtsvorschriften">
      <p>E-Commerce-Gesetz (ECG), Mediengesetz (MedienG), Gewerbeordnung (GewO), abrufbar unter <a href="https://www.ris.bka.gv.at" target="_blank" rel="noreferrer" className="underline hover:text-foreground">ris.bka.gv.at</a>.</p>
    </Section>
    <Section title="Online-Streitbeilegung">
      <p>
        Die Europäische Kommission stellt eine Plattform zur Online-Streitbeilegung
        (OS) bereit:{" "}
        <a href="https://ec.europa.eu/consumers/odr" target="_blank" rel="noreferrer" className="underline hover:text-foreground">
          ec.europa.eu/consumers/odr
        </a>. Wir sind nicht verpflichtet und nicht bereit, an einem Streitbeilegungsverfahren
        vor einer Verbraucherschlichtungsstelle teilzunehmen.
      </p>
    </Section>
    <Section title="Haftungsausschluss">
      <p>
        Die Inhalte dieser Website wurden mit größter Sorgfalt erstellt. Für die
        Richtigkeit, Vollständigkeit und Aktualität der Inhalte kann jedoch keine
        Gewähr übernommen werden. Für Inhalte externer Links sind ausschließlich deren
        Betreiber verantwortlich.
      </p>
    </Section>
  </article>
);

const PrivacyDe = () => (
  <article>
    <h1 className="text-2xl font-semibold text-foreground mb-6">Datenschutzerklärung</h1>
    <Section title="1. Verantwortlicher">
      <p>{OWNER.name}, {OWNER.street}, {OWNER.city}, {OWNER.country.de}</p>
      <p>E-Mail: <a href={`mailto:${OWNER.email}`} className="underline hover:text-foreground">{OWNER.email}</a></p>
    </Section>
    <Section title="2. Allgemeines">
      <p>
        Wir verarbeiten personenbezogene Daten ausschließlich im Einklang mit der
        Datenschutz-Grundverordnung (DSGVO) und dem österreichischen
        Datenschutzgesetz (DSG). Diese Erklärung informiert über Art, Umfang und
        Zweck der Verarbeitung sowie über Ihre Rechte als betroffene Person.
      </p>
    </Section>
    <Section title="3. Registrierung & Benutzerkonten">
      <p>
        Wenn Sie ein Konto anlegen, verarbeiten wir Ihre E-Mail-Adresse, ein
        gehashtes Passwort sowie optional Ihren Namen und Firmennamen. Die
        Verarbeitung erfolgt zur Erfüllung des Nutzungsvertrags
        (Art. 6 Abs. 1 lit. b DSGVO) sowie zur Bereitstellung gesicherter
        Download-/Export-Funktionen.
      </p>
      <p>
        Hosting der Authentifizierungs- und Benutzerdaten: Lovable Cloud
        (Supabase). Daten werden in der EU gespeichert.
      </p>
    </Section>
    <Section title="4. Dokumenten-Verarbeitung (KYClarity Backend)">
      <p>
        Hochgeladene Dokumente werden ausschließlich zur Extraktion strukturierter
        KYC-Daten verarbeitet und unmittelbar nach Abschluss der Analyse aus dem
        Speicher gelöscht. Eine dauerhafte Speicherung der Originaldokumente
        erfolgt nicht. Rechtsgrundlage: Art. 6 Abs. 1 lit. b DSGVO (Vertragserfüllung).
      </p>
    </Section>
    <Section title="5. Server-Logfiles">
      <p>
        Beim Aufruf der Website werden technisch notwendige Daten (IP-Adresse,
        Datum/Uhrzeit, User-Agent) durch unseren Hosting-Provider verarbeitet.
        Rechtsgrundlage: Art. 6 Abs. 1 lit. f DSGVO (berechtigtes Interesse an
        Sicherheit und Stabilität des Dienstes).
      </p>
    </Section>
    <Section title="6. Cookies & Tracking">
      <p>
        Die Anwendung verwendet ausschließlich technisch notwendige Cookies bzw.
        Local-Storage-Einträge zur Aufrechterhaltung der Sitzung
        (Authentifizierung, Spracheinstellung). Es findet kein Tracking, keine
        Profilbildung und keine Übermittlung an Werbenetzwerke statt.
      </p>
    </Section>
    <Section title="7. Empfänger / Auftragsverarbeiter">
      <p>
        – Lovable Cloud (Supabase) – Hosting, Authentifizierung, Datenbank.<br />
        – KYClarity Backend – Dokumenten-Extraktion (ephemerer Speicher).<br />
        Mit allen Auftragsverarbeitern bestehen Verträge gemäß Art. 28 DSGVO.
      </p>
    </Section>
    <Section title="8. Speicherdauer">
      <p>
        Account-Daten werden bis zur Löschung des Kontos gespeichert. Hochgeladene
        Dokumente werden unmittelbar nach der Verarbeitung gelöscht. Logfiles
        werden nach maximal 30 Tagen anonymisiert oder gelöscht.
      </p>
    </Section>
    <Section title="9. Ihre Rechte">
      <p>
        Sie haben jederzeit das Recht auf Auskunft (Art. 15), Berichtigung
        (Art. 16), Löschung (Art. 17), Einschränkung der Verarbeitung (Art. 18),
        Datenübertragbarkeit (Art. 20) und Widerspruch (Art. 21 DSGVO). Anfragen
        richten Sie bitte an{" "}
        <a href={`mailto:${OWNER.email}`} className="underline hover:text-foreground">{OWNER.email}</a>.
      </p>
      <p>
        Beschwerderecht bei der Aufsichtsbehörde: Österreichische Datenschutzbehörde,
        Barichgasse 40–42, 1030 Wien,{" "}
        <a href="https://www.dsb.gv.at" target="_blank" rel="noreferrer" className="underline hover:text-foreground">dsb.gv.at</a>.
      </p>
    </Section>
    <Section title="10. Aktualität">
      <p>Stand: April 2026.</p>
    </Section>
  </article>
);

/* ───────────────────────── EN ───────────────────────── */

const ImprintEn = () => (
  <article>
    <h1 className="text-2xl font-semibold text-foreground mb-6">Imprint</h1>
    <Section title="Information pursuant to § 5 ECG / § 25 MedienG (Austria)">
      <p>{OWNER.name}</p>
      <p>{OWNER.street}</p>
      <p>{OWNER.city}, {OWNER.country.en}</p>
    </Section>
    <Section title="Contact">
      <p>Email: <a href={`mailto:${OWNER.email}`} className="underline hover:text-foreground">{OWNER.email}</a></p>
    </Section>
    <Section title="Business activity">
      <p>{OWNER.activity.en}</p>
    </Section>
    <Section title="Applicable law">
      <p>Austrian E-Commerce Act (ECG), Media Act (MedienG), Trade Regulation Act (GewO), available at <a href="https://www.ris.bka.gv.at" target="_blank" rel="noreferrer" className="underline hover:text-foreground">ris.bka.gv.at</a>.</p>
    </Section>
    <Section title="Online dispute resolution">
      <p>
        The European Commission provides an Online Dispute Resolution (ODR)
        platform:{" "}
        <a href="https://ec.europa.eu/consumers/odr" target="_blank" rel="noreferrer" className="underline hover:text-foreground">
          ec.europa.eu/consumers/odr
        </a>. We are neither obliged nor willing to participate in dispute
        resolution proceedings before a consumer arbitration board.
      </p>
    </Section>
    <Section title="Disclaimer">
      <p>
        The contents of this website have been compiled with the utmost care.
        However, no liability is assumed for the accuracy, completeness or
        timeliness of the content. The operators of linked external sites are
        solely responsible for their content.
      </p>
    </Section>
  </article>
);

const PrivacyEn = () => (
  <article>
    <h1 className="text-2xl font-semibold text-foreground mb-6">Privacy Policy</h1>
    <Section title="1. Controller">
      <p>{OWNER.name}, {OWNER.street}, {OWNER.city}, {OWNER.country.en}</p>
      <p>Email: <a href={`mailto:${OWNER.email}`} className="underline hover:text-foreground">{OWNER.email}</a></p>
    </Section>
    <Section title="2. General">
      <p>
        We process personal data exclusively in accordance with the General Data
        Protection Regulation (GDPR) and the Austrian Data Protection Act (DSG).
        This statement informs you about the type, scope and purpose of
        processing as well as your rights as a data subject.
      </p>
    </Section>
    <Section title="3. Registration & user accounts">
      <p>
        When you create an account, we process your email address, a hashed
        password and optionally your name and company name. Processing is based
        on the performance of the user agreement (Art. 6(1)(b) GDPR) and to
        provide gated download/export functionality.
      </p>
      <p>
        Hosting of authentication and user data: Lovable Cloud (Supabase). Data
        is stored within the EU.
      </p>
    </Section>
    <Section title="4. Document processing (KYClarity backend)">
      <p>
        Uploaded documents are processed solely to extract structured KYC data
        and are deleted from storage immediately after the analysis is
        completed. Original documents are not stored permanently. Legal basis:
        Art. 6(1)(b) GDPR (performance of contract).
      </p>
    </Section>
    <Section title="5. Server log files">
      <p>
        When you access the website, technically required data (IP address,
        date/time, user agent) is processed by our hosting provider. Legal
        basis: Art. 6(1)(f) GDPR (legitimate interest in security and stability
        of the service).
      </p>
    </Section>
    <Section title="6. Cookies & tracking">
      <p>
        The application uses only technically necessary cookies and local
        storage entries to maintain the session (authentication, language
        preference). No tracking, no profiling and no transfer to advertising
        networks takes place.
      </p>
    </Section>
    <Section title="7. Recipients / processors">
      <p>
        – Lovable Cloud (Supabase) – hosting, authentication, database.<br />
        – KYClarity backend – document extraction (ephemeral storage).<br />
        Data processing agreements pursuant to Art. 28 GDPR are in place with
        all processors.
      </p>
    </Section>
    <Section title="8. Retention period">
      <p>
        Account data is stored until the account is deleted. Uploaded documents
        are deleted immediately after processing. Log files are anonymised or
        deleted after a maximum of 30 days.
      </p>
    </Section>
    <Section title="9. Your rights">
      <p>
        You have the right at any time to access (Art. 15), rectification
        (Art. 16), erasure (Art. 17), restriction of processing (Art. 18), data
        portability (Art. 20) and objection (Art. 21 GDPR). Please send
        requests to{" "}
        <a href={`mailto:${OWNER.email}`} className="underline hover:text-foreground">{OWNER.email}</a>.
      </p>
      <p>
        Right to lodge a complaint with the supervisory authority: Austrian
        Data Protection Authority, Barichgasse 40–42, 1030 Vienna,{" "}
        <a href="https://www.dsb.gv.at" target="_blank" rel="noreferrer" className="underline hover:text-foreground">dsb.gv.at</a>.
      </p>
    </Section>
    <Section title="10. Last updated">
      <p>April 2026.</p>
    </Section>
  </article>
);

export default Legal;
