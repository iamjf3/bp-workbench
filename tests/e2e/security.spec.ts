import { createHash, randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { createPrisma } from "../../src/server/db";
import { requireTestDatabaseUrl } from "../../test-database.config";

const databaseUrl = requireTestDatabaseUrl();
const db = createPrisma(databaseUrl);
const prefix = `security-e2e-${randomUUID()}`;
const origin = "http://127.0.0.1:3021";
const emails = {
  analyst: `${prefix}-analyst@example.invalid`,
  ui: `${prefix}-ui@example.invalid`,
  logout: `${prefix}-logout@example.invalid`,
  inactive: `${prefix}-inactive@example.invalid`,
};
const ids: string[] = [];
const idOf: Record<string, string> = {};

/** There are no passwords: a person is chosen from the team list (IDENTITY_MODE=choose). */
async function signIn(request: APIRequestContext, email: string) {
  const result = await request.post("/api/auth/login", {
    headers: { Origin: origin },
    data: { userId: idOf[email] },
  });
  expect(result.status(), await result.text()).toBe(200);
  return result;
}

test.beforeAll(async () => {
  for (const [kind, email] of Object.entries(emails)) {
    const user = await db.user.create({
      data: { email, name: `${prefix} ${kind}`, role: "ANALYST" },
    });
    ids.push(user.id);
    idOf[email] = user.id;
  }
});

test.afterAll(async () => {
  // Only this run's unique identities and their auth/audit artifacts are removed.
  await db.auditEntry.deleteMany({ where: { userId: { in: ids } } });
  await db.notification.deleteMany({ where: { userId: { in: ids } } });
  await db.session.deleteMany({ where: { userId: { in: ids } } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
  await db.$disconnect();
});

test("unauthenticated business routes fail closed", async ({ request }) => {
  expect((await request.get("/api/workspace")).status()).toBe(401);
  expect((await request.get("/api/tracker")).status()).toBe(401);
  expect((await request.get("/api/changes")).status()).toBe(401);
  const change = { ops: [{ c: "settings", id: "_", fields: { ltaGoal: { o: 15, n: 99 } } }] };
  const tracker = await request.post("/api/tracker", { headers: { Origin: origin }, data: change });
  expect(tracker.status()).toBe(401);
  const action = await request.post("/api/actions", {
    headers: { Origin: origin },
    data: {
      action: "createContract",
      payload: { number: prefix, name: "Not created", customer: "Synthetic" },
    },
  });
  expect(action.status()).toBe(401);
  expect(await db.contract.findUnique({ where: { number: prefix } })).toBeNull();
  const session = await request.get("/api/auth/session");
  expect(session.status()).toBe(200);
  expect(await session.json()).toEqual({ mode: "choose", user: null });
});

test("missing and cross-site origins cannot choose a person or mutate", async ({ request }) => {
  const input = { userId: idOf[emails.analyst] };
  const missing = await request.post("/api/auth/login", { data: input });
  expect(missing.status()).toBe(403);
  const crossSite = await request.post("/api/auth/login", {
    headers: { Origin: "https://attacker.invalid" },
    data: input,
  });
  expect(crossSite.status()).toBe(403);
  await signIn(request, emails.analyst);
  const before = await db.auditEntry.count({ where: { userId: ids[0] } });
  const missingMutation = await request.post("/api/actions", {
    data: {
      action: "createContract",
      payload: { number: `${prefix}-forbidden`, name: "Not created", customer: "Synthetic" },
    },
  });
  expect(missingMutation.status()).toBe(403);
  const crossMutation = await request.post("/api/actions", {
    headers: { Origin: "https://attacker.invalid" },
    data: { action: "createContract", payload: {} },
  });
  expect(crossMutation.status()).toBe(403);
  const crossTracker = await request.post("/api/tracker", {
    headers: { Origin: "https://attacker.invalid" },
    data: { ops: [{ c: "tags", id: "t", create: { name: "Not created" } }] },
  });
  expect(crossTracker.status()).toBe(403);
  const fetchSite = await request.post("/api/actions", {
    headers: { Origin: origin, "Sec-Fetch-Site": "cross-site" },
    data: { action: "createContract", payload: {} },
  });
  expect(fetchSite.status()).toBe(403);
  expect(await db.auditEntry.count({ where: { userId: ids[0] } })).toBe(before);
  expect(await db.contract.findUnique({ where: { number: `${prefix}-forbidden` } })).toBeNull();
});

test("choosing yourself from the team list opens the workspace", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Who's working?" })).toBeVisible();
  await expect(page.getByText(/No password in this version/)).toBeVisible();
  await page.getByRole("button", { name: new RegExp(`${prefix} ui`) }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible({
    timeout: 30_000,
  });
  const menu = page.getByRole("navigation", { name: "Workspace", exact: true });
  await expect(menu.getByRole("button", { name: "People & Roles" })).toHaveCount(0);
  await expect(menu.getByRole("button")).toHaveCount(9);
  await expect(
    page.getByRole("banner").getByRole("button", { name: "Inbox, 0 unread" }),
  ).toBeVisible();
  expect(await db.session.count({ where: { userId: idOf[emails.ui] } })).toBe(1);
});

test("the team list shows active people without their emails", async ({ request }) => {
  await db.user.update({ where: { email: emails.inactive }, data: { active: false } });
  try {
    const result = await request.get("/api/auth/people");
    expect(result.status()).toBe(200);
    const { mode, people } = await result.json();
    expect(mode).toBe("choose");
    const mine = people.filter((person: { name: string }) => person.name.startsWith(prefix));
    expect(mine.map((person: { id: string }) => person.id)).not.toContain(idOf[emails.inactive]);
    expect(mine.length).toBe(ids.length - 1);
    for (const person of people)
      expect(Object.keys(person).sort()).toEqual(["color", "id", "name", "role", "teamRole"]);
  } finally {
    await db.user.update({ where: { email: emails.inactive }, data: { active: true } });
  }
});

test("opaque sessions are HTTP-only, strict same-site, hash-stored and DTOs omit secrets", async ({
  request,
}) => {
  const loginStartedAt = Date.now();
  await signIn(request, emails.analyst);
  const loginFinishedAt = Date.now();
  const state = await request.storageState();
  const cookie = state.cookies.find((value) => value.name === "bp_workbench_session");
  expect(cookie).toBeDefined();
  expect(cookie!.value).toMatch(/^[a-f0-9]{64}$/);
  expect(cookie!.httpOnly).toBe(true);
  expect(cookie!.sameSite).toBe("Strict");
  expect(cookie!.path).toBe("/");
  expect(cookie!.expires).toBeGreaterThan(Date.now() / 1000);
  const digest = createHash("sha256").update(cookie!.value).digest("hex");
  const stored = await db.session.findUniqueOrThrow({ where: { tokenHash: digest } });
  expect(stored.createdAt.getTime()).toBeGreaterThanOrEqual(loginStartedAt - 1000);
  expect(stored.createdAt.getTime()).toBeLessThanOrEqual(loginFinishedAt + 1000);
  const ttlHours = Number(process.env.SESSION_TTL_HOURS || 8);
  const expectedTtl =
    (Number.isFinite(ttlHours) && ttlHours >= 1 && ttlHours <= 24 ? ttlHours : 8) * 60 * 60_000;
  expect(stored.expiresAt.getTime()).toBeGreaterThanOrEqual(loginStartedAt + expectedTtl - 1000);
  expect(stored.expiresAt.getTime()).toBeLessThanOrEqual(loginFinishedAt + expectedTtl + 1000);
  const loginAudit = await db.auditEntry.findFirstOrThrow({
    where: { userId: stored.userId, action: "PERSON_CHOSEN" },
    orderBy: { createdAt: "desc" },
  });
  expect(loginAudit.createdAt.getTime()).toBeGreaterThanOrEqual(loginStartedAt - 1000);
  expect(loginAudit.createdAt.getTime()).toBeLessThanOrEqual(loginFinishedAt + 1000);
  expect(stored.tokenHash).not.toBe(cookie!.value);
  expect(await db.session.findUnique({ where: { tokenHash: cookie!.value } })).toBeNull();
  const result = await request.get("/api/workspace");
  expect(result.status()).toBe(200);
  const data = await result.json();
  expect(data.user.email).toBe(emails.analyst);
  expect(data.user.role).toBe("ANALYST");
  expect(Object.keys(data.user).sort()).toEqual([
    "email",
    "id",
    "name",
    "role",
    "teamRole",
    "teamRoleId",
    "view",
  ]);
  expect(data.user.teamRole).toBe("B&P");
  expect(data.user.view).toBe("bp");
  expect(data.people).toEqual([]);
  expect(JSON.stringify(data)).not.toMatch(/"(?:passwordHash|tokenHash|sessions|password)"\s*:/);
  expect(
    data.users.every(
      (value: Record<string, unknown>) =>
        Object.keys(value).sort().join(",") === "email,id,name,role,teamRole,teamRoleId,view",
    ),
  ).toBe(true);
  const session = await request.get("/api/auth/session");
  expect(Object.keys((await session.json()).user).sort()).toEqual([
    "email",
    "id",
    "name",
    "role",
    "teamRole",
    "teamRoleId",
    "view",
  ]);
});

test("analysts cannot invoke manager-only actions through the API", async ({ request }) => {
  await signIn(request, emails.analyst);
  const before = await db.auditEntry.count({
    where: { userId: ids[0], action: "SUPPLIER_ELIGIBILITY_UPDATED" },
  });
  const result = await request.post("/api/actions", {
    headers: { Origin: origin },
    data: {
      action: "updateSupplier",
      payload: {
        supplierId: "not-a-real-supplier",
        eligibility: "ELIGIBLE",
        strategy: "GROW",
        commodityCodes: [],
        evidenceNote: "No mutation should occur",
      },
    },
  });
  expect(result.status()).toBe(403);
  expect((await result.json()).message).toContain("Only a manager");
  expect(
    await db.auditEntry.count({
      where: { userId: ids[0], action: "SUPPLIER_ELIGIBILITY_UPDATED" },
    }),
  ).toBe(before);
});

test("logout revokes the stored session, including replay of the old cookie", async ({
  request,
  playwright,
}) => {
  await signIn(request, emails.logout);
  const oldState = await request.storageState();
  const cookie = oldState.cookies.find((value) => value.name === "bp_workbench_session")!;
  const tokenHash = createHash("sha256").update(cookie.value).digest("hex");
  const result = await request.post("/api/auth/logout", { headers: { Origin: origin } });
  expect(result.status()).toBe(200);
  expect(await db.session.findUnique({ where: { tokenHash } })).toBeNull();
  expect((await request.get("/api/workspace")).status()).toBe(401);
  const replay = await playwright.request.newContext({ baseURL: origin, storageState: oldState });
  try {
    expect((await replay.get("/api/workspace")).status()).toBe(401);
    expect(await (await replay.get("/api/auth/session")).json()).toEqual({
      mode: "choose",
      user: null,
    });
  } finally {
    await replay.dispose();
  }
});

test("deactivating an account immediately removes existing-session access", async ({ request }) => {
  await signIn(request, emails.inactive);
  const user = await db.user.update({ where: { email: emails.inactive }, data: { active: false } });
  expect((await request.get("/api/workspace")).status()).toBe(401);
  const action = await request.post("/api/actions", {
    headers: { Origin: origin },
    data: {
      action: "createContract",
      payload: { number: `${prefix}-inactive`, name: "Not created", customer: "Synthetic" },
    },
  });
  expect(action.status()).toBe(401);
  expect(await db.contract.findUnique({ where: { number: `${prefix}-inactive` } })).toBeNull();
  const result = await request.post("/api/auth/login", {
    headers: { Origin: origin },
    data: { userId: user.id },
  });
  expect(result.status()).toBe(404);
  expect((await result.json()).message).toBe("That person isn't on the team list anymore.");
  expect(
    await db.auditEntry.count({ where: { userId: user.id, action: "CONTRACT_CREATED" } }),
  ).toBe(0);
});
