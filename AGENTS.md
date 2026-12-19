# Proposal Workbench

This is an independent Bids & Proposals application, not the parent demonstration. It carries
the author's own JF Concept mark (`public/brand/jf-concept-mark.png`, also used by the tracker);
no employer or customer branding. Keep its dependencies, source history and data separate.

- Identity comes from `src/server/auth.ts`: `IDENTITY_MODE=choose` (people pick themselves from the
  team list, no password; for sample data or where reaching the app is already limited) or
  `IDENTITY_MODE=header` (the organization's single sign-on names the person by email). No
  passwords are stored. Never present "choose" as security.
- Two access levels: ANALYST and MANAGER, enforced on the server. A separate team role (B&P,
  later others such as program manager) is each person's function and picks their view from
  `VIEWS` in `src/shared/contracts.ts`. Managers keep both on the People page.
- Empty business database by default; provision real users explicitly. Test data is synthetic.
- No company names, company logos, staff contacts, real business data, deployment identifiers,
  credentials, uploads, databases or backups in source control.
- One record per proposal. The tracker and the workbench read and write the same `Proposal` row;
  never add a second copy of a shared field or ask for it twice. Values a BOM already states are
  derived from it (see `src/server/tracker/project.ts`).
- `src/tracker/app` and `src/tracker/tracker.css` are generated from the tracker's repository by
  `npm run sync:tracker`. Change the tracker there, or add a patch to the script; never edit the copy.
- Tracker changes go through `src/server/tracker/ops.ts`, which applies the same roles, ownership,
  validation and audit rules as `src/server/actions.ts`.
- Shared PostgreSQL with real transactions and version/conflict checks. No D1 transaction shim.
  On Cloudflare Workers it is reached through Hyperdrive with caching off, one connection per
  request (`src/server/db.ts`). `wrangler.jsonc` and `.env.cloudflare` are generated or local and
  never committed; `scripts/cloudflare.mjs` keeps local `.env` values out of the Worker.
- Cloudflare's free plan allows about 10 ms of processor time per request. Pages must work as a
  static export (no server-side data loading in `src/app`); API handlers live in
  `src/server/api.ts`, and frequent reads use plain SQL (`sql`, `snapshot`) rather than Prisma.
- Several people work at once. Open pages follow `GET /api/changes` and reload when it moves; the
  tracker merges field by field. An open form keeps the version it opened with, so a stale save
  gets a conflict instead of overwriting someone else's change.
- Authentication, authorization, validation, ownership and audit run on the server.
- Shared RFQs preserve part revision, quality requirements, supplier audience and separate
  proposal quantity scenarios. Never turn quote alternatives into purchase commitments.
- Supplier quotes, agreement prices, PO history and estimates are distinct kinds of price.
  Currency conversion is not implicit.
- Reviews are bound to the priced BOM revision. No self-approval; later edits invalidate approval.
- No external email, supplier portal, purchasing, inventory or planning integration in v1.
  Company data (parts list, BOM structures, PO history) is read only, through the data sources in
  `src/server/dataSources.ts`: demo data by default, set per deployment in the server's settings
  (docs/DATA_SOURCES.md). Never write back to them, and never put their addresses or tokens in
  source control.
- File ingestion must fail closed until approved storage/scanning is configured; never label a
  structural PDF check as malware clearance. The tracker's spreadsheet import reads the file in the
  browser and sends only the reviewed rows, which the server validates; the file is never uploaded.
- Keep calculation rules in domain modules, UI in focused components and DTOs narrow.
- Use apply_patch. Preserve unrelated changes. Run only dedicated disposable test databases.
- A passing build is not company security approval. Document release gates and unverified checks.
