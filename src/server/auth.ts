import { createHash, randomBytes } from "node:crypto";
import { cookies, headers } from "next/headers";
import type { TeamRole, User } from "@prisma/client";
import { db } from "./db";
import { appUrl } from "./env";
import { AppError } from "./errors";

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

export async function sessionUser(): Promise<Account | null> {
  if (identityMode() === "header") {
    const email = (await headers()).get(identityHeader())?.trim().toLowerCase();
    if (!email || email.length > 254) return null;
    return db.user.findFirst({ where: { email, active: true }, include: { teamRole: true } });
  }
  const token = (await cookies()).get(cookieName)?.value;
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  // One query: open pages call this every few seconds, and hosted plans count queries.
  return db.user.findFirst({
    where: {
      active: true,
      sessions: { some: { tokenHash: digest(token), expiresAt: { gt: new Date() } } },
    },
    include: { teamRole: true },
  });
}

export async function requireUser() {
  const user = await sessionUser();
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
  const people = await db.user.findMany({
    where: { active: true },
    include: { teamRole: true },
    orderBy: [{ name: "asc" }],
    take: 1000,
  });
  return people.map((person) => ({
    id: person.id,
    name: person.name,
    role: person.role,
    teamRole: person.teamRole.name,
  }));
}

function sessionHours() {
  const configured = Number(process.env.SESSION_TTL_HOURS || 8);
  return Number.isFinite(configured) && configured >= 1 && configured <= 24 ? configured : 8;
}

/** "choose" mode: start working as this person. */
export async function choosePerson(userId: string) {
  if (identityMode() !== "choose") throw new AppError("Sign in through single sign-on.", 404);
  const user = await db.user.findFirst({
    where: { id: userId, active: true },
    include: { teamRole: true },
  });
  if (!user) throw new AppError("That person isn't on the team list anymore.", 404);
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + sessionHours() * 60 * 60_000);
  await db.$transaction(async (tx) => {
    await tx.session.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    await tx.session.create({ data: { userId: user.id, tokenHash: digest(token), expiresAt } });
    await tx.auditEntry.create({
      data: { userId: user.id, action: "PERSON_CHOSEN", entityType: "User", entityId: user.id },
    });
  });
  (await cookies()).set(cookieName, token, {
    httpOnly: true,
    sameSite: "strict",
    secure: appUrl().protocol === "https:",
    path: "/",
    expires: expiresAt,
  });
  return publicUser(user);
}

/** "choose" mode: stop working as the current person, to pick someone else. */
export async function logout() {
  const token = (await cookies()).get(cookieName)?.value;
  if (token && /^[a-f0-9]{64}$/.test(token)) {
    await db.$transaction(async (tx) => {
      const session = await tx.session.findUnique({ where: { tokenHash: digest(token) } });
      if (session) {
        const removed = await tx.session.deleteMany({ where: { id: session.id } });
        if (removed.count)
          await tx.auditEntry.create({
            data: {
              userId: session.userId,
              action: "LOGOUT",
              entityType: "User",
              entityId: session.userId,
            },
          });
      }
    });
  }
  (await cookies()).set(cookieName, "", {
    httpOnly: true,
    sameSite: "strict",
    secure: appUrl().protocol === "https:",
    path: "/",
    maxAge: 0,
  });
}
