import { randomUUID } from "node:crypto";
import type { User } from "@prisma/client";
import { computeComplexity, snapshotFrom } from "@/tracker/app/domain/scoring";
import type {
  Activity,
  ActivityType,
  Agreement,
  Proposal as Card,
} from "@/tracker/app/domain/types";
import { dateOnly } from "../dto";
import { AppError } from "../errors";
import { audit, notify, plain, type Tx } from "../records";
import {
  activeScoring,
  CARD_FIELDS,
  fromCard,
  toCard,
  toCatalog,
  toEmployees,
  type Catalog,
} from "./project";

/** Keeps the tracker side of a proposal in step with what happens in the workbench. */

export async function loadCatalog(tx: Tx, collections?: string[]): Promise<Catalog> {
  return toCatalog(
    await tx.trackerRecord.findMany(
      collections ? { where: { collection: { in: collections } } } : undefined,
    ),
  );
}
const CARD_COLLECTIONS = ["categories", "settings", "scoringVersions", "employees"];

export async function people(tx: Tx, catalog: Catalog) {
  const users = await tx.user.findMany({ select: { id: true, name: true, active: true } });
  return toEmployees(users, catalog.records.get("employees") ?? new Map());
}

export async function loadCard(tx: Tx, proposalId: string) {
  const row = await tx.proposal.findUnique({ where: { id: proposalId }, include: CARD_FIELDS });
  if (!row) return null;
  const catalog = await loadCatalog(tx, CARD_COLLECTIONS);
  const team = await people(tx, catalog);
  return { row, catalog, team, card: toCard(row, catalog.categories, catalog.settings) };
}
export type LoadedCard = NonNullable<Awaited<ReturnType<typeof loadCard>>>;

const entry = (actor: string, type: ActivityType, summary: string): Activity => ({
  id: `a-${randomUUID().slice(0, 13)}`,
  at: new Date().toISOString(),
  actor,
  type,
  summary,
});

async function saveCard(tx: Tx, { row, catalog }: LoadedCard, card: Card) {
  const { columns, tracker } = fromCard(
    card,
    row.boms,
    catalog.categories,
    (id) => id === row.ownerId,
  );
  await tx.proposal.update({
    where: { id: row.id },
    data: { completedDate: columns.completedDate, tracker: plain(tracker) },
  });
}

/** Adds lines to a card's activity for something done elsewhere in the workbench. */
export async function logCard(
  tx: Tx,
  user: User,
  proposalId: string,
  ...lines: [ActivityType, string][]
) {
  if (!lines.length) return;
  const loaded = await loadCard(tx, proposalId);
  if (!loaded) return;
  const actor = loaded.team.find((person) => person.id === user.id)?.displayName ?? user.name;
  await saveCard(tx, loaded, {
    ...loaded.card,
    activity: [...loaded.card.activity, ...lines.map(([type, text]) => entry(actor, type, text))],
    updatedAt: new Date().toISOString(),
  });
}

/** The proposal has just been completed, or reopened, through its BOMs. */
async function followStatus(tx: Tx, user: User, proposalId: string) {
  const loaded = await loadCard(tx, proposalId);
  if (!loaded) return;
  const { card, catalog, row } = loaded;
  const actor = loaded.team.find((person) => person.id === user.id)?.displayName ?? user.name;
  const at = new Date().toISOString();
  if (row.status === "COMPLETE") {
    const result = computeComplexity(
      card.complexity,
      activeScoring(catalog),
      catalog.categories.find((category) => category.id === card.category),
    );
    await saveCard(tx, loaded, {
      ...card,
      completedDate: dateOnly(new Date()),
      completedBy: card.assigneeId,
      complexitySnapshot: snapshotFrom(result, at),
      activity: [
        ...card.activity,
        entry(actor, "completed", "Marked complete: every BOM passed review and was completed"),
      ],
      updatedAt: at,
    });
  } else {
    await saveCard(tx, loaded, {
      ...card,
      completedDate: null,
      completedBy: null,
      complexitySnapshot: null,
      deliveryException: null,
      activity: [...card.activity, entry(actor, "reopened", "Reopened: its BOM work changed")],
      updatedAt: at,
    });
  }
}

/** A proposal's status follows its BOMs. One without BOMs stays as the team left it. */
export async function refreshProposal(tx: Tx, user: User, proposalId: string) {
  const { status: before } = await tx.proposal.findUniqueOrThrow({
    where: { id: proposalId },
    select: { status: true },
  });
  const boms = await tx.bom.findMany({ where: { proposalId }, select: { status: true } });
  const status = !boms.length
    ? before === "COMPLETE"
      ? "COMPLETE"
      : "DRAFT"
    : boms.every((bom) => bom.status === "COMPLETE")
      ? "COMPLETE"
      : boms.some((bom) => bom.status === "IN_REVIEW")
        ? "IN_REVIEW"
        : boms.some((bom) => bom.status !== "DRAFT")
          ? "SOURCING"
          : "DRAFT";
  if (status === before) return;
  await tx.proposal.update({ where: { id: proposalId }, data: { status } });
  if ((status === "COMPLETE") !== (before === "COMPLETE")) await followStatus(tx, user, proposalId);
}

/** New work on a finished proposal puts its BOMs back into sourcing. Approvals don't carry over. */
export async function reopenBoms(tx: Tx, user: User, proposalId: string, number: string) {
  const boms = await tx.bom.findMany({ where: { proposalId, status: "COMPLETE" } });
  for (const bom of boms) {
    await tx.bom.update({
      where: { id: bom.id },
      data: { status: "SOURCING", version: { increment: 1 } },
    });
    await tx.review.updateMany({
      where: { bomId: bom.id, status: { in: ["PENDING", "PASSED"] } },
      data: { status: "STALE" },
    });
    await audit(
      tx,
      user,
      "BOM_REOPENED",
      "Bom",
      bom.id,
      { status: bom.status, version: bom.version },
      { status: "SOURCING", version: bom.version + 1 },
      `${number} was reopened or refreshed on the tracker.`,
    );
    await notify(
      tx,
      [bom.assigneeId],
      "BOM reopened",
      `${number} is active again, so ${bom.name} needs current pricing and a new review.`,
      bom.id,
    );
  }
}

/** Assigns every BOM nobody owns yet. A teammate's BOM is never taken over. */
export async function claimOpenBoms(tx: Tx, proposalId: string, assigneeId: string) {
  const children = await tx.bom.findMany({
    where: { proposalId, assigneeId: null },
    select: { id: true },
  });
  await tx.bom.updateMany({
    where: { id: { in: children.map((child) => child.id) }, assigneeId: null },
    data: { assigneeId, version: { increment: 1 } },
  });
  return children.map((child) => child.id);
}

/** BOMs carry their proposal's number, so they follow when it changes. */
export async function renumberBoms(tx: Tx, proposalId: string, from: string, to: string) {
  await tx.bom.updateMany({ where: { proposalId, number: from }, data: { number: to } });
}

/**
 * A number identifies one piece of open work. Imported history and refreshes may repeat it, because
 * older spreadsheets list each round on its own row.
 */
export async function assertNumberFree(tx: Tx, number: string, exceptId?: string) {
  const taken = await tx.proposal.findFirst({
    where: {
      number: { equals: number, mode: "insensitive" },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { status: true },
  });
  if (taken)
    throw new AppError(
      taken.status === "COMPLETE"
        ? `${number} already exists and is complete. Open it and add a refresh instead.`
        : `${number} already exists. Open that proposal instead of entering it again.`,
      409,
    );
}

/* ───────── Long-term agreements ───────── */

export async function findAgreement(tx: Tx, id: string) {
  const record = await tx.trackerRecord.findUnique({
    where: { collection_id: { collection: "agreements", id } },
  });
  return record ? (record.value as unknown as Agreement & { createdById?: string }) : null;
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The LTA behind an agreement price: the one chosen, or a new one filled in from the quote. */
export async function linkAgreement(
  tx: Tx,
  user: User,
  quote: {
    agreementId?: string;
    signedDate?: string;
    countsTowardGoal?: boolean;
    supplier: string;
    partNumber: string;
    quoteNumber: string;
    validThrough: string;
    evidenceReference: string;
  },
): Promise<string> {
  const at = new Date().toISOString();
  if (quote.agreementId) {
    const agreement = await findAgreement(tx, quote.agreementId);
    if (!agreement) throw new AppError("That LTA no longer exists. Choose another one.", 404);
    if (!sameName(agreement.supplier, quote.supplier))
      throw new AppError(`That LTA is with ${agreement.supplier}, not ${quote.supplier}.`);
    if (!agreement.partNumbers.some((part) => sameName(part, quote.partNumber))) {
      const partNumbers = [...agreement.partNumbers, quote.partNumber];
      await tx.trackerRecord.update({
        where: { collection_id: { collection: "agreements", id: agreement.id } },
        data: { value: plain({ ...agreement, partNumbers, updatedAt: at }) },
      });
      await audit(
        tx,
        user,
        "AGREEMENT_UPDATED",
        "Agreement",
        agreement.id,
        { partNumbers: agreement.partNumbers },
        { partNumbers },
        `Price ${quote.quoteNumber} recorded under this LTA.`,
      );
    }
    return agreement.id;
  }
  const id = `lta-${randomUUID().slice(0, 13)}`;
  const team = await people(tx, await loadCatalog(tx, ["employees"]));
  const name = team.find((person) => person.id === user.id)?.displayName ?? user.name;
  const agreement: Agreement & { createdById: string } = {
    id,
    supplier: quote.supplier,
    partNumbers: [quote.partNumber],
    owner: { employeeId: user.id, name },
    collaborators: [],
    signedDate: quote.signedDate ?? dateOnly(new Date()),
    expiresDate: quote.validThrough,
    // A price recorded as an LTA makes one, whatever its term.
    lta: true,
    ...(quote.countsTowardGoal === false ? { countsTowardGoal: false } : {}),
    fileRef: quote.evidenceReference,
    notes: `Agreement price ${quote.quoteNumber}`,
    createdAt: at,
    updatedAt: at,
    createdBy: name,
    createdById: user.id,
    source: "user",
  };
  await tx.trackerRecord.create({
    data: { collection: "agreements", id, value: plain(agreement) },
  });
  await audit(tx, user, "AGREEMENT_CREATED", "Agreement", id, undefined, agreement);
  return id;
}
