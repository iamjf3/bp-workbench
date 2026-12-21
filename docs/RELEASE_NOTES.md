# 0.2.0 — unreleased

The proposal tracker is part of the workbench, and both use one record per proposal.

## Included

- Pricing and Suppliers now use tabs. Old Team overview links open the Team view on Overview.
- Open Inbox from the header and About from the tracker footer, including on Configuration.
- The tracker's colors, type, spacing and motion across the whole workbench.
- One record per proposal. Number, type, owner, dates, part number and status are shared. BOMs
  fill in the card's counts and part number, and completing or reopening work updates both.
- Contracts can be created while entering a proposal. Agreement prices create or extend an LTA.
- Every page has its own address, so reloading and the back button keep your place.
- Hosting on Cloudflare's free plan: pages are static files and a small Worker answers the API,
  so requests stay near the free plan's processor-time limit (the earlier build failed with
  error 1102).
- Shorter text throughout: page subtitles, slogans, step lists and long notes were removed or
  cut to one line, the sign-in screen is a single team list, and proposal tabs have short names.
- Price agreements (formerly LTAs): agreements of 6 months or more, with a Program column and
  spreadsheet import (.xlsx or .csv, previewed before anything is added). Terms of 12 months or
  more are LTAs automatically; shorter ones can be marked LTA by hand. Only LTAs count toward
  the LTA goal.
- Alternate sources: the suppliers known to support a part, with who added each and when.
- Audit findings link to the place to fix them. Only what the submission requires blocks it;
  what an evaluator may ask is a question, and award-time items are notes.
- The workbench opens on Overview, first in the menu, with a Team / Individual switch; the
  Dashboard is gone. Proposals list soonest due first.
- Clicking a BOM line shows that line's quality requirements (and the lines under it).
- A shorter menu: Work (Overview, Proposals & BOMs, Proposal Tracker, Action Item Board), Sourcing
  (RFQs, Quotes & Agreements, Suppliers) and Manage (with Analytics), each in its own color.
- Quotes & Agreements: a Quotes tab (supplier quotes, PO history and estimates) and Price
  Agreements. A price from an agreement is labeled Price Agreement or LTA and links to where the
  agreement is saved. Inside a proposal the tab is called Quotes.
- Estimates: a price worked out from a similar part, with what it's based on. The Planning BOM
  breakdown splits material into quoted, historical (PO history) and estimates.
- The BOM download has two tabs: BOM Hierarchy and Planning BOM.
- Data sources for the parts list, BOM structures and PO history (with the quote on each PO),
  set per deployment: demo data, off, or a read-only endpoint over a data mart
  (docs/DATA_SOURCES.md). Part numbers are searched as you type; adding a BOM can pull its
  structure; Compare sources lists past POs with "Use this price".
- Shorter forms: a proposal asks for the kickoff date, an optional material quote due date,
  part number and notes. Bid type, solicitation, pricing date and submission fields are gone, and
  packaging starts on. Compare sources asks how the line was priced and an optional note.
- The audit asks only what the B&P team answers: how each line was priced and what supports it.
- Demo data is varied and can be refreshed without touching other records or audit history.
- Download BOM: an Excel file with a BOM tab in the standard costed-BOM column order (pack
  columns hidden) and a Planning BOM tab with a cost line and tariff line per top-level
  assembly, a total, and a quoted / historical / estimate breakdown that includes packaging.
- Pricing evidence can record pack quantity and pack price, tariff per unit, and base, PCB,
  solder, stencil, wave/router and pallet charges. Purchases round up to whole packs, and what
  buying past the need adds shows as excess material. Selecting a source takes exceptions/notes.
- The small business plan appears only after Generate small business plan, which asks for the
  total proposal amount. The goal and source narrative fields were removed.
- Packaging always goes to the one packaging company; it is added automatically the first time.
- Live updates between open browsers, with edits to different fields combined. Every page, not
  only the tracker, picks up other people's saves within about 15 seconds without Refresh. Pages
  stop checking while hidden or after five minutes without use, which keeps a free database
  plan's daily query allowance.
- An open form that someone else's save has made outdated is refused with a conflict instead of
  overwriting their change.
- Delete buttons on every tracker row, board card and LTA row, a bulk Delete for selected
  tracker rows, and Delete on the workbench's proposal page. Each asks first, names anything
  that can't be deleted and why, and offers Undo. A deleted proposal leaves the tracker, the
  action board, analytics and the workbench pages at once, because they share one record.
  Proposals with BOMs are completed instead, and LTAs with recorded prices are given an end date.
- The JF Concept mark in the header, sign-in page, browser tab and analytics PDF.
- Hosting on Cloudflare Workers with a PostgreSQL database such as Neon, reached through
  Hyperdrive: `npm run cf:deploy` and `npm run cf:provision`. See docs/OPERATIONS.md.
- Every database connection uses UTC (new migration), so times saved through the Workers
  driver are the same moments a Node server reads.
- A Small business plan tab on each proposal that builds the two FAR 52.219-9 goal tables from
  the suppliers selected on a BOM, with Copy for Word, Word (.docx) and CSV, a total proposal
  amount, editable commodity groups, the (d)(4) and (d)(5) narratives, and checks for unpriced
  lines, other currencies, unknown size and stale status. Large BOMs are summarized by supplier
  or commodity group, with every line searchable and paged.
- Supplier size, socioeconomic status, NAICS, UEI, where the status came from and when it was
  checked, and a SAM.gov exclusion check (result, date, record). A supplier with an active
  exclusion can't be marked eligible.
- The dates and reasons auditors ask for: the solicitation reference, pricing as of, submission
  date and reference on the proposal; the date on each quote and when it arrived; the prior
  reasonableness record for a historical price; and the sourcing basis, price analysis method,
  comparison and conclusion, and justification reference for each selected source. A sole,
  single or directed source can't be selected without a justification reference.
- An Audit & export tab with readiness checks grouped by check, and a numbered audit package
  ZIP with a manifest of SHA-256 digests. See the README.
- A Packaging needed switch on each proposal (in the proposal header, the Packaging tab and
  Edit details). It can be turned off at any stage; entries are kept. When it is on, the
  Packaging tab lists every delivered part across all of the proposal's BOMs with each BOM's
  quantity, and one CSV export sends the whole proposal (nothing is emailed). Each part takes
  length × width × height and weight, or Part number only when the packaging company quotes from
  its history, and a required packaging standard. Pushback and each follow-up step (engineering,
  drawing, measuring) are logged on the request. Packaging is quoted with one company, chosen by a
  manager, with a unit price per quantity, totaled per BOM. Changing the size, weight, basis or
  standard clears a price recorded for the old request.
- The proposal owner is no longer notified of their own edits to proposal details.
- The tracker's sliding selection on the workbench's tabs and segmented buttons, its switch
  for on/off settings, a press effect on every button, and a short exit animation when a
  dialog closes. All of it is plain CSS motion and turns off with the system's reduced-motion
  setting.
- Loading a large BOM is about ten times faster: each line now looks only at the prices for its
  own part.
- No passwords. The first screen lists the team and each person chooses themselves
  (`IDENTITY_MODE=choose`), or the organization's single sign-on names them by email
  (`IDENTITY_MODE=header` with `IDENTITY_HEADER`). Choosing a name is not security; it says so
  on the screen and in SECURITY.md.
- Team roles: each person has a function (B&P today; later others such as program manager) that
  picks their view, alongside their Analyst or Manager access. Managers add people, change both
  and turn people off on the new People & roles page, or in the database. Turning someone off or
  changing their access ends their sessions, and at least one active manager is kept.

## Upgrading

Run `npm ci`, `npm run db:generate` and `npm run db:migrate`. The migrations keep existing
proposals. The small business and audit fields start empty, so existing BOMs will show
findings until their dates, price analysis and supplier status are filled in. Packaging
starts off for every existing proposal. Packaging requests saved by an earlier build of this
release are moved to one request per part per proposal; where two BOMs had one for the same part,
the latest is kept. Their kickoff date is set to the day they were created, completed ones get the day
they were last updated, and their type is Production; correct these on the tracker if needed.
Proposal numbers are no longer unique in the database, because imported history can repeat a
number for each refresh. The server still refuses a new proposal whose number is in use.
The identity migration deletes stored password hashes and the sign-in throttle table, and puts
everyone in the B&P team role. People sign in by choosing their name (or through single
sign-on with `IDENTITY_MODE=header`); `users:provision` no longer asks for a password.

## Verification recorded

Local macOS environment with PostgreSQL 16.13 and made-up records only:

- 49 unit tests, 27 real-PostgreSQL service tests and 14 Chromium browser tests passed, the
  browser tests both against a Node production build and against the Cloudflare Workers build
  served locally by wrangler, including two signed-in people editing the same proposal at once,
  along with TypeScript, ESLint and formatting checks.
- The migration was applied to a database that already held proposals.
- After the packaging change: 54 unit tests, 28 real-PostgreSQL service tests and the 14
  Chromium browser tests against a Node production build passed. The Workers build was not
  re-run for this change.
- After the identity change: 52 unit tests, 34 real-PostgreSQL service tests (including single
  sign-on with a stand-in header) and the 14 Chromium browser tests against a Node production
  build passed. The team picker and the People & roles page were tried in a browser. Single
  sign-on has not been run behind a real sign-on proxy.
- The small business plan and audit package were checked on a made-up 2,500-line BOM: the
  package's ZIP and Word file open, and every SHA-256 digest in its manifest matches. An
  independent review of the new code found 30 issues, including false passes in the audit
  checks, which were fixed and are covered by tests. Not checked: opening the package in
  Windows Explorer and the .docx in Microsoft Word itself.
- Pages were inspected at 1440, 1024, 768 and 375 pixels wide, an analytics PDF was
  exported, and CSV and Excel files were imported.

`npm audit` reports 12 advisories (2 critical, 3 high, 7 moderate); review the current report
before release. The CI audit step fails until the high and critical ones are resolved. Not
checked: other browsers, load with large teams and an independent security test.

# 0.1.0 — October 27, 2026

Initial, neutral-branded MIT source release for engineering evaluation. This is
a new Bids & Proposals team application, not a deployment of a former demo.

## Included

- Analyst and Manager accounts with explicit operator provisioning, password
  hashing, revocable server sessions and durable login throttling.
- Manual Contract → Proposal → BOM configuration intake and editing.
- Nested Make/Buy components, explicit revisions, quality requirements,
  manufacturers, commodity codes and total required quantities per scenario.
- My/All/Unassigned views, concurrency-protected claims, manager reassignment,
  assignment notifications and shared team visibility.
- Shared part demand, up to four commodity-based supplier recommendations,
  searchable eligible suppliers, independent quantity scenarios and RFQ reuse
  that preserves each line's supplier audience.
- Recipient-specific CSV packages with formula protection and export audit hashes.
  Export does not send email or establish supplier delivery.
- Immutable, internally recorded quotes, LTAs and historical pricing references;
  quantity ranges, MOQ, lead time, validity, currency and itemized charges.
- Exact decimal commercial costing, source comparison and explicit selection
  rationale. No automatic currency conversion or silent source replacement.
- Independent, version-bound review and manager completion; edits invalidate
  previous review. Historical evidence never inflates current quote coverage.
- Inbox, transactional audit, current-record team workload and completion counts,
  responsive layouts, explicit form labels and keyboard-accessible dialogs.

## Verification recorded for this source release

Local environment: Node.js 26.5.1 and PostgreSQL 16.13, including a database
configured in America/New_York rather than UTC. All records used for verification
were synthetic in dedicated evaluation/test databases.

- 13 unit tests passed.
- 11 real-PostgreSQL service tests passed, including simultaneous claim conflicts,
  stale-save rollback, supplier holds, audience isolation and independent review.
- 10 Chromium browser tests passed against a production build, including the
  complete analyst-to-manager workflow, mobile navigation and auth/session checks.
- TypeScript, ESLint, formatting and production build passed.
- `npm audit` reported zero known vulnerabilities at the time checked.
- Initial empty-database migrations and explicit CLI user provisioning were run.
- Production sign-in and empty first-run workspace were manually inspected in
  the browser; desktop and mobile workflow screenshots were also inspected.
- The staged source was checked for original branding, contacts, deployment IDs,
  common credential markers and excluded runtime/business files.

These checks are not an independent penetration test, legal opinion, security
certification, enterprise scale test or an observed operational backup/restore.
CI separately exercises a fresh Linux/Node.js 22 install with disposable PostgreSQL.

## Deliberate boundaries and next engineering work

No corporate datamart/ERP connector, supplier portal, outbound email, file uploads
or automatic document extraction is enabled. Quotes use controlled evidence
references. No other department's approval is impersonated.

Team reporting uses current recorded ownership/status. Versioned monthly metrics,
deadline overrides and employee-performance reporting are not implemented.
The first release loads one shared team workspace and fails explicitly at its
documented capacity bounds; pagination and archival require further engineering.

Before real company records: organizational approval of hosting, data classes,
identity/SSO/MFA, least-privilege accounts, lifecycle/recovery, retention,
monitoring, backup/restore, business rules and private integration contracts.
Review [the security policy](../SECURITY.md), [operations](OPERATIONS.md) and
[the release checklist](RELEASE_CHECKLIST.md).

- The name is B&P Workbench. The header shows the date, and each person has one avatar everywhere.
- Suppliers: anyone on the team can change contacts, extra emails and CCs. Size, status and holds
  come from the ERP. A supplier on hold can't be sent an RFQ.
- RFQs open as one Outlook draft per supplier, with the RFQ workbook attached. Nothing is sent
  until someone presses Send. Suppliers are suggested from PO history, then commodity code.
- Configuration has RFQs & Sourcing: the email wording, parts that take longer to quote (such as
  CCAs), stock search sites and how long expired quotes are kept. Managers change it.
- Expired quotes no BOM uses are removed after 12 months by default. The change history keeps a
  summary of each.
- A BOM uses its proposal's number and has a configuration name. It can be copied as a revision.
  A Buy part can hold parts: buy it whole or buy its parts, with advice from PO history.
- Compare sources has larger text, and any eligible source can be selected. How a line was priced can
  be left blank.
- Inbox messages about action items open the action item.
