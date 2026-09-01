# Memory: index.md
Updated: just now

# Project Memory

## Core
- **Design**: B2B SaaS minimal (Stripe/Linear). Slate gray, blue accents, Inter font.
- **Org Chart**: Custom hybrid (`src/components/OrgChart.tsx`) with HTML cards + SVG paths. No external chart libraries.
- **Data Policy**: Frontend is a pure viewer. Do not normalize backend data/typos. Use strict Zod validation (`src/lib/validation.ts`).
- **Uncertainty Guard**: Never render a clean organigram when backend signals ambiguity / low confidence / noisy chart survivors. See `mem://features/uncertainty-rendering-guard`.
- **Download Gate**: All downloads/exports (JSON, PNG, PDF, PPTX) require login; admins (`has_role(uid,'admin')`) bypass. See `mem://features/download-gate-auth`.
- **Constraints**: `jspdf` MUST be `4.2.0` (security). `framer-motion` MUST be `10.18.0` (React 18 compat).
- **Storage**: Ephemeral only. `extract-uploads` bucket via `service_role` edge functions. No public RLS.
- **Language**: English (default) & German.

## Memories
- [Download Gate](mem://features/download-gate-auth) — All exports require account; admins bypass; leads at /admin
- [Uncertainty Guard](mem://features/uncertainty-rendering-guard) — Blocks clean chart on ambiguous/low-confidence backend output, safe-mode toggle
- [Language Support](mem://features/language-support) — English/German instant UI switch
- [UBO Definition](mem://features/org-chart/ubo-definition) — Rules for displaying UBOs and badges
- [JSON Import](mem://features/org-chart/json-upload) — Direct visualization of entity JSON
- [Org Chart Hierarchy](mem://features/org-chart/hierarchical-levels) — Grouping and labels for hierarchy levels
- [Responsive Cards](mem://features/org-chart/responsive-card-sizing) — Auto-width cards to prevent truncation
- [Dynamic Layout](mem://features/org-chart/dynamic-layout-sizing) — Layout scales dynamically with entity count
- [Zod Validation](mem://security/data-validation) — Strict schema validation for KYC data
- [DAG Visualization](mem://features/org-chart/dag-visualization) — Directed Acyclic Graph prevents duplicate entities
- [jsPDF Lock](mem://security/dependency-constraints) — jsPDF locked to 4.2.0
- [Ephemeral Storage](mem://security/data-privacy) — Uploads deleted post-analysis, no permanent storage
- [SaaS Aesthetic](mem://style/b2b-saas-corporate-aesthetic) — Stripe-like minimal design, dark mode, Inter
- [Export Features](mem://features/org-chart/export-functionality) — High-res PNG/PDF and editable PPTX
- [Org Chart Theming](mem://features/org-chart/style-customization) — Dedicated panel for node and arrow styling
- [Backend Contract](mem://integration/backend-api-contract) — Async API, stable IDs, required env vars
- [UBO Dashboard](mem://features/ubo-analysis-dashboard) — Aggregates UBO categories and ownership chains
- [Firmenakte Cross-Check](mem://features/firmenakte-cross-check) — Manual-only commercial registry cross-check via registry-check edge function
- [Document Upload](mem://features/document-upload-management) — Multi-file drag-drop, max 10MB, MIME types
- [Async Job Polling](mem://architecture/async-job-polling) — Multi-stage polling for 10-min backend jobs
- [Data Parsing](mem://features/org-chart/data-parsing-logic) — Entity linking, relationship types, no client-side normalization
- [API Key Auth](mem://features/api-key-management) — Server-side secrets and frontend local API keys
- [Error Handling](mem://features/error-handling-and-tracing) — Generalized errors, specific proxy timeouts
- [Processing UI](mem://features/processing-indicator) — Minimalist 4-step stepper and ETA dropzone
- [Storage RLS](mem://security/storage-access-control) — extract-uploads bucket restricted to service_role
- [Label Placement](mem://features/org-chart/percentage-visibility-logic) — Collision-aware placement for arrow percentages
- [Custom Org Chart](mem://architecture/org-chart-implementation) — HTML + SVG hybrid, no chart libs
- [Framer Motion Lock](mem://constraints/dependency-versions) — framer-motion locked to 10.18.0
- [Partnership Logic](mem://features/org-chart/partnership-logic) — Semantic labels, suppresses void percentages
- [Entity Rendering](mem://features/org-chart/entity-representation) — Different fields for persons vs companies
- [Pagination](mem://features/org-chart/multi-structure-pagination) — BFS isolation of disjoint structures
- [Viewport Navigation](mem://features/org-chart/interactive-viewport-navigation) — Auto-fit, zoom, pan
