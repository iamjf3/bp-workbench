import type { User } from "@prisma/client";
import type { TrackerState } from "@/tracker/bridge/protocol";
import { snapshot, sql } from "../db";
import { idLiteral } from "../rows";
import { AppError } from "../errors";
import type { Tx } from "../records";
import { toAppData, toCatalog, type ProposalRow } from "./project";

/**
 * Changes whenever anything in the workbench does. Every write adds audit entries in its own
 * transaction, so their number identifies what a browser has already seen.
 */
const changeQuery = `SELECT (SELECT count(*) FROM "AuditEntry") AS entries,
       (SELECT count(*) FROM "User" WHERE "active") AS accounts`;

/** Changes whenever anyone saves anything. Inside a transaction, pass it to read its snapshot. */
export async function changeToken(tx?: Tx): Promise<string> {
  // One query, since open pages ask for this every few seconds. Plain SQL outside a transaction.
  const [row] = tx
    ? await tx.$queryRawUnsafe<{ entries: bigint; accounts: bigint }[]>(changeQuery)
    : await sql<{ entries: string; accounts: string }>(changeQuery);
  return `${row.entries}.${row.accounts}`;
}

/**
 * The whole tracker, read in one round trip from one consistent snapshot. Plain SQL (see ../db)
 * rather than Prisma, because tracker pages load it often.
 */
export async function trackerState(user: User): Promise<TrackerState> {
  const id = idLiteral(user.id);
  const [[current], [changes], proposals, boms, items, users, records] = await snapshot([
    `SELECT "active", "role" FROM "User" WHERE "id" = ${id}`,
    changeQuery,
    'SELECT * FROM "Proposal" LIMIT 5001',
    'SELECT "id", "proposalId", "status" FROM "Bom" ORDER BY "id" ASC',
    'SELECT "bomId", "partNumber", "revision", "commodityCode", "sourceType", "parentId" FROM "BomItem" ORDER BY "id" ASC',
    'SELECT "id", "name", "active" FROM "User"',
    'SELECT * FROM "TrackerRecord"',
  ]);
  if (!current?.active || current.role !== user.role)
    throw new AppError("Your access changed. Choose who you are again.", 401);
  if (proposals.length > 5000)
    throw new AppError(
      "This workspace exceeds the initial release capacity. Ask an administrator to plan archival before adding more records.",
      503,
    );
  const itemsByBom = new Map<unknown, ProposalRow["boms"][number]["items"]>();
  for (const { bomId, ...item } of items)
    itemsByBom.set(bomId, [
      ...(itemsByBom.get(bomId) ?? []),
      item as ProposalRow["boms"][number]["items"][number],
    ]);
  const bomsByProposal = new Map<unknown, ProposalRow["boms"]>();
  for (const bom of boms)
    bomsByProposal.set(bom.proposalId, [
      ...(bomsByProposal.get(bom.proposalId) ?? []),
      { status: bom.status as ProposalRow["status"], items: itemsByBom.get(bom.id) ?? [] },
    ]);
  const rows = (proposals as unknown as ProposalRow[]).map((row) => ({
    ...row,
    boms: bomsByProposal.get(row.id) ?? [],
  }));
  return {
    token: `${changes.entries}.${changes.accounts}`,
    data: toAppData(
      users as { id: string; name: string; active: boolean }[],
      rows,
      toCatalog(records as Parameters<typeof toCatalog>[0]),
    ),
  };
}
