/**
 * Pure request mapping for the registry-check edge function.
 * Browser input is never spread — every field is copied through an explicit allowlist.
 */

export const MAX_FIELD_LENGTH = 300;
// deno-lint-ignore no-control-regex
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

export type InputField =
  | "company_name"
  | "extracted_registration_number"
  | "lookup_registration_number"
  | "legal_form"
  | "address"
  | "seat"
  | "status";

export const INPUT_FIELDS: InputField[] = [
  "company_name",
  "extracted_registration_number",
  "lookup_registration_number",
  "legal_form",
  "address",
  "seat",
  "status",
];

export type SanitizeResult = { ok: true; value: string | null } | { ok: false };

export function sanitize(value: unknown): SanitizeResult {
  if (value == null) return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false };
  const trimmed = value.trim();
  if (!trimmed) return { ok: true, value: null };
  if (trimmed.length > MAX_FIELD_LENGTH) return { ok: false };
  if (CONTROL_CHARS.test(trimmed)) return { ok: false };
  if (/[<>]/.test(trimmed)) return { ok: false };
  return { ok: true, value: trimmed };
}

/**
 * Validates the *lookup* identifier only. Returns `false` when malformed.
 * The extracted document value is never passed through this function.
 */
export function sanitizeLookupNumber(value: string | null): string | null | false {
  if (!value) return null;
  const cleaned = value.replace(/^fn\s*/i, "").replace(/\s+/g, "");
  if (!/^\d{1,9}[a-zA-Z]$/.test(cleaned)) return false;
  return `${Number(cleaned.slice(0, -1))}${cleaned.slice(-1).toLowerCase()}`;
}

export interface UpstreamBody {
  lookup_registration_number: string | null;
  company: {
    company_name: string | null;
    registration_number: string | null;
    legal_form: string | null;
    address: string | null;
    seat: string | null;
    status: string | null;
    managing_directors: string[];
  };
}

export type BuildResult =
  | { ok: true; body: UpstreamBody }
  | { ok: false; code: "invalid_input" };

export function buildUpstreamBody(parsed: Record<string, unknown>): BuildResult {
  const clean: Record<InputField, string | null> = {
    company_name: null,
    extracted_registration_number: null,
    lookup_registration_number: null,
    legal_form: null,
    address: null,
    seat: null,
    status: null,
  };
  for (const field of INPUT_FIELDS) {
    const result = sanitize(parsed[field]);
    if (!result.ok) return { ok: false, code: "invalid_input" };
    clean[field] = result.value;
  }

  const lookup = sanitizeLookupNumber(clean.lookup_registration_number);
  if (lookup === false) return { ok: false, code: "invalid_input" };
  if (!clean.company_name && !lookup) return { ok: false, code: "invalid_input" };

  return {
    ok: true,
    body: {
      lookup_registration_number: lookup,
      company: {
        company_name: clean.company_name,
        // Original extracted evidence — forwarded verbatim, never normalized.
        registration_number: clean.extracted_registration_number,
        legal_form: clean.legal_form,
        address: clean.address,
        seat: clean.seat,
        status: clean.status,
        managing_directors: [],
      },
    },
  };
}
