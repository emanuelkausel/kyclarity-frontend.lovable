---
name: download-gate-auth
description: All downloads/exports (JSON, PNG, PDF, PPTX) require account login; admins bypass; leads visible at /admin
type: feature
---
# Download Gate

- All export/download actions (JSON download, OrgChart PNG/PDF/PPTX) are wrapped via `createDownloadGate` (`src/lib/downloadGate.ts`)
- Unauthenticated users are redirected to `/auth?redirect=<path>` with toast hint
- `useAuth` (`src/contexts/AuthContext.tsx`) exposes `user`, `isAdmin`, `signOut`. Admin bypass: `isAdmin` users always pass.
- Auth: email + password (HIBP enabled, auto-confirm on). Signup metadata: `full_name`, `company` → trigger `handle_new_user` writes `profiles` + assigns default `user` role.
- Roles: `app_role` enum (`admin`, `user`) in `user_roles` with `has_role()` security definer. Promote admins manually via DB.
- Admin page `/admin`: lists profiles + roles, CSV export. Protected by `isAdmin`.
- Header shows Sign in / Sign out / Admin link.
- JSON copy is also gated (per user request: "Alle Downloads/Exporte").
