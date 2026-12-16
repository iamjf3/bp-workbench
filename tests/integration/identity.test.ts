import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/server/db";

// Stand-in for the request headers a single sign-on proxy would send.
const sent = new Headers();
vi.mock("next/headers", () => ({
  headers: async () => sent,
  cookies: async () => ({ get: () => undefined, set: () => undefined }),
}));
const { choosablePeople, requireUser, sessionUser } = await import("@/server/auth");

const tag = `sso-${randomUUID().slice(0, 10)}`;
const email = `${tag}@example.invalid`;

beforeAll(async () => {
  process.env.IDENTITY_MODE = "header";
  process.env.IDENTITY_HEADER = "X-Forwarded-Email";
  await db.user.create({ data: { email, name: `${tag} person`, role: "ANALYST" } });
});
afterEach(() => sent.delete("X-Forwarded-Email"));
afterAll(async () => {
  delete process.env.IDENTITY_MODE;
  delete process.env.IDENTITY_HEADER;
  await db.user.deleteMany({ where: { email } });
});

describe("single sign-on identity (IDENTITY_MODE=header)", () => {
  it("finds the person named by the header, case-insensitively, with their team role", async () => {
    sent.set("X-Forwarded-Email", email.toUpperCase());
    const user = await sessionUser();
    expect(user?.email).toBe(email);
    expect(user?.teamRole.name).toBe("B&P");
  });

  it("lets no one in without the header, or for someone not on the team list or turned off", async () => {
    expect(await sessionUser()).toBeNull();
    await expect(requireUser()).rejects.toThrow("didn't name anyone on the team");
    sent.set("X-Forwarded-Email", `${tag}-stranger@example.invalid`);
    expect(await sessionUser()).toBeNull();
    sent.set("X-Forwarded-Email", email);
    await db.user.update({ where: { email }, data: { active: false } });
    try {
      expect(await sessionUser()).toBeNull();
    } finally {
      await db.user.update({ where: { email }, data: { active: true } });
    }
  });

  it("offers no team list to choose from", async () => {
    await expect(choosablePeople()).rejects.toThrow("single sign-on");
  });
});
