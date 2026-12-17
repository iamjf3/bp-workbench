# Self-hosting and operations

This guide describes work to perform; it does not claim a deployed or approved
production environment exists. The default server binds loopback port 3020.

## Environment and database

- `DATABASE_URL`: PostgreSQL application database, provided through the approved
  local secret/environment mechanism. Never send it to the browser or logs.
- `APP_URL`: exact browser-facing origin. Use HTTPS outside local development.
  Reverse-proxy configuration must preserve the trusted origin and must not
  enable untrusted forwarded-host assumptions.
- `SESSION_TTL_HOURS`: optional session lifetime; default 8 hours. Apply the
  organization's session policy and verify invalidation when disabling accounts.
- `TEST_DATABASE_URL`: dedicated disposable tests only, name ending `_test`.
  Never configure it as an operational data store.

Use a private PostgreSQL endpoint, encrypted transport where appropriate, managed
credentials and separate least-privilege migration/runtime identities for a real
deployment. Do not expose PostgreSQL directly to the public internet. Local
example setup uses a dedicated database owner for convenience, not the final
production privilege design.

## Build, migration and start

1. Review pinned dependencies/lockfile and use `npm ci` from a clean checkout.
2. Generate the client, run tests against the test database, and build.
3. Take an approved backup and review pending migration SQL against the target.
4. Run `npm run db:migrate` with the approved migration identity and explicit
   target. Never run reset/test cleanup against operational data.
5. Start behind the approved HTTPS ingress/process supervisor. Bind/network
   settings and secret injection are environment-owned, not committed credentials.
6. Confirm health, identity (single sign-on in `IDENTITY_MODE=header`), role checks, writes, audit records and restore
   readiness before opening the pilot to users.

The Next.js standalone output can be packaged for approved infrastructure, but
this repository does not choose an organization's hosting vendor. Keep private
records out of static assets and caches. Per-request nonced HTML and authenticated
API responses must be no-store at every proxy layer. Configure HSTS only at the
correct HTTPS boundary, considering the organization's subdomain policy.

## Hosting on Cloudflare Workers with a Neon database

One way to put the workbench online for a team: the pages are static files served by Cloudflare
Workers, a small Worker answers `/api/*`, and the PostgreSQL database is on Neon, reached through Cloudflare Hyperdrive, a
connection pool. It keeps every rule in this guide: real PostgreSQL transactions, server-side
sign-in and roles, and no credentials or deployment identifiers in the repository. Following
these steps is not company security approval; the gates above still apply before real records.

1. **Neon.** Create a project in the region nearest your team. Copy its **direct** connection
   string (turn connection pooling off when copying it; Hyperdrive does the pooling). It looks
   like `postgresql://user:password@ep-….neon.tech/neondb?sslmode=require`.
2. **Hyperdrive.** In the Cloudflare dashboard, open Hyperdrive, create a configuration with that
   connection string, and **turn caching off**. Cached reads would hide other people's saves.
   Copy the configuration's id. Using the dashboard keeps the password out of shell history.
3. **Settings.** Copy `.env.cloudflare.example` to `.env.cloudflare` (git-ignored) and fill in
   `APP_URL`, `CLOUDFLARE_HYPERDRIVE_ID` and `MIGRATION_DATABASE_URL` (the direct connection
   string). `APP_URL` is `https://<worker name>.<your workers.dev subdomain>.workers.dev` unless
   you route a custom domain to the Worker.
4. **Sign in to Cloudflare** on this computer with `npx wrangler login`.
5. **Deploy** with `npm run cf:deploy`. It writes the git-ignored `wrangler.jsonc`, applies
   pending migrations to Neon, exports the pages to `out/`, bundles the API Worker and uploads
   both. Run it from a shell that hasn't loaded the local `.env`. Run it again for each release.
6. **Add the first manager** with `npm run cf:provision -- --email … --name … --role MANAGER`.
   Add everyone else on the People & roles page. With the default `IDENTITY_MODE=choose`,
   anyone with the address can pick any name: keep only sample data there, or put Cloudflare
   Access (or your single sign-on) in front and switch to `IDENTITY_MODE=header`.

How it fits together:

- Pages: `scripts/cloudflare.mjs` builds a static export from a temporary copy without the API
  routes and middleware (`.cloudflare-build/`), then writes `out/_headers` with the security
  headers and a Content-Security-Policy that lists the hashes of the inline scripts. Pages use
  no Worker processor time.
- API: `src/worker.ts` sends `/api/*` to `handleApi` in `src/server/api.ts`, the same handlers
  the Next.js API routes use on a Node server. Everything else is a static file.
- Database: `src/server/db.ts` uses a shared pool on a Node server. On Workers each request gets
  its own connection through the `HYPERDRIVE` binding, because a Worker's database connection
  can't be shared between requests. Sign-in, the workspace and the tracker read with plain SQL
  (`sql` and `snapshot`, one round trip in a read-only transaction); saves use Prisma.
- Local `.env` values are never uploaded. The Worker reads only its own vars
  (`APP_URL`, optional `SESSION_TTL_HOURS`, `IDENTITY_MODE` and `IDENTITY_HEADER`) and the
  Hyperdrive binding.
- `npm run test:e2e:cloudflare` runs the browser tests against the Worker build served locally
  by `wrangler dev` and connected to the test database (`npm run cf:preview` does the same with
  `PREVIEW_DATABASE_URL`).

Cost notes, as of December 2026 (check the providers' current terms):

- Cloudflare's free Workers plan allows 10 ms of processor time per request; time spent waiting
  on the database doesn't count, and the limit is enforced loosely. Measured in December 2026:
  pages 0 ms, reads about 2–25 ms (workspace up to about 50 ms with demo data), saves about
  30–115 ms. If requests show "Error 1102", saves are the likeliest cause; Workers Paid (US$5 a
  month) raises the limit. `npx wrangler tail --format json` shows each request's `cpuTime`.
- Hyperdrive's free plan allows 100,000 database queries a day (reset at midnight UTC). Open
  pages check for changes every 15 seconds and stop after five minutes without use or while the
  tab is hidden; each check is two queries. One page in use all workday is about 4,000 queries,
  so roughly 20 people working all day fit, with room for their saves and page loads.
- Neon's free plan includes 1 GB of storage per project, plenty for a workbench that stores text
  only, and 100 compute hours a month at the smallest size. The database runs while anyone has a
  workbench page in use, because open pages check for changes, and Neon stops it a few minutes
  after the last page goes idle or closes. A team working office hours uses about half the
  allowance; pages left open overnight use more. When the allowance runs out the database pauses
  until the next month unless you upgrade.

## Backup and restore acceptance

Use PostgreSQL-native tooling or an approved managed backup service. A backup file
may contain all business records, identity hashes and audit history: encrypt it,
restrict access, keep it outside the source tree, define retention, and monitor
backup completion. Never commit `pg_dump` output, `.local`, uploads or backups.

Before pilot acceptance, perform a restore into an isolated non-production
database. Verify schema/migration state, record counts and relationships,
permissions/session handling, evidence references and critical workflows. Record
the date, operator, recovery duration and any failures. Define recovery-point and
recovery-time targets with the business owner. No restore exercise is implied by
a successful application build or test run.

## Account lifecycle and monitoring

Add people explicitly (People & roles page or the CLI); no automatic seed creates a privileged
account. With single sign-on, people are matched by email, so keep the team list in step with
the organization's joiner/leaver process. Turning someone off ends their sessions at once.
Confirm disabled users lose access, monitor failed authentication and unexpected
authorization conflicts, and limit access to audit exports/logs. Do not log raw
passwords, tokens, database URLs or quote contents indiscriminately.

Establish an operating owner, alert routing, patch cadence, migration procedure,
incident process, data-retention policy and privileged-access review before
handling real information. Corporate SSO/MFA and integrations require separate
implementation and acceptance.
