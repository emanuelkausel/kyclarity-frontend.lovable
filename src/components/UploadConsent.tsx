import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { Link } from "react-router-dom";
import { useLanguage } from "@/contexts/LanguageContext";

interface UploadConsentProps {
  dataResponsibility: boolean;
  aiAcknowledgement: boolean;
  onChange: (next: { dataResponsibility: boolean; aiAcknowledgement: boolean }) => void;
}

export const UploadConsent = ({
  dataResponsibility,
  aiAcknowledgement,
  onChange,
}: UploadConsentProps) => {
  const { language } = useLanguage();
  const de = language === "de";

  return (
    <Card className="p-4 space-y-3 border-primary/20 bg-primary/5">
      <p className="text-xs font-medium text-foreground">
        {de
          ? "Vor dem Hochladen bitte bestätigen:"
          : "Before uploading, please confirm:"}
      </p>

      <div className="flex items-start gap-2">
        <Checkbox
          id="consent-data-responsibility"
          checked={dataResponsibility}
          onCheckedChange={(v) =>
            onChange({ dataResponsibility: v === true, aiAcknowledgement })
          }
          className="mt-0.5"
        />
        <Label
          htmlFor="consent-data-responsibility"
          className="text-xs leading-relaxed text-muted-foreground font-normal cursor-pointer"
        >
          {de
            ? "Ich bestätige, dass ich berechtigt bin, die hochgeladenen Daten zu verarbeiten und an Dritte (z. B. technische Dienstleister) weiterzugeben."
            : "I confirm that I am authorised to process the uploaded data and to share it with third parties (e.g. technical service providers)."}
        </Label>
      </div>

      <div className="flex items-start gap-2">
        <Checkbox
          id="consent-ai"
          checked={aiAcknowledgement}
          onCheckedChange={(v) =>
            onChange({ dataResponsibility, aiAcknowledgement: v === true })
          }
          className="mt-0.5"
        />
        <Label
          htmlFor="consent-ai"
          className="text-xs leading-relaxed text-muted-foreground font-normal cursor-pointer"
        >
          {de ? (
            <>
              Mir ist bekannt, dass die Verarbeitung unter Einsatz externer
              Dienstleister (z.&nbsp;B. KI-Services) erfolgt. Details siehe{" "}
              <Link
                to="/datenschutz"
                target="_blank"
                className="underline hover:text-foreground"
              >
                Datenschutzerklärung
              </Link>
              .
            </>
          ) : (
            <>
              I acknowledge that processing involves external service providers
              (e.g. AI services). See the{" "}
              <Link
                to="/privacy"
                target="_blank"
                className="underline hover:text-foreground"
              >
                Privacy Policy
              </Link>{" "}
              for details.
            </>
          )}
        </Label>
      </div>
    </Card>
  );
};
