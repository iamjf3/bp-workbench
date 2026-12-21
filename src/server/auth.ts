import { createHash, randomBytes } from "node:crypto";
import type { TeamRole, User } from "@prisma/client";
import { sql, sqlTransaction } from "./db";
import { asModel } from "./rows";
import { appUrl } from "./env";
import { AppError } from "./errors";
import { toEmployees } from "./tracker/project";

/**
 * Who is using the app. Two ways, set by IDENTITY_MODE:
 *
 * - "choose" (the default): people pick themselves from the team list. There is no password, so
 *   anyone who can open the app can act as anyone. Use it only where reaching the app is already
 *   limited, or with sample data.
 * - "header": your single sign-on, in front of the app, sends the signed-in person's email in the
 *   header named by IDENTITY_HEADER (for example X-Forwarded-Email). That person must already be
 *   on the team list. The proxy must remove any copy of that header sent by the browser.
 *
 * Either way, what each person may do is decided here on the server from their role.
 */
export type IdentityMode = "choose" | "header";
export type Account = User & { teamRole: TeamRole };

const cookieName = "bp_workbench_session";
const digest = (token: string) => createHash("sha256").update(token).digest("hex");
// A record id in the same style as Prisma's cuid() defaults.
const newId = () =>
  `c${randomBytes(15)
    .toString("base64url")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "0")}`;

function sessionToken(request: Request) {
  for (const part of (request.headers.get("cookie") || "").split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === cookieName) {
      const token = value.join("=");
      return /^[a-f0-9]{64}$/.test(token) ? token : null;
    }
  }
  return null;
}

/** The Set-Cookie value that starts a session, or ends it when `token` is empty. */
function sessionCookie(token: string, expiresAt?: Date) {
  return [
    `${cookieName}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    ...(appUrl().protocol === "https:" ? ["Secure"] : []),
    expiresAt ? `Expires=${expiresAt.toUTCString()}` : "Max-Age=0",
  ].join("; ");
}

export function identityMode(): IdentityMode {
  const value = (process.env.IDENTITY_MODE || "choose").trim().toLowerCase();
  if (value !== "choose" && value !== "header")
    throw new Error('IDENTITY_MODE must be "choose" or "header".');
  return value;
}

function identityHeader() {
  const name = process.env.IDENTITY_HEADER?.trim();
  if (!name || !/^[A-Za-z0-9-]+$/.test(name))
    throw new Error("Set IDENTITY_HEADER to the header your single sign-on sends.");
  return name;
}

export const publicUser = (user: Account) => ({
  id: user.id,
  name: user.name,
  email: user.email,
  role: user.role,
  teamRoleId: user.teamRoleId,
  teamRole: user.teamRole.name,
  view: user.teamRole.view,
});

export async function sessionUser(request: Request): Promise<Account | null> {
  if (identityMode() === "header") {
    const email = request.headers.get(identityHeader())?.trim().toLowerCase();
    if (!email || email.length > 254) return null;
    return accountWhere('u."email" = $1', email);
  }
  const token = sessionToken(request);
  if (!token) return null;
  // One query: open pages call this every few seconds, so it is plain SQL (see ./db).
  return accountWhere(
    'EXISTS (SELECT 1 FROM "Session" s WHERE s."userId" = u."id" AND s."tokenHash" = $1 AND s."expiresAt" > now())',
    digest(token),
  );
}

/** The active person matching `condition` (on "User" u), with their team role. */
async function accountWhere(condition: string, value: string): Promise<Account | null> {
  const [row] = await sql(
    `SELECT u.*, to_jsonb(t) AS "teamRoleRow" FROM "User" u JOIN "TeamRole" t ON t."id" = u."teamRoleId"
     WHERE u."active" AND ${condition} LIMIT 1`,
    [value],
  );
  if (!row) return null;
  const { teamRoleRow, ...user } = row as Record<string, unknown> & { teamRoleRow: TeamRole };
  const [account] = asModel<User>("User", [user]);
  return {
    ...account,
    teamRole: { ...teamRoleRow, createdAt: new Date(String(teamRoleRow.createdAt)) },
  };
}

export async function requireUser(request: Request) {
  const user = await sessionUser(request);
  if (!user)
    throw new AppError(
      identityMode() === "header"
        ? "Your sign-in didn't name anyone on the team. Ask a manager to add you."
        : "Choose who you are to continue.",
      401,
    );
  return user;
}

/** The people to choose from. Only in "choose" mode; with single sign-on there is no list. */
export async function choosablePeople() {
  if (identityMode() !== "choose") throw new AppError("Sign in through single sign-on.", 404);
  const [people, everyone, looks] = await Promise.all([
    sql<{ id: string; name: string; role: string; teamRole: string }>(
      `SELECT u."id", u."name", u."role", t."name" AS "teamRole" FROM "User" u
       JOIN "TeamRole" t ON t."id" = u."teamRoleId" WHERE u."active" ORDER BY u."name" ASC LIMIT 1000`,
    ),
    sql<{ id: string; name: string; active: boolean }>(`SELECT "id", "name", "active" FROM "User"`),
    sql<{ id: string; value: unknown }>(
      `SELECT "id", "value" FROM "TrackerRecord" WHERE "collection" = 'employees'`,
    ),
  ]);
  // The same color as on the person's proposals.
  const colors = new Map(
    toEmployees(everyone, new Map(looks.map((row) => [row.id, row.value]))).map((person) => [
      person.id,
      person.color,
    ]),
  );
  return people.map((person) => ({ ...person, color: colors.get(person.id) ?? null }));
}

function sessionHours() {
  const configured = Number(process.env.SESSION_TTL_HOURS || 8);
  return Number.isFinite(configured) && configured >= 1 && configured <= 24 ? configured : 8;
}

/** "choose" mode: start working as this person. Returns them and the session cookie to set. */
export async function choosePerson(userId: string) {
  if (identityMode() !== "choose") throw new AppError("Sign in through single sign-on.", 404);
  const user = await accountWhere('u."id" = $1', userId);
  if (!user) throw new AppError("That person isn't on the team list anymore.", 404);
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + sessionHours() * 60 * 60_000);
  await sqlTransaction(async (query) => {
    await query('DELETE FROM "Session" WHERE "expiresAt" < now()');
    await query(
      'INSERT INTO "Session" ("id", "tokenHash", "userId", "expiresAt") VALUES ($1, $2, $3, $4)',
      [newId(), digest(token), user.id, expiresAt],
    );
    await query(
      `INSERT INTO "AuditEntry" ("id", "userId", "action", "entityType", "entityId")
       VALUES ($1, $2, 'PERSON_CHOSEN', 'User', $2)`,
      [newId(), user.id],
    );
  });
  return { user: publicUser(user), cookie: sessionCookie(token, expiresAt) };
}

/** "choose" mode: stop working as the current person. Returns the cookie that ends the session. */
export async function logout(request: Request) {
  const token = sessionToken(request);
  if (token) {
    await sqlTransaction(async (query) => {
      const [session] = await query<{ userId: string }>(
        'DELETE FROM "Session" WHERE "tokenHash" = $1 RETURNING "userId"',
        [digest(token)],
      );
      if (session)
        await query(
          `INSERT INTO "AuditEntry" ("id", "userId", "action", "entityType", "entityId")
           VALUES ($1, $2, 'LOGOUT', 'User', $2)`,
          [newId(), session.userId],
        );
    });
  }
  return sessionCookie("");
}
