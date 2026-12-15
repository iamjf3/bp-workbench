import { Prisma, type User } from "@prisma/client";
import { db } from "./db";
import { AppError, conflict } from "./errors";

/** What every write shares: one isolated transaction, the audit trail and notifications. */

export type Tx = Prisma.TransactionClient;

const overlaps = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034";

/**
 * Runs one change on its own. PostgreSQL stops one of two overlapping changes, so it is tried again
 * from the start: permission and version checks then see what the other change saved.
 */
export async function serializable<T>(run: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.$transaction(run, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 5000,
        timeout: 20000,
      });
    } catch (error) {
      if (!overlaps(error)) throw error;
      if (attempt === 4) throw conflict();
      await new Promise((resolve) => setTimeout(resolve, attempt * 20 * (1 + Math.random())));
    }
  }
}

/** The signed-in account as it is now, not as it was when the request started. */
export async function currentAccount(tx: Tx, user: User): Promise<User> {
  const current = await tx.user.findUnique({ where: { id: user.id } });
  if (!current?.active || current.role !== user.role)
    throw new AppError("Your account permissions changed. Sign in again.", 401);
  return current;
}

export function manager(user: User) {
  if (user.role !== "MANAGER") throw new AppError("Only a manager can perform this action.", 403);
}

export const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

export async function audit(
  tx: Tx,
  user: User,
  action: string,
  entityType: string,
  entityId: string,
  before?: unknown,
  after?: unknown,
  reason = "",
) {
  await tx.auditEntry.create({
    data: {
      userId: user.id,
      action,
      entityType,
      entityId,
      reason,
      ...(before === undefined ? {} : { before: plain(before) }),
      ...(after === undefined ? {} : { after: plain(after) }),
    },
  });
}

export async function notify(
  tx: Tx,
  recipientIds: (string | null | undefined)[],
  title: string,
  message: string,
  entityId: string,
) {
  const recipients = [...new Set(recipientIds.filter((value): value is string => Boolean(value)))];
  for (const userId of recipients)
    await tx.notification.create({ data: { userId, title, message, entityId } });
}

export async function team(tx: Tx) {
  return (await tx.user.findMany({ where: { active: true }, select: { id: true } })).map(
    (user) => user.id,
  );
}
