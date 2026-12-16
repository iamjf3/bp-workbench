import { Prisma, type User } from "@prisma/client";
import { db } from "./db";
import { AppError } from "./errors";
import { dateOnly, itemDto, packagingDto, quoteDto, strings, supplierDto } from "./dto";
import { identityMode, publicUser } from "./auth";
import { deriveBomMetrics } from "@/domain/commercial";
import type { Bom, Proposal, Quote, Supplier, Workspace } from "@/shared/contracts";
import { proposalComplexity } from "@/tracker/app/domain/scoring";
import type { Agreement } from "@/tracker/app/domain/types";
import { loadCatalog } from "./tracker/cards";
import { activeScoring, toCard, type Catalog, type ProposalRow } from "./tracker/project";
import { changeToken } from "./tracker/state";

/** The parts of the shared record that come from its tracker card. */
function cardDetails(
  row: ProposalRow,
  catalog: Catalog,
): Pick<Proposal, "partNumber" | "tier" | "latestNote"> {
  const card = toCard(row, catalog.categories, catalog.settings);
  const config = activeScoring(catalog);
  const category = catalog.categories.find((value) => value.id === card.category);
  const { tier: code } = proposalComplexity(card, config, category);
  const tier = config.tiers.find((value) => value.code === code);
  const note = card.notes.reduce<(typeof card.notes)[number] | null>(
    (latest, value) => (!latest || value.at > latest.at ? value : latest),
    null,
  );
  return {
    partNumber: card.partNumber,
    tier: tier ? { code: tier.code, label: tier.label, color: tier.color } : null,
    latestNote: note && { text: note.text, author: note.author, at: note.at },
  };
}

type ProposalRecord = Omit<ProposalRow, "boms"> & {
  name: string;
  customer: string;
  contractId: string | null;
  bidType: string;
  version: number;
  notes: string;
  solicitationReference: string;
  pricingAsOf: Date | null;
  submittedOn: Date | null;
  submissionReference: string;
  packagingRequired: boolean;
};
type BomRecord = Prisma.BomGetPayload<{ include: { items: true } }>;

export function proposalDto(value: ProposalRecord, boms: BomRecord[], catalog: Catalog): Proposal {
  return {
    id: value.id,
    number: value.number,
    name: value.name,
    customer: value.customer,
    contractId: value.contractId,
    ownerId: value.ownerId,
    materialDueDate: value.materialDueDate && dateOnly(value.materialDueDate),
    kickoffDate: value.kickoffDate && dateOnly(value.kickoffDate),
    completedDate: value.completedDate && dateOnly(value.completedDate),
    category: value.category,
    // Finished work, such as imported history, doesn't need filling in.
    missing: [
      value.status !== "COMPLETE" && !value.name && "name",
      value.status !== "COMPLETE" && !value.contractId && "contract",
      value.status !== "COMPLETE" && !value.materialDueDate && "due date",
    ].filter((item): item is string => Boolean(item)),
    ...cardDetails({ ...value, boms }, catalog),
    bidType: value.bidType,
    status: value.status,
    version: value.version,
    notes: value.notes,
    solicitationReference: value.solicitationReference,
    pricingAsOf: value.pricingAsOf && dateOnly(value.pricingAsOf),
    submittedOn: value.submittedOn && dateOnly(value.submittedOn),
    submissionReference: value.submissionReference,
    packagingRequired: value.packagingRequired,
    createdAt: value.createdAt.toISOString(),
    updatedAt: value.updatedAt.toISOString(),
  };
}

const partKey = (partNumber: string) => partNumber.trim().toUpperCase();

export function bomDto(
  value: BomRecord,
  quoteRows: Quote[],
  supplierRows: Supplier[],
  asOf = new Date(),
): Bom {
  // Each line only needs the prices for its own part; scanning every quote per line is O(lines x quotes).
  const byPart = new Map<string, Quote[]>();
  for (const quote of quoteRows) {
    const key = partKey(quote.partNumber);
    byPart.set(key, [...(byPart.get(key) ?? []), quote]);
  }
  const byId = new Map(value.items.map((item) => [item.id, item]));
  const levels = new Map<string, number>();
  const level = (id: string): number => {
    const known = levels.get(id);
    if (known !== undefined) return known;
    let depth = 0;
    const seen = new Set<string>();
    for (
      let current = byId.get(id);
      current?.parentId && !seen.has(current.id) && depth <= 20;
      depth++
    ) {
      seen.add(current.id);
      current = byId.get(current.parentId);
    }
    levels.set(id, depth);
    return depth;
  };
  const items = value.items.map((item) =>
    itemDto(
      item,
      value.items,
      byPart.get(partKey(item.partNumber)) ?? [],
      supplierRows,
      level(item.id),
      asOf,
    ),
  );
  const metrics = deriveBomMetrics(items, quoteRows, supplierRows, asOf);
  return {
    id: value.id,
    proposalId: value.proposalId,
    number: value.number,
    name: value.name,
    quantity: value.quantity.toString(),
    assigneeId: value.assigneeId,
    lastEditedById: value.lastEditedById,
    proposalAmount: value.proposalAmount?.toFixed(2) ?? null,
    goalMethod: value.goalMethod,
    sourceMethod: value.sourceMethod,
    status: value.status,
    version: value.version,
    items,
    completion: metrics.completion,
    materialTotal: metrics.materialTotal,
    currency: metrics.currency,
    quoteCoverage: metrics.quoteCoverage,
    historicalCoverage: metrics.historicalCoverage,
  };
}

export async function workspace(user: User): Promise<Workspace> {
  // A bounded coherent snapshot; the UI must not silently work on a truncated BOM.
  return db.$transaction(
    async (tx) => {
      const [
        everyone,
        teamRoles,
        contracts,
        proposals,
        boms,
        suppliers,
        quotes,
        rfqs,
        reviews,
        notifications,
        audit,
        catalog,
        groups,
        packaging,
      ] = await Promise.all([
        tx.user.findMany({
          include: { teamRole: true },
          orderBy: [{ role: "asc" }, { name: "asc" }],
          take: 1001,
        }),
        tx.teamRole.findMany({ orderBy: [{ order: "asc" }, { name: "asc" }], take: 201 }),
        tx.contract.findMany({ orderBy: { number: "asc" }, take: 5001 }),
        tx.proposal.findMany({ orderBy: { materialDueDate: "asc" }, take: 5001 }),
        tx.bom.findMany({
          include: { items: { orderBy: { position: "asc" } } },
          orderBy: { number: "asc" },
          take: 5001,
        }),
        tx.supplier.findMany({ orderBy: { name: "asc" }, take: 5001 }),
        tx.quote.findMany({ orderBy: { receivedAt: "desc" }, take: 10001 }),
        tx.rfq.findMany({
          include: { items: { include: { bomItems: true } } },
          orderBy: { createdAt: "desc" },
          take: 5001,
        }),
        tx.review.findMany({ orderBy: { createdAt: "desc" }, take: 10001 }),
        tx.notification.findMany({
          where: { userId: user.id },
          orderBy: { createdAt: "desc" },
          take: 200,
        }),
        tx.auditEntry.findMany({
          where: user.role === "MANAGER" ? {} : { userId: user.id },
          include: { user: { select: { name: true } } },
          orderBy: { createdAt: "desc" },
          take: 200,
        }),
        loadCatalog(tx),
        tx.commodityGroup.findMany({ orderBy: [{ position: "asc" }, { name: "asc" }] }),
        tx.packagingRequest.findMany({
          orderBy: { createdAt: "asc" },
          take: 10001,
        }),
      ]);
      // Read in the same snapshot, so a role change made since this person chose themselves counts.
      const current = everyone.find((row) => row.id === user.id);
      if (!current?.active || current.role !== user.role)
        throw new AppError("Your access changed. Choose who you are again.", 401);
      const users = everyone.filter((row) => row.active);
      if (
        everyone.length > 1000 ||
        teamRoles.length > 200 ||
        [contracts, proposals, boms, suppliers, rfqs].some((rows) => rows.length > 5000) ||
        quotes.length > 10000 ||
        packaging.length > 10000 ||
        reviews.length > 10000 ||
        boms.reduce((total, bom) => total + bom.items.length, 0) > 20000
      )
        throw new AppError(
          "This workspace exceeds the initial release capacity. Ask an administrator to plan pagination and archival before adding more records.",
          503,
        );
      const quoteRows = quotes.map(quoteDto),
        supplierRows = suppliers.map(supplierDto);
      return {
        user: publicUser(current),
        users: users.map(publicUser),
        teamRoles: teamRoles.map(({ id, name, view, active, order }) => ({
          id,
          name,
          view,
          active,
          order,
        })),
        people:
          current.role === "MANAGER"
            ? everyone.map((row) => ({ ...publicUser(row), active: row.active }))
            : [],
        identityMode: identityMode(),
        contracts: contracts.map((value) => ({
          id: value.id,
          number: value.number,
          name: value.name,
          customer: value.customer,
        })),
        proposals: proposals.map((value) =>
          proposalDto(
            value,
            boms.filter((bom) => bom.proposalId === value.id),
            catalog,
          ),
        ),
        categories: catalog.categories
          .sort((a, b) => a.order - b.order)
          .map(({ id, name, color, archived }) => ({ id, name, color, archived: !!archived })),
        agreements: [...(catalog.records.get("agreements")?.values() ?? [])]
          .map((value) => value as Agreement)
          .sort((a, b) => a.supplier.localeCompare(b.supplier))
          .map(({ id, supplier, partNumbers, signedDate, expiresDate, fileRef }) => ({
            id,
            supplier,
            partNumbers,
            signedDate,
            expiresDate,
            fileRef,
          })),
        boms: boms.map((value) => bomDto(value, quoteRows, supplierRows)),
        suppliers: supplierRows,
        packaging: packaging.map(packagingDto),
        commodityGroups: groups.map((value) => ({
          id: value.id,
          name: value.name,
          codes: strings(value.codes),
          position: value.position,
          version: value.version,
          updatedAt: value.updatedAt.toISOString(),
          updatedBy: users.find((row) => row.id === value.updatedById)?.name ?? null,
        })),
        quotes: quoteRows,
        rfqs: rfqs.map((value) => ({
          id: value.id,
          number: value.number,
          status: value.status,
          version: value.version,
          createdById: value.createdById,
          createdAt: value.createdAt.toISOString(),
          responseDueDate: dateOnly(value.responseDueDate),
          requestedValidThrough: dateOnly(value.requestedValidThrough),
          items: value.items.map((item) => ({
            id: item.id,
            partNumber: item.partNumber,
            revision: item.revision,
            qualityClauses: strings(item.qualityClauses),
            quantities: strings(item.quantities),
            supplierIds: strings(item.supplierIds),
            bomItemIds: item.bomItems.map((link) => link.bomItemId),
          })),
        })),
        reviews: reviews.map((value) => ({
          id: value.id,
          bomId: value.bomId,
          bomVersion: value.bomVersion,
          requestedById: value.requestedById,
          reviewerId: value.reviewerId,
          status: value.status,
          notes: value.notes,
          createdAt: value.createdAt.toISOString(),
          decidedAt: value.decidedAt?.toISOString() ?? null,
        })),
        notifications: notifications.map((value) => ({
          id: value.id,
          title: value.title,
          message: value.message,
          read: value.read,
          entityId: value.entityId,
          createdAt: value.createdAt.toISOString(),
        })),
        audit: audit.map((value) => ({
          id: value.id,
          actor: value.user.name,
          action: value.action,
          entityType: value.entityType,
          entityId: value.entityId,
          reason: value.reason,
          createdAt: value.createdAt.toISOString(),
        })),
        changes: await changeToken(tx),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
