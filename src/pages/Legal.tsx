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
      <p>Bei der Erstellung eines Kontos verarbeiten wir:</p>
      <p>
        – E-Mail-Adresse<br />
        – gehashtes Passwort<br />
        – optional Name und Firmenname
      </p>
      <p>Zweck: Bereitstellung des Dienstes</p>
      <p>Rechtsgrundlage: Art. 6 Abs. 1 lit. b DSGVO</p>
      <p>Hosting und Authentifizierung erfolgen über Supabase.</p>
    </Section>
    <Section title="4. Dokumenten-Verarbeitung (KYClarity Backend)">
      <p>
        Hochgeladene Dokumente werden zur automatisierten Extraktion
        strukturierter Informationen verarbeitet.
      </p>
      <p>Die Verarbeitung erfolgt:</p>
      <p>
        – ausschließlich zweckgebunden<br />
        – mit temporärer (ephemerer) Speicherung für die Dauer der Verarbeitung
      </p>
      <p>Eine dauerhafte Speicherung der Originaldokumente erfolgt nicht.</p>
      <p>Zur Verarbeitung wird ein externer Dienst eingesetzt:</p>
      <p>– OpenAI (KI-gestützte Datenextraktion)</p>
      <p>
        Dabei kann es zu einer Übermittlung personenbezogener Daten in
        Drittländer (insbesondere USA) kommen. Die Übermittlung erfolgt auf
        Grundlage von Standardvertragsklauseln gemäß Art. 46 DSGVO.
      </p>
      <p>
        <strong className="text-foreground">Hinweis:</strong> Der Nutzer ist
        dafür verantwortlich, dass er zur Übermittlung und Verarbeitung der in
        den Dokumenten enthaltenen Daten berechtigt ist.
      </p>
      <p>Rechtsgrundlage: Art. 6 Abs. 1 lit. b DSGVO</p>
      <p>
        Es kann nicht ausgeschlossen werden, dass die hochgeladenen Dokumente
        auch besondere Kategorien personenbezogener Daten im Sinne des Art. 9
        DSGVO enthalten.
      </p>
    </Section>
    <Section title="5. Server- und Applikations-Logfiles">
      <p>
        Zur Sicherstellung von Betrieb, Sicherheit und Stabilität werden
        technische Daten verarbeitet:
      </p>
      <p>
        – IP-Adresse<br />
        – Zeitstempel<br />
        – User-Agent<br />
        – technische Metadaten
      </p>
      <p>Diese Daten werden nicht zur Profilbildung verwendet.</p>
      <p>Rechtsgrundlage: Art. 6 Abs. 1 lit. f DSGVO</p>
    </Section>
    <Section title="6. Cookies & Local Storage">
      <p>
        Es werden ausschließlich technisch notwendige Cookies bzw.
        Local-Storage-Einträge verwendet:
      </p>
      <p>
        – Authentifizierung<br />
        – Sitzungsverwaltung<br />
        – Spracheinstellungen
      </p>
      <p>Es erfolgt kein Tracking und keine Weitergabe an Werbenetzwerke.</p>
    </Section>
    <Section title="7. Empfänger / Auftragsverarbeiter">
      <p>Zur Bereitstellung des Dienstes setzen wir folgende Auftragsverarbeiter ein:</p>
      <p>
        – Supabase – Hosting, Authentifizierung, Datenbank<br />
        – OpenAI – KI-gestützte Dokumentenverarbeitung
      </p>
      <p>Mit den Dienstleistern bestehen Vereinbarungen gemäß Art. 28 DSGVO.</p>
    </Section>
    <Section title="8. Speicherdauer">
      <p>
        – Account-Daten: bis zur Löschung des Kontos<br />
        – Dokumente: nur temporär während der Verarbeitung<br />
        – Logfiles: maximal 30 Tage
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
      <p>When you create an account, we process:</p>
      <p>
        – email address<br />
        – hashed password<br />
        – optionally name and company name
      </p>
      <p>Purpose: provision of the service</p>
      <p>Legal basis: Art. 6(1)(b) GDPR</p>
      <p>Hosting and authentication are provided via Supabase.</p>
    </Section>
    <Section title="4. Document processing (KYClarity backend)">
      <p>
        Uploaded documents are processed for the automated extraction of
        structured information.
      </p>
      <p>Processing is carried out:</p>
      <p>
        – strictly purpose-bound<br />
        – with temporary (ephemeral) storage for the duration of processing
      </p>
      <p>Original documents are not stored permanently.</p>
      <p>An external service is used for processing:</p>
      <p>– OpenAI (AI-supported data extraction)</p>
      <p>
        This may involve the transfer of personal data to third countries (in
        particular the USA). Such transfers are based on Standard Contractual
        Clauses pursuant to Art. 46 GDPR.
      </p>
      <p>
        <strong className="text-foreground">Note:</strong> The user is
        responsible for ensuring that they are authorised to transmit and
        process the data contained in the uploaded documents.
      </p>
      <p>Legal basis: Art. 6(1)(b) GDPR</p>
      <p>
        It cannot be ruled out that uploaded documents may also contain special
        categories of personal data within the meaning of Art. 9 GDPR.
      </p>
    </Section>
    <Section title="5. Server and application log files">
      <p>
        To ensure operation, security and stability, technical data is
        processed:
      </p>
      <p>
        – IP address<br />
        – timestamp<br />
        – user agent<br />
        – technical metadata
      </p>
      <p>This data is not used for profiling.</p>
      <p>Legal basis: Art. 6(1)(f) GDPR</p>
    </Section>
    <Section title="6. Cookies & local storage">
      <p>
        Only technically necessary cookies and local storage entries are used:
      </p>
      <p>
        – authentication<br />
        – session management<br />
        – language preferences
      </p>
      <p>No tracking and no transfer to advertising networks takes place.</p>
    </Section>
    <Section title="7. Recipients / processors">
      <p>To provide the service, we use the following processors:</p>
      <p>
        – Supabase – hosting, authentication, database<br />
        – OpenAI – AI-supported document processing
      </p>
      <p>Data processing agreements pursuant to Art. 28 GDPR are in place with these providers.</p>
    </Section>
    <Section title="_remove_me_">
      <p></p>
      <p>Data processing agreements pursuant to Art. 28 GDPR are in place with these providers.</p>
      <p>
        The use of OpenAI may involve the transfer of personal data to third countries
        (in particular the USA). Such transfers are based on Standard Contractual Clauses
        pursuant to Art. 46 GDPR.
      </p>
    </Section>
    <Section title="8. Retention period">
      <p>
        – Account data: until the account is deleted<br />
        – Documents: only temporarily during processing<br />
        – Log files: a maximum of 30 days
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
