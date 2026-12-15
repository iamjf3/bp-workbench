import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { getCloudflareContext } from "@opennextjs/cloudflare";

/**
 * One database client for the whole server.
 *
 * On a Node server (local development, tests, self-hosting) a single client is shared.
 * On Cloudflare Workers a database connection can only be used by the request that opened it,
 * so each request gets its own client, connected through the Worker's Hyperdrive binding (a
 * connection pool in front of PostgreSQL). Both run the same PostgreSQL transactions.
 */

type HyperdriveEnv = { HYPERDRIVE?: { connectionString: string } };

const globalDb = globalThis as unknown as { bpWorkbenchPrisma?: PrismaClient };
const perRequest = new WeakMap<object, PrismaClient>();

export function onCloudflareWorkers() {
  return typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";
}

function nodeClient() {
  const client = globalDb.bpWorkbenchPrisma ?? new PrismaClient({ log: ["error"] });
  if (process.env.NODE_ENV !== "production") globalDb.bpWorkbenchPrisma = client;
  return client;
}

function workersClient() {
  const { env, ctx } = getCloudflareContext();
  const existing = perRequest.get(ctx);
  if (existing) return existing;
  const connectionString = (env as HyperdriveEnv).HYPERDRIVE?.connectionString;
  if (!connectionString) throw new Error("The Worker's HYPERDRIVE binding is not configured.");
  const client = new PrismaClient({ adapter: new PrismaPg({ connectionString }), log: ["error"] });
  perRequest.set(ctx, client);
  return client;
}

function activeClient() {
  return onCloudflareWorkers() ? workersClient() : nodeClient();
}

export const db = new Proxy({} as PrismaClient, {
  get(_target, property) {
    const client = activeClient();
    const value = Reflect.get(client, property, client);
    return typeof value === "function" ? value.bind(client) : value;
  },
});
