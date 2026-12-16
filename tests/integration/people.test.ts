import { randomUUID } from "node:crypto";
import type { User } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { performAction } from "@/server/actions";
import { db } from "@/server/db";
import { workspace } from "@/server/workspace";

let tag: string;
let manager: User;
let analyst: User;

beforeEach(async () => {
  tag = `PPL-${randomUUID().slice(0, 10).toUpperCase()}`;
  [manager, analyst] = await Promise.all([
    db.user.create({
      data: { email: `${tag.toLowerCase()}-m@example.invalid`, name: `${tag} M`, role: "MANAGER" },
    }),
    db.user.create({
      data: { email: `${tag.toLowerCase()}-a@example.invalid`, name: `${tag} A`, role: "ANALYST" },
    }),
  ]);
});

afterEach(async () => {
  const users = await db.user.findMany({
    where: { email: { startsWith: tag.toLowerCase() } },
    select: { id: true },
  });
  const ids = users.map((user) => user.id);
  await db.auditEntry.deleteMany({ where: { userId: { in: ids } } });
  await db.session.deleteMany({ where: { userId: { in: ids } } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
  await db.teamRole.deleteMany({ where: { name: { startsWith: tag } } });
});

describe("people and team roles", () => {
  it("lets managers add people and change their team role and access, with an audit trail", async () => {
    await expect(
      performAction(analyst, "savePerson", {
        name: "Not added",
        email: `${tag.toLowerCase()}-x@example.invalid`,
        role: "ANALYST",
        teamRoleId: "bp",
      }),
    ).rejects.toThrow("Only a manager");

    const added = await performAction(manager, "savePerson", {
      name: `${tag} New`,
      email: `${tag.toLowerCase()}-NEW@example.invalid`,
      role: "ANALYST",
      teamRoleId: "bp",
    });
    const userId = added.data?.userId as string;
    const person = await db.user.findUniqueOrThrow({ where: { id: userId } });
    expect(person.email).toBe(`${tag.toLowerCase()}-new@example.invalid`);
    expect(person.teamRoleId).toBe("bp");

    await expect(
      performAction(manager, "savePerson", {
        name: "Duplicate",
        email: analyst.email,
        role: "ANALYST",
        teamRoleId: "bp",
      }),
    ).rejects.toThrow("already has that email");

    const role = await performAction(manager, "saveTeamRole", {
      name: `${tag} Program manager`,
      view: "bp",
    });
    const teamRoleId = role.data?.teamRoleId as string;
    await expect(
      performAction(manager, "saveTeamRole", { name: `${tag} Bad`, view: "not-a-view" }),
    ).rejects.toThrow();

    await db.session.create({
      data: {
        userId,
        tokenHash: randomUUID().replace(/-/g, ""),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    await performAction(manager, "savePerson", {
      userId,
      name: `${tag} New`,
      email: person.email,
      role: "MANAGER",
      teamRoleId,
    });
    const changed = await db.user.findUniqueOrThrow({ where: { id: userId } });
    expect(changed.role).toBe("MANAGER");
    expect(changed.teamRoleId).toBe(teamRoleId);
    // A change of access ends their open sessions, so it applies at once.
    expect(await db.session.count({ where: { userId } })).toBe(0);

    await expect(
      performAction(manager, "saveTeamRole", {
        teamRoleId,
        name: `${tag} Program manager`,
        view: "bp",
        active: false,
      }),
    ).rejects.toThrow("Move everyone off");

    const audit = await db.auditEntry.findMany({
      where: { userId: manager.id },
      orderBy: { createdAt: "asc" },
      select: { action: true },
    });
    expect(audit.map((row) => row.action)).toEqual([
      "USER_ADDED",
      "TEAM_ROLE_ADDED",
      "USER_UPDATED",
    ]);
  });

  it("shows managers everyone with their team role, and analysts no one's email list", async () => {
    await db.user.update({ where: { id: analyst.id }, data: { active: false } });
    const managerView = await workspace(manager);
    expect(managerView.user.teamRole).toBe("B&P");
    expect(managerView.user.view).toBe("bp");
    expect(managerView.teamRoles.some((role) => role.id === "bp" && role.name === "B&P")).toBe(
      true,
    );
    const inactive = managerView.people.find((person) => person.id === analyst.id);
    expect(inactive?.active).toBe(false);
    expect(managerView.users.some((user) => user.id === analyst.id)).toBe(false);
    await db.user.update({ where: { id: analyst.id }, data: { active: true } });
    expect((await workspace(analyst)).people).toEqual([]);
  });

  it("keeps at least one active manager", async () => {
    const others = await db.user.count({
      where: { role: "MANAGER", active: true, id: { not: manager.id } },
    });
    const demote = performAction(manager, "savePerson", {
      userId: manager.id,
      name: manager.name,
      email: manager.email,
      role: "ANALYST",
      teamRoleId: "bp",
    });
    if (others === 0) await expect(demote).rejects.toThrow("at least one active manager");
    else await demote;
  });
});
