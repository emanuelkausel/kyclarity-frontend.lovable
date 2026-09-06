# Memory: index.md

Updated: 2026-09-04

# Project Memory

## Core

- **Design**: B2B SaaS minimal (Stripe/Linear). Slate gray, blue accents,
  privacy-safe system font stack (`ui-sans-serif`, `system-ui`, `-apple-system`,
  `BlinkMacSystemFont`, `Segoe UI`, `sans-serif`); no external font request.
- **Org Chart**: Custom hybrid (`src/components/OrgChart.tsx`) with HTML cards +
  SVG paths. No external chart libraries.
- **Data Policy**: Frontend is a pure viewer. Do not normalize backend
  data/typos. All API and JSON-import results pass through the strict
  Current/Legacy contract adapter (`src/lib/extractionContract.ts`,
  `src/lib/extractionAdapter.ts`).
- **Uncertainty Guard**: Never render a clean organigram when backend signals
  ambiguity / low confidence / noisy chart survivors. See
  `mem://features/uncertainty-rendering-guard`.
- **Download Gate**: All downloads/exports (JSON, PNG, PDF, PPTX) require login;
  admins (`has_role(uid,'admin')`) bypass. See
  `mem://features/download-gate-auth`.
- **Constraints**: `jspdf` MUST be `4.2.1`, `react-router-dom` MUST be `7.18.3`,
  `vite` MUST be `6.4.3`, `vitest` MUST be `3.2.6`, and `framer-motion` MUST be
  `10.18.0` (React 18 compat). React lifecycle tests use the matching
  `react-test-renderer` and `@types/react-test-renderer` `18.3.1` dev
  dependencies.
- **Package managers**: `package-lock.json` is the npm lockfile and text
  `bun.lock` is the Bun lockfile; both must match `package.json` dependency
  sections and direct versions. Do not restore legacy `bun.lockb`.
- **Target scope**: Multi-target state, graph, UBO, quality and registry data
  are selected exclusively by `target_scope_id`; document scope is explicit or
  uniquely determined, never inferred from the first company.
- **Storage**: Ephemeral only. `extract-uploads` and the extraction-job cleanup
  queue are service-role-only/default-deny. Terminal payload retention is 15
  minutes for completed jobs and 5 minutes for other terminal states; ownerless
  payloads are minimized immediately. A payload-free, owner-bound idempotency
  tombstone remains for two hours from the terminal timestamp and is then
  purged; it retains only opaque identifiers, intent digest, technical status,
  timestamps and the minimum authentication/idempotency metadata.
- **Async jobs**: Before upload, the browser persists a user-bound technical-only
  resume reference containing a UUID client request key, a deterministic
  non-sensitive intent digest and timing/job identifiers. The server reserves
  exactly one row per `(user_id, client_request_id)` and rejects digest conflicts.
  The start handler generates a canonical lowercase UUIDv4 before reservation;
  the database either reserves that public ID or returns the original ID for a
  replay. The same ID becomes the backend `X-Job-ID`, paired with the same
  `X-Upload-Intent-Digest`; `X-Request-ID` remains correlation only. Upload
  completion and dispatch ownership use compare-and-set transitions, so a lost
  start or backend-202 response is retried/resolved with the identical backend
  ID and never creates a second logical job. Partial uploads cannot dispatch and
  a protected scheduler expires proven pre-POST remnants for cleanup. Reloads and later tabs
  resume with the original absolute observation deadline after authentication;
  sign-out and authoritative terminal states clear the local reference, while an
  account mismatch makes it unusable. Transport failures, offline/hidden tabs
  and a local deadline remain non-terminal (`status_unknown`), retain the
  reference and can be retried via online/visibility/manual wake-up; HTTP,
  parsing and schema failures likewise cannot invent a terminal server state.
  Owner checks remain mandatory even when resolving a lost response by client
  request key. A pre-POST row is recoverable through browser-independent
  reconciliation: the backend either has never seen its deterministic ID, in
  which case the identical POST is safe, or has atomically reserved it, in which
  case GET/replay resolves the same job. Backend terminal rows are never deleted
  and recreated by replay. After result cleanup, authenticated GET/replay returns
  a standardized `job_result_expired` tombstone with the original terminal
  status; a truly unknown ID remains `404`. Each browser poll reads the latest
  in-memory Supabase session token and all extraction HTTP calls have abortable
  deadlines, response-size caps and direct clock checks around synchronous
  parsing. One ASCII filename (extension preserved within 180 characters) and
  one backend-allowlisted MIME are shared by the intent digest, multipart wire,
  Storage object and backend upload. Start, process, cleanup and scheduler share
  absolute handler budgets of at most 120 seconds (status: 15 seconds;
  registry-check: 50 seconds), with external work ending before dedicated
  persistence reserves; `pg_net` uses 125 seconds, below the 150-second platform
  limit. Scheduler reconciliation atomically claims at most three due jobs per
  minute, interleaves owners by rank, advances `next_reconcile_at`, observes the
  batch concurrently and stops before its five-second persistence reserve;
  cleanup is separately bounded. Admission is serialized with the reservation:
  existing keys always replay, while a new job is rejected before Storage or
  dispatch with sanitized `429`/`Retry-After: 60` at 18 global active jobs or 6
  for one owner. A capacity slot remains occupied by an active job or its
  not-yet-verified Storage-cleanup prefix, so rapid browser/direct-dispatch
  terminalization cannot bypass the global cap or create an unbounded backlog.
  Capacity is derived from 15 one-minute completed-retention cycles: one missed
  cycle and two persistence/boundary cycles are reserved; the remaining 12
  cycles provide two complete six-cycle sweeps at three jobs per batch,
  including one retry after a transient observation. Start, process,
  status and scheduler production entrypoints only wire dependencies into
  executable handler factories; fake-time tests exercise auth/body/DB/Storage,
  backend transport, CAS, retry, deadlines and `waitUntil`. A deployment must not raise
  `RUNTIME_STATE_CONCURRENCY_TTL_SECONDS` above 900, `JOB_SPOOL_TTL_SECONDS`
  above 1,800 or `JOB_PROCESSING_TIMEOUT_SECONDS` above 900 without first
  updating the shared frontend deadline contract and tests.
- **Backend contract pin**: The independently reviewed idempotency/tombstone
  implementation is committed at backend commit
  `2bdd3bc725cfa4367fed5668d3c0a4bcdb7428c7`. That hash is the active
  cross-repository contract and fixture-validation pin.
- **Scheduler deployment prerequisite**: Before applying the extraction
  ownership migration, provision exactly one Vault secret named
  `kyclarity_extract_process_url` containing the full HTTPS
  `/functions/v1/extract-process` URL and exactly one named
  `kyclarity_extract_internal_secret` matching the deployed
  `EXTRACT_INTERNAL_SECRET` (32–512 URL-safe characters). The migration wires
  default-deny `pg_cron`/`pg_net` jobs: reconciliation and bounded cleanup every
  minute. Cleanup claims six opaque prefixes per invocation—twice the maximum
  three terminalizations per reconciliation cycle—so one entirely missed
  cleanup invocation is caught up by the next successful cycle; missing or
  duplicate Vault values fail closed without an HTTP request.
- **Language**: English (default) & German.

## Memories

- [Download Gate](mem://features/download-gate-auth) — All exports require
  account; admins bypass; leads at /admin
- [Uncertainty Guard](mem://features/uncertainty-rendering-guard) — Blocks clean
  chart on ambiguous/low-confidence backend output, safe-mode toggle
- [Language Support](mem://features/language-support) — English/German instant
  UI switch
- [UBO Definition](mem://features/org-chart/ubo-definition) — Rules for
  displaying UBOs and badges
- [JSON Import](mem://features/org-chart/json-upload) — Direct visualization of
  entity JSON
- [Org Chart Hierarchy](mem://features/org-chart/hierarchical-levels) — Grouping
  and labels for hierarchy levels
- [Responsive Cards](mem://features/org-chart/responsive-card-sizing) —
  Auto-width cards to prevent truncation
- [Dynamic Layout](mem://features/org-chart/dynamic-layout-sizing) — Layout
  scales dynamically with entity count
- [Zod Validation](mem://security/data-validation) — Strict schema validation
  for KYC data
- [DAG Visualization](mem://features/org-chart/dag-visualization) — Directed
  Acyclic Graph prevents duplicate entities
- [jsPDF Lock](mem://security/dependency-constraints) — jsPDF locked to 4.2.1
- [Ephemeral Storage](mem://security/data-privacy) — Uploads deleted
  post-analysis, no permanent storage
- [SaaS Aesthetic](mem://style/b2b-saas-corporate-aesthetic) — Stripe-like
  minimal design, dark mode, privacy-safe system fonts
- [Export Features](mem://features/org-chart/export-functionality) — High-res
  PNG/PDF and editable PPTX
- [Org Chart Theming](mem://features/org-chart/style-customization) — Dedicated
  panel for node and arrow styling
- [Backend Contract](mem://integration/backend-api-contract) — Async API, stable
  IDs, required env vars
- [UBO Dashboard](mem://features/ubo-analysis-dashboard) — Aggregates UBO
  categories and ownership chains
- [Firmenakte Cross-Check](mem://features/firmenakte-cross-check) — Separate,
  deliberate user-triggered registry check; no automatic provider request
- [Document Upload](mem://features/document-upload-management) — Multi-file
  drag-drop, max 10MB, MIME types
- [Async Job Polling](mem://architecture/async-job-polling) — Bounded Edge
  dispatch recovery plus one-shot status/scheduled reconciliation with a
  30-minute spool-valid queue allowance and 15-minute processing maximum
- [Data Parsing](mem://features/org-chart/data-parsing-logic) — Entity linking,
  relationship types, no client-side normalization
- [API Key Auth](mem://features/api-key-management) — Supabase session JWT plus
  publishable key in the browser; provider API keys remain server-side only
- [Error Handling](mem://features/error-handling-and-tracing) — Generalized
  errors, specific proxy timeouts
- [Processing UI](mem://features/processing-indicator) — Minimalist 4-step
  stepper and ETA dropzone
- [Storage RLS](mem://security/storage-access-control) — extract-uploads bucket
  restricted to service_role
- [Label Placement](mem://features/org-chart/percentage-visibility-logic) —
  Collision-aware placement for arrow percentages
- [Custom Org Chart](mem://architecture/org-chart-implementation) — HTML + SVG
  hybrid, no chart libs
- [Framer Motion Lock](mem://constraints/dependency-versions) — framer-motion
  locked to 10.18.0
- [Partnership Logic](mem://features/org-chart/partnership-logic) — Semantic
  labels, suppresses void percentages
- [Entity Rendering](mem://features/org-chart/entity-representation) — Different
  fields for persons vs companies
- [Pagination](mem://features/org-chart/multi-structure-pagination) — BFS
  isolation of disjoint structures
- [Viewport Navigation](mem://features/org-chart/interactive-viewport-navigation)
  — Auto-fit, zoom, pan
