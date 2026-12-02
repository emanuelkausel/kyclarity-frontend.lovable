// Display-only localisation of known backend labels. Values are never
// rewritten in the data/exports; unknown values are shown verbatim.
type Lang = "de" | "en";

const SOURCE_LABELS: Record<string, { de: string; en: string }> = {
  "austrian commercial register excerpt": { de: "Firmenbuchauszug (Österreich)", en: "Austrian commercial register excerpt" },
  "commercial register excerpt": { de: "Firmenbuchauszug", en: "Commercial register excerpt" },
  "german commercial register excerpt": { de: "Handelsregisterauszug (Deutschland)", en: "German commercial register excerpt" },
  "shareholder list": { de: "Gesellschafterliste", en: "Shareholder list" },
  "articles of association": { de: "Gesellschaftsvertrag", en: "Articles of association" },
};

export function localizeSourceLabel(label: string | null | undefined, lang: Lang): string | null {
  if (!label) return null;
  const hit = SOURCE_LABELS[label.trim().toLowerCase()];
  return hit ? hit[lang] : label;
}

const COUNTRIES: Record<string, { de: string; en: string }> = {
  austria: { de: "Österreich", en: "Austria" }, at: { de: "Österreich", en: "Austria" }, aut: { de: "Österreich", en: "Austria" },
  germany: { de: "Deutschland", en: "Germany" }, de: { de: "Deutschland", en: "Germany" }, deu: { de: "Deutschland", en: "Germany" },
  switzerland: { de: "Schweiz", en: "Switzerland" }, ch: { de: "Schweiz", en: "Switzerland" }, che: { de: "Schweiz", en: "Switzerland" },
  liechtenstein: { de: "Liechtenstein", en: "Liechtenstein" }, li: { de: "Liechtenstein", en: "Liechtenstein" },
  italy: { de: "Italien", en: "Italy" }, it: { de: "Italien", en: "Italy" },
  netherlands: { de: "Niederlande", en: "Netherlands" }, nl: { de: "Niederlande", en: "Netherlands" },
  luxembourg: { de: "Luxemburg", en: "Luxembourg" }, lu: { de: "Luxemburg", en: "Luxembourg" },
};

export function localizeCountry(value: string | null | undefined, lang: Lang): string | null {
  if (!value) return null;
  const hit = COUNTRIES[value.trim().toLowerCase()];
  return hit ? hit[lang] : value;
}

const CONFIDENCE: Record<string, { de: string; en: string }> = {
  high: { de: "hoch", en: "high" }, medium: { de: "mittel", en: "medium" }, low: { de: "niedrig", en: "low" },
};
export function localizeConfidence(value: string | null | undefined, lang: Lang): string | null {
  if (!value) return null;
  return CONFIDENCE[value.toLowerCase()]?.[lang] ?? value;
}

/**
 * An address string is flagged (never changed) when it starts with a lone
 * letter/fragment before the first comma, e.g. "T, Schreibergasse, …", or
 * contains empty comma segments. Such strings need a check against the source.
 */
export function isSuspectAddress(value: string | null | undefined): boolean {
  if (!value) return false;
  const v = value.trim();
  return /^[\p{L}]{1,2}\s*,/u.test(v) || /,\s*,/.test(v);
}
