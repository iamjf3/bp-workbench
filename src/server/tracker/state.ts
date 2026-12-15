import { Prisma, type User } from "@prisma/client";
import type { TrackerState } from "@/tracker/bridge/protocol";
import { db } from "../db";
import { AppError } from "../errors";
import { currentAccount, type Tx } from "../records";
import { loadCatalog } from "./cards";
import { CARD_FIELDS, toAppData } from "./project";

/**
 * Changes whenever anything in the workbench does. Every write adds audit entries in its own
 * transaction, so their number identifies what a browser has already seen.
 */
export async function changeToken(tx: Tx | typeof db): Promise<string> {
  // One query, since open pages ask for this every few seconds.
  const [row] = await tx.$queryRaw<{ entries: bigint; accounts: bigint }[]>`
    SELECT (SELECT count(*) FROM "AuditEntry") AS entries,
           (SELECT count(*) FROM "User" WHERE "active") AS accounts`;
  return `${row.entries}.${row.accounts}`;
}

export async function trackerState(user: User): Promise<TrackerState> {
  return db.$transaction(
    async (tx) => {
      await currentAccount(tx, user);
      const token = await changeToken(tx);
      const proposals = await tx.proposal.findMany({ include: CARD_FIELDS, take: 5001 });
      if (proposals.length > 5000)
        throw new AppError(
          "This workspace exceeds the initial release capacity. Ask an administrator to plan archival before adding more records.",
          503,
        );
      const users = await tx.user.findMany({ select: { id: true, name: true, active: true } });
      return { token, data: toAppData(users, proposals, await loadCatalog(tx)) };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 20000 },
  );
}
