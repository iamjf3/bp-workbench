import type { User } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors";
import { audit, manager, type Tx } from "./records";
import type { ActionResult } from "@/shared/contracts";
import { isViewId } from "@/shared/contracts";

/**
 * The team list and team roles, kept by managers on the People page (or directly in the
 * database). A person's role (ANALYST/MANAGER) is what they may do; their team role is their
 * function, which picks their view.
 */
const id = z.string().trim().min(1).max(64);
const name = (max: number) => z.string().trim().min(1).max(max);

const personInput = z
  .object({
    userId: id.optional(),
    name: name(120),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .max(254)
      .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Enter a valid email."),
    role: z.enum(["ANALYST", "MANAGER"]),
    teamRoleId: id,
    active: z.boolean().default(true),
  })
  .strict();

const teamRoleInput = z
  .object({
    teamRoleId: id.optional(),
    name: name(60),
    view: z.string().refine(isViewId, "Choose a view."),
    active: z.boolean().default(true),
  })
  .strict();

const snapshot = (user: User) => ({
  name: user.name,
  email: user.email,
  role: user.role,
  teamRoleId: user.teamRoleId,
  active: user.active,
});

async function activeManagers(tx: Tx) {
  return tx.user.count({ where: { role: "MANAGER", active: true } });
}

export async function peopleAction(
  tx: Tx,
  user: User,
  action: string,
  payload: unknown,
): Promise<ActionResult | null> {
  if (action === "savePerson") {
    manager(user);
    const input = personInput.parse(payload);
    const teamRole = await tx.teamRole.findUnique({ where: { id: input.teamRoleId } });
    if (!teamRole) throw new AppError("Choose a team role.", 400);
    const sameEmail = await tx.user.findUnique({ where: { email: input.email } });
    if (sameEmail && sameEmail.id !== input.userId)
      throw new AppError("Someone else on the team already has that email.", 409);
    const data = {
      name: input.name,
      email: input.email,
      role: input.role,
      teamRoleId: teamRole.id,
      active: input.active,
    };
    if (!input.userId) {
      if (!teamRole.active) throw new AppError("That team role is retired.", 400);
      const person = await tx.user.create({ data });
      await audit(tx, user, "USER_ADDED", "User", person.id, undefined, snapshot(person));
      return { ok: true, message: `${person.name} added.`, data: { userId: person.id } };
    }
    const before = await tx.user.findUnique({ where: { id: input.userId } });
    if (!before) throw new AppError("That person isn't on the team list.", 404);
    if (!teamRole.active && teamRole.id !== before.teamRoleId)
      throw new AppError("That team role is retired.", 400);
    const losesManager = before.role === "MANAGER" && (data.role !== "MANAGER" || !data.active);
    if (losesManager && before.active && (await activeManagers(tx)) <= 1)
      throw new AppError("Keep at least one active manager, so someone can manage people.", 409);
    const after = await tx.user.update({ where: { id: before.id }, data });
    // Their open sessions carry the old access; end them so the change applies at once.
    if (before.role !== after.role || !after.active)
      await tx.session.deleteMany({ where: { userId: after.id } });
    await audit(tx, user, "USER_UPDATED", "User", after.id, snapshot(before), snapshot(after));
    return { ok: true, message: `${after.name} saved.` };
  }
  if (action === "saveTeamRole") {
    manager(user);
    const input = teamRoleInput.parse(payload);
    const sameName = await tx.teamRole.findUnique({ where: { name: input.name } });
    if (sameName && sameName.id !== input.teamRoleId)
      throw new AppError("There is already a team role with that name.", 409);
    if (!input.teamRoleId) {
      const order = (await tx.teamRole.count()) + 1;
      const role = await tx.teamRole.create({
        data: { name: input.name, view: input.view, active: input.active, order },
      });
      await audit(tx, user, "TEAM_ROLE_ADDED", "TeamRole", role.id, undefined, input);
      return { ok: true, message: `${role.name} added.`, data: { teamRoleId: role.id } };
    }
    const before = await tx.teamRole.findUnique({ where: { id: input.teamRoleId } });
    if (!before) throw new AppError("That team role doesn't exist.", 404);
    if (!input.active && (await tx.user.count({ where: { teamRoleId: before.id, active: true } })))
      throw new AppError("Move everyone off this team role before retiring it.", 409);
    const after = await tx.teamRole.update({
      where: { id: before.id },
      data: { name: input.name, view: input.view, active: input.active },
    });
    await audit(
      tx,
      user,
      "TEAM_ROLE_UPDATED",
      "TeamRole",
      after.id,
      { name: before.name, view: before.view, active: before.active },
      { name: after.name, view: after.view, active: after.active },
    );
    return { ok: true, message: `${after.name} saved.` };
  }
  return null;
}
