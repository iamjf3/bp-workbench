import type { User } from "@prisma/client";
import { performAction } from "@/server/actions";
import { db } from "@/server/db";
import { demoBom } from "@/server/demoCatalog";
import { pulledLines } from "@/domain/pulledBom";
import { audit, serializable } from "@/server/records";
import { loadCard, loadCatalog, type LoadedCard } from "@/server/tracker/cards";
import { saveTracker } from "@/server/tracker/ops";
import { activeScoring } from "@/server/tracker/project";
import { computeComplexity, snapshotFrom } from "@/tracker/app/domain/scoring";
import type { ActivityType, Proposal as Card } from "@/tracker/app/domain/types";

/**
 * Adds made-up work so people can try the workbench: eleven proposals in different states for
 * different customers, ten suppliers of different sizes and statuses, quotes, agreement and
 * historical prices, pack pricing, an RFQ, packaging requests, a review waiting and a finished BOM.
 * Every name, number and price is invented, and it all goes in through the app's own actions, so
 * the usual rules, notifications and audit trail apply.
 *
 * It can run again: it first removes its own records (proposals numbered DEMO-…, suppliers named
 * "Demo …", and what hangs off them) in one transaction, then adds them fresh. Nothing else is
 * touched; if other work points at a demo record, it stops before changing anything. It uses the
 * people already on the team list (at least one active analyst and one active manager).
 *
 *   npm run demo:data        this computer's database (DATABASE_URL)
 *   npm run cf:demo          the Cloudflare deployment's database (MIGRATION_DATABASE_URL)
 */

const PROPOSAL_PREFIX = "DEMO-";
const SUPPLIER_PREFIX = "Demo ";
/** Action items this script adds: id and title both carry the mark. */
const TASK_PREFIX = "task-demo-";
/** Earlier runs used ids the tracker could not open. */
const OLD_TASK_PREFIX = "demo-task-";
const TASK_TITLE = "Demo: ";

const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const strings = (value: unknown) =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];

/* ───────── Removing earlier demo data ───────── */

/** Deletes every demo record and what depends on it, in one transaction. Returns what went. */
async function removeDemo(manager: User) {
  return serializable(async (tx) => {
    const proposals = await tx.proposal.findMany({
      where: { number: { startsWith: PROPOSAL_PREFIX } },
      select: { id: true, contractId: true },
    });
    const proposalIds = proposals.map((row) => row.id);
    const boms = await tx.bom.findMany({
      where: { proposalId: { in: proposalIds } },
      select: { id: true },
    });
    const bomIds = boms.map((row) => row.id);
    const itemIds = (
      await tx.bomItem.findMany({ where: { bomId: { in: bomIds } }, select: { id: true } })
    ).map((row) => row.id);
    const reviewIds = (
      await tx.review.findMany({ where: { bomId: { in: bomIds } }, select: { id: true } })
    ).map((row) => row.id);
    const packagingIds = (
      await tx.packagingRequest.findMany({
        where: { proposalId: { in: proposalIds } },
        select: { id: true },
      })
    ).map((row) => row.id);
    const supplierIds = (
      await tx.supplier.findMany({
        where: { name: { startsWith: SUPPLIER_PREFIX } },
        select: { id: true },
      })
    ).map((row) => row.id);
    const quotes = await tx.quote.findMany({
      where: { supplierId: { in: supplierIds } },
      select: { id: true, agreementId: true },
    });
    const quoteIds = quotes.map((row) => row.id);
    const rfqIds = [
      ...new Set(
        (
          await tx.rfqItemBom.findMany({
            where: { bomItemId: { in: itemIds } },
            select: { rfqItem: { select: { rfqId: true } } },
          })
        ).map((row) => row.rfqItem.rfqId),
      ),
    ];
    const agreements = (
      await tx.trackerRecord.findMany({ where: { collection: "agreements" } })
    ).filter((record) => {
      const supplier = (record.value as { supplier?: unknown } | null)?.supplier;
      return (
        quotes.some((quote) => quote.agreementId === record.id) ||
        (typeof supplier === "string" && supplier.startsWith(SUPPLIER_PREFIX))
      );
    });
    const agreementIds = agreements.map((record) => record.id);
    // Action items and alternate sources this script added, and its commodity groups.
    const taskIds = (await tx.trackerRecord.findMany({ where: { collection: "tasks" } }))
      .filter((record) => {
        const title = (record.value as { title?: unknown } | null)?.title;
        return (
          (record.id.startsWith(TASK_PREFIX) || record.id.startsWith(OLD_TASK_PREFIX)) &&
          typeof title === "string" &&
          title.startsWith(TASK_TITLE)
        );
      })
      .map((record) => record.id);
    const sourceIds = (await tx.trackerRecord.findMany({ where: { collection: "sources" } }))
      .filter((record) => {
        const supplier = (record.value as { supplier?: unknown } | null)?.supplier;
        return typeof supplier === "string" && supplier.startsWith(SUPPLIER_PREFIX);
      })
      .map((record) => record.id);
    const groupIds = (
      await tx.commodityGroup.findMany({
        where: { name: { startsWith: SUPPLIER_PREFIX } },
        select: { id: true },
      })
    ).map((row) => row.id);

    // Stop if anything that isn't demo data uses a demo record.
    const supplierSet = new Set(supplierIds);
    const otherRfqItems = await tx.rfqItem.findMany({
      where: { rfqId: { notIn: rfqIds } },
      select: { supplierIds: true },
    });
    const blockers = [
      (await tx.bomItem.count({
        where: { selectedQuoteId: { in: quoteIds }, id: { notIn: itemIds } },
      })) && "other BOM lines use demo quotes",
      (await tx.packagingRequest.count({
        where: { supplierId: { in: supplierIds }, proposalId: { notIn: proposalIds } },
      })) && "other packaging requests go to a demo supplier",
      (await tx.rfqItemBom.count({
        where: { rfqItem: { rfqId: { in: rfqIds } }, bomItemId: { notIn: itemIds } },
      })) && "an RFQ mixes demo and other lines",
      otherRfqItems.some((item) => strings(item.supplierIds).some((id) => supplierSet.has(id))) &&
        "other RFQs name a demo supplier",
      (await tx.quote.count({
        where: { agreementId: { in: agreementIds }, supplierId: { notIn: supplierIds } },
      })) && "other prices belong to a demo agreement",
      (await tx.bom.count({
        where: { number: { startsWith: PROPOSAL_PREFIX }, proposalId: { notIn: proposalIds } },
      })) && "other proposals hold BOMs numbered DEMO-",
    ].filter(Boolean);
    if (blockers.length)
      throw new Error(
        `Demo data can't be refreshed because ${blockers.join(", ")}. Nothing changed.`,
      );

    await tx.rfq.deleteMany({ where: { id: { in: rfqIds } } });
    await tx.bomItem.updateMany({
      where: { id: { in: itemIds } },
      data: { parentId: null, selectedQuoteId: null },
    });
    await tx.bomItem.deleteMany({ where: { id: { in: itemIds } } });
    await tx.bom.deleteMany({ where: { id: { in: bomIds } } });
    await tx.proposal.deleteMany({ where: { id: { in: proposalIds } } });
    const contracts = await tx.contract.findMany({
      where: { number: { startsWith: PROPOSAL_PREFIX }, proposals: { none: {} } },
      select: { id: true },
    });
    const contractIds = contracts.map((row) => row.id);
    await tx.contract.deleteMany({ where: { id: { in: contractIds } } });
    await tx.quote.deleteMany({ where: { id: { in: quoteIds } } });
    await tx.supplier.deleteMany({ where: { id: { in: supplierIds } } });
    await tx.trackerRecord.deleteMany({
      where: { collection: "agreements", id: { in: agreementIds } },
    });
    await tx.trackerRecord.deleteMany({ where: { collection: "tasks", id: { in: taskIds } } });
    await tx.trackerRecord.deleteMany({ where: { collection: "sources", id: { in: sourceIds } } });
    await tx.commodityGroup.deleteMany({ where: { id: { in: groupIds } } });
    const entityIds = [
      ...proposalIds,
      ...bomIds,
      ...itemIds,
      ...reviewIds,
      ...packagingIds,
      ...supplierIds,
      ...quoteIds,
      ...rfqIds,
      ...contractIds,
      ...agreementIds,
      ...taskIds,
      ...sourceIds,
      ...groupIds,
    ];
    await tx.notification.deleteMany({ where: { entityId: { in: entityIds } } });
    // The audit history stays, even for demo records; the removal itself is recorded below.
    const removed = {
      proposals: proposalIds.length,
      suppliers: supplierIds.length,
      quotes: quoteIds.length,
      rfqs: rfqIds.length,
      agreements: agreementIds.length,
      actionItems: taskIds.length,
      sources: sourceIds.length,
      commodityGroups: groupIds.length,
    };
    if (Object.values(removed).some(Boolean))
      await audit(tx, manager, "DEMO_DATA_REMOVED", "Demo", "demo-data", removed);
    return removed;
  });
}

/* ───────── The made-up records ───────── */

type Status = "ELIGIBLE" | "ON_HOLD" | "NOT_VERIFIED";
type SupplierSpec = {
  name: string;
  prefix: string;
  codes: string[];
  size: "SMALL" | "OTHER_THAN_SMALL" | "UNKNOWN";
  socioeconomic: string[];
  naics: string;
  strategy: "GROW" | "MAINTAIN" | "EXIT";
  /** Who to ask for, whether there's a second address, and whether someone is copied. */
  contact: [string, boolean, boolean];
  eligibility: Status;
  /** Days since the exclusion check, when older than usual. */
  excludedCheckAge?: number;
};
const SUPPLIERS = {
  cable: {
    name: "Demo Brightline Cable & Harness",
    prefix: "BCH",
    codes: ["CABLE"],
    size: "SMALL",
    socioeconomic: ["SDVOSB", "VOSB"],
    naics: "335929",
    strategy: "GROW",
    contact: ["Dana Whitlock", true, true],
    eligibility: "ELIGIBLE",
  },
  machining: {
    name: "Demo Ridgeway Precision Machining",
    prefix: "RPM",
    codes: ["MACH", "ENCL"],
    size: "SMALL",
    socioeconomic: ["WOSB"],
    naics: "332710",
    strategy: "GROW",
    contact: ["Marcus Oyelaran", false, true],
    eligibility: "ELIGIBLE",
  },
  fasteners: {
    name: "Demo Northgate Fastener Supply",
    prefix: "NFS",
    codes: ["FAST"],
    size: "OTHER_THAN_SMALL",
    socioeconomic: [],
    naics: "423710",
    strategy: "MAINTAIN",
    contact: ["Priya Raman", false, false],
    eligibility: "ELIGIBLE",
  },
  boards: {
    name: "Demo Coppervale Circuits",
    prefix: "CVC",
    codes: ["CCA"],
    size: "SMALL",
    socioeconomic: ["HUBZONE"],
    naics: "334418",
    strategy: "GROW",
    contact: ["Tom Castellano", true, false],
    eligibility: "ELIGIBLE",
    // Over a year old, so its audit shows a note to check again before award.
    excludedCheckAge: 400,
  },
  connectors: {
    name: "Demo Lakeshore Connector Co.",
    prefix: "LCC",
    codes: ["CONN"],
    size: "OTHER_THAN_SMALL",
    socioeconomic: [],
    naics: "334417",
    strategy: "MAINTAIN",
    contact: ["Helen Brandt", false, true],
    eligibility: "ELIGIBLE",
  },
  enclosures: {
    name: "Demo Mesa Sheet Metal & Enclosures",
    prefix: "MSM",
    codes: ["ENCL", "MACH"],
    size: "SMALL",
    socioeconomic: ["SDB"],
    naics: "332322",
    strategy: "GROW",
    contact: ["Luis Ferreira", false, false],
    eligibility: "ELIGIBLE",
  },
  electronics: {
    name: "Demo Pinecrest Electronics Distribution",
    prefix: "PED",
    codes: ["ELEC", "CONN", "CCA"],
    size: "OTHER_THAN_SMALL",
    socioeconomic: [],
    naics: "423690",
    strategy: "MAINTAIN",
    contact: ["Joanne Kim", true, true],
    eligibility: "ELIGIBLE",
  },
  packaging: {
    name: "Demo Harbor Crate & Pack",
    prefix: "HCP",
    codes: ["PACK"],
    size: "SMALL",
    socioeconomic: ["VOSB"],
    naics: "488991",
    strategy: "MAINTAIN",
    contact: ["Walt Jensen", false, false],
    eligibility: "ELIGIBLE",
  },
  seals: {
    name: "Demo Granite Seal & Gasket",
    prefix: "GSG",
    codes: ["SEAL"],
    size: "SMALL",
    socioeconomic: ["ANC"],
    naics: "339991",
    strategy: "EXIT",
    contact: ["Rosa Delgado", false, false],
    eligibility: "ON_HOLD",
  },
  plastics: {
    name: "Demo Tidewater Molded Plastics",
    prefix: "TMP",
    codes: ["PLAS"],
    size: "UNKNOWN",
    socioeconomic: [],
    naics: "",
    strategy: "MAINTAIN",
    contact: ["Ben Achterberg", false, false],
    eligibility: "NOT_VERIFIED",
  },
} satisfies Record<string, SupplierSpec>;
type SupplierKey = keyof typeof SUPPLIERS;

// Customer quality requirements, by kind of program.
const AERO = ["QC-DEMO-AS", "QC-DEMO-FAI"];
const NAVAL = ["QC-DEMO-COC", "QC-DEMO-MIL"];
const GROUND = ["QC-DEMO-COC"];
const SPACE = ["QC-DEMO-CLASS3", "QC-DEMO-COC", "QC-DEMO-FAI"];

type Charges = Partial<
  Record<
    | "nre"
    | "tooling"
    | "packaging"
    | "freight"
    | "tariffEach"
    | "base"
    | "pcb"
    | "solder"
    | "stencils"
    | "waveRouter"
    | "pallet",
    string
  >
>;
type QuoteSpec = {
  supplier: SupplierKey;
  part: string;
  clauses: string[];
  by: User;
  kind?: "QUOTE" | "LTA" | "HISTORICAL" | "ESTIMATE";
  /** Unit price, or quantity ranges as [min, max, unit price]. */
  price?: string;
  tiers?: [string, string | null, string][];
  /** Units per pack and the price of one pack. */
  pack?: [number, string];
  moq?: string;
  lead: number;
  receivedDaysAgo?: number;
  validDays?: number;
  currency?: string;
  charges?: Charges;
  agreementId?: string;
  /** Estimates: what the price is based on. */
  basedOn?: string;
};
type Selection = {
  reason: string;
  basis?: string;
  method?: string;
  note?: string;
  justification?: string;
  exceptions?: string;
};

async function main() {
  const people = await db.user.findMany({ where: { active: true }, orderBy: { name: "asc" } });
  const analysts = people.filter((person) => person.role === "ANALYST");
  const managers = people.filter((person) => person.role === "MANAGER");
  if (!analysts.length || !managers.length)
    throw new Error(
      "Add at least one active analyst and one active manager first (npm run users:provision). Nothing changed.",
    );
  const [manager] = managers;
  const analyst = (index: number) => analysts[index % analysts.length];
  // A review must come from someone who neither owns nor edited the BOM: the next analyst along.
  const reviewerFor = (owner: User) => {
    const next =
      analysts[(analysts.findIndex((person) => person.id === owner.id) + 1) % analysts.length];
    return next.id !== owner.id
      ? next
      : (managers.find((person) => person.id !== owner.id) ?? manager);
  };

  const removed = await removeDemo(manager);
  if (Object.values(removed).some(Boolean))
    console.log(
      `Removed earlier demo data: ${removed.proposals} proposals, ${removed.suppliers} suppliers, ${removed.quotes} quotes, ${removed.rfqs} RFQs, ${removed.agreements} agreements, ${removed.actionItems} action items, ${removed.sources} alternate sources, ${removed.commodityGroups} commodity groups.`,
    );
  try {
    await build({ manager, analyst, reviewerFor });
  } catch (error) {
    // Leave no half-built demo behind; the next run starts clean either way.
    await removeDemo(manager).catch(() => undefined);
    throw error;
  }
}

async function build({
  manager,
  analyst,
  reviewerFor,
}: {
  manager: User;
  analyst: (index: number) => User;
  reviewerFor: (owner: User) => User;
}) {
  const [a0, a1, a2] = [analyst(0), analyst(1), analyst(2)];
  const act = async (user: User, action: string, payload: unknown) =>
    (await performAction(user, action, payload)).data ?? {};
  const idOf = async (user: User, action: string, payload: unknown, field: string) => {
    const value = (await act(user, action, payload))[field];
    if (typeof value !== "string") throw new Error(`${action} did not return ${field}.`);
    return value;
  };
  const version = async (bomId: string) =>
    (await db.bom.findUniqueOrThrow({ where: { id: bomId } })).version;

  // Proposal types come from the tracker's configuration; use the ones this team has.
  const { categories } = await serializable((tx) => loadCatalog(tx, ["categories"]));
  const category = (wanted: string) =>
    categories.find((value) => value.id === wanted)?.id ?? categories[0]?.id ?? "production";

  /* Suppliers, with size and status for the small business plan. */
  const supplierIds = {} as Record<SupplierKey, string>;
  for (const [key, spec] of Object.entries(SUPPLIERS) as [SupplierKey, SupplierSpec][]) {
    const known = spec.size !== "UNKNOWN";
    supplierIds[key] = await idOf(
      a0,
      "createSupplier",
      {
        name: spec.name,
        email: `${spec.prefix.toLowerCase()}-sales@example.invalid`,
        commodityCodes: spec.codes,
        contactName: spec.contact[0],
        extraEmails: spec.contact[1] ? [`${spec.prefix.toLowerCase()}-quotes@example.invalid`] : [],
        ccEmails: spec.contact[2] ? [`${spec.prefix.toLowerCase()}-manager@example.invalid`] : [],
        evidenceNote: "Demo supplier. Invented for trying the workbench.",
        businessSize: spec.size,
        socioeconomic: spec.socioeconomic,
        uei: known ? `DEMO${spec.prefix}00001` : "",
        naics: spec.naics,
        statusSource: known ? "Demo entry. Invented, not looked up." : "",
        statusVerifiedOn: known ? day(-45) : null,
      },
      "supplierId",
    );
    if (spec.eligibility === "NOT_VERIFIED") continue;
    await act(manager, "updateSupplier", {
      supplierId: supplierIds[key],
      eligibility: spec.eligibility,
      strategy: spec.strategy,
      commodityCodes: spec.codes,
      evidenceNote:
        spec.eligibility === "ELIGIBLE"
          ? "Demo supplier marked eligible for trying the workbench. Not a real check."
          : "Demo supplier on hold: quality escape under review. Invented.",
      ...(spec.eligibility === "ELIGIBLE"
        ? {
            exclusionResult: "NO_EXCLUSIONS",
            exclusionCheckedOn: day(-(spec.excludedCheckAge ?? 20)),
            exclusionReference: "Demo entry. No real exclusion check.",
          }
        : {}),
    });
  }

  /* Helpers for proposals, BOMs, lines, prices and selections. */
  const proposal = async (
    owner: User | null,
    number: string,
    details: {
      name: string;
      customer: string;
      contract: string;
      /** Days from today, or null when the request gave no material quote due date. */
      due: number | null;
      kickoff: number;
      type: string;
      extra?: Record<string, unknown>;
    },
  ) => {
    // A demo contract someone used for their own proposal is kept on cleanup, so reuse it.
    const kept = await db.contract.findUnique({
      where: { number: `${number}-K` },
      select: { id: true, customer: true },
    });
    if (kept && kept.customer !== details.customer)
      throw new Error(`Contract ${number}-K is on record for another customer.`);
    return idOf(
      owner ?? manager,
      "createProposal",
      {
        number,
        name: details.name,
        customer: details.customer,
        ...(kept
          ? { contractId: kept.id }
          : { contract: { number: `${number}-K`, name: details.contract } }),
        materialDueDate: details.due === null ? null : day(details.due),
        kickoffDate: day(details.kickoff),
        category: category(details.type),
        notes: "Demo proposal. Invented for trying the workbench.",
        ...details.extra,
      },
      "proposalId",
    );
  };
  const bom = async (user: User, proposalId: string, name: string, qty: string) =>
    idOf(user, "createBom", { proposalId, name, quantity: qty }, "bomId");
  const line = async (
    user: User,
    bomId: string,
    item: {
      part: string;
      description: string;
      code: string;
      qty: string;
      clauses: string[];
      make?: boolean;
      maker?: SupplierKey;
      revision?: string;
      parentId?: string;
    },
  ) =>
    idOf(
      user,
      "addBomItem",
      {
        bomId,
        expectedVersion: await version(bomId),
        partNumber: item.part,
        description: item.description,
        revision: item.revision ?? "A",
        qualityClauses: item.clauses,
        manufacturer: item.make
          ? ""
          : item.maker
            ? SUPPLIERS[item.maker].name
            : "Demo Components Co.",
        manufacturerPartNumber: item.make ? "" : `M-${item.part.replace(PROPOSAL_PREFIX, "")}`,
        commodityCode: item.code,
        sourceType: item.make ? "MAKE" : "BUY",
        quantity: item.qty,
        parentId: item.parentId ?? null,
      },
      "itemId",
    );
  let sequence = 140;
  const quote = async (spec: QuoteSpec, revision = "A") => {
    const kind = spec.kind ?? "QUOTE";
    const received = spec.receivedDaysAgo ?? 12;
    const tiers = spec.tiers
      ? spec.tiers.map(([min, max, unitPrice]) => ({ min, max, unitPrice }))
      : spec.price
        ? [{ min: "1", max: null, unitPrice: spec.price }]
        : [];
    const charges = spec.charges ?? {};
    const result = await act(spec.by, "recordQuote", {
      supplierId: supplierIds[spec.supplier],
      partNumber: spec.part,
      revision,
      qualityClauses: spec.clauses,
      quoteNumber:
        kind === "ESTIMATE"
          ? `EST-${(sequence += 7)}`
          : `${SUPPLIERS[spec.supplier].prefix}-${kind === "LTA" ? "PA" : kind === "HISTORICAL" ? "PO" : "Q"}${(sequence += 7)}`,
      validThrough: day(
        spec.validDays ?? (kind === "HISTORICAL" ? -60 : kind === "ESTIMATE" ? 0 : 90),
      ),
      currency: spec.currency ?? "USD",
      leadTimeDays: spec.lead,
      kind,
      moq: spec.moq ?? "1",
      tiers,
      nre: charges.nre ?? "0",
      tooling: charges.tooling ?? "0",
      packaging: charges.packaging ?? "0",
      freight: charges.freight ?? "35.00",
      otherCharges: "0",
      ...(spec.pack ? { packQuantity: spec.pack[0], packCost: spec.pack[1] } : {}),
      tariffEach: charges.tariffEach ?? "0",
      base: charges.base ?? "0",
      pcb: charges.pcb ?? "0",
      solder: charges.solder ?? "0",
      stencils: charges.stencils ?? "0",
      waveRouter: charges.waveRouter ?? "0",
      pallet: charges.pallet ?? "0",
      evidenceReference:
        kind === "HISTORICAL"
          ? "Demo: earlier purchase order. No supplier document exists."
          : kind === "ESTIMATE"
            ? (spec.basedOn ?? "Demo: scaled from a similar part's last price.")
            : "Demo: no document.",
      ...(kind === "HISTORICAL" || kind === "ESTIMATE"
        ? {}
        : { issuedDate: day(-received - 2), supplierReceivedOn: day(-received) }),
      ...(kind === "LTA"
        ? spec.agreementId
          ? { agreementId: spec.agreementId }
          : { agreementSignedDate: day(-received) }
        : {}),
    });
    if (typeof result.quoteId !== "string") throw new Error("recordQuote did not return quoteId.");
    return {
      quoteId: result.quoteId,
      agreementId: typeof result.agreementId === "string" ? result.agreementId : undefined,
    };
  };
  const select = async (
    user: User,
    bomId: string,
    itemId: string,
    quoteId: string,
    choice: Selection,
  ) =>
    act(user, "selectSource", {
      bomItemId: itemId,
      quoteId,
      expectedVersion: await version(bomId),
      reason: choice.reason,
      sourcingBasis: choice.basis ?? "",
      analysisMethod: choice.method ?? "",
      analysisNote: choice.note ?? "",
      justificationReference: choice.justification ?? "",
      exceptionsNote: choice.exceptions ?? "",
    });
  const competitive: Selection = {
    reason: "Demo: lowest price at the required quantity, revision and quality clauses.",
    basis: "COMPETITIVE",
    method: "QUOTE_COMPARISON",
  };
  const agreementPrice: Selection = {
    reason: "Demo: price set by the supplier agreement.",
    basis: "LTA",
    method: "LTA_PRICE",
  };
  const catalog: Selection = {
    reason: "Demo: published distributor price for a standard part.",
    basis: "CATALOG",
    method: "CATALOG_MARKET",
  };
  // Complexity scores on the tracker card, so the board shows a mix of tiers.
  const score = async (proposalId: string, values: number[]) => {
    const loaded = await serializable((tx) => loadCard(tx, proposalId));
    if (!loaded) return;
    const current = loaded.card.complexity;
    const scores = Object.fromEntries(
      Object.keys(current.scores).map((key, index) => [key, values[index % values.length]]),
    );
    const [result] = await saveTracker(manager, [
      {
        c: "proposals",
        id: proposalId,
        fields: { complexity: { o: current, n: { ...current, scores } } },
      },
    ]);
    if (result?.refused) console.warn(`Complexity not scored on a demo card: ${result.refused}`);
  };

  /* 1. Finished: priced, independently reviewed and completed. */
  const p1 = await proposal(a0, "DEMO-1001", {
    name: "Rotor brake control harness",
    customer: "Gullhaven Rotorcraft",
    contract: "Gullhaven rotor brake sustainment",
    due: -6,
    kickoff: -48,
    type: "production",
    extra: {
      solicitationReference: "DEMO-RFP-2611",
      pricingAsOf: day(-9),
      submittedOn: day(-4),
      submissionReference: "Demo: submission and the customer's receipt filed with the proposal.",
    },
  });
  await score(p1, [3, 2, 4, 3, 2]);
  const b1 = await bom(a0, p1, "Base", "36");
  const b1Lines = {
    harness: await line(a0, b1, {
      part: "DEMO-H2210-04",
      description: "Wire harness, brake control, 14-way",
      code: "CABLE",
      qty: "36",
      clauses: AERO,
      maker: "cable",
      revision: "C",
    }),
    connector: await line(a0, b1, {
      part: "DEMO-C3150-12P",
      description: "Circular connector, 12-pin, bayonet",
      code: "CONN",
      qty: "72",
      clauses: AERO,
    }),
    bracket: await line(a0, b1, {
      part: "DEMO-B0417-A",
      description: "Harness mounting bracket, 6061-T6",
      code: "MACH",
      qty: "36",
      clauses: AERO,
      maker: "machining",
    }),
    screw: await line(a0, b1, {
      part: "DEMO-F1032-08",
      description: "Pan head screw, #10-32 x 1/2, stainless",
      code: "FAST",
      qty: "300",
      clauses: AERO,
    }),
  };
  const harnessLta = await quote(
    {
      supplier: "cable",
      part: "DEMO-H2210-04",
      clauses: AERO,
      by: a0,
      kind: "LTA",
      price: "46.80",
      lead: 35,
      receivedDaysAgo: 140,
      validDays: 410,
    },
    "C",
  );
  await select(a0, b1, b1Lines.harness, harnessLta.quoteId, agreementPrice);
  // The finished BOM answers every audit question, so its audit comes out clean.
  const explained = (choice: Selection, note: string) => ({ ...choice, note: `Demo: ${note}` });
  const connectorTiers = await quote({
    supplier: "electronics",
    part: "DEMO-C3150-12P",
    clauses: AERO,
    by: a0,
    tiers: [
      ["1", "99", "19.10"],
      ["100", null, "17.40"],
    ],
    lead: 21,
  });
  await quote({
    supplier: "connectors",
    part: "DEMO-C3150-12P",
    clauses: AERO,
    by: a0,
    pack: [10, "182.50"],
    lead: 28,
    charges: { freight: "18.00" },
  });
  await select(
    a0,
    b1,
    b1Lines.connector,
    connectorTiers.quoteId,
    explained(competitive, "lowest of two quotes; the 10-pack would leave 8 spare."),
  );
  await quote({
    supplier: "enclosures",
    part: "DEMO-B0417-A",
    clauses: AERO,
    by: a0,
    price: "25.10",
    lead: 30,
  });
  const bracket = await quote({
    supplier: "machining",
    part: "DEMO-B0417-A",
    clauses: AERO,
    by: a0,
    price: "22.40",
    lead: 35,
    charges: { freight: "60.00" },
  });
  await select(
    a0,
    b1,
    b1Lines.bracket,
    bracket.quoteId,
    explained(competitive, "lowest total of two quotes, freight included."),
  );
  const screws = await quote({
    supplier: "fasteners",
    part: "DEMO-F1032-08",
    clauses: AERO,
    by: a0,
    pack: [100, "14.00"],
    lead: 5,
    charges: { freight: "12.50" },
  });
  await select(
    a0,
    b1,
    b1Lines.screw,
    screws.quoteId,
    explained(catalog, "matches the distributor's published price for 100-packs."),
  );
  // A generated small business plan: above the plan threshold, with the methods written up.
  await act(a0, "setProposalAmount", { bomId: b1, amount: "1250000.00", expected: null });
  await act(a0, "savePlanMethods", {
    bomId: b1,
    goalMethod:
      "Demo: goals set from the suppliers selected on this BOM, by commodity, against last year's results.",
    sourceMethod:
      "Demo: small sources found from the supplier list and earlier proposals for the same parts.",
    expected: { goalMethod: "", sourceMethod: "" },
  });
  const reviewer1 = reviewerFor(a0);
  const r1 = await idOf(
    a0,
    "requestReview",
    { bomId: b1, expectedVersion: await version(b1) },
    "reviewId",
  );
  await act(reviewer1, "reviewBom", {
    bomId: b1,
    reviewId: r1,
    expectedVersion: await version(b1),
    decision: "PASS",
    notes: "Demo review: prices match part, revision, quantity and quality clauses.",
  });
  await act(manager, "completeBom", { bomId: b1, expectedVersion: await version(b1) });

  /* 2. Two quantity scenarios; the first is waiting for review. */
  const p2 = await proposal(a1, "DEMO-1002", {
    name: "Shipboard display cable set",
    customer: "Brackwater Naval Systems",
    contract: "Brackwater console upgrade",
    due: 9,
    kickoff: -20,
    type: "production",
    extra: { solicitationReference: "DEMO-RFQ-5520" },
  });
  await score(p2, [4, 3, 3, 4, 2]);
  const b2a = await bom(a1, p2, "Base", "12");
  const b2b = await bom(a1, p2, "Option 1", "48");
  const cableTiers = await quote({
    supplier: "cable",
    part: "DEMO-H4471-02",
    clauses: NAVAL,
    by: a1,
    tiers: [
      ["1", "49", "58.00"],
      ["50", "199", "51.25"],
      ["200", null, "47.90"],
    ],
    lead: 42,
    charges: { nre: "650.00" },
  });
  await quote({
    supplier: "electronics",
    part: "DEMO-H4471-02",
    clauses: NAVAL,
    by: a1,
    tiers: [
      ["1", "99", "63.40"],
      ["100", null, "55.00"],
    ],
    lead: 30,
  });
  const socketTiers = await quote({
    supplier: "connectors",
    part: "DEMO-C2208-19S",
    clauses: NAVAL,
    by: a1,
    tiers: [
      ["1", "99", "7.85"],
      ["100", "499", "6.95"],
      ["500", null, "6.10"],
    ],
    lead: 21,
    charges: { tariffEach: "0.42" },
  });
  for (const [bomId, scale] of [
    [b2a, 1],
    [b2b, 4],
  ] as const) {
    const cable = await line(a1, bomId, {
      part: "DEMO-H4471-02",
      description: "Shielded display cable, 3 m",
      code: "CABLE",
      qty: String(24 * scale),
      clauses: NAVAL,
      maker: "cable",
    });
    const socket = await line(a1, bomId, {
      part: "DEMO-C2208-19S",
      description: "Rectangular connector, 19-socket",
      code: "CONN",
      qty: String(48 * scale),
      clauses: NAVAL,
    });
    await line(a1, bomId, {
      part: "DEMO-A9001",
      description: "Cable set final assembly and test (in house)",
      code: "",
      qty: String(12 * scale),
      clauses: NAVAL,
      make: true,
    });
    await select(a1, bomId, cable, cableTiers.quoteId, {
      ...competitive,
      exceptions: "Supplier quotes a length tolerance of ±25 mm instead of ±10 mm.",
    });
    if (bomId === b2a) await select(a1, bomId, socket, socketTiers.quoteId, competitive);
  }
  await act(a1, "requestReview", { bomId: b2a, expectedVersion: await version(b2a) });

  /* 3. Partly priced, one line out on an RFQ, one supplier on hold. */
  const p3 = await proposal(a2, "DEMO-1003", {
    name: "Sensor enclosure refresh",
    customer: "Quillfeather Aerospace",
    contract: "Quillfeather air data sensors",
    due: 21,
    kickoff: -10,
    type: "repairs",
  });
  await score(p3, [2, 4, 3, 2, 3]);
  const b3 = await bom(a2, p3, "Base", "25");
  const housing = await line(a2, b3, {
    part: "DEMO-E5520-01",
    description: "Enclosure housing, machined aluminum",
    code: "MACH",
    qty: "25",
    clauses: AERO,
    maker: "machining",
    revision: "B",
  });
  const board = await line(a2, b3, {
    part: "DEMO-P7310-C",
    description: "Sensor interface board, 6-layer",
    code: "CCA",
    qty: "25",
    clauses: AERO,
    maker: "boards",
  });
  const panelScrew = await line(a2, b3, {
    part: "DEMO-F0440-06",
    description: "Captive panel screw, M4",
    code: "FAST",
    qty: "200",
    clauses: AERO,
  });
  await line(a2, b3, {
    part: "DEMO-S1120",
    description: "Enclosure gasket, silicone",
    code: "SEAL",
    qty: "25",
    clauses: AERO,
    maker: "seals",
  });
  const housingQuote = await quote(
    {
      supplier: "machining",
      part: "DEMO-E5520-01",
      clauses: AERO,
      by: a2,
      price: "142.00",
      lead: 49,
      charges: { tooling: "1200.00", nre: "850.00", freight: "95.00" },
    },
    "B",
  );
  await quote(
    {
      supplier: "enclosures",
      part: "DEMO-E5520-01",
      clauses: AERO,
      by: a2,
      price: "151.50",
      lead: 40,
      charges: { tooling: "900.00" },
    },
    "B",
  );
  await select(a2, b3, housing, housingQuote.quoteId, {
    ...competitive,
    exceptions: "Quoted with Type II clear anodize; Type III hard coat adds three weeks.",
  });
  const panelScrewPack = await quote({
    supplier: "fasteners",
    part: "DEMO-F0440-06",
    clauses: AERO,
    by: a2,
    pack: [50, "41.00"],
    lead: 7,
  });
  await select(a2, b3, panelScrew, panelScrewPack.quoteId, catalog);
  await quote({
    supplier: "seals",
    part: "DEMO-S1120",
    clauses: AERO,
    by: a2,
    price: "3.65",
    moq: "100",
    lead: 18,
  });
  await act(a2, "prepareRfq", {
    bomItemIds: [board],
    supplierIdsByItem: { [board]: [supplierIds.boards, supplierIds.electronics] },
    quantitiesByItem: { [board]: ["25", "50", "100"] },
    responseDueDate: day(6),
    requestedValidThrough: day(120),
  });

  /* 4. Packaging needed; one historical price, packaging quoted. */
  const p4 = await proposal(a0, "DEMO-1004", {
    name: "Ground vehicle antenna spares",
    customer: "Tallowmere Ground Vehicles",
    contract: "Tallowmere fleet spares",
    due: 34,
    kickoff: -5,
    type: "spares",
    extra: { packagingRequired: true },
  });
  await score(p4, [1, 2, 2, 1, 3]);
  const b4 = await bom(a0, p4, "Base", "60");
  const antenna = await line(a0, b4, {
    part: "DEMO-N6620",
    description: "Antenna base, coaxial, ruggedized",
    code: "ELEC",
    qty: "60",
    clauses: GROUND,
  });
  const jumper = await line(a0, b4, {
    part: "DEMO-H6630-10",
    description: "Coax jumper, 1 m",
    code: "CABLE",
    qty: "120",
    clauses: GROUND,
  });
  const antennaHistory = await quote({
    supplier: "electronics",
    part: "DEMO-N6620",
    clauses: GROUND,
    by: a0,
    kind: "HISTORICAL",
    price: "88.00",
    lead: 45,
    receivedDaysAgo: 380,
  });
  // No supplier quote for the jumper yet: estimated from a similar part.
  const jumperEstimate = await quote({
    supplier: "cable",
    part: "DEMO-H6630-10",
    clauses: GROUND,
    by: a0,
    kind: "ESTIMATE",
    price: "21.40",
    lead: 35,
    basedOn: "Demo: DEMO-H6630-05 (0.5 m) paid $18.90 last year; added 1.3% per 10 cm and index.",
  });
  await select(a0, b4, jumper, jumperEstimate.quoteId, {
    reason: "Demo: estimate until the cable house quotes it.",
    basis: "ESTIMATE",
  });
  await select(a0, b4, antenna, antennaHistory.quoteId, {
    reason: "Demo: last price paid, still within the escalation the customer accepted.",
    basis: "HISTORICAL",
    method: "PRIOR_PRICE",
    note: "Demo: 2.5% above the earlier order, in line with the index.",
  });
  const packagingCompany = await db.supplier.findFirst({ where: { packagingCompany: true } });
  let packaging = packagingCompany?.eligibility === "ELIGIBLE";
  if (
    !packagingCompany &&
    !(await db.packagingRequest.count({ where: { status: { not: "QUOTED" } } }))
  ) {
    // Only when the team has none yet and no open request would move to it: never replace the
    // company someone chose or touch their requests.
    await act(manager, "setPackagingCompany", {
      supplierId: supplierIds.packaging,
      expectedCurrentId: null,
    });
    packaging = true;
  }
  if (packaging) {
    const request = await idOf(
      a0,
      "savePackagingRequest",
      {
        proposalId: p4,
        partNumber: "DEMO-N6620",
        revision: "A",
        basis: "DIMENSIONS",
        length: "9",
        width: "9",
        height: "4",
        dimensionUnit: "IN",
        weight: "3.2",
        weightUnit: "LB",
        dimensionsSource: "Demo drawing, rev B",
        standard: "Demo standard: individual foam-lined carton, 4 per outer box",
        responseDueDate: day(5),
        requestedValidThrough: day(90),
      },
      "requestId",
    );
    const { version: requestVersion } = await db.packagingRequest.findUniqueOrThrow({
      where: { id: request },
    });
    await act(a0, "recordPackagingQuote", {
      requestId: request,
      expectedVersion: requestVersion,
      tierPrices: [
        { quantity: "60", unitPrice: "6.40" },
        { quantity: "120", unitPrice: "5.85" },
      ],
      setupCharge: "75.00",
      currency: "USD",
      leadTimeDays: 10,
      validThrough: day(60),
      quoteReference: "Demo packaging quote. No document exists.",
    });
  }

  /* 5. Waiting for someone to pick it up. */
  await proposal(null, "DEMO-1005", {
    name: "Test set interconnect kit",
    customer: "Marrowfield Test Ranges",
    contract: "Marrowfield instrumentation support",
    due: 55,
    kickoff: -1,
    type: "production",
  });

  /* 6. Sole source, due soon, with a lead time exception. */
  const p6 = await proposal(a1, "DEMO-1006", {
    name: "Undersea sensor junction box",
    customer: "Lanternfish Undersea Systems",
    contract: "Lanternfish sensor repairs",
    due: 4,
    kickoff: -16,
    type: "repairs",
    extra: { bidType: "SOLE_SOURCE" },
  });
  await score(p6, [5, 4, 4, 5, 3]);
  const b6 = await bom(a1, p6, "Base", "8");
  const box = await line(a1, b6, {
    part: "DEMO-J8810-A",
    description: "Pressure-rated junction box, titanium",
    code: "ENCL",
    qty: "8",
    clauses: NAVAL,
    maker: "enclosures",
  });
  const wetMate = await line(a1, b6, {
    part: "DEMO-C8820-08",
    description: "Wet-mate underwater connector, 8-pin",
    code: "CONN",
    qty: "16",
    clauses: NAVAL,
  });
  const boxQuote = await quote({
    supplier: "enclosures",
    part: "DEMO-J8810-A",
    clauses: NAVAL,
    by: a1,
    price: "2940.00",
    lead: 98,
    charges: { nre: "4500.00", pallet: "85.00", freight: "240.00" },
  });
  await select(a1, b6, box, boxQuote.quoteId, {
    reason: "Demo: the only qualified source for the pressure-rated housing.",
    basis: "SOLE_SOURCE",
    method: "INDEPENDENT_ESTIMATE",
    justification: "Demo sole-source memo SS-06",
    exceptions: "Lead time is 14 weeks; the supplier won't commit to the 10-week date.",
  });

  /* 7. Fully priced, not yet sent for review: board charges, tariff and a price agreement. */
  const p7 = await proposal(a2, "DEMO-1007", {
    name: "Satellite power distribution board",
    customer: "Cindergate Space Works",
    contract: "Cindergate small satellite bus",
    due: 16,
    kickoff: -14,
    type: "production",
    extra: { solicitationReference: "DEMO-RFP-7034", pricingAsOf: day(-1) },
  });
  await score(p7, [4, 5, 3, 4, 4]);
  const b7 = await bom(a2, p7, "Base", "10");
  const powerBoard = await line(a2, b7, {
    part: "DEMO-P9050-F",
    description: "Power distribution board assembly, flight",
    code: "CCA",
    qty: "10",
    clauses: SPACE,
    maker: "boards",
  });
  const microD = await line(a2, b7, {
    part: "DEMO-C9060-25",
    description: "Micro-D connector, 25-pin",
    code: "CONN",
    qty: "20",
    clauses: SPACE,
  });
  const pad = await line(a2, b7, {
    part: "DEMO-T9070",
    description: "Thermal interface pad, 2 mm",
    code: "ELEC",
    qty: "40",
    clauses: SPACE,
  });
  const boardQuote = await quote({
    supplier: "boards",
    part: "DEMO-P9050-F",
    clauses: SPACE,
    by: a2,
    price: "1180.00",
    lead: 63,
    charges: {
      base: "450.00",
      pcb: "1250.00",
      solder: "180.00",
      stencils: "320.00",
      waveRouter: "95.00",
    },
  });
  await quote({
    supplier: "electronics",
    part: "DEMO-P9050-F",
    clauses: SPACE,
    by: a2,
    price: "1325.00",
    lead: 56,
  });
  await select(a2, b7, powerBoard, boardQuote.quoteId, competitive);
  const microDAgreement = await quote({
    supplier: "connectors",
    part: "DEMO-C9060-25",
    clauses: SPACE,
    by: a2,
    kind: "LTA",
    price: "64.30",
    lead: 35,
    receivedDaysAgo: 60,
    validDays: 215,
    charges: { tariffEach: "3.85" },
  });
  await select(a2, b7, microD, microDAgreement.quoteId, agreementPrice);
  const padPack = await quote({
    supplier: "electronics",
    part: "DEMO-T9070",
    clauses: SPACE,
    by: a2,
    pack: [10, "38.00"],
    lead: 3,
  });
  await select(a2, b7, pad, padPack.quoteId, catalog);
  // Below the plan threshold, so the plan shows it isn't required.
  await act(a2, "setProposalAmount", { bomId: b7, amount: "684000.00", expected: null });

  /* 8. Just entered: nothing priced yet. A three-level kit, each line with its own requirements. */
  const p8 = await proposal(a0, "DEMO-1008", {
    name: "Hydraulic line bracket set",
    customer: "Gullhaven Rotorcraft",
    contract: "Gullhaven airframe spares",
    // The request didn't give a material quote due date.
    due: null,
    kickoff: 0,
    type: "spares",
  });
  const b8 = await bom(a0, p8, "Base", "150");
  const kit = await line(a0, b8, {
    part: "DEMO-B8100",
    description: "Bracket set kitting (in house)",
    code: "",
    qty: "150",
    clauses: ["QC-DEMO-COC", "QC-DEMO-KIT-LABEL"],
    make: true,
  });
  const support = await line(a0, b8, {
    part: "DEMO-B8110",
    description: "Line support bracket subassembly (in house)",
    code: "",
    qty: "300",
    clauses: AERO,
    make: true,
    parentId: kit,
  });
  await line(a0, b8, {
    part: "DEMO-B8101",
    description: "Line support bracket, stainless",
    code: "MACH",
    qty: "300",
    clauses: ["QC-DEMO-AS", "QC-DEMO-FAI", "QC-DEMO-MATCERT"],
    maker: "machining",
    parentId: support,
  });
  await line(a0, b8, {
    part: "DEMO-B8103",
    description: "Blind rivet, 1/8 in, monel",
    code: "FAST",
    qty: "1200",
    clauses: ["QC-DEMO-COC", "QC-DEMO-DFARS"],
    parentId: support,
  });
  await line(a0, b8, {
    part: "DEMO-B8102",
    description: "Cushioned P-clamp, 3/8 in",
    code: "FAST",
    qty: "600",
    clauses: ["QC-DEMO-COC", "QC-DEMO-SHELF"],
    parentId: kit,
  });
  await line(a0, b8, {
    part: "DEMO-B8104",
    description: "Kit bag, antistatic, resealable",
    code: "PLAS",
    qty: "150",
    clauses: [],
    maker: "plastics",
    parentId: kit,
  });

  /* 9. Fasteners under one long agreement, packaging requested. */
  const p9 = await proposal(a1, "DEMO-1009", {
    name: "Radar shelter fastener kit",
    customer: "Brackwater Naval Systems",
    contract: "Brackwater shore radar shelters",
    due: 27,
    kickoff: -8,
    type: "production",
    extra: { packagingRequired: true },
  });
  await score(p9, [2, 1, 2, 2, 1]);
  const b9 = await bom(a1, p9, "Base", "40");
  const bolt = await line(a1, b9, {
    part: "DEMO-F2501-16",
    description: "Hex bolt, 5/16-18 x 1, cadmium plated",
    code: "FAST",
    qty: "640",
    clauses: NAVAL,
  });
  const nut = await line(a1, b9, {
    part: "DEMO-F2502-16",
    description: "Self-locking nut, 5/16-18",
    code: "FAST",
    qty: "640",
    clauses: NAVAL,
  });
  await line(a1, b9, {
    part: "DEMO-F2503-16",
    description: "Flat washer, 5/16, stainless",
    code: "FAST",
    qty: "1280",
    clauses: NAVAL,
  });
  await line(a1, b9, {
    part: "DEMO-K2500",
    description: "Fastener kit, bagged and labeled (in house)",
    code: "",
    qty: "40",
    clauses: NAVAL,
    make: true,
  });
  const boltAgreement = await quote({
    supplier: "fasteners",
    part: "DEMO-F2501-16",
    clauses: NAVAL,
    by: a1,
    kind: "LTA",
    pack: [100, "31.00"],
    lead: 10,
    receivedDaysAgo: 200,
    validDays: 700,
  });
  await select(a1, b9, bolt, boltAgreement.quoteId, agreementPrice);
  const nutAgreement = await quote({
    supplier: "fasteners",
    part: "DEMO-F2502-16",
    clauses: NAVAL,
    by: a1,
    kind: "LTA",
    pack: [100, "22.50"],
    lead: 10,
    receivedDaysAgo: 200,
    validDays: 700,
    agreementId: boltAgreement.agreementId,
  });
  await select(a1, b9, nut, nutAgreement.quoteId, agreementPrice);
  const kitRequest = !packaging
    ? null
    : await idOf(
        a1,
        "savePackagingRequest",
        {
          proposalId: p9,
          partNumber: "DEMO-K2500",
          revision: "A",
          basis: "PART_NUMBER_ONLY",
          dimensionUnit: "IN",
          weightUnit: "LB",
          standard: "Demo standard: bag per kit, 20 kits per carton, labeled",
          responseDueDate: day(8),
          requestedValidThrough: day(90),
        },
        "requestId",
      );

  /* 10. Unassigned with a BOM ready to claim, one price already in (and one in euros). */
  const p10 = await proposal(null, "DEMO-1010", {
    name: "Range telemetry cable refresh",
    customer: "Marrowfield Test Ranges",
    contract: "Marrowfield range modernization",
    due: 40,
    kickoff: -3,
    type: "production",
  });
  await score(p10, [3, 3, 2, 3, 4]);
  const b10 = await bom(manager, p10, "Base", "20");
  await line(manager, b10, {
    part: "DEMO-H1010-30",
    description: "Armored telemetry cable, 30 m",
    code: "CABLE",
    qty: "20",
    clauses: GROUND,
    maker: "cable",
  });
  await line(manager, b10, {
    part: "DEMO-C1011-04",
    description: "Field connector, 4-pin",
    code: "CONN",
    qty: "40",
    clauses: GROUND,
  });
  await quote({
    supplier: "cable",
    part: "DEMO-H1010-30",
    clauses: GROUND,
    by: manager,
    price: "312.00",
    lead: 28,
  });
  await quote({
    supplier: "connectors",
    part: "DEMO-C1011-04",
    clauses: GROUND,
    by: manager,
    price: "12.40",
    currency: "EUR",
    lead: 35,
  });

  /* A whole BOM pulled from the ERP, with a Buy inside a Buy and codes that need a decision. */
  const pulledPart = demoBom("DEMO-A4300", "")!;
  const p23 = await proposal(a0, "DEMO-1023", {
    name: "Valve actuator assembly, spares",
    customer: "Gullhaven Rotorcraft",
    contract: "Gullhaven actuator spares",
    due: 24,
    kickoff: -3,
    type: "production",
    extra: { partNumber: "DEMO-A4300" },
  });
  await score(p23, [3, 2, 4, 3, 3]);
  await act(a0, "createBom", {
    proposalId: p23,
    name: "Base",
    quantity: "5",
    pulledFrom: "ERP BOMs",
    lines: pulledLines(pulledPart, 5),
  });

  /* 11. Nuclear: a two-level assembly, fully priced, review returned for changes. */
  const NUCLEAR = ["QC-DEMO-NQA1", "QC-DEMO-10CFR21", "QC-DEMO-COC"];
  const p11 = await proposal(a2, "DEMO-1011", {
    name: "Coolant pump sensor cable assembly",
    customer: "Ironbridge Nuclear Services",
    contract: "Ironbridge plant instrumentation",
    due: 12,
    kickoff: -18,
    type: "nuclear",
    extra: { solicitationReference: "DEMO-RFQ-8810" },
  });
  await score(p11, [4, 4, 5, 4, 3]);
  const b11 = await bom(a2, p11, "Base", "6");
  const assembly = await line(a2, b11, {
    part: "DEMO-R5000",
    description: "Pump sensor cable assembly (in house)",
    code: "",
    qty: "6",
    clauses: NUCLEAR,
    make: true,
  });
  const nuclearLines = [
    {
      part: "DEMO-R5001",
      description: "Mineral-insulated sensor cable, 12 m",
      code: "CABLE",
      qty: "6",
      clauses: NUCLEAR,
      maker: "cable" as const,
      quote: { supplier: "cable" as const, price: "1480.00", lead: 70 },
    },
    {
      part: "DEMO-R5002",
      description: "Hermetic connector, 6-pin",
      code: "CONN",
      qty: "12",
      clauses: ["QC-DEMO-NQA1", "QC-DEMO-COC"],
      quote: {
        supplier: "connectors" as const,
        price: "212.00",
        lead: 56,
        charges: { tariffEach: "4.10" },
      },
    },
    {
      part: "DEMO-R5003",
      description: "Cable clamp, stainless",
      code: "FAST",
      qty: "24",
      clauses: ["QC-DEMO-COC"],
      quote: { supplier: "fasteners" as const, pack: [25, "46.00"] as [number, string], lead: 7 },
    },
  ];
  for (const { quote: priced, ...item } of nuclearLines) {
    const itemId = await line(a2, b11, { ...item, parentId: assembly });
    const recorded = await quote({ ...priced, part: item.part, clauses: item.clauses, by: a2 });
    await select(a2, b11, itemId, recorded.quoteId, competitive);
  }
  const r11 = await idOf(
    a2,
    "requestReview",
    { bomId: b11, expectedVersion: await version(b11) },
    "reviewId",
  );
  await act(manager, "reviewBom", {
    bomId: b11,
    reviewId: r11,
    expectedVersion: await version(b11),
    decision: "RETURN",
    notes:
      "Demo review: the connector quote leaves out the 10 CFR 21 clause. Ask the supplier to confirm, or record why it doesn't apply.",
  });

  /* An RFQ that was exported for the suppliers, and a packaging follow-up. */
  const sentRfq = await idOf(
    a1,
    "prepareRfq",
    {
      bomItemIds: [wetMate],
      supplierIdsByItem: { [wetMate]: [supplierIds.connectors, supplierIds.electronics] },
      quantitiesByItem: { [wetMate]: ["16", "32"] },
      responseDueDate: day(9),
      requestedValidThrough: day(150),
    },
    "rfqId",
  );
  await act(a1, "exportRfq", { rfqId: sentRfq });
  if (kitRequest)
    for (const [method, note] of [
      [
        "SUPPLIER_PUSHBACK",
        "Demo: the packaging company needs the kit dimensions and weight before it can quote.",
      ],
      ["CONTACTED_ENGINEERING", "Demo: asked engineering for the kit envelope from the drawing."],
    ])
      await act(a1, "logPackagingFollowUp", {
        requestId: kitRequest,
        expectedVersion: (
          await db.packagingRequest.findUniqueOrThrow({ where: { id: kitRequest } })
        ).version,
        method,
        note,
      });

  /* Commodity groups for the plan, only for codes no other group holds. */
  const grouped = new Set(
    (await db.commodityGroup.findMany({ select: { codes: true } })).flatMap((group) =>
      strings(group.codes),
    ),
  );
  for (const [name, codes] of [
    ["Demo Cable and harness", ["CABLE"]],
    ["Demo Enclosures, seals and plastics", ["ENCL", "SEAL", "PLAS"]],
  ] as const) {
    const free = codes.filter((code) => !grouped.has(code));
    if (free.length) await act(manager, "saveCommodityGroup", { name, codes: free });
  }

  /* ───────── Tracker: finished work, refreshes, deadlines ───────── */

  const stamp = (date: string, time = "15:00") => `${date}T${time}:00.000Z`;
  const shift = (date: string, days: number) =>
    new Date(Date.parse(`${date}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10);
  const today = day(0);
  const offset = (date: string) =>
    Math.round(
      (Date.parse(`${date}T00:00:00.000Z`) - Date.parse(`${today}T00:00:00.000Z`)) / 86_400_000,
    );
  const monthStart = `${today.slice(0, 8)}01`;
  // Days ago, but never before the first of this month.
  const thisMonth = (ago: number) => (day(-ago) < monthStart ? monthStart : day(-ago));
  // A date in an earlier month (this year, unless it's early in January).
  const monthsAgo = (months: number, date: number) => {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, date))
      .toISOString()
      .slice(0, 10);
  };
  let serial = 0;
  // The server signs notes and activity with the person saving them.
  const note = (date: string, text: string, pinned = false) => ({
    id: `n-demo-${++serial}`,
    at: stamp(date, "14:10"),
    author: "",
    text,
    pinned,
  });
  const event = (date: string, type: ActivityType, summary: string) => ({
    id: `a-demo-${++serial}`,
    at: stamp(date, "16:20"),
    actor: "",
    type,
    summary,
  });
  const checklist = (items: [string, boolean][]) =>
    items.map(([text, done]) => ({ id: `c-demo-${++serial}`, text, done }));
  const { tags } = await serializable((tx) => loadCatalog(tx, ["tags"]));
  const tagged = (...ids: string[]) =>
    ids.filter((id) => tags.some((tag) => tag.id === id && !tag.archived));

  /** Edits a card through the tracker, as `user`. */
  const track = async (
    user: User,
    proposalId: string,
    change: (card: Card, loaded: LoadedCard) => Partial<Card>,
  ) => {
    const loaded = await serializable((tx) => loadCard(tx, proposalId));
    if (!loaded) throw new Error("A demo proposal went missing.");
    const was = loaded.card as unknown as Record<string, unknown>;
    const fields = Object.fromEntries(
      Object.entries(change(loaded.card, loaded)).map(([key, n]) => [key, { o: was[key], n }]),
    );
    const [result] = await saveTracker(user, [{ c: "proposals", id: proposalId, fields }]);
    if (result?.refused)
      throw new Error(`The tracker refused a change to ${loaded.card.bpNumber}: ${result.refused}`);
  };
  /** Scores, and the frozen result a completed round keeps. */
  const scored = (loaded: LoadedCard, values: number[], completed?: string) => {
    const current = loaded.card.complexity;
    const complexity = {
      ...current,
      scores: Object.fromEntries(
        Object.keys(current.scores).map((key, index) => [key, values[index % values.length]]),
      ),
    } as Card["complexity"];
    if (!completed) return { complexity };
    const result = computeComplexity(
      complexity,
      activeScoring(loaded.catalog),
      loaded.catalog.categories.find((value) => value.id === loaded.card.category),
    );
    return { complexity, complexitySnapshot: snapshotFrom(result, stamp(completed, "21:00")) };
  };
  const planning = (loaded: LoadedCard, kickoff: string) =>
    loaded.catalog.categories.find((value) => value.id === loaded.card.category)?.usesPlanningStart
      ? { planningStartDate: shift(kickoff, 2) }
      : {};
  /** A proposal owned by `who`. A manager creates it unassigned, then claims it. */
  const owned = async (
    who: User,
    number: string,
    details: { name: string; customer: string; contract: string; type: string },
    kickoff: string,
    due: string,
  ) => {
    const id = await proposal(who, number, {
      ...details,
      kickoff: offset(kickoff),
      due: offset(due),
    });
    if (who.role !== "ANALYST")
      await act(who, "claimWork", {
        proposalId: id,
        expectedVersion: (await db.proposal.findUniqueOrThrow({ where: { id } })).version,
      });
    return id;
  };
  const accurate = { status: "accurate" as const };
  const corrections = (reason: string) => ({ status: "corrections" as const, reason });
  /** An earlier round of a proposal, archived when it was refreshed. */
  const round = (
    loaded: LoadedCard,
    spec: { kickoff: string; due: string; completed: string; by: User; scores: number[] },
  ) => {
    const result = scored(loaded, spec.scores, spec.completed);
    return {
      isRefresh: false,
      kickoffDate: spec.kickoff,
      planningStartDate: null,
      dueDate: spec.due,
      completedDate: spec.completed,
      completedBy: spec.by.id,
      collaboratorIds: [],
      partNumber: "",
      complexity: result.complexity,
      complexitySnapshot: result.complexitySnapshot ?? null,
      firstPass: accurate,
      deliveryException: null,
      untracked: [],
      archivedAt: stamp(shift(spec.completed, 30), "09:00"),
    };
  };
  type Finished = {
    owner: User;
    number: string;
    details: { name: string; customer: string; contract: string; type: string };
    kickoff: string;
    due: string;
    completed: string;
    scores: number[];
    firstPass: Card["firstPass"];
    exception?: string;
    collaborators?: User[];
    text: string;
    extra?: (loaded: LoadedCard) => Partial<Card>;
  };
  /** A proposal without BOMs, completed on the tracker on a given day. */
  const finished = async (spec: Finished) => {
    const id = await owned(spec.owner, spec.number, spec.details, spec.kickoff, spec.due);
    await track(spec.owner, id, (card, loaded) => ({
      ...scored(loaded, spec.scores, spec.completed),
      ...planning(loaded, spec.kickoff),
      status: "completed",
      completedDate: spec.completed,
      completedBy: spec.owner.id,
      firstPass: spec.firstPass,
      deliveryException: spec.exception
        ? {
            reason: spec.exception,
            recordedAt: stamp(spec.completed, "17:00"),
            recordedBy: spec.owner.name,
          }
        : null,
      collaboratorIds: (spec.collaborators ?? [])
        .map((who) => who.id)
        .filter((who) => who !== spec.owner.id),
      notes: [...card.notes, note(spec.completed, spec.text)],
      activity: [
        ...card.activity,
        event(spec.completed, "completed", `Marked complete (${spec.completed})`),
        ...(spec.firstPass.status === "corrections"
          ? [
              event(
                spec.completed,
                "firstPass",
                `First pass needed corrections: ${spec.firstPass.reason}`,
              ),
            ]
          : []),
        ...(spec.exception
          ? [event(spec.completed, "exception", `Delivery exception recorded: ${spec.exception}`)]
          : []),
      ],
      ...spec.extra?.(loaded),
    }));
    return id;
  };

  // The finished BOM was late; the reason is on record.
  await track(manager, p1, (card) => ({
    firstPass: accurate,
    deliveryException: {
      reason: "Demo: the customer moved the harness to revision C a week before the due date.",
      recordedAt: stamp(today, "10:00"),
      recordedBy: manager.name,
    },
    notes: [
      ...card.notes,
      note(today, "Demo: submitted after the revision change; customer agreed."),
    ],
    activity: [...card.activity, event(today, "exception", "Delivery exception recorded")],
  }));

  // Completed this month: on time, late, and on time with corrections.
  const done1 = thisMonth(2);
  await finished({
    owner: a0,
    number: "DEMO-1012",
    details: {
      name: "Rotor blade tip cap spares",
      customer: "Gullhaven Rotorcraft",
      contract: "Gullhaven blade spares",
      type: "spares",
    },
    kickoff: shift(done1, -24),
    due: shift(done1, 3),
    completed: done1,
    scores: [2, 2, 1, 2, 2],
    firstPass: accurate,
    text: "Demo: priced from last year's order history; no surprises.",
  });
  const done2 = thisMonth(5);
  await finished({
    owner: a1,
    number: "DEMO-1013",
    details: {
      name: "Console power supply harness",
      customer: "Brackwater Naval Systems",
      contract: "Brackwater console power",
      type: "production",
    },
    kickoff: shift(done2, -35),
    due: shift(done2, 1),
    completed: done2,
    scores: [3, 3, 4, 3, 3],
    firstPass: corrections("Demo: a supplier revised one price after submission."),
    collaborators: [a2],
    text: "Demo: resubmitted one line with the corrected price.",
  });
  const done3 = thisMonth(1);
  await finished({
    owner: a2,
    number: "DEMO-1014",
    details: {
      name: "Air data probe heater repair",
      customer: "Quillfeather Aerospace",
      contract: "Quillfeather probe repairs",
      type: "repairs",
    },
    kickoff: shift(done3, -28),
    due: shift(done3, -6),
    completed: done3,
    scores: [2, 3, 2, 3, 2],
    firstPass: accurate,
    text: "Demo: late while waiting on the heater element quote.",
  });
  // Completed earlier this year.
  const done4 = monthsAgo(2, 14);
  await finished({
    owner: manager,
    number: "DEMO-1016",
    details: {
      name: "Flight recorder mounting tray",
      customer: "Cindergate Space Works",
      contract: "Cindergate avionics trays",
      type: "production",
    },
    kickoff: shift(done4, -40),
    due: shift(done4, 2),
    completed: done4,
    scores: [5, 5, 4, 5, 4],
    firstPass: accurate,
    collaborators: [a0],
    text: "Demo: large machined tray with a new supplier; first article planned.",
  });
  const done5 = monthsAgo(1, 9);
  await finished({
    owner: a0,
    number: "DEMO-1018",
    details: {
      name: "Hull valve actuator overhaul kit",
      customer: "Lanternfish Undersea Systems",
      contract: "Lanternfish valve overhauls",
      type: "repairs",
    },
    kickoff: shift(done5, -30),
    due: shift(done5, -3),
    completed: done5,
    scores: [3, 4, 3, 3, 4],
    firstPass: corrections("Demo: two lines were missing a quality clause."),
    text: "Demo: quality clauses added after the customer's question.",
  });
  const done6 = monthsAgo(4, 20);
  await finished({
    owner: a1,
    number: "DEMO-1021",
    details: {
      name: "Shelter door seal spares",
      customer: "Brackwater Naval Systems",
      contract: "Brackwater shelter spares",
      type: "spares",
    },
    kickoff: shift(done6, -20),
    due: shift(done6, 4),
    completed: done6,
    scores: [1, 2, 2, 1, 1],
    firstPass: accurate,
    text: "Demo: simple spares bid from one agreement price.",
  });
  const done7 = monthsAgo(3, 6);
  await finished({
    owner: a2,
    number: "DEMO-1022",
    details: {
      name: "Containment penetration connector set",
      customer: "Ironbridge Nuclear Services",
      contract: "Ironbridge penetration upgrades",
      type: "nuclear",
    },
    kickoff: shift(done7, -45),
    due: shift(done7, 5),
    completed: done7,
    scores: [4, 4, 5, 3, 4],
    firstPass: accurate,
    text: "Demo: dedication plan priced with each connector.",
  });
  // A refresh finished this month; its first round was earlier in the year.
  const done8 = thisMonth(4);
  await finished({
    owner: a0,
    number: "DEMO-1017",
    details: {
      name: "Tracked vehicle filter element spares",
      customer: "Tallowmere Ground Vehicles",
      contract: "Tallowmere filter spares",
      type: "spares",
    },
    kickoff: shift(done8, -14),
    due: shift(done8, 2),
    completed: done8,
    scores: [2, 1, 2, 2, 1],
    firstPass: accurate,
    text: "Demo: refresh at the customer's new quantities.",
    extra: (loaded) => ({
      isRefresh: true,
      tagIds: tagged("tag-refresh"),
      rounds: [
        round(loaded, {
          kickoff: monthsAgo(6, 1),
          due: monthsAgo(6, 25),
          completed: monthsAgo(6, 22),
          by: a0,
          scores: [2, 1, 2, 2, 1],
        }),
      ],
    }),
  });

  // A refresh in progress, due in the next two weeks.
  const p15 = await owned(
    a2,
    "DEMO-1015",
    {
      name: "Pump seal monitoring cable",
      customer: "Ironbridge Nuclear Services",
      contract: "Ironbridge seal monitoring",
      type: "nuclear",
    },
    day(-6),
    day(8),
  );
  await track(a2, p15, (card, loaded) => ({
    ...scored(loaded, [3, 3, 3, 4, 3]),
    isRefresh: true,
    tagIds: tagged("tag-refresh"),
    rounds: [
      round(loaded, {
        kickoff: monthsAgo(5, 1),
        due: monthsAgo(5, 28),
        completed: monthsAgo(5, 26),
        by: a2,
        scores: [3, 3, 3, 4, 3],
      }),
    ],
    notes: [...card.notes, note(day(-6), "Demo: customer asked for updated pricing at 40 units.")],
    activity: [...card.activity, event(day(-6), "refresh", `Refresh added: due ${day(8)}`)],
  }));

  // Overdue, with a checklist, a collaborator and notes.
  const p19 = await owned(
    a1,
    "DEMO-1019",
    {
      name: "Mast-mounted sensor junction cable",
      customer: "Brackwater Naval Systems",
      contract: "Brackwater mast sensors",
      type: "production",
    },
    day(-25),
    day(-3),
  );
  await track(a1, p19, (card, loaded) => ({
    ...scored(loaded, [4, 4, 4, 5, 4]),
    collaboratorIds: [a2.id].filter((who) => who !== a1.id),
    tagIds: tagged("tag-review-needed"),
    checklist: checklist([
      ["Demo: confirm cable length with engineering", true],
      ["Demo: get a second quote for the junction shell", true],
      ["Demo: answer the customer's question on shielding", false],
      ["Demo: send for review", false],
    ]),
    notes: [
      ...card.notes,
      note(day(-10), "Demo: shield termination is the long pole; supplier is checking.", true),
      note(day(-2), "Demo: customer agreed to take this two days late. Waiting on one quote."),
    ],
    activity: [
      ...card.activity,
      event(day(-12), "collaborators", "Collaborator added"),
      event(day(-4), "dueDate", "Due date confirmed with the customer"),
    ],
  }));

  // Due today, owned by the manager.
  const p20 = await owned(
    manager,
    "DEMO-1020",
    {
      name: "Range beacon battery pack spares",
      customer: "Marrowfield Test Ranges",
      contract: "Marrowfield beacon spares",
      type: "spares",
    },
    day(-12),
    day(0),
  );
  await track(manager, p20, (card, loaded) => ({
    ...scored(loaded, [1, 2, 1, 1, 2]),
    notes: [...card.notes, note(day(-1), "Demo: last price is in; submitting today.")],
  }));

  /* ───────── Action items ───────── */

  const now = new Date().toISOString();
  const tasks: {
    by: User;
    to: User;
    title: string;
    details: string;
    start?: number;
    due: number | null;
    with?: User[];
    tags?: string[];
    checklist?: [string, boolean][];
    note?: string;
    done?: number;
  }[] = [
    {
      by: manager,
      to: a0,
      title: "Chase the revised wet-mate connector quote",
      details:
        "The supplier promised a revised quote last week. DEMO-1006 can't go to review without it.",
      start: -9,
      due: -2,
      tags: ["tag-review-needed"],
    },
    {
      by: manager,
      to: manager,
      title: "Refresh supplier size and status checks before the next plans",
      details: "Checks older than a year make the small business plan ask again.",
      start: -3,
      due: 1,
      tags: ["tag-sbp"],
      checklist: [
        ["Brightline Cable & Harness", true],
        ["Ridgeway Precision Machining", true],
        ["Coppervale Circuits", false],
        ["Tidewater Molded Plastics: size not on record", false],
      ],
    },
    {
      by: manager,
      to: a1,
      title: "Pair on the Ironbridge BOM review",
      details:
        "Go through the returned review on DEMO-1011 together and agree on the 10 CFR 21 answer.",
      due: 3,
      with: [a2],
    },
    {
      by: a0,
      to: a0,
      title: "Confirm the packaging standard with the customer",
      details: "Antenna spares: carton per unit or four per outer box?",
      start: -1,
      due: 2,
    },
    {
      by: manager,
      to: manager,
      title: "Line up renewals for agreements expiring next quarter",
      details: "Start with the machining agreement; the seal agreement already lapsed.",
      due: 20,
      with: [a1, a2],
      note: "Ask each owner whether the supplier still wants a long-term price.",
    },
    {
      by: a2,
      to: a2,
      title: "Clean up commodity codes on spares BOMs",
      details: "A few lines have no commodity code, so the plan lists them on their own.",
      due: 35,
    },
    {
      by: manager,
      to: a1,
      title: "Share lessons learned from the console bid",
      details: "Short write-up for the team meeting.",
      start: -14,
      due: -4,
      done: -5,
    },
    {
      by: manager,
      to: a2,
      title: "Draft a sole-source justification template",
      details: "One page the team can reuse; base it on the junction box memo.",
      start: -1,
      due: 9,
      note: "Keep it short; the reviewer checks the memo reference, not the wording.",
    },
  ];
  for (const [index, task] of tasks.entries()) {
    const id = `${TASK_PREFIX}${index + 1}`;
    const [result] = await saveTracker(task.by, [
      {
        c: "tasks",
        id,
        create: {
          id,
          title: `${TASK_TITLE}${task.title}`,
          details: `Demo action item. ${task.details}`,
          assigneeId: task.to.id,
          collaboratorIds: (task.with ?? [])
            .map((who) => who.id)
            .filter((who) => who !== task.to.id),
          order: 1000 + index,
          status: task.done === undefined ? "active" : "completed",
          startDate: task.start === undefined ? null : day(task.start),
          dueDate: task.due === null ? null : day(task.due),
          completedDate: task.done === undefined ? null : day(task.done),
          completedBy: task.done === undefined ? null : task.to.id,
          tagIds: tagged(...(task.tags ?? [])),
          checklist: checklist(task.checklist ?? []),
          notes: task.note ? [note(day(task.start ?? 0), `Demo: ${task.note}`)] : [],
          activity: [event(day(task.start ?? 0), "created", "Action item created")],
          createdAt: now,
          updatedAt: now,
        },
      },
    ]);
    if (result?.refused)
      throw new Error(`The tracker refused a demo action item: ${result.refused}`);
  }

  /* ───────── Price agreements ───────── */

  const teammate = (who: User) => ({ employeeId: who.id, name: who.name });
  const outsider = (name: string, role: "scpm" | "buyer") => ({ employeeId: null, name, role });
  const buyer = outsider("Jordan Example", "buyer");
  const scpm = outsider("Riley Example", "scpm");
  /** Edits one of the agreements recorded with a price, as someone on it. */
  const editAgreement = async (
    user: User,
    id: string | undefined,
    patch: Record<string, unknown>,
  ) => {
    if (!id) return;
    const record = await db.trackerRecord.findUniqueOrThrow({
      where: { collection_id: { collection: "agreements", id } },
    });
    const was = record.value as Record<string, unknown>;
    const fields = Object.fromEntries(
      Object.entries(patch).map(([key, n]) => [key, { o: was[key], n }]),
    );
    const [result] = await saveTracker(user, [{ c: "agreements", id, fields }]);
    if (result?.refused) throw new Error(`The tracker refused a demo agreement: ${result.refused}`);
  };
  await editAgreement(a0, harnessLta.agreementId, {
    program: "Demo Gullhaven rotor sustainment",
    collaborators: [teammate(manager)],
  });
  await editAgreement(a2, microDAgreement.agreementId, {
    program: "Demo Cindergate small satellite",
    collaborators: [buyer],
  });
  await editAgreement(a1, boltAgreement.agreementId, {
    program: "Demo Brackwater shore radar",
    collaborators: [scpm, teammate(a0)].filter((who) => who.employeeId !== a1.id),
  });
  const agreements: {
    by: User;
    supplier: SupplierKey;
    parts: string[];
    owner: { employeeId: string | null; name: string; role?: "scpm" | "buyer" };
    with?: { employeeId: string | null; name: string; role?: "scpm" | "buyer" }[];
    signed: number;
    expires: number | null;
    lta?: boolean;
    program?: string;
    counts?: boolean;
    notes: string;
  }[] = [
    {
      by: a1,
      supplier: "seals",
      parts: ["DEMO-S1120"],
      owner: teammate(a1),
      signed: -560,
      expires: -30,
      program: "Demo Quillfeather air data",
      notes: "Expired. Not renewed while the supplier is on hold.",
    },
    {
      by: a2,
      supplier: "machining",
      parts: ["DEMO-E5520-01", "DEMO-B0417-A"],
      owner: teammate(a2),
      with: [scpm, teammate(a0)],
      signed: -330,
      expires: 60,
      program: "Demo Falcon sustainment",
      notes: "Expiring soon. Renewal quote requested.",
    },
    {
      by: a0,
      supplier: "boards",
      parts: ["DEMO-P7310-C"],
      owner: teammate(a0),
      with: [buyer],
      signed: -40,
      expires: 200,
      lta: true,
      program: "Demo Osprey avionics",
      notes: "Eight months, marked as an LTA by hand: the customer treats it as one.",
    },
    {
      by: manager,
      supplier: "enclosures",
      parts: ["DEMO-J8810-A"],
      owner: teammate(a1),
      with: [teammate(manager)],
      signed: -20,
      expires: 190,
      program: "Demo Lanternfish repairs",
      notes: "Short price agreement, not an LTA.",
    },
    {
      by: manager,
      supplier: "electronics",
      parts: ["DEMO-T9070", "DEMO-N6620"],
      owner: teammate(manager),
      with: [scpm],
      signed: -100,
      expires: null,
      program: "Demo Falcon sustainment",
      notes: "Distributor price list with no end date.",
    },
    {
      by: a1,
      supplier: "cable",
      parts: ["DEMO-H1010-30"],
      owner: buyer,
      with: [teammate(a1)],
      signed: -75,
      expires: 650,
      counts: false,
      program: "Demo Marrowfield range",
      notes: "The buyer's LTA, tracked here for visibility. It doesn't count toward our goal.",
    },
    {
      by: a2,
      supplier: "connectors",
      parts: ["DEMO-C2208-19S"],
      owner: teammate(a2),
      signed: -400,
      expires: 330,
      program: "Demo Brackwater consoles",
      notes: "Received last year.",
    },
  ];
  for (const [index, agreement] of agreements.entries()) {
    const id = `demo-lta-${index + 1}`;
    const [result] = await saveTracker(agreement.by, [
      {
        c: "agreements",
        id,
        create: {
          id,
          supplier: SUPPLIERS[agreement.supplier].name,
          partNumbers: agreement.parts,
          owner: agreement.owner,
          collaborators: (agreement.with ?? []).filter(
            (who) => !who.employeeId || who.employeeId !== agreement.owner.employeeId,
          ),
          signedDate: day(agreement.signed),
          expiresDate: agreement.expires === null ? null : day(agreement.expires),
          ...(agreement.lta ? { lta: true } : {}),
          ...(agreement.program ? { program: agreement.program } : {}),
          ...(agreement.counts === false ? { countsTowardGoal: false } : {}),
          fileRef: "Demo: no file.",
          notes: `Demo agreement. ${agreement.notes}`,
          createdAt: now,
          updatedAt: now,
          createdBy: "",
          source: "user",
        },
      },
    ]);
    if (result?.refused) throw new Error(`The tracker refused a demo agreement: ${result.refused}`);
  }
  // Prices for most agreement parts. A few are left without one, so Quotes › Agreement Prices
  // shows how a missing price looks.
  const agreementPrices: [number, string, string, number][] = [
    [3, "DEMO-P7310-C", "212.00", 40],
    [4, "DEMO-J8810-A", "61.75", 28],
    [5, "DEMO-T9070", "3.42", 14],
    [7, "DEMO-C2208-19S", "18.60", 30],
    [2, "DEMO-E5520-01", "142.00", 45],
  ];
  for (const [number, part, price, lead] of agreementPrices) {
    const agreement = agreements[number - 1]!;
    await quote({
      supplier: agreement.supplier,
      part,
      clauses: [],
      by: agreement.by,
      kind: "LTA",
      price,
      lead,
      agreementId: `demo-lta-${number}`,
      validDays: agreement.expires ?? 365,
    });
  }

  /* ───────── Alternate sources ───────── */

  const sources: [string, SupplierKey, User, number, string][] = [
    ["DEMO-H2210-04", "cable", a0, -150, "Current source; agreement price on file."],
    ["DEMO-H2210-04", "electronics", a1, -40, "Can build to print; six-week lead time."],
    ["DEMO-C3150-12P", "connectors", a0, -30, ""],
    ["DEMO-C3150-12P", "electronics", a2, -28, "Stocks the bayonet version only."],
    ["DEMO-C3150-12P", "cable", manager, -7, "Offered as part of a harness kit."],
    ["DEMO-E5520-01", "machining", a2, -90, ""],
    ["DEMO-E5520-01", "enclosures", a2, -60, "Quoted Type II anodize only."],
    ["DEMO-F2501-16", "fasteners", a1, -200, "Under the long fastener agreement."],
    ["DEMO-F2501-16", "electronics", manager, -12, ""],
    ["DEMO-P7310-C", "boards", a0, -45, ""],
    ["DEMO-P7310-C", "electronics", a1, -18, "Brokered; needs supplier approval first."],
  ];
  for (const [index, [partNumber, supplier, by, added, text]] of sources.entries()) {
    const id = `demo-src-${index + 1}`;
    const [result] = await saveTracker(by, [
      {
        c: "sources",
        id,
        create: {
          id,
          partNumber,
          supplier: SUPPLIERS[supplier].name,
          addedDate: day(added),
          addedBy: "",
          notes: text ? `Demo: ${text}` : "",
          createdAt: now,
          updatedAt: now,
          source: "user",
        },
      },
    ]);
    if (result?.refused) throw new Error(`The tracker refused a demo source: ${result.refused}`);
  }

  console.log(
    `Added demo data: 22 proposals (9 completed), 12 BOMs, 10 suppliers, quotes, agreement and historical prices, 2 RFQs (1 exported), packaging requests, reviews waiting, returned and passed, ${tasks.length} action items, ${agreements.length + 3} price agreements and ${sources.length} alternate sources.`,
  );
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
