---
name: Firmenakte cross-check
description: Manual, user-triggered Austrian company cross-check via registry-check edge function; Firmenakte is a commercial source, never "official Firmenbuch"
type: feature
---
- UI: `src/components/FirmenakteCrossCheckCard.tsx` — title "Firmenakte-Quercheck" / "Firmenakte cross-check", source label always "Firmenakte – kommerzielle externe Datenquelle" / "commercial external data source". Never call it Firmenbuch-Abgleich or official registry.
- Only runs on a deliberate button click. No automatic call on upload, render, extraction completion, navigation, or company change. Result cleared when target/extraction changes.
- Flow: browser → authenticated `registry-check` edge function (validates Supabase JWT, JWT terminates there) → KYClarity `POST /registry/at/check` with server-side `X-API-Key` (`KYCLARITY_API_KEY`, `KYCLARITY_BACKEND_URL`). `FIRMENAKTE_API_KEY` lives only in the KYClarity backend.
- Edge function forwards only an allowlisted `{ company: {...} }` body; browser input is never spread. Upstream 401/403/422/429 are forwarded; provider outcomes stay HTTP 200.
- `suggested_enrichments` is always empty for Firmenakte — never offer accept/replace/merge. Extraction results are never mutated. Empty `managing_directors` is not verified absence.
- Two separate registration numbers: `company.registration_number` = read-only extracted document value (never normalized/mutated); `lookup_registration_number` = editable identifier used only for the Firmenakte lookup (canonical 1–9 digits + 1 letter). Backend falls back to the company value when lookup is absent.
- Managing directors are unsupported/unmapped: no row, no empty state, no "no directors reported" disclaimer.
- Results live in component state only — never persisted, logged, or sent to analytics.
- Pure logic + tests: `src/lib/firmenakte.ts`, `src/lib/firmenakte.test.ts`; types in `src/lib/firmenakteTypes.ts`; API call in `src/lib/firmenakteApi.ts`.
