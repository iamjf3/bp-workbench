import { createHash, randomBytes } from "node:crypto";
import { Prisma, type Bom, type User } from "@prisma/client";
import { z } from "zod";
import {
  ANALYSIS_METHODS,
  EXCLUSION_RESULTS,
  DIMENSION_UNITS,
  FOLLOW_UP_METHODS,
  PACKAGING_BASES,
  SOCIOECONOMIC,
  WEIGHT_UNITS,
  SOURCING_BASES,
  type ActionResult,
  type AnalysisMethod,
  type SourcingBasis,
} from "@/shared/contracts";
import {
  compatibleQuote,
  deriveBomMetrics,
  quoteCost,
  requirementKey,
  undatedPrice,
  validQuantity,
  validateQuoteCommercial,
} from "@/domain/commercial";
import { groupRfqDemand, validateHierarchy } from "@/domain/sourcing";
import { lineRoles } from "@/domain/procurement";
import { oldQuotes, sourcingRules, type SourcingRules } from "@/shared/sourcingRules";
import type { RfqEmail } from "@/domain/rfqEmail";
import { DEFAULT_PACKAGING_COMPANY } from "@/domain/packaging";
import type { ActivityType } from "@/tracker/app/domain/types";
import { AppError, conflict } from "./errors";
import { dateOnly, itemDto, quoteDto, strings, supplierDto } from "./dto";
import { audit, currentAccount, manager, notify, serializable, team, type Tx } from "./records";
import {
  assertNumberFree,
  renumberBoms,
  claimOpenBoms,
  linkAgreement,
  loadCatalog,
  logCard,
  refreshProposal,
} from "./tracker/cards";
import { removeCard } from "./tracker/ops";
import { peopleAction } from "./people";
import { dataSources, erpSuppliers, poHistory } from "./dataSources";
import { RULES } from "./workspace";
import { isPlaceholder } from "@/domain/auditChecks";

const text = (max = 200) => z.string().trim().max(max);
const required = (max = 200) => text(max).min(1, "Complete all required fields.");
const id = required(100);
const version = z.number().int().positive();
const units = z
  .union([z.string(), z.number()])
  .transform(String)
  .refine(validQuantity, "Quantity must be a positive whole number up to one billion.")
  .transform((value) => BigInt(value).toString());
const decimal = z.union([z.string(), z.number()]).transform(String);
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid YYYY-MM-DD date.")
  .refine(
    (value) =>
      !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`)) &&
      new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value,
    "Use a valid calendar date.",
  );
const asDate = (value: string) => new Date(`${value}T00:00:00.000Z`);
const codes = z
  .array(required(100))
  .max(100)
  .transform((value) => [...new Set(value)].sort());
const commodityCodes = codes.transform((value) =>
  [...new Set(value.map((code) => code.toUpperCase()))].sort(),
);
const identity = {
  partNumber: required(120).transform((value) => value.toUpperCase()),
  revision: required(10).transform((value) => value.toUpperCase()),
  qualityClauses: codes,
};
const itemFields = {
  ...identity,
  description: required(1000),
  manufacturer: text(200).default(""),
  manufacturerPartNumber: text(200).default(""),
  commodityCode: text(100)
    .default("")
    .transform((value) => value.toUpperCase()),
  sourceType: z.enum(["MAKE", "BUY"]),
  buyComponents: z.boolean().default(false),
  parentId: id.nullable().optional().default(null),
  quantity: units,
};
const itemSchema = z.object({ bomId: id, expectedVersion: version, ...itemFields }).strict();
const quoteSchema = z
  .object({
    supplierId: id,
    ...identity,
    quoteNumber: required(120),
    validThrough: date,
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/),
    leadTimeDays: z.number().int().min(0).max(3650),
    kind: z.enum(["QUOTE", "LTA", "HISTORICAL", "ESTIMATE"]),
    moq: units,
    tiers: z
      .array(z.object({ min: units, max: units.nullable(), unitPrice: decimal }).strict())
      .max(50),
    nre: decimal,
    tooling: decimal,
    packaging: decimal,
    freight: decimal,
    otherCharges: decimal,
    packQuantity: z.number().int().min(1).max(1_000_000_000).nullable().optional(),
    packCost: decimal.nullable().optional(),
    tariffEach: decimal.optional(),
    base: decimal.optional(),
    pcb: decimal.optional(),
    solder: decimal.optional(),
    stencils: decimal.optional(),
    waveRouter: decimal.optional(),
    pallet: decimal.optional(),
    evidenceReference: required(2000),
    issuedDate: date.nullable().optional(),
    supplierReceivedOn: date.nullable().optional(),
    priorReasonablenessReference: text(1000).optional(),
    // Agreement prices only: the LTA they belong to, or details for a new one.
    agreementId: id.optional(),
    agreementSignedDate: date.optional(),
    agreementCountsTowardGoal: z.boolean().optional(),
  })
  .strict();
const ownershipSchema = z
  .object({ proposalId: id.optional(), bomId: id.optional(), expectedVersion: version })
  .strict()
  .refine(
    (value) => Boolean(value.proposalId) !== Boolean(value.bomId),
    "Choose either a proposal or a BOM.",
  );

/** Size and status for the small business plan, with where they come from (FAR 19.703(b)). */
const pastDate = date.refine(
  (value) => value <= dateOnly(new Date()),
  "The check date can't be in the future.",
);
/** Supplier size, status and exclusion fields, without defaults so an update can leave them alone. */
const statusFields = {
  businessSize: z.enum(["SMALL", "OTHER_THAN_SMALL", "UNKNOWN"]),
  socioeconomic: z
    .array(z.enum(SOCIOECONOMIC))
    .max(SOCIOECONOMIC.length)
    .transform((value) => [...new Set(value)].sort()),
  uei: text(12)
    .transform((value) => value.toUpperCase())
    .refine((value) => !value || /^[A-Z0-9]{12}$/.test(value), "A UEI is 12 letters and numbers."),
  naics: text(6).refine((value) => !value || /^\d{6}$/.test(value), "A NAICS code is six digits."),
  statusSource: text(500),
  exclusionResult: z.enum(EXCLUSION_RESULTS),
  exclusionCheckedOn: pastDate.nullable(),
  exclusionReference: text(500),
  statusVerifiedOn: pastDate.nullable(),
};
const supplierStatus = {
  businessSize: statusFields.businessSize.default("UNKNOWN"),
  socioeconomic: statusFields.socioeconomic.default([]),
  uei: statusFields.uei.default(""),
  naics: statusFields.naics.default(""),
  statusSource: statusFields.statusSource.default(""),
  exclusionResult: statusFields.exclusionResult.default("NOT_CHECKED"),
  exclusionCheckedOn: statusFields.exclusionCheckedOn.default(null),
  exclusionReference: statusFields.exclusionReference.default(""),
  statusVerifiedOn: statusFields.statusVerifiedOn.default(null),
};
function statusData(input: { statusVerifiedOn: string | null; exclusionCheckedOn: string | null }) {
  return {
    statusVerifiedOn: input.statusVerifiedOn ? asDate(input.statusVerifiedOn) : null,
    exclusionCheckedOn: input.exclusionCheckedOn ? asDate(input.exclusionCheckedOn) : null,
  };
}
const email = z.string().trim().toLowerCase().email("Enter a valid email address.").max(254);
const emails = z
  .array(email)
  .max(10)
  .transform((value) => [...new Set(value)]);
const contactFields = {
  email: email.or(z.literal("")),
  contactName: text(200),
  extraEmails: emails,
  ccEmails: emails,
};
const rulesSchema = z
  .object({
    company: text(120),
    subject: required(300),
    body: required(5000),
    returnBySentence: required(300),
    askReturnSentence: required(300),
    returnDays: z.number().int().min(1).max(365),
    validDays: z.number().int().min(1).max(730),
    includeLastPo: z.boolean(),
    longLead: z
      .array(
        z
          .object({
            id: required(60),
            name: required(60),
            commodityCodes: z.array(required(100)).max(50),
            clauseWords: z.array(required(60)).max(50),
            returnBy: z.enum(["weeks", "ask"]),
            weeks: z.number().int().min(1).max(52),
            notice: required(500),
          })
          .strict(),
      )
      .max(20),
    recommendBy: z.array(z.enum(["PO_HISTORY", "COMMODITY"])).max(2),
    stockSites: z
      .array(
        z
          .object({
            name: required(60),
            url: z
              .url({ protocol: /^https$/ })
              .max(500)
              .refine((value) => value.includes("{part}"), "A stock site address needs {part}."),
          })
          .strict(),
      )
      .max(10),
    quoteMonths: z.number().int().min(0).max(120),
  })
  .strict();
async function currentRules(tx: Tx): Promise<SourcingRules> {
  const row = await tx.trackerRecord.findUnique({ where: { collection_id: RULES } });
  return sourcingRules(row?.value);
}

/** Removes quotes past the keeping time that no BOM uses. What they said stays in the audit log. */
async function removeOldQuotes(tx: Tx, user: User, months: number) {
  if (!months) return 0;
  const cutoff = new Date();
  cutoff.setUTCMonth(cutoff.getUTCMonth() - months);
  const rows = await tx.quote.findMany({
    where: { receivedAt: { lt: cutoff }, selectedBy: { none: {} } },
    include: { supplier: true },
  });
  const old = oldQuotes(rows.map(quoteDto), new Set(), months);
  if (!old.length) return 0;
  await tx.quote.deleteMany({ where: { id: { in: old.map((quote) => quote.id) } } });
  await audit(tx, user, "OLD_QUOTES_REMOVED", "Quote", old[0]!.id, {
    quotes: old.slice(0, 500).map((quote) => ({
      quoteNumber: quote.quoteNumber,
      partNumber: quote.partNumber,
      supplier: rows.find((row) => row.id === quote.id)?.supplier.name,
      validThrough: quote.validThrough,
      savedAt: quote.evidenceReference,
    })),
  });
  return old.length;
}

/** After a supplier goes on or off hold, BOMs priced with it need another look. */
async function eligibilityChanged(
  tx: Tx,
  user: User,
  supplier: { id: string; name: string },
  eligibility: string,
) {
  const affected = await tx.bom.findMany({
    where: { items: { some: { selectedQuote: { supplierId: supplier.id } } } },
  });
  for (const bom of affected) {
    if (
      (
        await tx.bom.updateMany({
          where: { id: bom.id, version: bom.version },
          data: { version: { increment: 1 }, status: "SOURCING" },
        })
      ).count !== 1
    )
      throw conflict();
    await tx.review.updateMany({
      where: { bomId: bom.id, status: { in: ["PENDING", "PASSED"] } },
      data: { status: "STALE" },
    });
    await refreshProposal(tx, user, bom.proposalId);
    await notify(
      tx,
      [bom.assigneeId],
      "Supplier eligibility changed",
      `${supplier.name} is now ${eligibility}. Recheck selected pricing on ${bom.number} ${bom.name}.`,
      bom.id,
    );
  }
}

/** A quoted line's role within its BOM: parts under a bought part aren't quoted on their own. */
async function quotedLines(tx: Tx, bomIds: string[]) {
  const lines = await tx.bomItem.findMany({
    where: { bomId: { in: bomIds } },
    select: { id: true, parentId: true, sourceType: true, buyComponents: true },
  });
  const roles = lineRoles(lines);
  return new Set(lines.filter((line) => roles.get(line.id)!.role === "QUOTED").map((l) => l.id));
}
const statusOf = (supplier: {
  businessSize: string;
  socioeconomic: unknown;
  uei: string;
  naics: string;
  statusSource: string;
  statusVerifiedOn: Date | null;
  exclusionResult: string;
  exclusionCheckedOn: Date | null;
  exclusionReference: string;
}) => ({
  businessSize: supplier.businessSize,
  socioeconomic: strings(supplier.socioeconomic),
  uei: supplier.uei,
  naics: supplier.naics,
  statusSource: supplier.statusSource,
  statusVerifiedOn: supplier.statusVerifiedOn && dateOnly(supplier.statusVerifiedOn),
  exclusionResult: supplier.exclusionResult,
  exclusionCheckedOn: supplier.exclusionCheckedOn && dateOnly(supplier.exclusionCheckedOn),
  exclusionReference: supplier.exclusionReference,
});

/** Packaging is the proposal's: its owner, a manager or anyone assigned one of its BOMs. */
function canPackage(
  user: User,
  proposal: { ownerId: string | null; boms: { assigneeId: string | null }[] },
) {
  if (
    user.role !== "MANAGER" &&
    proposal.ownerId !== user.id &&
    !proposal.boms.some((bom) => bom.assigneeId === user.id)
  )
    throw new AppError(
      "Only the proposal owner, a manager or a BOM owner on it can change packaging.",
      403,
    );
}
function ownBom(user: User, bom: Pick<Bom, "assigneeId">) {
  if (user.role !== "MANAGER" && bom.assigneeId !== user.id)
    throw new AppError("Claim this BOM before editing it, or ask a manager to reassign it.", 403);
}
async function guardBom(
  tx: Tx,
  user: User,
  bomId: string,
  expectedVersion: number,
  staleReviews = true,
  contentEdit = true,
) {
  const bom = await tx.bom.findUnique({ where: { id: bomId } });
  if (!bom) throw new AppError("BOM not found.", 404);
  ownBom(user, bom);
  if (bom.version !== expectedVersion) throw conflict();
  const updated = await tx.bom.updateMany({
    where: { id: bom.id, version: expectedVersion },
    data: {
      version: { increment: 1 },
      ...(contentEdit ? { lastEditedById: user.id } : {}),
      ...(staleReviews ? { status: "SOURCING" as const } : {}),
    },
  });
  if (updated.count !== 1) throw conflict();
  if (staleReviews)
    await tx.review.updateMany({
      where: { bomId, status: { in: ["PENDING", "PASSED"] } },
      data: { status: "STALE" },
    });
  return { ...bom, version: expectedVersion + 1 };
}
const proposalFields = {
  number: required(120),
  name: required(200),
  customer: required(200),
  contractId: id,
  // Not every request gives a material quote due date.
  materialDueDate: date.nullable(),
  bidType: z.enum(["COMPETITIVE", "SOLE_SOURCE"]).optional(),
  notes: text(10000),
  category: id,
  kickoffDate: date.nullable(),
  partNumber: text(400),
  solicitationReference: text(200).optional(),
  pricingAsOf: date.nullable().optional(),
  submittedOn: date.nullable().optional(),
  submissionReference: text(500).optional(),
  packagingRequired: z.boolean().optional(),
};
/** Optional dates of the audit timeline, as database values. Unset stays as it was. */
function timeline(input: { pricingAsOf?: string | null; submittedOn?: string | null }) {
  const today = dateOnly(new Date());
  if (input.submittedOn && input.submittedOn > today)
    throw new AppError("The submission date can't be in the future.");
  if (input.pricingAsOf && input.submittedOn && input.pricingAsOf > input.submittedOn)
    throw new AppError("Pricing can't be frozen after the proposal was submitted.");
  return {
    ...(input.pricingAsOf === undefined
      ? {}
      : { pricingAsOf: input.pricingAsOf ? asDate(input.pricingAsOf) : null }),
    ...(input.submittedOn === undefined
      ? {}
      : { submittedOn: input.submittedOn ? asDate(input.submittedOn) : null }),
  };
}
// A contract that isn't on record yet can be entered along with its proposal.
const contractFields = {
  contractId: id.optional(),
  contract: z
    .object({ number: required(120), name: required(200) })
    .strict()
    .optional(),
};
async function resolveContract(
  tx: Tx,
  user: User,
  customer: string,
  input: { contractId?: string; contract?: { number: string; name: string } },
) {
  if (!input.contract) {
    const contract = await tx.contract.findUnique({ where: { id: input.contractId } });
    if (!contract || contract.customer !== customer)
      throw new AppError("The contract and proposal customers must match.");
    return contract.id;
  }
  const contract = await tx.contract.create({ data: { ...input.contract, customer } });
  await audit(tx, user, "CONTRACT_CREATED", "Contract", contract.id, undefined, {
    ...input.contract,
    customer,
  });
  return contract.id;
}
/** The one packaging company, created on first use if no supplier is marked yet. */
async function packagingCompany(tx: Tx, user: User) {
  const marked = await tx.supplier.findFirst({ where: { packagingCompany: true } });
  if (marked) return marked;
  const company = await tx.supplier.upsert({
    where: { name: DEFAULT_PACKAGING_COMPANY },
    update: { packagingCompany: true },
    create: {
      name: DEFAULT_PACKAGING_COMPANY,
      email: "",
      commodityCodes: [],
      eligibility: "ELIGIBLE",
      evidenceNote: "Added as the team's packaging company. Rename it on the Suppliers page.",
      packagingCompany: true,
    },
  });
  await audit(tx, user, "PACKAGING_COMPANY_SET", "Supplier", company.id, undefined, {
    name: company.name,
  });
  return company;
}
/** A proposal's BOMs share its number, so their names must differ. */
async function assertBomName(tx: Tx, proposalId: string, name: string) {
  const taken = await tx.bom.findFirst({
    where: { proposalId, name: { equals: name, mode: "insensitive" } },
  });
  if (taken) throw new AppError(`This proposal already has a BOM named ${taken.name}.`);
}
async function assertCategory(tx: Tx, category: string) {
  const { categories } = await loadCatalog(tx, ["categories"]);
  if (!categories.some((value) => value.id === category))
    throw new AppError("Choose a proposal type.");
}
async function bomPricing(tx: Tx, bomId: string) {
  const [items, quotes, suppliers] = await Promise.all([
    tx.bomItem.findMany({ where: { bomId } }),
    tx.quote.findMany(),
    tx.supplier.findMany(),
  ]);
  const quoteRows = quotes.map(quoteDto),
    supplierRows = suppliers.map(supplierDto);
  const roles = lineRoles(items);
  const itemRows = items.map((item) =>
    itemDto(item, items, quoteRows, supplierRows, undefined, undefined, roles),
  );
  return {
    items,
    quoteRows,
    supplierRows,
    metrics: deriveBomMetrics(itemRows, quoteRows, supplierRows),
  };
}
function assertComplete(pricing: Awaited<ReturnType<typeof bomPricing>>) {
  if (!pricing.items.length || pricing.metrics.completion !== 100)
    throw new AppError(
      "Every purchased line needs valid selected pricing before review or completion.",
    );
  if (pricing.metrics.currency === "MIXED")
    throw new AppError("A BOM cannot combine currencies. No exchange rate conversion is implied.");
}

async function execute(
  tx: Tx,
  user: User,
  action: string,
  payload: unknown,
): Promise<ActionResult> {
  const people = await peopleAction(tx, user, action, payload);
  if (people) return people;
  if (action === "createContract") {
    const input = z
      .object({ number: required(120), name: required(200), customer: required(200) })
      .strict()
      .parse(payload);
    const contract = await tx.contract.create({ data: input });
    await audit(tx, user, "CONTRACT_CREATED", "Contract", contract.id, undefined, input);
    return { ok: true, message: "Contract created.", data: { contractId: contract.id } };
  }
  if (action === "createProposal") {
    const input = z
      .object({
        ...proposalFields,
        ...contractFields,
        notes: proposalFields.notes.default(""),
        materialDueDate: proposalFields.materialDueDate.default(null),
        packagingRequired: z.boolean().default(true),
        category: id.default("production"),
        kickoffDate: proposalFields.kickoffDate.default(null),
        partNumber: proposalFields.partNumber.default(""),
      })
      .strict()
      .refine(
        (value) => Boolean(value.contractId) !== Boolean(value.contract),
        "Choose a contract or enter a new one.",
      )
      .parse(payload);
    const {
      contract,
      contractId,
      kickoffDate,
      materialDueDate,
      pricingAsOf,
      submittedOn,
      ...details
    } = input;
    await assertNumberFree(tx, input.number);
    await assertCategory(tx, input.category);
    const proposal = await tx.proposal.create({
      data: {
        ...details,
        contractId: await resolveContract(tx, user, input.customer, { contract, contractId }),
        materialDueDate: materialDueDate ? asDate(materialDueDate) : null,
        kickoffDate: asDate(kickoffDate ?? dateOnly(new Date())),
        ...timeline({ pricingAsOf, submittedOn }),
        ownerId: user.role === "ANALYST" ? user.id : null,
      },
    });
    await logCard(tx, user, proposal.id, [
      "created",
      `Proposal created${user.role === "ANALYST" ? ` and assigned to ${user.name}` : ", not assigned yet"}`,
    ]);
    await audit(tx, user, "PROPOSAL_CREATED", "Proposal", proposal.id, undefined, input);
    await notify(
      tx,
      await team(tx),
      "New proposal",
      `${input.number} · ${input.name} is available in the proposal workspace.`,
      proposal.id,
    );
    return { ok: true, message: "Proposal created.", data: { proposalId: proposal.id } };
  }
  if (action === "updateProposal") {
    const input = z
      .object({
        proposalId: id,
        expectedVersion: version,
        ...z.object(proposalFields).partial().shape,
        ...contractFields,
      })
      .strict()
      .refine((value) => !(value.contractId && value.contract), "Choose one contract.")
      .parse(payload);
    const proposal = await tx.proposal.findUnique({ where: { id: input.proposalId } });
    if (!proposal) throw new AppError("Proposal not found.", 404);
    if (user.role !== "MANAGER" && proposal.ownerId !== user.id)
      throw new AppError("Only the proposal owner or a manager can edit proposal details.", 403);
    const {
      proposalId,
      expectedVersion,
      materialDueDate,
      kickoffDate,
      contract,
      pricingAsOf,
      submittedOn,
      ...details
    } = input;
    // Check the dates as they will be after this edit, including the one that isn't changing.
    timeline({
      pricingAsOf:
        pricingAsOf === undefined
          ? proposal.pricingAsOf && dateOnly(proposal.pricingAsOf)
          : pricingAsOf,
      submittedOn:
        submittedOn === undefined
          ? proposal.submittedOn && dateOnly(proposal.submittedOn)
          : submittedOn,
    });
    const dates = timeline({ pricingAsOf, submittedOn });
    const current = input.contractId ?? proposal.contractId ?? undefined;
    const contractId =
      contract || current
        ? await resolveContract(tx, user, input.customer ?? proposal.customer, {
            contract,
            contractId: current,
          })
        : null;
    if (input.number && input.number !== proposal.number)
      await assertNumberFree(tx, input.number, proposal.id);
    if (input.category && input.category !== proposal.category)
      await assertCategory(tx, input.category);
    if (
      (
        await tx.proposal.updateMany({
          where: { id: proposalId, version: expectedVersion },
          data: {
            ...details,
            contractId,
            ...(materialDueDate === undefined
              ? {}
              : { materialDueDate: materialDueDate ? asDate(materialDueDate) : null }),
            ...(kickoffDate === undefined
              ? {}
              : { kickoffDate: kickoffDate ? asDate(kickoffDate) : null }),
            ...dates,
            version: { increment: 1 },
          },
        })
      ).count !== 1
    )
      throw conflict();
    const lines: [ActivityType, string][] = [];
    const changed = (next: string | null | undefined, was: string | null) =>
      next !== undefined && next !== was;
    if (changed(input.number, proposal.number))
      lines.push(["edited", `B&P number changed from ${proposal.number} to ${input.number}`]);
    if (changed(materialDueDate, proposal.materialDueDate && dateOnly(proposal.materialDueDate)))
      lines.push([
        "dueDate",
        materialDueDate ? `Due date changed to ${materialDueDate}` : "Due date removed",
      ]);
    if (changed(kickoffDate, proposal.kickoffDate && dateOnly(proposal.kickoffDate)))
      lines.push(["dates", kickoffDate ? `Kickoff changed to ${kickoffDate}` : "Kickoff removed"]);
    if (changed(input.partNumber, proposal.partNumber))
      lines.push(["partNumber", `Part number set to ${input.partNumber || "the BOM’s"}`]);
    if (changed(input.category, proposal.category))
      lines.push(["category", "Proposal type changed"]);
    if (
      input.packagingRequired !== undefined &&
      input.packagingRequired !== proposal.packagingRequired
    )
      lines.push([
        "edited",
        input.packagingRequired ? "Packaging marked as needed" : "Packaging marked as not needed",
      ]);
    if (changed(pricingAsOf, proposal.pricingAsOf && dateOnly(proposal.pricingAsOf)))
      lines.push([
        "dates",
        pricingAsOf ? `Pricing frozen as of ${pricingAsOf}` : "Pricing date removed",
      ]);
    if (changed(submittedOn, proposal.submittedOn && dateOnly(proposal.submittedOn)))
      lines.push([
        "dates",
        submittedOn ? `Submitted on ${submittedOn}` : "Submission date removed",
      ]);
    await logCard(tx, user, proposal.id, ...lines);
    await audit(
      tx,
      user,
      "PROPOSAL_UPDATED",
      "Proposal",
      proposal.id,
      {
        version: proposal.version,
        pricingAsOf: proposal.pricingAsOf && dateOnly(proposal.pricingAsOf),
        submittedOn: proposal.submittedOn && dateOnly(proposal.submittedOn),
        submissionReference: proposal.submissionReference,
        solicitationReference: proposal.solicitationReference,
        packagingRequired: proposal.packagingRequired,
      },
      input,
    );
    // The owner hears about someone else's edit, not their own.
    if (input.number && input.number !== proposal.number)
      await renumberBoms(tx, proposal.id, proposal.number, input.number);
    await notify(
      tx,
      [proposal.ownerId === user.id ? null : proposal.ownerId],
      "Proposal details updated",
      `${proposal.number} details or milestones were updated.`,
      proposal.id,
    );
    return { ok: true, message: "Proposal details saved." };
  }
  if (action === "deleteProposal") {
    const input = z.object({ proposalId: id }).strict().parse(payload);
    if (!(await tx.proposal.findUnique({ where: { id: input.proposalId }, select: { id: true } })))
      throw new AppError("Someone else already deleted this proposal.", 404);
    await removeCard(tx, user, input.proposalId);
    return { ok: true, message: "Proposal deleted." };
  }
  if (action === "createBom") {
    const { lines, pulledFrom, ...input } = z
      .object({
        proposalId: id,
        name: required(200),
        quantity: units,
        // A BOM structure pulled from the ERP data mart: lines in order, each after its parent.
        pulledFrom: text(60).optional(),
        lines: z
          .array(
            z
              .object({
                ...itemFields,
                parentIndex: z.number().int().min(0).nullable(),
              })
              .strict(),
          )
          .max(2000)
          .default([]),
      })
      .strict()
      .parse(payload);
    const proposal = await tx.proposal.findUnique({ where: { id: input.proposalId } });
    if (!proposal) throw new AppError("Proposal not found.", 404);
    if (user.role !== "MANAGER" && proposal.ownerId !== user.id)
      throw new AppError("Only the proposal owner or a manager can add a BOM.", 403);
    if (lines.some((line, index) => line.parentIndex !== null && line.parentIndex >= index))
      throw new AppError("Each BOM line must come after the line it belongs to.");
    await assertBomName(tx, proposal.id, input.name);
    const hierarchyError = validateHierarchy(
      lines.map((line, index) => ({
        id: `line-${index}`,
        parentId: line.parentIndex === null ? null : `line-${line.parentIndex}`,
        sourceType: line.sourceType,
        quantity: line.quantity,
      })),
    );
    if (hierarchyError) throw new AppError(hierarchyError);
    const bom = await tx.bom.create({
      data: {
        ...input,
        number: proposal.number,
        assigneeId: proposal.ownerId,
        lastEditedById: user.id,
      },
    });
    const ids: string[] = [];
    for (const [index, { parentIndex, ...line }] of lines.entries()) {
      const item = await tx.bomItem.create({
        data: {
          ...line,
          bomId: bom.id,
          parentId: parentIndex === null ? null : ids[parentIndex]!,
          position: index + 1,
        },
      });
      ids.push(item.id);
    }
    await refreshProposal(tx, user, proposal.id);
    await audit(
      tx,
      user,
      "BOM_CREATED",
      "Bom",
      bom.id,
      undefined,
      { ...input, ...(lines.length ? { lines: lines.length, pulledFrom } : {}) },
      lines.length ? `Structure pulled from ${pulledFrom || "the ERP data mart"}.` : undefined,
    );
    await notify(
      tx,
      [bom.assigneeId],
      "BOM assigned",
      `${bom.name} was added to ${proposal.number} and assigned to you.`,
      bom.id,
    );
    return {
      ok: true,
      message: "BOM created.",
      data: { bomId: bom.id },
    };
  }
  if (action === "copyBom") {
    const input = z
      .object({ bomId: id, name: required(200) })
      .strict()
      .parse(payload);
    const source = await tx.bom.findUnique({
      where: { id: input.bomId },
      include: { items: { orderBy: { position: "asc" } }, proposal: true },
    });
    if (!source) throw new AppError("BOM not found.", 404);
    if (user.role !== "MANAGER" && ![source.assigneeId, source.proposal.ownerId].includes(user.id))
      throw new AppError("Only the BOM owner, the proposal owner or a manager can copy it.", 403);
    await assertBomName(tx, source.proposalId, input.name);
    const bom = await tx.bom.create({
      data: {
        proposalId: source.proposalId,
        number: source.number,
        name: input.name,
        quantity: source.quantity,
        assigneeId: source.assigneeId,
        lastEditedById: user.id,
        status: source.items.length ? "SOURCING" : "DRAFT",
        goalMethod: source.goalMethod,
        sourceMethod: source.sourceMethod,
      },
    });
    // Lines are copied parents first; a line whose parent isn't copied yet waits its turn.
    const ids = new Map<string, string>();
    let waiting = source.items;
    while (waiting.length) {
      const ready = waiting.filter((item) => !item.parentId || ids.has(item.parentId));
      if (!ready.length) throw new AppError("This BOM's structure can't be copied.");
      for (const { id: oldId, bomId: _bomId, parentId, qualityClauses, ...item } of ready) {
        void _bomId;
        const copy = await tx.bomItem.create({
          data: {
            ...item,
            qualityClauses: strings(qualityClauses),
            bomId: bom.id,
            parentId: parentId ? ids.get(parentId)! : null,
          },
        });
        ids.set(oldId, copy.id);
      }
      waiting = waiting.filter((item) => !ids.has(item.id));
    }
    await refreshProposal(tx, user, source.proposalId);
    await audit(tx, user, "BOM_COPIED", "Bom", bom.id, undefined, {
      copiedFrom: source.id,
      copiedFromName: source.name,
      name: input.name,
      lines: source.items.length,
    });
    return {
      ok: true,
      message: `${input.name} copied from ${source.name}, which stays as it was.`,
      data: { bomId: bom.id },
    };
  }
  if (action === "removeBomItem") {
    const input = z
      .object({ bomId: id, itemId: id, expectedVersion: version })
      .strict()
      .parse(payload);
    const bom = await guardBom(tx, user, input.bomId, input.expectedVersion);
    const items = await tx.bomItem.findMany({ where: { bomId: bom.id } });
    const line = items.find((item) => item.id === input.itemId);
    if (!line) throw new AppError("The BOM line is not part of this BOM.", 404);
    const going = new Set([line.id]);
    for (let before = 0; before !== going.size; ) {
      before = going.size;
      for (const item of items) if (item.parentId && going.has(item.parentId)) going.add(item.id);
    }
    const ids = [...going];
    await tx.rfqItemBom.deleteMany({ where: { bomItemId: { in: ids } } });
    await tx.bomItem.updateMany({ where: { id: { in: ids } }, data: { parentId: null } });
    await tx.bomItem.deleteMany({ where: { id: { in: ids } } });
    await refreshProposal(tx, user, bom.proposalId);
    await audit(tx, user, "BOM_LINE_REMOVED", "BomItem", line.id, {
      bomId: bom.id,
      lines: items
        .filter((item) => going.has(item.id))
        .map((item) => ({ partNumber: item.partNumber, quantity: item.quantity.toString() })),
    });
    return {
      ok: true,
      message:
        ids.length > 1
          ? `${line.partNumber} and the ${ids.length - 1} parts under it were removed.`
          : `${line.partNumber} was removed.`,
    };
  }
  if (action === "setMakeBuy") {
    const input = z
      .object({
        bomId: id,
        itemId: id,
        expectedVersion: version,
        sourceType: z.enum(["MAKE", "BUY"]),
        buyComponents: z.boolean(),
      })
      .strict()
      .parse(payload);
    const bom = await guardBom(tx, user, input.bomId, input.expectedVersion);
    const item = await tx.bomItem.findUnique({ where: { id: input.itemId } });
    if (!item || item.bomId !== bom.id)
      throw new AppError("The BOM line is not part of this BOM.", 404);
    const next = { sourceType: input.sourceType, buyComponents: input.buyComponents };
    await tx.bomItem.update({
      where: { id: item.id },
      data: {
        ...next,
        // A line that isn't quoted any more has no price of its own.
        ...(input.sourceType === "MAKE" || input.buyComponents
          ? { selectedQuoteId: null, selectionReason: "", sourcingBasis: "", exceptionsNote: "" }
          : {}),
      },
    });
    await refreshProposal(tx, user, bom.proposalId);
    await audit(
      tx,
      user,
      "BOM_LINE_MAKE_BUY_CHANGED",
      "BomItem",
      item.id,
      { sourceType: item.sourceType, buyComponents: item.buyComponents },
      next,
    );
    return {
      ok: true,
      message:
        input.sourceType === "MAKE"
          ? `${item.partNumber} is now Make.`
          : input.buyComponents
            ? `The parts of ${item.partNumber} will be quoted instead of it.`
            : `${item.partNumber} will be bought whole.`,
    };
  }
  if (action === "saveSourcingRules") {
    if (user.role !== "MANAGER")
      throw new AppError("Only a manager can change the shared RFQ and sourcing settings.", 403);
    const input = rulesSchema.parse(payload);
    const before = await currentRules(tx);
    await tx.trackerRecord.upsert({
      where: { collection_id: RULES },
      create: { ...RULES, value: input },
      update: { value: input },
    });
    await audit(
      tx,
      user,
      "SOURCING_RULES_UPDATED",
      "SourcingRules",
      RULES.id,
      before as unknown as Prisma.InputJsonValue,
      input,
    );
    const removed = await removeOldQuotes(tx, user, input.quoteMonths);
    return {
      ok: true,
      message: removed
        ? `Saved. ${removed} old quote${removed === 1 ? " was" : "s were"} removed.`
        : "Saved for the whole team.",
    };
  }
  if (action === "updateSupplierContact") {
    const input = z
      .object({ supplierId: id, commodityCodes, ...contactFields })
      .strict()
      .parse(payload);
    const { supplierId, ...next } = input;
    const supplier = await tx.supplier.findUnique({ where: { id: supplierId } });
    if (!supplier) throw new AppError("Supplier not found.", 404);
    await tx.supplier.update({ where: { id: supplierId }, data: next });
    await audit(
      tx,
      user,
      "SUPPLIER_CONTACT_UPDATED",
      "Supplier",
      supplierId,
      {
        email: supplier.email,
        contactName: supplier.contactName,
        extraEmails: strings(supplier.extraEmails),
        ccEmails: strings(supplier.ccEmails),
        commodityCodes: strings(supplier.commodityCodes),
      },
      next,
    );
    return { ok: true, message: `${supplier.name} was saved.` };
  }
  if (action === "addBomItem" || action === "updateBomItem") {
    const input = (action === "addBomItem" ? itemSchema : itemSchema.extend({ itemId: id })).parse(
      payload,
    );
    const bom = await guardBom(tx, user, input.bomId, input.expectedVersion);
    const bomId = input.bomId;
    const fields = z.object(itemFields).parse(input);
    const itemId = "itemId" in input ? String(input.itemId) : null;
    const current = await tx.bomItem.findMany({ where: { bomId } });
    const existing = itemId ? current.find((item) => item.id === itemId) : null;
    if (itemId && !existing) throw new AppError("The BOM line is not part of this BOM.", 404);
    const next = { ...fields, id: itemId || "new-item" };
    const hierarchyError = validateHierarchy([
      ...current
        .filter((item) => item.id !== itemId)
        .map((item) => ({
          id: item.id,
          parentId: item.parentId,
          sourceType: item.sourceType,
          quantity: item.quantity.toString(),
        })),
      next,
    ]);
    if (hierarchyError) throw new AppError(hierarchyError);
    const item = existing
      ? await tx.bomItem.update({
          where: { id: existing.id },
          // Everything said about the old source goes with it.
          data: {
            ...fields,
            selectedQuoteId: null,
            selectionReason: "",
            sourcingBasis: "",
            analysisMethod: "",
            analysisNote: "",
            justificationReference: "",
            exceptionsNote: "",
          },
        })
      : await tx.bomItem.create({
          data: {
            ...fields,
            bomId,
            position: current.reduce((max, item) => Math.max(max, item.position), 0) + 1,
          },
        });
    await refreshProposal(tx, user, bom.proposalId);
    await audit(
      tx,
      user,
      existing ? "BOM_LINE_UPDATED" : "BOM_LINE_CREATED",
      "BomItem",
      item.id,
      existing
        ? {
            partNumber: existing.partNumber,
            quantity: existing.quantity.toString(),
            selectedQuoteId: existing.selectedQuoteId,
          }
        : undefined,
      input,
    );
    if (bom.assigneeId !== user.id)
      await notify(
        tx,
        [bom.assigneeId],
        "BOM content updated",
        `${user.name} updated ${item.partNumber} on ${bom.number} ${bom.name}. Previous reviews must be repeated.`,
        bom.id,
      );
    return {
      ok: true,
      message:
        "BOM line saved. Previous reviews and this line’s source selection were invalidated.",
      data: { itemId: item.id, bomVersion: bom.version },
    };
  }
  if (action === "claimWork" || action === "assignWork") {
    if (action === "assignWork") manager(user);
    const base =
      action === "assignWork"
        ? z
            .object({
              proposalId: id.optional(),
              bomId: id.optional(),
              expectedVersion: version,
              assigneeId: id,
              reason: required(1000).min(5),
            })
            .strict()
            .refine(
              (value) => Boolean(value.proposalId) !== Boolean(value.bomId),
              "Choose either a proposal or a BOM.",
            )
        : ownershipSchema;
    const input = base.parse(payload);
    const assigneeId = "assigneeId" in input ? String(input.assigneeId) : user.id;
    const assignee = await tx.user.findFirst({ where: { id: assigneeId, active: true } });
    if (!assignee) throw new AppError("Choose an active team member.");
    const reason = "reason" in input ? String(input.reason) : "Self-claim of unassigned work";
    if (input.bomId) {
      const bom = await tx.bom.findUnique({ where: { id: input.bomId } });
      if (!bom) throw new AppError("BOM not found.", 404);
      if (action === "claimWork" && bom.assigneeId)
        throw new AppError("This BOM is already assigned. Ask a manager to transfer it.", 409);
      if (
        (
          await tx.bom.updateMany({
            where: {
              id: bom.id,
              version: input.expectedVersion,
              ...(action === "claimWork" ? { assigneeId: null } : {}),
            },
            data: {
              assigneeId,
              version: { increment: 1 },
              status: bom.status === "DRAFT" ? "DRAFT" : "SOURCING",
            },
          })
        ).count !== 1
      )
        throw conflict();
      await tx.review.updateMany({
        where: { bomId: bom.id, status: { in: ["PENDING", "PASSED"] } },
        data: { status: "STALE" },
      });
      await refreshProposal(tx, user, bom.proposalId);
      await audit(
        tx,
        user,
        action === "claimWork" ? "BOM_CLAIMED" : "BOM_REASSIGNED",
        "Bom",
        bom.id,
        { assigneeId: bom.assigneeId },
        { assigneeId },
        reason,
      );
      await notify(
        tx,
        [assigneeId, bom.assigneeId],
        "BOM ownership updated",
        `${bom.number} ${bom.name} is now assigned to ${assignee.name}. ${reason}`,
        bom.id,
      );
    } else {
      const proposal = await tx.proposal.findUnique({ where: { id: input.proposalId! } });
      if (!proposal) throw new AppError("Proposal not found.", 404);
      if (action === "claimWork" && proposal.ownerId)
        throw new AppError("This proposal is already assigned. Ask a manager to transfer it.", 409);
      if (
        (
          await tx.proposal.updateMany({
            where: {
              id: proposal.id,
              version: input.expectedVersion,
              ...(action === "claimWork" ? { ownerId: null } : {}),
            },
            data: { ownerId: assigneeId, version: { increment: 1 } },
          })
        ).count !== 1
      )
        throw conflict();
      const claimedBomIds = await claimOpenBoms(tx, proposal.id, assigneeId);
      await logCard(tx, user, proposal.id, [
        "assigned",
        action === "claimWork" ? `Claimed by ${assignee.name}` : `Assigned to ${assignee.name}`,
      ]);
      await audit(
        tx,
        user,
        action === "claimWork" ? "PROPOSAL_CLAIMED" : "PROPOSAL_REASSIGNED",
        "Proposal",
        proposal.id,
        { ownerId: proposal.ownerId },
        { assigneeId, claimedBomIds },
        reason,
      );
      await notify(
        tx,
        [assigneeId, proposal.ownerId],
        "Proposal ownership updated",
        `${proposal.number} is now assigned to ${assignee.name}; previously assigned BOMs were preserved. ${reason}`,
        proposal.id,
      );
    }
    return { ok: true, message: "Ownership updated and the affected teammates notified." };
  }
  if (action === "createSupplier") {
    const input = z
      .object({
        name: required(200),
        ...z.object(contactFields).partial().shape,
        email,
        commodityCodes,
        evidenceNote: text(4000).default(""),
        ...supplierStatus,
      })
      .strict()
      .parse(payload);
    const supplier = await tx.supplier.create({ data: { ...input, ...statusData(input) } });
    await audit(tx, user, "SUPPLIER_CREATED_UNVERIFIED", "Supplier", supplier.id, undefined, input);
    await notify(
      tx,
      (
        await tx.user.findMany({ where: { role: "MANAGER", active: true }, select: { id: true } })
      ).map((value) => value.id),
      "Supplier needs eligibility review",
      `${supplier.name} was added as NOT VERIFIED. No RFQ can include it until eligibility is reviewed.`,
      supplier.id,
    );
    return {
      ok: true,
      message: "Supplier added as not verified. A manager must review eligibility before RFQ use.",
      data: { supplierId: supplier.id },
    };
  }
  if (action === "updateSupplier") {
    manager(user);
    const input = z
      .object({
        supplierId: id,
        eligibility: z.enum(["ELIGIBLE", "ON_HOLD", "NOT_VERIFIED"]),
        strategy: z.enum(["GROW", "MAINTAIN", "EXIT"]),
        commodityCodes,
        evidenceNote: required(4000).min(
          5,
          "Record the evidence supporting this eligibility decision.",
        ),
        ...z.object(statusFields).partial().shape,
        // What the form showed when it opened. A save from an outdated form is refused.
        expected: z
          .object({
            eligibility: z.string(),
            exclusionResult: z.string(),
            exclusionCheckedOn: z.string().nullable(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .parse(payload);
    const supplier = await tx.supplier.findUnique({ where: { id: input.supplierId } });
    if (!supplier) throw new AppError("Supplier not found.", 404);
    if (
      input.expected &&
      (input.expected.eligibility !== supplier.eligibility ||
        input.expected.exclusionResult !== supplier.exclusionResult ||
        input.expected.exclusionCheckedOn !==
          (supplier.exclusionCheckedOn && dateOnly(supplier.exclusionCheckedOn)))
    )
      throw conflict();
    if (
      supplier.erpId &&
      dataSources().sources.some((row) => row.id === "suppliers" && row.mode !== "off") &&
      (input.eligibility !== supplier.eligibility ||
        (input.businessSize && input.businessSize !== supplier.businessSize))
    )
      throw new AppError(
        "This supplier's size and hold status come from the ERP. Change them there.",
      );
    // Fields left out keep their stored values: an older form can't erase a recorded exclusion.
    const before = statusOf(supplier);
    const { supplierId, expected: _expected, ...given } = input;
    void _expected;
    const merged = {
      ...before,
      ...Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined)),
    } as typeof before & typeof given;
    if (merged.exclusionResult === "ACTIVE_EXCLUSION" && input.eligibility === "ELIGIBLE")
      throw new AppError("A supplier with an active exclusion can't be eligible. Put it on hold.");
    const details = {
      eligibility: input.eligibility,
      strategy: input.strategy,
      commodityCodes: input.commodityCodes,
      evidenceNote: input.evidenceNote,
      businessSize: merged.businessSize,
      socioeconomic: merged.socioeconomic,
      uei: merged.uei,
      naics: merged.naics,
      statusSource: merged.statusSource,
      exclusionResult: merged.exclusionResult,
      exclusionReference: merged.exclusionReference,
    };
    const dates = statusData({
      statusVerifiedOn: merged.statusVerifiedOn,
      exclusionCheckedOn: merged.exclusionCheckedOn,
    });
    await tx.supplier.update({ where: { id: supplierId }, data: { ...details, ...dates } });
    const after = statusOf({ ...details, ...dates });
    if (JSON.stringify(before) !== JSON.stringify(after))
      await audit(
        tx,
        user,
        "SUPPLIER_STATUS_UPDATED",
        "Supplier",
        supplier.id,
        before,
        after,
        merged.statusSource,
      );
    if (supplier.eligibility !== input.eligibility)
      await eligibilityChanged(tx, user, supplier, input.eligibility);
    await audit(
      tx,
      user,
      "SUPPLIER_ELIGIBILITY_UPDATED",
      "Supplier",
      supplier.id,
      { eligibility: supplier.eligibility, strategy: supplier.strategy },
      details,
      details.evidenceNote,
    );
    return {
      ok: true,
      message: "Supplier eligibility saved. Affected BOM reviews must be repeated.",
    };
  }
  if (action === "setProposalAmount") {
    // Not part of BOM pricing, so it doesn't reopen reviews. A stale form is caught by `expected`.
    const input = z
      .object({
        bomId: id,
        amount: z
          .string()
          .trim()
          .regex(/^\d{1,15}(\.\d{1,2})?$/, "Enter the amount in dollars and cents, without commas.")
          .nullable(),
        expected: z.string().nullable(),
      })
      .strict()
      .parse(payload);
    const bom = await tx.bom.findUnique({ where: { id: input.bomId } });
    if (!bom) throw new AppError("BOM not found.", 404);
    ownBom(user, bom);
    const current = bom.proposalAmount?.toFixed(2) ?? null;
    if (current !== input.expected) throw conflict();
    await tx.bom.update({ where: { id: bom.id }, data: { proposalAmount: input.amount } });
    await audit(
      tx,
      user,
      "PROPOSAL_AMOUNT_SET",
      "Bom",
      bom.id,
      { proposalAmount: current },
      { proposalAmount: input.amount },
    );
    return {
      ok: true,
      message: input.amount ? "Total proposal amount saved." : "Total proposal amount cleared.",
    };
  }
  if (action === "savePackagingRequest") {
    const measure = (max: number, what: string) =>
      decimal
        .refine(
          (value) =>
            /^\d{1,9}(\.\d{1,3})?$/.test(value) && Number(value) > 0 && Number(value) <= max,
          `Enter a ${what} greater than zero, with up to three decimals.`,
        )
        .nullable()
        .optional()
        .transform((value) => value ?? null);
    const input = z
      .object({
        requestId: id.optional(),
        expectedVersion: version.optional(),
        proposalId: id,
        partNumber: required(120).transform((value) => value.toUpperCase()),
        revision: required(10).transform((value) => value.toUpperCase()),
        basis: z.enum(PACKAGING_BASES),
        length: measure(100000, "length"),
        width: measure(100000, "width"),
        height: measure(100000, "height"),
        dimensionUnit: z.enum(DIMENSION_UNITS),
        weight: measure(1000000, "weight"),
        weightUnit: z.enum(WEIGHT_UNITS),
        dimensionsSource: text(200).default(""),
        // Required: the packaging company must know what to quote to.
        standard: required(1000)
          .min(3, "Say which packaging standard to quote to.")
          .refine((value) => !isPlaceholder(value), "Say which packaging standard to quote to."),
        responseDueDate: date,
        requestedValidThrough: date,
        notes: text(2000).default(""),
      })
      .strict()
      .refine((value) => !value.requestId || value.expectedVersion, "Reload and try again.")
      .refine(
        (value) => value.requestedValidThrough >= value.responseDueDate,
        "Validity must run at least to the response date.",
      )
      .refine((value) => {
        const given = [value.length, value.width, value.height].filter(Boolean).length;
        return given === 0 || given === 3;
      }, "Enter length, width and height together, or leave all three blank.")
      .refine(
        (value) => value.basis === "PART_NUMBER_ONLY" || value.height || value.weight,
        "Enter the dimensions, the weight or both, or choose Part number only.",
      )
      .parse(payload);
    const proposal = await tx.proposal.findUnique({
      where: { id: input.proposalId },
      include: { boms: { include: { items: { where: { parentId: null } } } } },
    });
    if (!proposal) throw new AppError("Proposal not found.", 404);
    canPackage(user, proposal);
    if (!proposal.packagingRequired)
      throw new AppError("Turn on Packaging needed for this proposal first.");
    if (
      !proposal.boms.some((bom) =>
        bom.items.some(
          (item) => item.partNumber === input.partNumber && item.revision === input.revision,
        ),
      )
    )
      throw new AppError("That part isn’t a delivered item on any BOM of this proposal.");
    // Every request goes to the one packaging company.
    const company = await packagingCompany(tx, user);
    if (company.eligibility !== "ELIGIBLE")
      throw new AppError(`${company.name} isn’t eligible right now. Ask a manager to check it.`);
    const { requestId, expectedVersion, proposalId, partNumber, revision, ...measures } = input;
    // Part number only sends no measurements.
    const given =
      measures.basis === "PART_NUMBER_ONLY"
        ? {
            ...measures,
            length: null,
            width: null,
            height: null,
            weight: null,
            dimensionsSource: "",
          }
        : measures;
    const fields = { ...given, supplierId: company.id };
    const data = {
      ...fields,
      responseDueDate: asDate(fields.responseDueDate),
      requestedValidThrough: asDate(fields.requestedValidThrough),
    };
    const current = await tx.packagingRequest.findUnique({
      where: { proposalId_partNumber_revision: { proposalId, partNumber, revision } },
    });
    if (!requestId) {
      if (current)
        throw new AppError("This part already has a packaging request. Reload to see it.", 409);
      const created = await tx.packagingRequest.create({
        data: { ...data, proposalId, partNumber, revision, createdById: user.id },
      });
      await audit(
        tx,
        user,
        "PACKAGING_REQUESTED",
        "PackagingRequest",
        created.id,
        undefined,
        input,
      );
      return { ok: true, message: "Packaging request saved.", data: { requestId: created.id } };
    }
    if (!current || current.id !== requestId)
      throw new AppError("Packaging request not found.", 404);
    const same = (a: Prisma.Decimal | null, b: string | null) =>
      a === null ? b === null : b !== null && a.equals(b);
    // New measurements, a new basis or standard, or a new company is a new question: the old price
    // goes and the request needs sending again.
    const resets =
      current.supplierId !== fields.supplierId ||
      current.basis !== fields.basis ||
      current.standard !== fields.standard ||
      !same(current.length, fields.length) ||
      !same(current.width, fields.width) ||
      !same(current.height, fields.height) ||
      current.dimensionUnit !== fields.dimensionUnit ||
      !same(current.weight, fields.weight) ||
      current.weightUnit !== fields.weightUnit;
    const cleared = resets
      ? {
          status: "REQUESTED",
          exportedAt: null,
          tierPrices: Prisma.DbNull,
          setupCharge: null,
          currency: null,
          leadTimeDays: null,
          quoteValidThrough: null,
          quoteReference: "",
          quotedAt: null,
          quotedById: null,
        }
      : {};
    if (
      (
        await tx.packagingRequest.updateMany({
          where: { id: requestId, version: expectedVersion },
          data: { ...data, ...cleared, version: { increment: 1 } },
        })
      ).count !== 1
    )
      throw conflict();
    await audit(
      tx,
      user,
      "PACKAGING_REQUEST_UPDATED",
      "PackagingRequest",
      requestId,
      {
        basis: current.basis,
        length: current.length?.toString() ?? null,
        width: current.width?.toString() ?? null,
        height: current.height?.toString() ?? null,
        dimensionUnit: current.dimensionUnit,
        weight: current.weight?.toString() ?? null,
        weightUnit: current.weightUnit,
        standard: current.standard,
        supplierId: current.supplierId,
        status: current.status,
      },
      { ...fields, quoteCleared: resets && current.status === "QUOTED" },
    );
    let message = "Packaging request saved.";
    if (resets && current.status === "QUOTED")
      message = "Saved. The recorded price no longer applies and was cleared.";
    else if (resets && current.status !== "REQUESTED") message = "Saved. It’s ready to send again.";
    return { ok: true, message };
  }
  if (action === "logPackagingFollowUp") {
    const input = z
      .object({
        requestId: id,
        expectedVersion: version,
        method: z.enum(FOLLOW_UP_METHODS),
        note: required(1000),
      })
      .strict()
      .parse(payload);
    const request = await tx.packagingRequest.findUnique({
      where: { id: input.requestId },
      include: { proposal: { include: { boms: true } } },
    });
    if (!request) throw new AppError("Packaging request not found.", 404);
    canPackage(user, request.proposal);
    const trail = Array.isArray(request.followUps) ? request.followUps : [];
    if (trail.length >= 100) throw new AppError("This request already has 100 follow-ups.");
    const pushback = input.method === "SUPPLIER_PUSHBACK";
    if (pushback && request.status === "QUOTED")
      throw new AppError("This part already has a price. Edit the request if it needs requoting.");
    const entry = {
      at: new Date().toISOString(),
      by: user.name,
      method: input.method,
      note: input.note,
    };
    if (
      (
        await tx.packagingRequest.updateMany({
          where: { id: request.id, version: input.expectedVersion },
          data: {
            followUps: [...trail, entry],
            ...(pushback ? { status: "NEEDS_DIMENSIONS", pushbackNote: input.note } : {}),
            version: { increment: 1 },
          },
        })
      ).count !== 1
    )
      throw conflict();
    await audit(
      tx,
      user,
      pushback ? "PACKAGING_PUSHBACK" : "PACKAGING_FOLLOW_UP",
      "PackagingRequest",
      request.id,
      undefined,
      input,
    );
    return {
      ok: true,
      message: pushback
        ? "Marked as needing dimensions. Log each step you take to get them."
        : "Follow-up logged.",
    };
  }
  if (action === "setPackagingCompany") {
    manager(user);
    const input = z
      .object({ supplierId: id, expectedCurrentId: id.nullable() })
      .strict()
      .parse(payload);
    const current = await tx.supplier.findFirst({ where: { packagingCompany: true } });
    if ((current?.id ?? null) !== input.expectedCurrentId) throw conflict();
    if (current?.id === input.supplierId) return { ok: true, message: "No change." };
    const next = await tx.supplier.findUnique({ where: { id: input.supplierId } });
    if (!next) throw new AppError("Supplier not found.", 404);
    if (next.eligibility !== "ELIGIBLE")
      throw new AppError("Choose an eligible supplier as the packaging company.");
    await tx.supplier.updateMany({
      where: { packagingCompany: true },
      data: { packagingCompany: false },
    });
    await tx.supplier.update({ where: { id: next.id }, data: { packagingCompany: true } });
    // Requests not yet priced move to the new company and need sending again. Priced ones keep
    // the price and the company that gave it.
    const moving = await tx.packagingRequest.findMany({
      where: { status: { not: "QUOTED" }, supplierId: { not: next.id } },
      select: { id: true, supplierId: true, status: true },
    });
    await tx.packagingRequest.updateMany({
      where: { id: { in: moving.map((row) => row.id) } },
      data: {
        supplierId: next.id,
        status: "REQUESTED",
        exportedAt: null,
        version: { increment: 1 },
      },
    });
    await audit(
      tx,
      user,
      "PACKAGING_COMPANY_SET",
      "Supplier",
      next.id,
      { supplierId: current?.id ?? null, name: current?.name ?? null },
      { supplierId: next.id, name: next.name, movedRequests: moving.map((row) => row.id) },
    );
    return {
      ok: true,
      message: moving.length
        ? `${next.name} is the packaging company. ${moving.length} unpriced request${moving.length === 1 ? "" : "s"} moved to it.`
        : `${next.name} is the packaging company.`,
    };
  }
  if (action === "recordPackagingQuote") {
    const input = z
      .object({
        requestId: id,
        expectedVersion: version,
        tierPrices: z
          .array(
            z
              .object({
                quantity: units,
                unitPrice: decimal.refine(
                  (value) => /^\d{1,13}(\.\d{1,6})?$/.test(value),
                  "Enter each unit price, with up to six decimals.",
                ),
              })
              .strict(),
          )
          .min(1, "Enter at least one unit price.")
          .max(50)
          .refine(
            (rows) => new Set(rows.map((row) => row.quantity)).size === rows.length,
            "Enter each quantity once.",
          ),
        setupCharge: decimal.refine(
          (value) => /^\d{1,15}(\.\d{1,2})?$/.test(value),
          "Enter a setup charge, or 0.",
        ),
        currency: z
          .string()
          .trim()
          .toUpperCase()
          .regex(/^[A-Z]{3}$/, "Use a three-letter currency code."),
        leadTimeDays: z.number().int().min(0).max(3650),
        validThrough: date,
        quoteReference: required(2000),
      })
      .strict()
      .parse(payload);
    const request = await tx.packagingRequest.findUnique({
      where: { id: input.requestId },
      include: { proposal: { include: { boms: true } } },
    });
    if (!request) throw new AppError("Packaging request not found.", 404);
    canPackage(user, request.proposal);
    if (input.validThrough < dateOnly(new Date()))
      throw new AppError("This price has already expired.");
    if (
      (
        await tx.packagingRequest.updateMany({
          where: { id: request.id, version: input.expectedVersion },
          data: {
            status: "QUOTED",
            tierPrices: input.tierPrices,
            setupCharge: input.setupCharge,
            currency: input.currency,
            leadTimeDays: input.leadTimeDays,
            quoteValidThrough: asDate(input.validThrough),
            quoteReference: input.quoteReference,
            quotedAt: new Date(),
            quotedById: user.id,
            version: { increment: 1 },
          },
        })
      ).count !== 1
    )
      throw conflict();
    await audit(
      tx,
      user,
      "PACKAGING_QUOTE_RECORDED",
      "PackagingRequest",
      request.id,
      undefined,
      input,
    );
    return { ok: true, message: "Packaging price recorded." };
  }
  if (action === "exportPackagingRequests") {
    const input = z
      .object({
        proposalId: id,
        requestIds: z.array(id).min(1).max(5000),
        sha256: z.string().regex(/^[a-f0-9]{64}$/),
      })
      .strict()
      .parse(payload);
    const proposal = await tx.proposal.findUnique({
      where: { id: input.proposalId },
      include: { boms: true },
    });
    if (!proposal) throw new AppError("Proposal not found.", 404);
    canPackage(user, proposal);
    if (!proposal.packagingRequired)
      throw new AppError(`${proposal.number} no longer needs packaging.`);
    const requests = await tx.packagingRequest.findMany({
      where: { id: { in: input.requestIds }, proposalId: proposal.id },
    });
    if (requests.length !== new Set(input.requestIds).size)
      throw new AppError("A packaging request was removed. Reload and try again.", 409);
    const company = await tx.supplier.findFirst({ where: { packagingCompany: true } });
    if (!company || requests.some((request) => request.supplierId !== company.id))
      throw new AppError("The packaging company changed. Reload and export again.", 409);
    for (const request of requests)
      if (isPlaceholder(request.standard))
        throw new AppError(`Add the packaging standard for ${request.partNumber}.`);
    const at = new Date();
    // A request that was pushed back stays marked until its dimensions are entered.
    await tx.packagingRequest.updateMany({
      where: { id: { in: input.requestIds }, status: "REQUESTED" },
      data: { status: "EXPORTED" },
    });
    await tx.packagingRequest.updateMany({
      where: { id: { in: input.requestIds } },
      data: { exportedAt: at },
    });
    await audit(tx, user, "PACKAGING_RFQ_EXPORTED", "Proposal", proposal.id, undefined, {
      sha256: input.sha256,
      supplierId: company.id,
      requests: requests.map((request) => ({
        id: request.id,
        partNumber: request.partNumber,
        revision: request.revision,
        standard: request.standard,
      })),
    });
    return {
      ok: true,
      message: `Exported ${requests.length} part${requests.length === 1 ? "" : "s"} for ${company.name}. Nothing was sent automatically.`,
    };
  }
  if (action === "deletePackagingRequest") {
    const input = z.object({ requestId: id, expectedVersion: version }).strict().parse(payload);
    const request = await tx.packagingRequest.findUnique({
      where: { id: input.requestId },
      include: { proposal: { include: { boms: true } } },
    });
    if (!request) throw new AppError("Packaging request not found.", 404);
    canPackage(user, request.proposal);
    if (
      (
        await tx.packagingRequest.deleteMany({
          where: { id: request.id, version: input.expectedVersion },
        })
      ).count !== 1
    )
      throw conflict();
    await audit(tx, user, "PACKAGING_REQUEST_DELETED", "PackagingRequest", request.id, {
      partNumber: request.partNumber,
      revision: request.revision,
      standard: request.standard,
      status: request.status,
    });
    return { ok: true, message: "Packaging request removed." };
  }
  if (action === "savePlanMethods") {
    const input = z
      .object({
        bomId: id,
        goalMethod: text(8000),
        sourceMethod: text(8000),
        expected: z.object({ goalMethod: z.string(), sourceMethod: z.string() }).strict(),
      })
      .strict()
      .parse(payload);
    const bom = await tx.bom.findUnique({ where: { id: input.bomId } });
    if (!bom) throw new AppError("BOM not found.", 404);
    ownBom(user, bom);
    if (
      bom.goalMethod !== input.expected.goalMethod ||
      bom.sourceMethod !== input.expected.sourceMethod
    )
      throw conflict();
    await tx.bom.update({
      where: { id: bom.id },
      data: { goalMethod: input.goalMethod, sourceMethod: input.sourceMethod },
    });
    await audit(
      tx,
      user,
      "PLAN_METHODS_SAVED",
      "Bom",
      bom.id,
      { goalMethod: bom.goalMethod, sourceMethod: bom.sourceMethod },
      { goalMethod: input.goalMethod, sourceMethod: input.sourceMethod },
    );
    return { ok: true, message: "Plan methods saved." };
  }
  if (action === "saveCommodityGroup") {
    const input = z
      .object({
        groupId: id.optional(),
        expectedVersion: version.optional(),
        name: required(120),
        codes: commodityCodes.refine(
          (value) => value.length > 0,
          "Add at least one commodity code.",
        ),
        position: z.number().int().min(0).max(10000).optional(),
      })
      .strict()
      .refine((value) => !value.groupId || value.expectedVersion, "Reload and try again.")
      .parse(payload);
    const clash = await tx.commodityGroup.findFirst({
      where: {
        name: { equals: input.name, mode: "insensitive" },
        NOT: input.groupId ? { id: input.groupId } : undefined,
      },
    });
    if (clash) throw new AppError(`There is already a group called “${clash.name}”.`);
    if (!input.groupId) {
      if ((await tx.commodityGroup.count()) >= 500)
        throw new AppError("There are already 500 commodity groups. Combine or remove some first.");
      const last = await tx.commodityGroup.aggregate({ _max: { position: true } });
      const group = await tx.commodityGroup.create({
        data: {
          name: input.name,
          codes: input.codes,
          position: input.position ?? (last._max.position ?? -1) + 1,
          updatedById: user.id,
        },
      });
      await audit(tx, user, "COMMODITY_GROUP_CREATED", "CommodityGroup", group.id, undefined, {
        name: group.name,
        codes: input.codes,
      });
      return { ok: true, message: `Group “${group.name}” added.`, data: { groupId: group.id } };
    }
    const group = await tx.commodityGroup.findUnique({ where: { id: input.groupId } });
    if (!group) throw new AppError("This group was removed by someone else.", 404);
    const updated = await tx.commodityGroup.updateMany({
      where: { id: group.id, version: input.expectedVersion },
      data: {
        name: input.name,
        codes: input.codes,
        ...(input.position === undefined ? {} : { position: input.position }),
        version: { increment: 1 },
        updatedById: user.id,
      },
    });
    if (updated.count !== 1) throw conflict();
    await audit(
      tx,
      user,
      "COMMODITY_GROUP_UPDATED",
      "CommodityGroup",
      group.id,
      { name: group.name, codes: strings(group.codes), position: group.position },
      { name: input.name, codes: input.codes, position: input.position ?? group.position },
    );
    return { ok: true, message: `Group “${input.name}” saved.` };
  }
  if (action === "deleteCommodityGroup") {
    const input = z.object({ groupId: id, expectedVersion: version }).strict().parse(payload);
    const group = await tx.commodityGroup.findUnique({ where: { id: input.groupId } });
    if (!group) return { ok: true, message: "That group was already removed." };
    if (
      (
        await tx.commodityGroup.deleteMany({
          where: { id: group.id, version: input.expectedVersion },
        })
      ).count !== 1
    )
      throw conflict();
    await audit(tx, user, "COMMODITY_GROUP_DELETED", "CommodityGroup", group.id, {
      name: group.name,
      codes: strings(group.codes),
    });
    return {
      ok: true,
      message: `Group “${group.name}” removed. Its codes are listed on their own.`,
    };
  }
  if (action === "recordQuote") {
    const { agreementId, agreementSignedDate, agreementCountsTowardGoal, ...input } =
      quoteSchema.parse(payload);
    const commercialError = validateQuoteCommercial(input);
    if (commercialError) throw new AppError(commercialError);
    const today = dateOnly(new Date());
    const { issuedDate, supplierReceivedOn } = input;
    if ((issuedDate && issuedDate > today) || (supplierReceivedOn && supplierReceivedOn > today))
      throw new AppError("The quote and receipt dates can't be in the future.");
    if (issuedDate && supplierReceivedOn && issuedDate > supplierReceivedOn)
      throw new AppError("A quote can't arrive before the date on it.");
    if (!undatedPrice(input.kind) && issuedDate && input.validThrough < issuedDate)
      throw new AppError("The quote can't expire before the date on it.");
    const supplier = await tx.supplier.findUnique({ where: { id: input.supplierId } });
    if (!supplier) throw new AppError("Supplier not found.", 404);
    const linkedAgreementId =
      input.kind === "LTA"
        ? await linkAgreement(tx, user, {
            ...input,
            agreementId,
            signedDate: agreementSignedDate,
            countsTowardGoal: agreementCountsTowardGoal,
            supplier: supplier.name,
          })
        : null;
    const quote = await tx.quote.create({
      data: {
        ...input,
        agreementId: linkedAgreementId,
        validThrough: asDate(input.validThrough),
        issuedDate: issuedDate ? asDate(issuedDate) : null,
        supplierReceivedOn: supplierReceivedOn ? asDate(supplierReceivedOn) : null,
        priorReasonablenessReference: input.priorReasonablenessReference ?? "",
        tiers: input.tiers as Prisma.InputJsonValue,
        createdById: user.id,
      },
    });
    await audit(
      tx,
      user,
      "QUOTE_RECORDED",
      "Quote",
      quote.id,
      undefined,
      input,
      "Analyst-entered record; verify against the referenced supplier evidence.",
    );
    const items = await tx.bomItem.findMany({
      where: { partNumber: input.partNumber, revision: input.revision },
      include: { bom: true },
    });
    const recipients = items
      .filter(
        (item) =>
          requirementKey({ ...item, qualityClauses: strings(item.qualityClauses) }) ===
          requirementKey(input),
      )
      .map((item) => item.bom.assigneeId);
    await notify(
      tx,
      recipients,
      "New quote for your part",
      `${supplier.name} ${input.kind} ${input.quoteNumber} is available for ${input.partNumber}. Review quantity, validity, charges and eligibility before selecting it.`,
      quote.id,
    );
    await removeOldQuotes(tx, user, (await currentRules(tx)).quoteMonths);
    return {
      ok: true,
      message:
        "Quote recorded. Recommendations refreshed; no BOM sources were changed automatically.",
      data: { quoteId: quote.id, ...(linkedAgreementId ? { agreementId: linkedAgreementId } : {}) },
    };
  }
  if (action === "selectSource") {
    const input = z
      .object({
        bomItemId: id,
        quoteId: id,
        expectedVersion: version,
        // An optional note, e.g. "lowest of 3 quotes".
        reason: text(2000).default(""),
        sourcingBasis: z
          .enum(Object.keys(SOURCING_BASES) as [SourcingBasis])
          .or(z.literal(""))
          .default(""),
        analysisMethod: z
          .enum(Object.keys(ANALYSIS_METHODS) as [AnalysisMethod])
          .or(z.literal(""))
          .default(""),
        analysisNote: text(4000).default(""),
        justificationReference: text(500).default(""),
        exceptionsNote: text(2000).default(""),
      })
      .strict()
      .parse(payload);
    const item = await tx.bomItem.findUnique({ where: { id: input.bomItemId } });
    if (!item || !(await quotedLines(tx, [item.bomId])).has(item.id))
      throw new AppError("Select a purchased BOM line.");
    const quote = await tx.quote.findUnique({
      where: { id: input.quoteId },
      include: { supplier: true },
    });
    if (!quote || quote.supplier.eligibility !== "ELIGIBLE")
      throw new AppError("The supplier must be eligible before this quote can be selected.");
    const dto = quoteDto(quote);
    if (
      (input.sourcingBasis === "LTA" && quote.kind !== "LTA") ||
      (input.sourcingBasis === "HISTORICAL" && quote.kind !== "HISTORICAL") ||
      (input.sourcingBasis === "ESTIMATE" && quote.kind !== "ESTIMATE") ||
      (input.analysisMethod === "LTA_PRICE" && quote.kind !== "LTA")
    )
      throw new AppError("“How it was priced” must match the kind of price selected.");
    if (!compatibleQuote(dto, { ...item, qualityClauses: strings(item.qualityClauses) }))
      throw new AppError(
        "The quote is expired or doesn't match this part's revision and quality requirements. Record a new quote, or use PO history or an estimate.",
      );
    if (!quoteCost(dto, item.quantity.toString()))
      throw new AppError("No price range applies at this line’s actual quantity after MOQ.");
    const otherSources = await tx.bomItem.findMany({
      where: { bomId: item.bomId, id: { not: item.id }, selectedQuoteId: { not: null } },
      include: { selectedQuote: true },
    });
    if (
      otherSources.some(
        (other) => other.selectedQuote && other.selectedQuote.currency !== quote.currency,
      )
    )
      throw new AppError(
        "Select pricing in the same currency for all lines in this BOM. Currency conversion is not automatic.",
      );
    const bom = await guardBom(tx, user, item.bomId, input.expectedVersion);
    await tx.bomItem.update({
      where: { id: item.id },
      data: {
        selectedQuoteId: quote.id,
        selectionReason: input.reason,
        sourcingBasis: input.sourcingBasis,
        analysisMethod: input.analysisMethod,
        analysisNote: input.analysisNote,
        justificationReference: input.justificationReference,
        exceptionsNote: input.exceptionsNote,
      },
    });
    await refreshProposal(tx, user, bom.proposalId);
    await audit(
      tx,
      user,
      "SOURCE_SELECTED",
      "BomItem",
      item.id,
      { selectedQuoteId: item.selectedQuoteId },
      {
        quoteId: quote.id,
        cost: quoteCost(dto, item.quantity.toString()),
        kind: quote.kind,
        bomVersion: bom.version,
        sourcingBasis: input.sourcingBasis,
        analysisMethod: input.analysisMethod,
        analysisNote: input.analysisNote,
        justificationReference: input.justificationReference,
        exceptionsNote: input.exceptionsNote,
      },
      input.reason,
    );
    if (bom.assigneeId !== user.id)
      await notify(
        tx,
        [bom.assigneeId],
        "BOM source updated",
        `${user.name} selected pricing for ${item.partNumber} on ${bom.number} ${bom.name}. Previous reviews must be repeated.`,
        bom.id,
      );
    return {
      ok: true,
      message:
        quote.kind === "HISTORICAL"
          ? "PO history price selected. It isn't counted as quote coverage."
          : quote.kind === "ESTIMATE"
            ? "Estimate selected. It isn't counted as quote coverage."
            : "Source selected. Any previous review must be repeated.",
    };
  }
  if (action === "prepareRfq") {
    const input = z
      .object({
        bomItemIds: z.array(id).min(1).max(200),
        supplierIdsByItem: z.record(z.string(), z.array(id).min(1).max(20)),
        quantitiesByItem: z.record(z.string(), z.array(units).max(20)).optional(),
        responseDueDate: date,
        requestedValidThrough: date,
        askReturnDate: z.boolean().default(false),
      })
      .strict()
      .parse(payload);
    const today = dateOnly(new Date());
    if (input.responseDueDate < today || input.requestedValidThrough < input.responseDueDate)
      throw new AppError(
        "Response due must be today or later and validity must extend at least through the response due date.",
      );
    const selectedIds = [...new Set(input.bomItemIds)];
    const items = await tx.bomItem.findMany({
      where: { id: { in: selectedIds } },
      include: { bom: { include: { proposal: true } } },
    });
    const quoted = await quotedLines(tx, [...new Set(items.map((item) => item.bomId))]);
    if (
      items.length !== selectedIds.length ||
      items.some((item) => !quoted.has(item.id) || item.bom.status === "COMPLETE")
    )
      throw new AppError("Choose purchased lines from live BOMs only.");
    const supplierIds = [
      ...new Set(items.flatMap((item) => input.supplierIdsByItem[item.id] || [])),
    ];
    if (items.some((item) => !input.supplierIdsByItem[item.id]?.length))
      throw new AppError("Choose at least one eligible supplier for each RFQ line.");
    const suppliers = await tx.supplier.findMany({
      where: { id: { in: supplierIds }, eligibility: "ELIGIBLE" },
    });
    if (supplierIds.some((supplierId) => !suppliers.some((supplier) => supplier.id === supplierId)))
      throw new AppError("Every selected supplier must currently be eligible.");
    const groups = groupRfqDemand(
      items.map((item) => ({
        id: item.id,
        partNumber: item.partNumber,
        revision: item.revision,
        qualityClauses: strings(item.qualityClauses),
        quantity: item.quantity.toString(),
        supplierIds: input.supplierIdsByItem[item.id] || [],
        quantities: input.quantitiesByItem?.[item.id],
      })),
    );
    const touched = new Set<string>();
    let freshId: string | null = null;
    for (const group of groups) {
      const groupingKey = createHash("sha256")
        .update(JSON.stringify([requirementKey(group), group.supplierIds]))
        .digest("hex");
      const existing = await tx.rfqItem.findFirst({
        where: { groupingKey, rfq: { status: { in: ["DRAFT", "EXPORTED"] } } },
        include: { rfq: true, bomItems: true },
        orderBy: { rfq: { createdAt: "desc" } },
      });
      if (existing) {
        const quantities = [
          ...new Set([...strings(existing.quantities), ...group.quantities]),
        ].sort((a, b) => Number(a) - Number(b));
        const links = group.bomItemIds.filter(
          (bomItemId) => !existing.bomItems.some((link) => link.bomItemId === bomItemId),
        );
        const changed =
          links.length ||
          quantities.length !== strings(existing.quantities).length ||
          dateOnly(existing.rfq.requestedValidThrough) < input.requestedValidThrough ||
          dateOnly(existing.rfq.responseDueDate) !== input.responseDueDate ||
          existing.rfq.askReturnDate !== input.askReturnDate;
        if (changed) {
          if (
            (
              await tx.rfq.updateMany({
                where: { id: existing.rfqId, version: existing.rfq.version },
                data: {
                  version: { increment: 1 },
                  status: "DRAFT",
                  askReturnDate: input.askReturnDate,
                  responseDueDate: asDate(input.responseDueDate),
                  requestedValidThrough: asDate(
                    input.requestedValidThrough > dateOnly(existing.rfq.requestedValidThrough)
                      ? input.requestedValidThrough
                      : dateOnly(existing.rfq.requestedValidThrough),
                  ),
                },
              })
            ).count !== 1
          )
            throw conflict();
          await tx.rfqItem.update({
            where: { id: existing.id },
            data: { quantities, bomItems: { create: links.map((bomItemId) => ({ bomItemId })) } },
          });
          await audit(
            tx,
            user,
            "RFQ_CONSOLIDATED_REEXPORT_REQUIRED",
            "Rfq",
            existing.rfqId,
            { quantities: existing.quantities, status: existing.rfq.status },
            { quantities, addedBomItemIds: links },
          );
          await notify(
            tx,
            [
              existing.rfq.createdById,
              ...items
                .filter((item) => group.bomItemIds.includes(item.id))
                .map((item) => item.bom.assigneeId),
            ],
            "Shared RFQ updated",
            `${group.partNumber} now includes quantities ${quantities.join(", ")}. Open its emails again to send the change.`,
            existing.rfqId,
          );
        } else
          await audit(tx, user, "RFQ_EXISTING_REUSED", "Rfq", existing.rfqId, undefined, {
            bomItemIds: group.bomItemIds,
          });
        touched.add(existing.rfqId);
      } else {
        if (!freshId) {
          const rfq = await tx.rfq.create({
            data: {
              number: `RFQ-${dateOnly(new Date()).replaceAll("-", "")}-${randomBytes(4).toString("hex").toUpperCase()}`,
              createdById: user.id,
              responseDueDate: asDate(input.responseDueDate),
              requestedValidThrough: asDate(input.requestedValidThrough),
              askReturnDate: input.askReturnDate,
            },
          });
          freshId = rfq.id;
          await audit(tx, user, "RFQ_DRAFT_CREATED", "Rfq", rfq.id, undefined, input);
        }
        await tx.rfqItem.create({
          data: {
            rfqId: freshId,
            partNumber: group.partNumber,
            revision: group.revision,
            qualityClauses: group.qualityClauses,
            quantities: group.quantities,
            supplierIds: group.supplierIds,
            groupingKey,
            bomItems: { create: group.bomItemIds.map((bomItemId) => ({ bomItemId })) },
          },
        });
        touched.add(freshId);
      }
    }
    return {
      ok: true,
      message: "RFQ saved.",
      data: { rfqId: [...touched][0], rfqIds: [...touched] },
    };
  }
  if (action === "exportRfq") {
    const input = z.object({ rfqId: id }).strict().parse(payload);
    const rfq = await tx.rfq.findUnique({
      where: { id: input.rfqId },
      include: {
        items: {
          include: {
            bomItems: {
              include: { bomItem: { include: { bom: { include: { proposal: true } } } } },
            },
          },
        },
      },
    });
    if (!rfq || rfq.status === "CLOSED") throw new AppError("Open RFQ not found.", 404);
    const supplierIds = [...new Set(rfq.items.flatMap((item) => strings(item.supplierIds)))];
    const suppliers = await tx.supplier.findMany({
      where: { id: { in: supplierIds }, eligibility: "ELIGIBLE" },
    });
    if (suppliers.length !== supplierIds.length)
      throw new AppError(
        "A supplier is no longer eligible. Prepare a new request for an eligible supplier audience.",
      );
    if (!rfq.items.length) throw new AppError("The RFQ has no lines.");
    if (dateOnly(rfq.responseDueDate) < dateOnly(new Date()))
      throw new AppError("This RFQ's return date has passed. Make the RFQ again with a new date.");
    const noEmail = suppliers.filter(
      (supplier) => !supplier.email && !strings(supplier.extraEmails).length,
    );
    if (noEmail.length)
      throw new AppError(
        `Add an email address for ${noEmail.map((supplier) => supplier.name).join(", ")} on Suppliers first.`,
      );
    const quoted = await quotedLines(tx, [
      ...new Set(rfq.items.flatMap((item) => item.bomItems.map((link) => link.bomItem.bomId))),
    ]);
    const messages: (RfqEmail & { supplierId: string })[] = suppliers.map((supplier) => {
      const items = rfq.items.filter((item) => strings(item.supplierIds).includes(supplier.id));
      const links = items.flatMap((item) => item.bomItems);
      for (const item of items)
        for (const { bomItem: line } of item.bomItems)
          // The RFQ is a snapshot, so check it against today's BOM before it goes out.
          if (
            requirementKey({ ...line, qualityClauses: strings(line.qualityClauses) }) !==
              requirementKey({ ...item, qualityClauses: strings(item.qualityClauses) }) ||
            !strings(item.quantities).includes(line.quantity.toString()) ||
            !quoted.has(line.id) ||
            line.bom.status === "COMPLETE"
          )
            throw new AppError(
              `${line.partNumber} changed on its BOM since this RFQ was made. Make the RFQ again.`,
            );
      return {
        supplierId: supplier.id,
        rfqNumber: rfq.number,
        proposals: [...new Set(links.map((link) => link.bomItem.bom.proposal.number))],
        supplier: supplier.name,
        to: [supplier.email, ...strings(supplier.extraEmails)].filter(Boolean),
        cc: strings(supplier.ccEmails),
        returnDate: dateOnly(rfq.responseDueDate),
        askReturnDate: rfq.askReturnDate,
        validUntil: dateOnly(rfq.requestedValidThrough),
        lines: items
          .filter((item) => item.bomItems.length)
          .map((item) => {
            const line = item.bomItems[0]!.bomItem;
            return {
              partNumber: item.partNumber,
              description: line.description,
              quantities: strings(item.quantities),
              manufacturerPartNumber: line.manufacturerPartNumber,
              commodityCode: line.commodityCode,
              qualityClauses: strings(item.qualityClauses),
              // Filled in by the browser from PO history, when the analyst includes it.
              lastPo: "",
            };
          }),
      };
    });
    await tx.rfq.update({
      where: { id: rfq.id },
      data: { status: "EXPORTED", version: { increment: 1 } },
    });
    await audit(
      tx,
      user,
      "RFQ_EMAILS_DRAFTED",
      "Rfq",
      rfq.id,
      { version: rfq.version },
      {
        supplierIds,
        sha256: createHash("sha256").update(JSON.stringify(messages)).digest("hex"),
      },
      "Email drafts only. The analyst sends them from Outlook.",
    );
    return { ok: true, message: "RFQ emails drafted.", data: { emails: messages } };
  }
  if (action === "requestReview") {
    const input = z.object({ bomId: id, expectedVersion: version }).strict().parse(payload);
    const bom = await guardBom(tx, user, input.bomId, input.expectedVersion, true, false);
    if (!bom.assigneeId) throw new AppError("Assign the BOM before requesting a review.");
    assertComplete(await bomPricing(tx, bom.id));
    await tx.bom.update({ where: { id: bom.id }, data: { status: "IN_REVIEW" } });
    const review = await tx.review.create({
      data: { bomId: bom.id, bomVersion: bom.version, requestedById: user.id },
    });
    await refreshProposal(tx, user, bom.proposalId);
    await audit(tx, user, "BOM_REVIEW_REQUESTED", "Review", review.id, undefined, {
      bomId: bom.id,
      bomVersion: bom.version,
    });
    await notify(
      tx,
      (await team(tx)).filter((member) => member !== bom.assigneeId),
      "Peer review requested",
      `${bom.number} ${bom.name} is fully priced and ready for an independent review.`,
      bom.id,
    );
    return { ok: true, message: "Independent review requested.", data: { reviewId: review.id } };
  }
  if (action === "reviewBom") {
    const input = z
      .object({
        reviewId: id,
        bomId: id,
        expectedVersion: version,
        decision: z.enum(["PASS", "RETURN"]),
        notes: text(4000).default(""),
      })
      .strict()
      .parse(payload);
    const bom = await tx.bom.findUnique({ where: { id: input.bomId } });
    const review = await tx.review.findUnique({ where: { id: input.reviewId } });
    if (
      !bom ||
      !review ||
      review.bomId !== bom.id ||
      review.status !== "PENDING" ||
      review.bomVersion !== input.expectedVersion ||
      bom.version !== input.expectedVersion ||
      bom.status !== "IN_REVIEW"
    )
      throw conflict();
    if (
      bom.assigneeId === user.id ||
      bom.lastEditedById === user.id ||
      review.requestedById === user.id
    )
      throw new AppError(
        "A team member independent of BOM ownership, content edits and the review request must perform this review.",
        403,
      );
    if (input.decision === "RETURN" && input.notes.length < 5)
      throw new AppError("Explain what needs correction before returning the BOM.");
    if (input.decision === "PASS") assertComplete(await bomPricing(tx, bom.id));
    if (
      (
        await tx.bom.updateMany({
          where: { id: bom.id, version: input.expectedVersion, status: "IN_REVIEW" },
          data: {
            version: { increment: 1 },
            status: input.decision === "PASS" ? "IN_REVIEW" : "SOURCING",
          },
        })
      ).count !== 1
    )
      throw conflict();
    if (
      (
        await tx.review.updateMany({
          where: { id: review.id, status: "PENDING", bomVersion: input.expectedVersion },
          data: {
            status: input.decision === "PASS" ? "PASSED" : "RETURNED",
            reviewerId: user.id,
            notes: input.notes,
            bomVersion: input.expectedVersion + 1,
            decidedAt: new Date(),
          },
        })
      ).count !== 1
    )
      throw conflict();
    await refreshProposal(tx, user, bom.proposalId);
    await audit(
      tx,
      user,
      input.decision === "PASS" ? "BOM_REVIEW_PASSED" : "BOM_REVIEW_RETURNED",
      "Review",
      review.id,
      { bomVersion: review.bomVersion },
      { bomVersion: input.expectedVersion + 1, reviewerId: user.id },
      input.notes,
    );
    await notify(
      tx,
      [bom.assigneeId, review.requestedById],
      input.decision === "PASS"
        ? "PASSED REVIEW! Ready for manager completion"
        : "BOM returned for correction",
      `${bom.number} ${bom.name}: ${input.notes || "Independent review passed."}`,
      bom.id,
    );
    return {
      ok: true,
      message:
        input.decision === "PASS"
          ? "Review passed. An independent manager may complete the BOM."
          : "BOM returned with review notes.",
    };
  }
  if (action === "completeBom") {
    manager(user);
    const input = z.object({ bomId: id, expectedVersion: version }).strict().parse(payload);
    const bom = await tx.bom.findUnique({ where: { id: input.bomId } });
    if (!bom || bom.version !== input.expectedVersion) throw conflict();
    if (!bom.assigneeId || bom.assigneeId === user.id || bom.lastEditedById === user.id)
      throw new AppError("A manager cannot complete their own assigned or last-edited BOM.", 403);
    const review = await tx.review.findFirst({
      where: {
        bomId: bom.id,
        bomVersion: bom.version,
        status: "PASSED",
        reviewerId: { not: bom.assigneeId },
      },
      orderBy: { createdAt: "desc" },
    });
    if (!review || !review.reviewerId || bom.status !== "IN_REVIEW")
      throw new AppError("A current independent passed review is required.");
    assertComplete(await bomPricing(tx, bom.id));
    if (
      (
        await tx.bom.updateMany({
          where: { id: bom.id, version: input.expectedVersion, status: "IN_REVIEW" },
          data: { version: { increment: 1 }, status: "COMPLETE" },
        })
      ).count !== 1
    )
      throw conflict();
    await tx.review.update({
      where: { id: review.id },
      data: { bomVersion: input.expectedVersion + 1 },
    });
    await refreshProposal(tx, user, bom.proposalId);
    await audit(
      tx,
      user,
      "BOM_COMPLETED",
      "Bom",
      bom.id,
      { version: bom.version },
      { version: bom.version + 1, reviewId: review.id },
    );
    await notify(
      tx,
      [bom.assigneeId],
      "BOM completed",
      `${bom.number} ${bom.name} is complete following independent review and manager approval.`,
      bom.id,
    );
    return {
      ok: true,
      message: "BOM completed with a current independently reviewed pricing basis.",
    };
  }
  if (action === "markNotificationRead") {
    const input = z.object({ notificationId: id }).strict().parse(payload);
    if (
      (
        await tx.notification.updateMany({
          where: { id: input.notificationId, userId: user.id },
          data: { read: true },
        })
      ).count !== 1
    )
      throw new AppError("Notification not found.", 404);
    await audit(tx, user, "NOTIFICATION_READ", "Notification", input.notificationId);
    return { ok: true, message: "Notification marked read." };
  }
  throw new AppError("This action is not supported.", 400);
}

export async function performAction(
  user: User,
  action: string,
  payload: unknown,
): Promise<ActionResult> {
  if (!user.active || !["ANALYST", "MANAGER"].includes(user.role))
    throw new AppError("An active B&P account is required.", 403);
  if (action === "usePoPrice") return applyPoPrice(user, payload);
  if (action === "syncSuppliers") return syncSuppliers(user);
  // A hold set in the ERP since the last look must stop an RFQ, so look again first.
  const live = dataSources().sources.find((row) => row.id === "suppliers")!.mode === "connected";
  if (live && (action === "prepareRfq" || action === "exportRfq")) await syncSuppliers(user);
  if (action === "createSupplier") {
    const created = await serializable(async (tx) =>
      execute(tx, await currentAccount(tx, user), action, payload),
    );
    // Size, status and hold come from the ERP when it knows the supplier. If it doesn't answer,
    // the supplier is still added and the next refresh fills them in.
    const supplierId = String(created.data?.supplierId);
    const matched = await syncSuppliers(user, supplierId).catch(() => null);
    return matched?.data?.matched
      ? { ...created, message: "Supplier added, with its size and status from the ERP." }
      : created;
  }
  return serializable(async (tx) => execute(tx, await currentAccount(tx, user), action, payload));
}

/**
 * Brings suppliers' size, status and hold in from the ERP. Suppliers are matched by ERP number,
 * then by name. Contacts, and suppliers the ERP doesn't have, are left alone.
 */
async function syncSuppliers(user: User, only?: string): Promise<ActionResult> {
  const { source, suppliers: rows } = await erpSuppliers();
  if (source.mode === "off")
    throw new AppError("Supplier data isn't connected. See Configuration, Data Sources.");
  const byId = new Map(rows.map((row) => [row.supplierId, row]));
  const byName = new Map(rows.map((row) => [row.name.trim().toUpperCase(), row]));
  return serializable(async (tx) => {
    const account = await currentAccount(tx, user);
    const suppliers = await tx.supplier.findMany(only ? { where: { id: only } } : undefined);
    const now = new Date();
    let changed = 0;
    const matched: string[] = [];
    for (const supplier of suppliers) {
      const row = byId.get(supplier.erpId) ?? byName.get(supplier.name.trim().toUpperCase());
      if (!row) continue;
      matched.push(supplier.id);
      // An exclusion recorded here still blocks a supplier the ERP calls okay.
      const eligibility =
        row.status === "HOLD" || supplier.exclusionResult === "ACTIVE_EXCLUSION"
          ? ("ON_HOLD" as const)
          : ("ELIGIBLE" as const);
      const known = row.businessSize !== "UNKNOWN";
      const next = {
        erpId: row.supplierId,
        eligibility,
        holdReason: row.status === "HOLD" ? row.holdReason : "",
        businessSize: known ? row.businessSize : supplier.businessSize,
        socioeconomic: known
          ? SOCIOECONOMIC.filter((status) => row.socioeconomic.includes(status)).sort()
          : strings(supplier.socioeconomic),
        commodityCodes: [
          ...new Set([
            ...strings(supplier.commodityCodes),
            ...(row.commodityCodes ?? []).map((code) => code.toUpperCase()),
          ]),
        ].sort(),
        email: supplier.email || row.email || "",
      };
      const before = {
        erpId: supplier.erpId,
        eligibility: supplier.eligibility,
        holdReason: supplier.holdReason,
        businessSize: supplier.businessSize,
        socioeconomic: strings(supplier.socioeconomic),
        commodityCodes: strings(supplier.commodityCodes),
        email: supplier.email,
      };
      if (JSON.stringify(before) === JSON.stringify(next)) continue;
      changed++;
      await tx.supplier.update({ where: { id: supplier.id }, data: next });
      if (supplier.eligibility !== eligibility)
        await eligibilityChanged(tx, account, supplier, eligibility);
      await audit(tx, account, "SUPPLIER_ERP_UPDATE", "Supplier", supplier.id, before, next);
    }
    await tx.supplier.updateMany({
      where: { id: { in: matched } },
      data: {
        erpSyncedAt: now,
        statusSource: source.label,
        statusVerifiedOn: asDate(dateOnly(now)),
      },
    });
    if (!changed && matched.length && !only)
      await audit(tx, account, "SUPPLIERS_CHECKED", "Supplier", matched[0]!, undefined, {
        matched: matched.length,
      });
    return {
      ok: true,
      message: `${matched.length} of ${suppliers.length} suppliers matched in the ${source.label}; ${changed} changed.`,
      data: { matched: matched.length, changed },
    };
  });
}

/**
 * Uses a past PO line as a BOM line's price: looks the PO up in the PO history source (outside
 * the database transaction, since it may be a web request), records it as a PO history price
 * and selects it. The PO's supplier is added if the team doesn't have it yet.
 */
async function applyPoPrice(user: User, payload: unknown): Promise<ActionResult> {
  const input = z
    .object({
      bomItemId: id,
      expectedVersion: version,
      partNumber: required(120),
      poNumber: required(120),
      poLine: text(40).default(""),
    })
    .strict()
    .parse(payload);
  const history = await poHistory(new URLSearchParams({ part: input.partNumber }));
  const po = history.prices.find(
    (row) => row.poNumber === input.poNumber && row.poLine === input.poLine,
  );
  if (!po) throw new AppError(`That PO isn't in the ${history.source.label} for this part.`, 404);
  return serializable(async (tx) => {
    const account = await currentAccount(tx, user);
    const item = await tx.bomItem.findUnique({ where: { id: input.bomItemId } });
    if (!item || !(await quotedLines(tx, [item.bomId])).has(item.id))
      throw new AppError("Select a purchased BOM line.");
    if (item.partNumber.toUpperCase() !== input.partNumber.toUpperCase())
      throw new AppError("That PO is for a different part.");
    const reference = `PO ${po.poNumber}${po.poLine ? `-${po.poLine}` : ""}`;
    const supplier =
      (await tx.supplier.findFirst({
        where: { name: { equals: po.supplier, mode: "insensitive" } },
      })) ??
      (await tx.supplier.create({
        data: {
          name: po.supplier,
          email: "",
          commodityCodes: item.commodityCode ? [item.commodityCode] : [],
          eligibility: "ELIGIBLE",
          evidenceNote: `Added from ${reference} in the ${history.source.label}.`,
        },
      }));
    const clauses = strings(item.qualityClauses);
    const existing = (
      await tx.quote.findMany({
        where: {
          kind: "HISTORICAL",
          quoteNumber: reference,
          partNumber: item.partNumber,
          revision: item.revision,
          supplierId: supplier.id,
        },
      })
    ).find((quote) => strings(quote.qualityClauses).join("|") === clauses.join("|"));
    const quoteId =
      existing?.id ??
      String(
        (
          await execute(tx, account, "recordQuote", {
            supplierId: supplier.id,
            partNumber: item.partNumber,
            revision: item.revision,
            qualityClauses: clauses,
            quoteNumber: reference,
            validThrough: po.poDate,
            currency: po.currency,
            leadTimeDays: 0,
            kind: "HISTORICAL",
            moq: "1",
            tiers: [{ min: "1", max: null, unitPrice: po.unitPrice }],
            nre: "0",
            tooling: "0",
            packaging: "0",
            freight: "0",
            otherCharges: "0",
            evidenceReference:
              po.quoteFileUrl ??
              `${reference} in the ${history.source.label}${po.quoteReference ? ` · ${po.quoteReference}` : ""}`,
          })
        ).data?.quoteId,
      );
    const result = await execute(tx, account, "selectSource", {
      bomItemId: item.id,
      quoteId,
      expectedVersion: input.expectedVersion,
      reason: `${reference}, ${po.quantity} units at ${po.unitPrice} ${po.currency} on ${po.poDate}.`,
      sourcingBasis: "HISTORICAL",
      exceptionsNote: item.exceptionsNote ?? "",
    });
    return { ...result, message: `${reference} price used for ${item.partNumber}.` };
  });
}
