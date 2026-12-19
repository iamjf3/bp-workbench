# Proposal Workbench

An independent, MIT-licensed Bids & Proposals workbench for Analysts and Managers.
It starts empty: the team enters its contracts, proposals, BOMs, suppliers and
pricing evidence. There are no sample users, persona switching or automatic seeds.

**Release status: engineering evaluation / self-hosted pilot candidate.** This is
not an employer-endorsed deployment or an approval to process company information.
Settle publication rights before publishing this repository; obtain your
organization's security, hosting and data approvals before entering real records.

See [the release notes](docs/RELEASE_NOTES.md) for the included features,
verification performed and remaining engineering work.

## What this is for

Give a proposal team one shared view of ownership, parts needing pricing, existing
evidence and compatible RFQ quantity scenarios. Keep quoting alternatives separate
instead of adding quantities from competing proposals into an assumed purchase.

The first-release scope is two roles, manual intake, hierarchical make/buy BOMs,
cross-proposal RFQ preparation, manual quote/LTA/history entry, sourcing, review,
notifications and record-derived team metrics. The full proposal tracker is part of
the workbench (see below). The UI and server API remain
separate from any former multi-role demonstration. See
[the implementation plan](docs/IMPLEMENTATION_PLAN.md) and
[release checklist](docs/RELEASE_CHECKLIST.md) for acceptance gates.

The application does **not** send supplier emails, connect to a corporate
datamart/ERP, operate a supplier portal, place purchase orders, manage inventory or
approve engineering/program decisions. Prepared RFQ exports are outbound working
packages, not proof that a supplier received a request. Evidence is entered by an
internal user with a reference; it is not automatically supplier-confirmed.
File uploads/ingestion are disabled until approved storage, scanning and retention
are implemented. Do not work around this by putting files in `public/`.

## Navigation

- **Work** includes Overview, Proposals & BOMs, Proposal Tracker, Action Item Board and Analytics.
  Switch between Team and Individual on Overview.
- **Sourcing** includes RFQs, Pricing and Suppliers. Pricing has tabs for Quotes & prices and
  Price agreements. Open Suppliers to switch between the supplier list and Alternate sources.
- **Manage** includes Configuration for everyone and People & roles for managers.

Open Inbox from the header and About from the tracker footer.

## One record for every proposal

A proposal and its tracker card share one database record, so nothing is entered twice.

| Entered or done once                         | Used everywhere                                                            |
| -------------------------------------------- | -------------------------------------------------------------------------- |
| Number, type, owner, kickoff and due date    | Proposal page, board card, tracker row, analytics and inbox messages.      |
| BOM line items                               | Line item count, commodity groups, range BOMs and part number on the card. |
| The last BOM passes review and is completed  | The card completes, with its complexity score kept for analytics.          |
| A finished proposal is reopened or refreshed | Its BOMs return to sourcing and need a new review.                         |
| A long-term agreement price                  | The LTA is added to the tracker, or the part is added to an existing LTA.  |
| A contract typed while creating a proposal   | The contract is created with it and can be chosen for the next one.        |

A card started on the tracker needs only its number, type and owner. The workbench then
shows what is still missing, such as its contract. Changes save as they are made, and an
open tracker picks up other people's changes within about 15 seconds. When two people edit the
same proposal, different fields are combined; if both change the same field, the later save wins.

The rest of the workbench is live too: every open page checks every 15 seconds whether anyone
saved something and reloads only if so (pages stop checking while hidden or after five minutes
without use, and check again as soon as someone returns), so proposals, BOMs and the inbox stay current
without pressing Refresh. A form that is open keeps the version it opened with; if someone else
saves that record first, saving the form is refused with a conflict instead of overwriting their
change. Close the form and open it again to see their version.

The owner, collaborators and managers can change a proposal. Anyone can add notes and claim
unassigned work. Managers reassign work and change the team's shared settings: proposal types,
columns, goals, scoring and update notes. The server enforces this and records every change.

Spreadsheet import reads the file in the browser and sends only the reviewed rows; the file is
not uploaded or stored. PDF and CSV exports are also made in the browser.

The tracker's code in `src/tracker/app` is a generated copy. To update it, keep a clone of the
tracker's repository next to this one and run `npm run sync:tracker`. The script removes sample
data and branding, and stops if the tracker has changed in a way it doesn't expect.

## Small business plan and audit package

**Small business plan.** Each proposal has a Small business plan tab that builds the two
FAR 52.219-9 goal tables from the suppliers selected on a BOM: dollars and percent by
category (large, small, VOSB, SDVOSB, HUBZone, SDB, WOSB), and the principal supplies and
services by commodity group. Copy for Word pastes real tables with the light blue title row;
Word (.docx) and CSV download them. Commodity groups (for example COTS, Packaging, Wires) are
editable lists of commodity codes. Counting rules: dollars are the selected extended cost of
each priced Buy line in U.S. dollars; large plus small is 100%; the socioeconomic categories
overlap and are not added up; SDVOSB also counts as VOSB; ANCs and Indian tribes count as
small and SDB; a supplier with no recorded size counts as large. Supplier size and status
come from the supplier record, with where it came from and when it was checked.

**Audit & export.** Each proposal has an Audit & export tab that checks the records against
the documentation gaps DCMA purchasing system reviews and DCAA proposal audits most often
cite (DFARS 252.244-7001, 252.215-7002, FAR 15.404-1(b), 9.405, 52.219-9): missing, expired
or undated quotes, quotes received after the pricing date, price analysis without a method
or conclusion, sole, single or directed sources without a justification, historical prices
without a prior reasonableness record, LTAs not in effect, suppliers without an exclusion
check, and BOMs without an independent review of the current version. Findings are blockers,
warnings or notes, shown grouped by check. The thresholds are in one rules object
(`AUDIT_RULES` in `src/domain/auditChecks.ts`) and are written into every package.

Download audit package builds a ZIP in the browser with numbered folders, `00_INDEX_AND_README`
through `10_PRICING_CUTOFF_AND_UPDATES`, holding a readiness checklist, findings, an evidence
index, a list of missing evidence, CSV registers, the goal tables as .docx, the change history
and a manifest with a SHA-256 digest of every file. The workbench stores no documents, so each
quote, agreement, justification and exclusion search gets a `__MISSING.txt` placeholder that
names it and where it is recorded as kept; a placeholder never means the document is there.
A manager's package holds the complete change history. An analyst's holds only their own
actions and is labeled a working package. Each download is recorded in the change history.

A passed check means a record is present and consistent, not that its reasoning is adequate,
and the package is an organizing aid, not a government determination of any kind.

## Packaging

Each proposal has a **Packaging needed** switch, in the proposal header, on the Packaging tab and
in Edit details. It can be turned off at any stage of the proposal; entries are kept and come
back when it is turned on again.

**One request for the whole proposal.** The Packaging tab lists every delivered (top-level) part
across all of the proposal's BOMs, with the quantity each BOM asks for. A part that appears in
two quantity scenarios is one line with both quantities, so packaging goes out once. Export
downloads one CSV for the proposal with a row per part and quantity scenario; untick parts to
resend only some. Nothing is sent automatically.

**What we can give.** For each part, choose **Dimensions and weight** (length × width × height
with one unit, and the weight; either can be left out if it isn't known) or **Part number only**,
when the packaging company quotes from its own history. Record where the dimensions came from,
such as engineering or the drawing. The **packaging standard to quote to** is always required:
a specification (for example MIL-STD-2073-1 or ASTM D3951) or an instruction such as "please quote
to the highest standard".

**When they push back.** If the packaging company can't quote, mark the part with **They need
dimensions** and note what they asked for. Log each step taken to get them (contacted engineering,
checked the drawing, measured a part, asked the customer). Entering the dimensions makes the part
ready to send again; the trail stays with the request.

**One packaging company.** A manager chooses it on the Packaging tab, and every request goes to
it. Changing the company moves requests that aren't priced yet to the new company; recorded
prices stay with the company that gave them.

**Prices.** Record price takes a unit price for each quantity, a setup charge, currency, lead
time, validity and quote reference. A quantity without its own price uses the next smaller priced
quantity. The tab totals each configuration (BOM) separately, by currency, from current prices.
Packaging is priced on its own, apart from part quotes. Changing the size, weight, what you can
give or the standard clears a price recorded for the old request, and every change is in the
audit history.

## Technology, in plain language

| Tool                           | Purpose                                                        |
| ------------------------------ | -------------------------------------------------------------- |
| Next.js 15.5.28 / React 19.2.3 | The pages, forms and trusted server endpoints.                 |
| Strict TypeScript              | Checks application contracts while developing.                 |
| Prisma 6.19.3                  | Accesses relational records and manages schema migrations.     |
| PostgreSQL                     | One shared server database; not a browser-local practice copy. |
| Vitest / Playwright            | Domain/service checks and real-browser workflow checks.        |

The development target is PostgreSQL 16. It is a technical choice for this
standalone implementation, not a statement of organizational approval. Changing
database vendors requires schema, transaction, migration and concurrency testing.
No Cloudflare account, database or deployment identifier is included.
Pinned dependency updates and transitive override risks are recorded in
[dependency decisions](docs/DEPENDENCY_DECISIONS.md).

## Local setup

Prerequisites: Node.js 22.14+ (prefer an actively supported LTS release), npm,
and a dedicated PostgreSQL database. Never point initial setup at an existing
operational database.

1. Download/clone this standalone repository and run `npm ci`.
2. Copy `.env.example` to `.env` and replace the database placeholders. Configure
   `APP_URL=http://127.0.0.1:3020`; the scheme/host/port must match the browser URL.
3. As a PostgreSQL administrator, create a dedicated database and restricted
   account. A local example is `createuser --pwprompt proposal_workbench_app`, then
   `createdb --owner=proposal_workbench_app proposal_workbench`. Put the chosen
   password only in the ignored local environment file.
4. Run `npm run db:generate` and `npm run db:migrate`.
5. Add the first manager:

   ```sh
   npm run users:provision -- --email manager@example.invalid --name "Team Manager" --role MANAGER
   ```

   Everyone else can be added on the **People & roles** page, or with the same command and
   `--role ANALYST`. `--team-role` sets their function (default `B&P`). Example-domain
   addresses are documentation only.

6. Run `npm run dev`, open [the local workbench](http://127.0.0.1:3020) and choose yourself.

### Who is using it, and what they see

There are no passwords. `IDENTITY_MODE` decides how the workbench knows who is using it:

- `choose` (the default): the first screen lists the team and each person picks themselves.
  Anyone who can open the app can pick any name, so use it with sample data or where reaching
  the app is already limited (for example a private network).
- `header`: put the workbench behind your organization's single sign-on and set
  `IDENTITY_HEADER` to the header it sends with the signed-in person's email (for example
  `X-Forwarded-Email`). That email must be on the team list. The proxy must strip any copy of
  the header sent by the browser, and nothing may reach the app without going through it.

Each person has an **access level** (Analyst or Manager: managers approve, configure and manage
people) and a **team role**, their function, such as B&P. The team role picks the view they get;
today every team role uses the B&P view. A new view (for example for program managers) is added
to `VIEWS` in `src/shared/contracts.ts` with its pages. Managers change both on the People & roles
page; they can also be changed directly in the `User` and `TeamRole` tables.

For local production-mode checks: `npm run build`, then `npm start`. Both dev and
start listen on loopback by default. Deploying to a wider network requires a
deliberate hosting change and the security/operations gates below.

To put it online for a team, see
[Hosting on Cloudflare Workers with a Neon database](docs/OPERATIONS.md#hosting-on-cloudflare-workers-with-a-neon-database).

## Commands and test safety

| Command                              | Effect                                                             |
| ------------------------------------ | ------------------------------------------------------------------ |
| `npm run db:generate`                | Generate the Prisma client from the checked-in schema.             |
| `npm run db:migrate`                 | Apply reviewed migrations to `DATABASE_URL`; review target first.  |
| `npm run users:provision -- …`       | Add a person to the team list (first manager, or scripted).        |
| `npm run typecheck` / `npm run lint` | Static checks.                                                     |
| `npm run sync:tracker`               | Update the built-in tracker from its repository's latest commit.   |
| `npm test`                           | Unit tests; no application database is implicitly selected.        |
| `npm run test:integration`           | Service tests using explicit `TEST_DATABASE_URL`.                  |
| `npm run test:e2e`                   | Production build + dedicated browser server on loopback port 3021. |

Write-capable tests require an explicit PostgreSQL `TEST_DATABASE_URL` whose
database name ends with `_test`. They must never share operational data. Create
and migrate a disposable test database first; test cleanup can delete its rows.
The test configurations override `DATABASE_URL` only for their own processes and
refuse to start without a test target. They cannot prove that an operator has not
incorrectly placed valuable data in a `_test` database.

CI creates an isolated PostgreSQL service and runs migrations against it. It does
not require company credentials or connect to company networks. A green CI run is
not a penetration test, an authorization to publish or a restore exercise.

## Security and operating boundary

The server—not hidden buttons or middleware—must enforce identity, role,
ownership, validation and workflow rules. Sessions are revocable and expire;
access levels are only `ANALYST` and `MANAGER`. Review is bound to the priced BOM
version, not just its name. Changing relevant structure or sourcing must invalidate
earlier approval. Quantities, currencies and evidence types must remain explicit.

Browser responses use a per-request nonce Content Security Policy, no production
`unsafe-eval`, anti-framing, no-sniff and no-store controls. Development allows the
tools needed for hot reload. Style attributes remain allowed; CSP is defense in
depth, not a substitute for correct validation or authorization. Nonced pages
are dynamically rendered and must not be cached by a reverse proxy/CDN.

Before a real pilot: approved identity/SSO and lifecycle management, HTTPS/private
network controls, least-privilege database roles, secrets management, monitoring,
retention, tested encrypted backups/restores, operational ownership, threat review
and independent security testing. See [SECURITY.md](SECURITY.md) and
[operations](docs/OPERATIONS.md). Choosing a name from a list is not sign-in; use
`IDENTITY_MODE=header` behind the company's single sign-on before real records go in.

## Integrations and open source

There is no live corporate connector. A future adapter must use a documented,
approved API/schema and a least-privilege identity; never guess a corporate
datamart structure or embed a connection/password in client code. Keep
company-specific integrations and company data in the appropriate private system.

MIT covers code the publisher is entitled to license. Dependencies retain their
own terms; see [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
`private: true` prevents accidental npm-package publication; it does not prevent
publishing the source repository on GitHub. No public remote is created by setup.

Do not publish inherited repository history, databases, uploads, backups, secrets,
company logos/contacts or unreviewed fixture exports. Review only the clean staged
standalone repository before the first push. Contributions are described in
[CONTRIBUTING.md](CONTRIBUTING.md).
