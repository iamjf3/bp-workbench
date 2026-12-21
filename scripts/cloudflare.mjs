#!/usr/bin/env node
/**
 * Runs the Workbench on Cloudflare Workers, with PostgreSQL (for example Neon) behind Hyperdrive.
 * The pages are exported as plain files that Cloudflare serves on its own; the Worker
 * (src/worker.ts) runs only the API, without Next.js.
 *
 *   node scripts/cloudflare.mjs config    write wrangler.jsonc from the settings below
 *   node scripts/cloudflare.mjs pages     export the pages into out/ (part of preview and deploy)
 *   node scripts/cloudflare.mjs preview   build and run the Worker locally on 127.0.0.1:3021
 *   node scripts/cloudflare.mjs deploy    apply migrations, build, and deploy to Cloudflare
 *   node scripts/cloudflare.mjs provision --email … --name … --role MANAGER|ANALYST
 *                                         add a person to the deployment's team list
 *   node scripts/cloudflare.mjs demo      add or refresh the made-up demo work (DEMO-… records)
 *
 * Settings come from the environment; `npm run cf:*` also reads a git-ignored .env.cloudflare.
 * wrangler.jsonc is generated and git-ignored, because it names this deployment.
 *
 *   APP_URL                    the address people open (https://…); required for deploy
 *   CLOUDFLARE_HYPERDRIVE_ID   the Hyperdrive configuration's id; required for deploy
 *   MIGRATION_DATABASE_URL     the database's direct (not pooled) connection string; required
 *                              for deploy, provision and demo. Used only on this computer.
 *   CLOUDFLARE_WORKER_NAME     optional; default proposal-workbench
 *   SESSION_TTL_HOURS          optional; default 8
 *   IDENTITY_MODE              optional; "choose" (default) or "header" (single sign-on)
 *   IDENTITY_HEADER            with "header": the header carrying the signed-in email
 *   PARTS_SOURCE, BOM_SOURCE, PO_HISTORY_SOURCE   optional: demo (default), off or an HTTPS URL
 *   PARTS_SOURCE_LABEL, BOM_SOURCE_LABEL, PO_HISTORY_SOURCE_LABEL   optional display names
 *   Set bearer tokens separately with wrangler secret put (see docs/DATA_SOURCES.md).
 *   PREVIEW_DATABASE_URL       preview only: the local PostgreSQL database the Worker uses
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const command = process.argv[2];
const previewPort = 3021;
const placeholderHyperdriveId = "00000000000000000000000000000000";

function fail(message) {
  console.error(`cloudflare: ${message}`);
  process.exit(1);
}

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) fail(`set ${name} (in the environment or .env.cloudflare).`);
  return value;
}

function origin(value, name) {
  let url;
  try {
    url = new URL(value);
  } catch {
    fail(`${name} is not a valid address.`);
  }
  if (url.pathname !== "/" || url.search || url.hash || url.username || url.password)
    fail(`${name} must be only the address's origin, like https://workbench.example.com.`);
  return url.origin;
}

function run(program, args, extraEnv = {}) {
  const result = spawnSync(program, args, {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, ...extraEnv },
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function writeConfig({ appUrl, hyperdriveId }) {
  const name = process.env.CLOUDFLARE_WORKER_NAME?.trim() || "proposal-workbench";
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(name))
    fail("CLOUDFLARE_WORKER_NAME may use only lowercase letters, digits and hyphens.");
  if (!/^[0-9a-f]{32}$/.test(hyperdriveId))
    fail("CLOUDFLARE_HYPERDRIVE_ID should be the 32-character id Cloudflare shows.");
  const vars = { APP_URL: appUrl };
  for (const name of [
    "SESSION_TTL_HOURS",
    "IDENTITY_MODE",
    "IDENTITY_HEADER",
    "PARTS_SOURCE",
    "BOM_SOURCE",
    "PO_HISTORY_SOURCE",
    "SUPPLIERS_SOURCE",
    "PARTS_SOURCE_LABEL",
    "BOM_SOURCE_LABEL",
    "PO_HISTORY_SOURCE_LABEL",
    "SUPPLIERS_SOURCE_LABEL",
  ])
    if (process.env[name]) vars[name] = process.env[name];
  const config = {
    $schema: "node_modules/wrangler/config-schema.json",
    name,
    main: "src/worker.ts",
    compatibility_date: "2026-12-01",
    compatibility_flags: ["nodejs_compat", "global_fetch_strictly_public"],
    workers_dev: true,
    preview_urls: false,
    // Pages are plain files Cloudflare serves without running the Worker. Only /api/ runs code,
    // which keeps each request well inside the Workers Free plan's CPU allowance.
    assets: {
      directory: "out",
      binding: "ASSETS",
      run_worker_first: ["/api/*"],
      html_handling: "auto-trailing-slash",
      not_found_handling: "404-page",
    },
    hyperdrive: [{ binding: "HYPERDRIVE", id: hyperdriveId }],
    vars,
    observability: { enabled: true },
  };
  const header =
    "// Generated by scripts/cloudflare.mjs. Do not edit or commit; re-run it instead.\n";
  writeFileSync(path.join(root, "wrangler.jsonc"), header + JSON.stringify(config, null, 2) + "\n");
  console.log(`cloudflare: wrote wrangler.jsonc for Worker "${name}" at ${appUrl}.`);
}

/**
 * Exports the pages as plain files into out/. Next.js can only export an app without API routes
 * or middleware, so this builds a copy of the app without them (the Worker serves the API) and
 * without this computer's .env files, then adds a _headers file with the browser policy the
 * middleware would have sent.
 */
function build() {
  const stage = path.join(root, ".cloudflare-build");
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(path.join(stage, "scripts"), { recursive: true });
  for (const item of [
    "src",
    "public",
    "package.json",
    "tsconfig.json",
    "next.config.ts",
    "next-env.d.ts",
    "postcss.config.mjs",
    "scripts/postcss-exclude-tracker.cjs",
  ])
    cpSync(path.join(root, item), path.join(stage, item), { recursive: true });
  symlinkSync(path.join(root, "node_modules"), path.join(stage, "node_modules"), "dir");
  for (const item of ["src/app/api", "src/middleware.ts", "src/worker.ts"])
    rmSync(path.join(stage, item), { recursive: true, force: true });
  // The Node server renders each page per request for the middleware's script nonce; the
  // exported pages are rendered once and allowed by hash below instead.
  const layout = path.join(stage, "src/app/layout.tsx");
  const dynamic = 'export const dynamic = "force-dynamic";\n';
  const source = readFileSync(layout, "utf8");
  if (!source.includes(dynamic)) fail("src/app/layout.tsx changed; update build() to match.");
  writeFileSync(layout, source.replace(dynamic, ""));
  const result = spawnSync("npx", ["next", "build"], {
    cwd: stage,
    stdio: "inherit",
    env: { ...process.env, WORKBENCH_STATIC_EXPORT: "1", NEXT_TELEMETRY_DISABLED: "1" },
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
  const out = path.join(root, "out");
  rmSync(out, { recursive: true, force: true });
  renameSync(path.join(stage, "out"), out);
  rmSync(stage, { recursive: true, force: true });
  writeFileSync(path.join(out, "_headers"), headersFile(out));
}

/** Cloudflare's _headers for the exported pages: the same policy as src/middleware.ts. */
function headersFile(out) {
  const hashes = new Set();
  const visit = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.name.endsWith(".html"))
        for (const [, attributes, body] of readFileSync(file, "utf8").matchAll(
          /<script([^>]*)>([\s\S]*?)<\/script>/g,
        ))
          if (!/\bsrc=/.test(attributes) && body)
            hashes.add(`'sha256-${createHash("sha256").update(body).digest("base64")}'`);
    }
  };
  visit(out);
  const policy = [
    "default-src 'self'",
    `script-src 'self' ${[...hashes].sort().join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
  ].join("; ");
  return [
    "/*",
    `  Content-Security-Policy: ${policy}`,
    "  X-Content-Type-Options: nosniff",
    "  X-Frame-Options: DENY",
    "  Referrer-Policy: same-origin",
    "  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()",
    "  Cross-Origin-Opener-Policy: same-origin",
    "  X-DNS-Prefetch-Control: off",
    "/_next/static/*",
    "  Cache-Control: public, max-age=31536000, immutable",
    "",
  ].join("\n");
}

if (command === "config") {
  writeConfig({
    appUrl: origin(required("APP_URL"), "APP_URL"),
    hyperdriveId: required("CLOUDFLARE_HYPERDRIVE_ID"),
  });
} else if (command === "pages") {
  build();
} else if (command === "preview") {
  // Wrangler insists on a password in the local connection string, and Prisma's ?schema= option
  // means nothing to the Worker's PostgreSQL driver. A local database that trusts connections
  // without a password ignores the stand-in.
  const database = new URL(required("PREVIEW_DATABASE_URL"));
  if (!database.password) database.password = "local-preview";
  database.searchParams.delete("schema");
  const appUrl = `http://127.0.0.1:${previewPort}`;
  writeConfig({ appUrl, hyperdriveId: placeholderHyperdriveId });
  build();
  // Locally, wrangler connects the HYPERDRIVE binding straight to this database.
  run(
    "npx",
    [
      "wrangler",
      "dev",
      "--ip",
      "127.0.0.1",
      "--port",
      String(previewPort),
      "--var",
      `APP_URL:${appUrl}`,
    ],
    { CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: database.toString() },
  );
} else if (command === "deploy") {
  const appUrl = origin(required("APP_URL"), "APP_URL");
  if (!appUrl.startsWith("https://")) fail("APP_URL must use https:// for a deployment.");
  writeConfig({ appUrl, hyperdriveId: required("CLOUDFLARE_HYPERDRIVE_ID") });
  const migrationUrl = required("MIGRATION_DATABASE_URL");
  console.log("cloudflare: applying database migrations…");
  run("npx", ["prisma", "migrate", "deploy"], { DATABASE_URL: migrationUrl });
  build();
  run("npx", ["wrangler", "deploy"]);
} else if (command === "provision") {
  run("node", ["--import", "tsx", "scripts/provision-user.ts", ...process.argv.slice(3)], {
    DATABASE_URL: required("MIGRATION_DATABASE_URL"),
  });
} else if (command === "demo") {
  run("node", ["--import", "tsx", "scripts/demo-data.ts"], {
    DATABASE_URL: required("MIGRATION_DATABASE_URL"),
  });
} else {
  fail("use one of: config, pages, preview, deploy, provision, demo.");
}
