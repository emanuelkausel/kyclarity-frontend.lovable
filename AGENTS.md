# Project rules

- Results page: several targets start at a compact overview (`TargetOverview`); a single target opens its org chart directly. Why: users must pick one company before seeing target facts.
- Primary result UI shows at most one next step, below the chart; UBO analysis, audit logs, registry checks and JSON live in the collapsed Details section. Why: keep IDs and technical data out of the main view.
- Evidence file names and "open original PDF" links resolve only via `resolveEvidenceSource` against the active target's documents and the current analysis' uploads (never JSON imports). Why: never leak file names across targets.
- KG liability amounts (Haftsumme) are never shown or counted as ownership shares. Why: liability is not a share.
- When backend withholds file names, an evidence item links the original PDF only if the upload had exactly one file and the result exactly one document; never map by document order. Why: order is not a verified correspondence.
- Page state is wiped only on a real account switch or sign-out, not on the first sign-in resolution (`shouldResetForAccountChange`). Why: early JSON imports were lost.
- Gate document selection through `UploadEntry` using the verified homepage session; block global file drops while locked and return authentication to `/#uploader`. Why: local documents must not be selected or opened before sign-in, while JSON import remains independent.
- Keep generated preview storage/client signature compatibility in a separate declaration overload, never by editing generated auth files. Why: the broker ignores the optional client URL and regeneration must not repeatedly break compilation.
- After a successful analysis or import, the uploader, stepper and file list collapse into `ProcessedSummary` (true upload count, file list toggle, new analysis); with files selected the drop area is compact. Why: results and consents must be reachable without scrolling past the uploader.
- Company picker rows show only name + `targetStatus`; "complete" requires every share evidenced, no open chain and normal quality. Why: never claim completeness the data does not support.
- Backend labels/countries are localized for display only (`resultLabels.ts`); person cards never show jurisdiction, company cards show seat (`registered_seat`) and jurisdiction separately; suspect address strings are flagged, never altered. Why: inferred country is not a residence and evidence must stay verbatim.
