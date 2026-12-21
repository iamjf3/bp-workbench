import type {
  BomItem as DbItem,
  Prisma,
  Quote as DbQuote,
  Supplier as DbSupplier,
} from "@prisma/client";
import {
  ANALYSIS_METHODS,
  EXCLUSION_RESULTS,
  SOCIOECONOMIC,
  SOURCING_BASES,
  type AnalysisMethod,
  type ExclusionResult,
  type SourcingBasis,
  type BomItem,
  DIMENSION_UNITS,
  FOLLOW_UP_METHODS,
  PACKAGING_BASES,
  WEIGHT_UNITS,
  type FollowUp,
  type PackagingRequest,
  type TierPrice,
  type Quote,
  type Socioeconomic,
  type Supplier,
} from "@/shared/contracts";
import { hierarchyLevel } from "@/domain/sourcing";
import { lineRoles } from "@/domain/procurement";
import { compatibleQuote, quoteCost, recommendQuote } from "@/domain/commercial";

export const dateOnly = (value: Date) => value.toISOString().slice(0, 10);
export const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
export function supplierDto(value: DbSupplier): Supplier {
  return {
    id: value.id,
    name: value.name,
    email: value.email,
    contactName: value.contactName,
    extraEmails: strings(value.extraEmails),
    ccEmails: strings(value.ccEmails),
    erpId: value.erpId,
    erpSyncedAt: value.erpSyncedAt?.toISOString() ?? null,
    holdReason: value.holdReason,
    commodityCodes: strings(value.commodityCodes),
    eligibility: value.eligibility,
    packagingCompany: value.packagingCompany,
    strategy: value.strategy,
    evidenceNote: value.evidenceNote,
    businessSize: value.businessSize,
    socioeconomic: strings(value.socioeconomic).filter((item): item is Socioeconomic =>
      (SOCIOECONOMIC as readonly string[]).includes(item),
    ),
    uei: value.uei,
    naics: value.naics,
    statusSource: value.statusSource,
    statusVerifiedOn: value.statusVerifiedOn && dateOnly(value.statusVerifiedOn),
    exclusionResult: (EXCLUSION_RESULTS as readonly string[]).includes(value.exclusionResult)
      ? (value.exclusionResult as ExclusionResult)
      : "NOT_CHECKED",
    exclusionCheckedOn: value.exclusionCheckedOn && dateOnly(value.exclusionCheckedOn),
    exclusionReference: value.exclusionReference,
  };
}
export function quoteDto(value: DbQuote): Quote {
  return {
    id: value.id,
    supplierId: value.supplierId,
    partNumber: value.partNumber,
    revision: value.revision,
    qualityClauses: strings(value.qualityClauses),
    quoteNumber: value.quoteNumber,
    validThrough: dateOnly(value.validThrough),
    currency: value.currency,
    leadTimeDays: value.leadTimeDays,
    kind: value.kind,
    moq: value.moq.toString(),
    tiers: value.tiers as unknown as Quote["tiers"],
    nre: value.nre.toString(),
    tooling: value.tooling.toString(),
    packaging: value.packaging.toString(),
    freight: value.freight.toString(),
    otherCharges: value.otherCharges.toString(),
    packQuantity: value.packQuantity,
    packCost: value.packCost?.toString() ?? null,
    tariffEach: value.tariffEach.toString(),
    base: value.base.toString(),
    pcb: value.pcb.toString(),
    solder: value.solder.toString(),
    stencils: value.stencils.toString(),
    waveRouter: value.waveRouter.toString(),
    pallet: value.pallet.toString(),
    evidenceReference: value.evidenceReference,
    issuedDate: value.issuedDate && dateOnly(value.issuedDate),
    supplierReceivedOn: value.supplierReceivedOn && dateOnly(value.supplierReceivedOn),
    priorReasonablenessReference: value.priorReasonablenessReference,
    receivedAt: value.receivedAt.toISOString(),
    createdById: value.createdById,
    agreementId: value.agreementId,
  };
}
type DbPackaging = Prisma.PackagingRequestGetPayload<object>;
const STATUSES = ["REQUESTED", "EXPORTED", "NEEDS_DIMENSIONS", "QUOTED"] as const;
function pick<T extends string>(values: readonly T[], value: unknown, fallback: T): T {
  return values.includes(value as T) ? (value as T) : fallback;
}
function followUps(value: unknown): FollowUp[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) =>
    entry && typeof entry === "object"
      ? [
          {
            at: String((entry as FollowUp).at ?? ""),
            by: String((entry as FollowUp).by ?? ""),
            method: pick(FOLLOW_UP_METHODS, (entry as FollowUp).method, "OTHER"),
            note: String((entry as FollowUp).note ?? ""),
          },
        ]
      : [],
  );
}
function tierPrices(value: unknown): TierPrice[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) =>
    entry && typeof entry === "object" && "quantity" in entry && "unitPrice" in entry
      ? [{ quantity: String(entry.quantity), unitPrice: String(entry.unitPrice) }]
      : [],
  );
}
export function packagingDto(value: DbPackaging): PackagingRequest {
  return {
    id: value.id,
    proposalId: value.proposalId,
    partNumber: value.partNumber,
    revision: value.revision,
    supplierId: value.supplierId,
    basis: pick(PACKAGING_BASES, value.basis, "DIMENSIONS"),
    length: value.length?.toString() ?? null,
    width: value.width?.toString() ?? null,
    height: value.height?.toString() ?? null,
    dimensionUnit: pick(DIMENSION_UNITS, value.dimensionUnit, "IN"),
    weight: value.weight?.toString() ?? null,
    weightUnit: pick(WEIGHT_UNITS, value.weightUnit, "LB"),
    dimensionsSource: value.dimensionsSource,
    standard: value.standard,
    responseDueDate: dateOnly(value.responseDueDate),
    requestedValidThrough: dateOnly(value.requestedValidThrough),
    notes: value.notes,
    status: pick(STATUSES, value.status, "REQUESTED"),
    exportedAt: value.exportedAt?.toISOString() ?? null,
    pushbackNote: value.pushbackNote,
    followUps: followUps(value.followUps),
    tierPrices: tierPrices(value.tierPrices),
    setupCharge: value.setupCharge?.toFixed(2) ?? null,
    currency: value.currency,
    leadTimeDays: value.leadTimeDays,
    quoteValidThrough: value.quoteValidThrough && dateOnly(value.quoteValidThrough),
    quoteReference: value.quoteReference,
    quotedAt: value.quotedAt?.toISOString() ?? null,
    createdById: value.createdById,
    version: value.version,
    updatedAt: value.updatedAt.toISOString(),
  };
}
export function itemDto(
  value: DbItem,
  items: DbItem[],
  quotes: Quote[],
  suppliers: Supplier[],
  /** Already worked out by the caller, for a large BOM. */
  level?: number,
  /** The date validity is judged on: today, or a proposal's pricing date in its audit snapshot. */
  asOf = new Date(),
  roles = lineRoles(items),
): BomItem {
  const { role, includedIn } = roles.get(value.id)!;
  const quoted = role === "QUOTED";
  const base = {
    id: value.id,
    partNumber: value.partNumber,
    description: value.description,
    revision: value.revision,
    manufacturer: value.manufacturer,
    manufacturerPartNumber: value.manufacturerPartNumber,
    commodityCode: value.commodityCode,
    sourceType: value.sourceType,
    buyComponents: value.buyComponents,
    role,
    includedIn: includedIn && (items.find((item) => item.id === includedIn)?.partNumber ?? null),
    parentId: value.parentId,
    level: level ?? hierarchyLevel(value.id, items),
    quantity: value.quantity.toString(),
    qualityClauses: strings(value.qualityClauses),
    selectedQuoteId: value.selectedQuoteId,
    selectionReason: value.selectionReason,
    sourcingBasis: (value.sourcingBasis in SOURCING_BASES ? value.sourcingBasis : "") as
      | SourcingBasis
      | "",
    analysisMethod: (value.analysisMethod in ANALYSIS_METHODS ? value.analysisMethod : "") as
      | AnalysisMethod
      | "",
    analysisNote: value.analysisNote,
    justificationReference: value.justificationReference,
    exceptionsNote: value.exceptionsNote,
  };
  const selected = quotes.find((quote) => quote.id === value.selectedQuoteId);
  const valid =
    selected &&
    compatibleQuote(selected, base, asOf) &&
    suppliers.some(
      (supplier) => supplier.id === selected.supplierId && supplier.eligibility === "ELIGIBLE",
    );
  const cost = valid ? quoteCost(selected, base.quantity) : null;
  return {
    ...base,
    coverage: role !== "QUOTED" ? role : cost ? selected!.kind : "UNPRICED",
    selectedCost: quoted ? cost?.total || null : null,
    recommendedQuoteId: quoted
      ? recommendQuote(quotes, base, base.quantity, suppliers, asOf)?.id || null
      : null,
  };
}
