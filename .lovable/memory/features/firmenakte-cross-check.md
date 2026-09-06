---
name: Firmenakte cross-check
description: Automatic embedded Austrian company verification with an explicit user-triggered registry-check fallback; Firmenakte is a commercial source, never "official Firmenbuch"
type: feature
---

- Manual fallback UI: `src/components/FirmenakteCrossCheckCard.tsx` — title
  "Firmenakte-Quercheck" / "Firmenakte cross-check", source label always
  "Firmenakte – kommerzielle externe Datenquelle" / "commercial external data
  source". Never call it Firmenbuch-Abgleich or official registry.
- The manual fallback only runs on a deliberate button click. No automatic call on upload, render,
  extraction completion, navigation, or company change. Manual state is bound to
  a deterministic fingerprint of the complete normalized request subject
  (contract/version, target, document, company fields and managing directors);
  any material subject change synchronously hides the old result and
  aborts/invalidate the old request.
- Flow: browser → authenticated `registry-check` edge function (validates
  Supabase JWT, JWT terminates there) → KYClarity `POST /registry/at/check` with
  server-side `X-API-Key` (`KYCLARITY_API_KEY`, `KYCLARITY_BACKEND_URL`).
  `FIRMENAKTE_API_KEY` lives only in the KYClarity backend.
- The browser sends an explicit `registry_contract_version` discriminator and
  includes it in the request fingerprint. Edge requires it to match
  `KYCLARITY_REGISTRY_CONTRACT_VERSION` (default `current-v2`), strips it, and
  then builds the closed allowlist backend envelope; a mismatch fails as
  `not_configured` before any provider request. A deliberately paired Legacy
  deployment sets both `VITE_KYCLARITY_REGISTRY_CONTRACT_VERSION` and the Edge
  variable to `legacy-v1`, and sends `lookup_registration_number` plus
  `company`; Current additionally sends the four explicit target/document scope
  aliases. Upstream 401/403/422/429 are forwarded; provider outcomes stay
  HTTP 200.
- `suggested_enrichments` is always empty for Firmenakte — never offer
  accept/replace/merge. Extraction results are never mutated. Managing directors
  are mapped and rendered as a comparison row; an empty observed list is not
  presented as verified absence.
- Two separate registration numbers: `company.registration_number` = read-only
  extracted document value (never normalized/mutated);
  `lookup_registration_number` = editable identifier used only for the
  Firmenakte lookup (canonical 1–9 digits + 1 letter). Backend falls back to the
  company value when lookup is absent.
- Extraction Current/Legacy and registry-wire Current/Legacy are distinct,
  explicit closed branches. The pinned backend and browser default to
  `current-v2`, including for an unscoped Legacy extraction subject. Current
  extraction subjects come only from the selected target's materialized
  `registry_subject` and require the Current registry wire contract; Legacy
  extraction uses only its explicitly resolved single target and may use an
  explicitly paired `legacy-v1` deployment. There is no first-company or name
  heuristic.
- Current scope is bound to the exact active `target_scope_id` and
  selected/uniquely resolved `source_document_id` (or `null` when the contract
  permits it). Embedded registry results are displayed only when their
  target/document binding matches that active subject; mismatched or
  Legacy-in-Current results are quarantined.
- Results live in component state only — never persisted, logged, or sent to
  analytics.
- Pure logic + tests: `src/lib/firmenakte.ts`, `src/lib/firmenakte.test.ts`;
  types in `src/lib/firmenakteTypes.ts`; API call in `src/lib/firmenakteApi.ts`.

## Automatic verification (backend commit 2bdd3bc725cfa4367fed5668d3c0a4bcdb7428c7)

- The normal flow is the **embedded** result: `job.result.registry_check` or
  `job.result.corporate_result.registry_check`. The frontend and Edge Function
  issue **zero automatic requests**; the Firmenakte button starts a separate,
  deliberate user-triggered check and is not an automatic provider request.
- Three fact layers (`CompanyFactLayer`): `extracted_facts` (document evidence,
  never overwritten), `registry_observations` (Firmenakte — commercial external
  source), `resolved_verified_facts` (primary view). Automatic corrections are
  shown explicitly as extracted → resolved.
- Known policy `firmenakte_unique_exact_identity_v1`; the Current contract is
  closed and rejects unknown `resolution_reason` values instead of accepting or
  displaying a fallback value.
- States: resolved / ambiguous (`unique_company_resolved=false`) / manual review
  / unavailable (provider failure or `registry_check_available=false`). The
  frontend performs no automatic provider retry or fact write-back; the embedded
  result is retained only as part of the bounded extraction-job result.
- DE localization: FELD, Aktiv/Inaktiv, "Im Dokument nicht vorhanden".
