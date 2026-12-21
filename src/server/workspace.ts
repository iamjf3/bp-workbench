import type {
  AuditEntry,
  CommodityGroup,
  Contract,
  Notification,
  PackagingRequest,
  Prisma,
  Quote as QuoteRecord,
  Review,
  Supplier as SupplierRecord,
  TeamRole,
  User,
} from "@prisma/client";
import { snapshot } from "./db";
import { asModel, idLiteral } from "./rows";
import { AppError } from "./errors";
import { dateOnly, itemDto, packagingDto, quoteDto, strings, supplierDto } from "./dto";
import { identityMode, publicUser } from "./auth";
import { deriveBomMetrics } from "@/domain/commercial";
import { lineRoles } from "@/domain/procurement";
import { sourcingRules } from "@/shared/sourcingRules";
import { isLta } from "@/tracker/app/domain/lta";
import { toEmployees } from "./tracker/project";
import type { Bom, Proposal, Quote, Supplier, Workspace } from "@/shared/contracts";
import { proposalComplexity } from "@/tracker/app/domain/scoring";
import type { Agreement } from "@/tracker/app/domain/types";
import {
  activeScoring,
  toCard,
  toCatalog,
  type Catalog,
  type ProposalRow,
} from "./tracker/project";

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
      value.status !== "COMPLETE" && !value.kickoffDate && "kickoff date",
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
  const roles = lineRoles(value.items);
  const items = value.items.map((item) =>
    itemDto(
      item,
      value.items,
      byPart.get(partKey(item.partNumber)) ?? [],
      supplierRows,
      level(item.id),
      asOf,
      roles,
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

type Snapshot = {
  everyone: Prisma.UserGetPayload<{ include: { teamRole: true } }>[];
  teamRoles: TeamRole[];
  contracts: Contract[];
  proposals: ProposalRecord[];
  boms: BomRecord[];
  suppliers: SupplierRecord[];
  quotes: QuoteRecord[];
  rfqs: Prisma.RfqGetPayload<{ include: { items: { include: { bomItems: true } } } }>[];
  reviews: Review[];
  notifications: Notification[];
  audit: (AuditEntry & { user: { name: string } })[];
  catalog: Catalog;
  groups: CommodityGroup[];
  packaging: PackagingRequest[];
  changes: string;
};

/**
 * Everything the workspace shows, read in one round trip from one consistent snapshot. Plain SQL
 * rather than Prisma keeps this, the most frequent large read, light on Cloudflare Workers.
 */
async function readSnapshot(user: User): Promise<Snapshot> {
  const id = idLiteral(user.id);
  const [
    everyone,
    teamRoles,
    contracts,
    proposals,
    boms,
    bomItems,
    suppliers,
    quotes,
    rfqs,
    rfqItems,
    rfqLinks,
    reviews,
    notifications,
    audit,
    records,
    groups,
    packaging,
    [changes],
  ] = await snapshot([
    'SELECT * FROM "User" ORDER BY "role" ASC, "name" ASC LIMIT 1001',
    'SELECT * FROM "TeamRole" ORDER BY "order" ASC, "name" ASC',
    'SELECT * FROM "Contract" ORDER BY "number" ASC LIMIT 5001',
    'SELECT * FROM "Proposal" ORDER BY "materialDueDate" ASC LIMIT 5001',
    'SELECT * FROM "Bom" ORDER BY "number" ASC LIMIT 5001',
    'SELECT * FROM "BomItem" ORDER BY "bomId" ASC, "position" ASC LIMIT 20001',
    'SELECT * FROM "Supplier" ORDER BY "name" ASC LIMIT 5001',
    'SELECT * FROM "Quote" ORDER BY "receivedAt" DESC LIMIT 10001',
    'SELECT * FROM "Rfq" ORDER BY "createdAt" DESC LIMIT 5001',
    'SELECT * FROM "RfqItem" ORDER BY "id" ASC',
    'SELECT * FROM "RfqItemBom" ORDER BY "id" ASC',
    'SELECT * FROM "Review" ORDER BY "createdAt" DESC LIMIT 10001',
    `SELECT * FROM "Notification" WHERE "userId" = ${id} ORDER BY "createdAt" DESC LIMIT 200`,
    `SELECT * FROM "AuditEntry" ${user.role === "MANAGER" ? "" : `WHERE "userId" = ${id}`} ORDER BY "createdAt" DESC LIMIT 200`,
    'SELECT * FROM "TrackerRecord"',
    'SELECT * FROM "CommodityGroup" ORDER BY "position" ASC, "name" ASC',
    'SELECT * FROM "PackagingRequest" ORDER BY "createdAt" ASC LIMIT 10001',
    'SELECT (SELECT count(*) FROM "AuditEntry") AS entries, (SELECT count(*) FROM "User" WHERE "active") AS accounts',
  ]);
  const roles = new Map(asModel<TeamRole>("TeamRole", teamRoles).map((role) => [role.id, role]));
  const people = asModel<User>("User", everyone).map((row) => ({
    ...row,
    teamRole: roles.get(row.teamRoleId)!,
  }));
  const names = new Map(people.map((row) => [row.id, row.name]));
  const itemsByBom = group(asModel<BomRecord["items"][number]>("BomItem", bomItems), "bomId");
  const linksByItem = group(
    asModel<{ id: string; rfqItemId: string; bomItemId: string }>("RfqItemBom", rfqLinks),
    "rfqItemId",
  );
  const rfqItemsByRfq = group(
    asModel<Snapshot["rfqs"][number]["items"][number]>("RfqItem", rfqItems).map((item) => ({
      ...item,
      bomItems: linksByItem.get(item.id) ?? [],
    })),
    "rfqId",
  );
  return {
    everyone: people,
    teamRoles: [...roles.values()].slice(0, 201),
    contracts: asModel("Contract", contracts),
    proposals: asModel("Proposal", proposals),
    boms: asModel<BomRecord>("Bom", boms).map((bom) => ({
      ...bom,
      items: itemsByBom.get(bom.id) ?? [],
    })),
    suppliers: asModel("Supplier", suppliers),
    quotes: asModel("Quote", quotes),
    rfqs: asModel<Snapshot["rfqs"][number]>("Rfq", rfqs).map((rfq) => ({
      ...rfq,
      items: rfqItemsByRfq.get(rfq.id) ?? [],
    })),
    reviews: asModel("Review", reviews),
    notifications: asModel("Notification", notifications),
    audit: asModel<AuditEntry>("AuditEntry", audit).map((entry) => ({
      ...entry,
      user: { name: names.get(entry.userId) ?? "" },
    })),
    catalog: toCatalog(asModel("TrackerRecord", records)),
    groups: asModel("CommodityGroup", groups),
    packaging: asModel("PackagingRequest", packaging),
    changes: `${changes.entries}.${changes.accounts}`,
  };
}

/** Where the sourcing rules are kept. */
export const RULES = { collection: "workbench", id: "sourcingRules" };

function group<T, K extends keyof T>(rows: T[], key: K) {
  const groups = new Map<T[K], T[]>();
  for (const row of rows) groups.set(row[key], [...(groups.get(row[key]) ?? []), row]);
  return groups;
}

export async function workspace(user: User): Promise<Workspace> {
  // A bounded coherent snapshot; the UI must not silently work on a truncated BOM.
  const {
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
    changes,
  } = await readSnapshot(user);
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
      .map((agreement) => ({ ...agreement, lta: isLta(agreement) }))
      .map(({ id, supplier, partNumbers, signedDate, expiresDate, fileRef, program, lta }) => ({
        id,
        lta,
        supplier,
        partNumbers,
        signedDate,
        expiresDate,
        fileRef,
        program: program ?? "",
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
      askReturnDate: value.askReturnDate,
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
    sourcingRules: sourcingRules(catalog.records.get(RULES.collection)?.get(RULES.id)),
    colors: Object.fromEntries(
      toEmployees(everyone, catalog.records.get("employees") ?? new Map()).map((person) => [
        person.id,
        person.color,
      ]),
    ),
    changes,
  };
}
