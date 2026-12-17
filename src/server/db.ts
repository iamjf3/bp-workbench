import { AsyncLocalStorage } from "node:async_hooks";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";

/**
 * The database, two ways.
 *
 * - `db`: Prisma, for every change, so each save runs in one PostgreSQL transaction with all its
 *   business rules.
 * - `sql`: plain SQL through the small `pg` client, for the reads open pages repeat (who is
 *   signed in, whether anything changed, the workspace snapshot). It skips Prisma's start-up
 *   cost, which matters on Cloudflare Workers, where each request has little CPU to spend.
 *
 * On a Node server (local development, tests, self-hosting) both are shared. On Cloudflare
 * Workers a connection can only be used by the request that opened it, so src/worker.ts wraps
 * each request in `withRequestDatabase`, which gives that request its own connections through
 * the Worker's Hyperdrive binding (a connection pool in front of PostgreSQL).
 */

type Scope = { connectionString: string; client?: PrismaClient; sql?: Promise<pg.Client> };
const globalDb = globalThis as unknown as {
  bpWorkbenchPrisma?: PrismaClient;
  bpWorkbenchSql?: pg.Pool;
};
const requestScope = new AsyncLocalStorage<Scope>();

// Prisma's ?schema= option means nothing to the pg driver.
const plainUrl = (value: string) => {
  const url = new URL(value);
  url.searchParams.delete("schema");
  return url.toString();
};

// Values as Prisma returns them: dates (PostgreSQL `date`) at midnight UTC, big counts as text.
const types = {
  getTypeParser: ((oid: number, format?: "text" | "binary") =>
    oid === pg.types.builtins.DATE
      ? (value: string) => new Date(`${value}T00:00:00.000Z`)
      : pg.types.getTypeParser(oid, format)) as typeof pg.types.getTypeParser,
};

/** A Prisma client for a connection string. Prisma runs without its query engine here, so it
 * always goes through the pg driver adapter. */
export function createPrisma(connectionString: string) {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: plainUrl(connectionString) }),
    log: ["error"],
  });
}

function nodeClient() {
  const client = globalDb.bpWorkbenchPrisma ?? createPrisma(process.env.DATABASE_URL || "");
  if (process.env.NODE_ENV !== "production") globalDb.bpWorkbenchPrisma = client;
  return client;
}

/** Runs one request with its own database connections, closed once the response is ready. */
export async function withRequestDatabase<T>(
  connectionString: string,
  run: () => Promise<T>,
  waitUntil: (work: Promise<unknown>) => void,
): Promise<T> {
  const scope: Scope = { connectionString };
  try {
    return await requestScope.run(scope, run);
  } finally {
    if (scope.client) waitUntil(scope.client.$disconnect());
    if (scope.sql) waitUntil(scope.sql.then((client) => client.end()).catch(() => undefined));
  }
}

function activeClient() {
  const scope = requestScope.getStore();
  if (!scope) return nodeClient();
  scope.client ??= createPrisma(scope.connectionString);
  return scope.client;
}

export const db = new Proxy({} as PrismaClient, {
  get(_target, property) {
    const client = activeClient();
    const value = Reflect.get(client, property, client);
    return typeof value === "function" ? value.bind(client) : value;
  },
});

function pool() {
  globalDb.bpWorkbenchSql ??= new pg.Pool({
    connectionString: plainUrl(process.env.DATABASE_URL || ""),
    types,
    max: 5,
  });
  return globalDb.bpWorkbenchSql;
}

function requestClient(scope: Scope) {
  scope.sql ??= (async () => {
    const client = new pg.Client({ connectionString: plainUrl(scope.connectionString), types });
    await client.connect();
    return client;
  })();
  return scope.sql;
}

/** Runs `work` with one connection: the request's own on Workers, a pooled one on Node. */
async function withConnection<T>(work: (client: pg.ClientBase) => Promise<T>): Promise<T> {
  const scope = requestScope.getStore();
  if (scope) return work(await requestClient(scope));
  const client = await pool().connect();
  try {
    return await work(client);
  } finally {
    client.release();
  }
}

/** Runs plain SQL. Use only for reads and sign-in; other changes go through `db`. */
export async function sql<Row extends object = Record<string, unknown>>(
  text: string,
  values: unknown[] = [],
): Promise<Row[]> {
  const scope = requestScope.getStore();
  const client = scope ? await requestClient(scope) : pool();
  return (await client.query(text, values)).rows as Row[];
}

/** Several reads in one round trip, all from one consistent snapshot of the database. */
export function snapshot(statements: string[]): Promise<Record<string, unknown>[][]> {
  const script = ["BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY", ...statements, "COMMIT"].join(
    ";\n",
  );
  return withConnection(async (client) => {
    try {
      const results = (await client.query(script)) as unknown as pg.QueryResult[];
      return results.slice(1, -1).map((result) => result.rows as Record<string, unknown>[]);
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  });
}

type Query = <Row extends object = Record<string, unknown>>(
  text: string,
  values?: unknown[],
) => Promise<Row[]>;

/** A small change in one transaction with plain SQL, for signing in and out. */
export function sqlTransaction<T>(run: (query: Query) => Promise<T>): Promise<T> {
  return withConnection(async (client) => {
    const query: Query = async (text, values = []) =>
      (await client.query(text, values)).rows as never[];
    try {
      await client.query("BEGIN");
      const result = await run(query);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  });
}
