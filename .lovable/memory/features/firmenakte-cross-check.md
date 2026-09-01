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

## Automatic verification (backend commit 733e32b5)
- The normal flow is now the **embedded** result: `job.result.registry_check` or `job.result.corporate_result.registry_check`. The frontend and Edge Function issue **zero automatic requests**; manual cross-check is an explicit fallback only.
- Three fact layers (`CompanyFactLayer`): `extracted_facts` (document evidence, never overwritten), `registry_observations` (Firmenakte — commercial external source), `resolved_verified_facts` (primary view). Automatic corrections are shown explicitly as extracted → resolved.
- Known policy `firmenakte_unique_exact_identity_v1`; unknown future `resolution_reason` values fall back to a generic safe message.
- States: resolved / ambiguous (`unique_company_resolved=false`) / manual review / unavailable (provider failure or `registry_check_available=false`). Nothing is persisted or retried.
- DE localization: FELD, Aktiv/Inaktiv, "Im Dokument nicht vorhanden".
