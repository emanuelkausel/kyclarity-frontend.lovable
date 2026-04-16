import { useEffect } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { Header } from "@/components/Header";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/contexts/LanguageContext";

type Section = "imprint" | "privacy" | "terms";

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
    path.includes("datenschutz") || path.includes("privacy")
      ? "privacy"
      : path.includes("agb") || path.includes("terms")
        ? "terms"
        : "imprint";

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
    // Ensure the active tab is scrolled into view in the horizontal tab bar (mobile)
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>(`[data-state="active"][role="tab"]`);
      el?.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
    });
  }, [location.pathname]);

  const handleTabChange = (value: string) => {
    const path =
      value === "privacy"
        ? de ? "/datenschutz" : "/privacy"
        : value === "terms"
          ? de ? "/agb" : "/terms"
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
          <div className="mb-8 overflow-x-auto pb-1">
            <TabsList className="inline-flex min-w-full sm:grid sm:w-full sm:grid-cols-3 h-auto gap-1">
              <TabsTrigger
                value="imprint"
                className="min-w-[112px] sm:min-w-0 flex-1 text-xs sm:text-sm px-3 sm:px-3 py-2 whitespace-nowrap text-center"
              >
                {de ? "Impressum" : "Imprint"}
              </TabsTrigger>
              <TabsTrigger
                value="privacy"
                className="min-w-[124px] sm:min-w-0 flex-1 text-xs sm:text-sm px-3 sm:px-3 py-2 whitespace-nowrap text-center"
              >
                {de ? "Datenschutz" : "Privacy"}
              </TabsTrigger>
              <TabsTrigger
                value="terms"
                className="min-w-[190px] sm:min-w-0 flex-1 text-xs sm:text-sm px-3 sm:px-3 py-2 whitespace-nowrap text-center"
              >
                {de ? "Nutzungsbedingungen" : "Terms"}
              </TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="imprint">
            {de ? <ImprintDe /> : <ImprintEn />}
          </TabsContent>
          <TabsContent value="privacy">
            {de ? <PrivacyDe /> : <PrivacyEn />}
          </TabsContent>
          <TabsContent value="terms">
            {de ? <TermsDe /> : <TermsEn />}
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
      <p>
        Rechtsgrundlage: Art. 6 Abs. 1 lit. b DSGVO sowie Art. 6 Abs. 1 lit. f
        DSGVO (berechtigtes Interesse an der effizienten Bereitstellung und
        Verbesserung des Dienstes)
      </p>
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

const TermsDe = () => (
  <article>
    <h1 className="text-2xl font-semibold text-foreground mb-6">Nutzungsbedingungen</h1>
    <Section title="1. Geltungsbereich">
      <p>
        Diese Nutzungsbedingungen regeln die Nutzung des Dienstes „KYClarity".
      </p>
      <p>
        Mit der Nutzung des Dienstes erklären Sie sich mit diesen Bedingungen
        einverstanden.
      </p>
    </Section>
    <Section title="2. Leistungsbeschreibung">
      <p>
        KYClarity bietet eine automatisierte Extraktion und Strukturierung von
        Informationen aus hochgeladenen Dokumenten.
      </p>
      <p>
        Die bereitgestellten Ergebnisse dienen ausschließlich der Unterstützung
        und stellen keine rechtliche, finanzielle oder sonstige verbindliche
        Auskunft dar.
      </p>
    </Section>
    <Section title="3. Kein Anspruch auf Richtigkeit">
      <p>
        Die Verarbeitung der Dokumente erfolgt automatisiert unter Einsatz
        technischer Systeme.
      </p>
      <p>
        Es wird keine Gewähr für die Richtigkeit, Vollständigkeit oder
        Aktualität der bereitgestellten Ergebnisse übernommen.
      </p>
    </Section>
    <Section title="4. Nutzerverantwortung">
      <p>Der Nutzer ist allein dafür verantwortlich,</p>
      <p>
        – dass er zur Nutzung, Verarbeitung und Weitergabe der hochgeladenen Daten berechtigt ist<br />
        – dass keine Rechte Dritter verletzt werden<br />
        – dass die hochgeladenen Daten keine gesetzlichen Bestimmungen verletzen<br />
        – dass die Ergebnisse vor ihrer Verwendung eigenständig überprüft werden
      </p>
    </Section>
    <Section title="5. Verarbeitung durch Dritte">
      <p>
        Zur Erbringung des Dienstes werden externe technische Dienstleister
        eingesetzt, insbesondere zur Datenverarbeitung und Analyse.
      </p>
    </Section>
    <Section title="6. Haftungsbeschränkung">
      <p>
        Die Haftung des Anbieters ist ausgeschlossen, soweit gesetzlich
        zulässig.
      </p>
      <p>Insbesondere wird keine Haftung übernommen für:</p>
      <p>
        – die inhaltliche Richtigkeit der Ergebnisse<br />
        – Entscheidungen, die auf Basis der Ergebnisse getroffen werden<br />
        – direkte oder indirekte Schäden, die aus der Nutzung des Dienstes entstehen<br />
        – Datenverluste oder fehlerhafte Verarbeitung
      </p>
      <p>
        Bei leichter Fahrlässigkeit haftet der Anbieter nur bei Verletzung
        wesentlicher Vertragspflichten (Kardinalpflichten) und beschränkt auf
        den typischerweise vorhersehbaren Schaden.
      </p>
    </Section>
    <Section title="7. Verfügbarkeit des Dienstes">
      <p>
        Es besteht kein Anspruch auf eine jederzeitige, ununterbrochene
        Verfügbarkeit des Dienstes.
      </p>
      <p>
        Der Anbieter behält sich vor, den Dienst jederzeit zu ändern,
        einzuschränken oder einzustellen.
      </p>
    </Section>
    <Section title="8. Änderungen der Nutzungsbedingungen">
      <p>
        Der Anbieter behält sich vor, diese Nutzungsbedingungen jederzeit mit
        Wirkung für die Zukunft zu ändern.
      </p>
    </Section>
    <Section title="9. Anwendbares Recht">
      <p>
        Es gilt österreichisches Recht unter Ausschluss der Kollisionsnormen.
      </p>
    </Section>
    <Section title="10. Stand">
      <p>Stand: April 2026</p>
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
      <p>
        Legal basis: Art. 6(1)(b) GDPR and Art. 6(1)(f) GDPR (legitimate
        interest in the efficient provision and improvement of the service)
      </p>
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

const TermsEn = () => (
  <article>
    <h1 className="text-2xl font-semibold text-foreground mb-6">Terms of Service</h1>
    <Section title="1. Scope">
      <p>
        These Terms of Service govern the use of the "KYClarity" service.
      </p>
      <p>By using the service, you agree to these terms.</p>
    </Section>
    <Section title="2. Description of service">
      <p>
        KYClarity provides automated extraction and structuring of information
        from uploaded documents.
      </p>
      <p>
        The results provided are for support purposes only and do not
        constitute legal, financial or any other binding advice.
      </p>
    </Section>
    <Section title="3. No warranty of accuracy">
      <p>
        Documents are processed automatically using technical systems.
      </p>
      <p>
        No warranty is given for the accuracy, completeness or timeliness of
        the results provided.
      </p>
    </Section>
    <Section title="4. User responsibility">
      <p>The user is solely responsible for ensuring that</p>
      <p>
        – they are authorised to use, process and share the uploaded data<br />
        – no rights of third parties are infringed<br />
        – the uploaded data does not violate any legal provisions<br />
        – the results are independently verified before use
      </p>
    </Section>
    <Section title="5. Processing by third parties">
      <p>
        External technical service providers are used to deliver the service,
        in particular for data processing and analysis.
      </p>
    </Section>
    <Section title="6. Limitation of liability">
      <p>
        The provider's liability is excluded to the extent permitted by law.
      </p>
      <p>In particular, no liability is assumed for:</p>
      <p>
        – the substantive accuracy of the results<br />
        – decisions made on the basis of the results<br />
        – direct or indirect damages arising from the use of the service<br />
        – data loss or faulty processing
      </p>
      <p>
        In cases of slight negligence, the provider is only liable for
        breaches of essential contractual obligations (cardinal duties) and
        limited to typically foreseeable damage.
      </p>
    </Section>
    <Section title="7. Availability of the service">
      <p>
        There is no entitlement to the continuous, uninterrupted availability
        of the service.
      </p>
      <p>
        The provider reserves the right to modify, restrict or discontinue
        the service at any time.
      </p>
    </Section>
    <Section title="8. Changes to the Terms of Service">
      <p>
        The provider reserves the right to amend these Terms of Service at
        any time with effect for the future.
      </p>
    </Section>
    <Section title="9. Applicable law">
      <p>
        Austrian law applies, excluding its conflict-of-law rules.
      </p>
    </Section>
    <Section title="10. Last updated">
      <p>April 2026</p>
    </Section>
  </article>
);

export default Legal;
