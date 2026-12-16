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
  type PackagingRequest,
  type Quote,
  type Socioeconomic,
  type Supplier,
} from "@/shared/contracts";
import { hierarchyLevel } from "@/domain/sourcing";
import { compatibleQuote, quoteCost, recommendQuote } from "@/domain/commercial";

export const dateOnly = (value: Date) => value.toISOString().slice(0, 10);
export const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
export function supplierDto(value: DbSupplier): Supplier {
  return {
    id: value.id,
    name: value.name,
    email: value.email,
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
    evidenceReference: value.evidenceReference,
    issuedDate: value.issuedDate && dateOnly(value.issuedDate),
    supplierReceivedOn: value.supplierReceivedOn && dateOnly(value.supplierReceivedOn),
    priorReasonablenessReference: value.priorReasonablenessReference,
    receivedAt: value.receivedAt.toISOString(),
    createdById: value.createdById,
    agreementId: value.agreementId,
  };
}
type DbPackaging = Prisma.PackagingRequestGetPayload<{
  include: { bomItem: { select: { bomId: true; bom: { select: { proposalId: true } } } } };
}>;
export const PACKAGING_INCLUDE = {
  bomItem: { select: { bomId: true, bom: { select: { proposalId: true } } } },
} as const;
export function packagingDto(value: DbPackaging): PackagingRequest {
  return {
    id: value.id,
    proposalId: value.bomItem.bom.proposalId,
    bomId: value.bomItem.bomId,
    bomItemId: value.bomItemId,
    supplierId: value.supplierId,
    height: value.height.toString(),
    heightUnit: value.heightUnit === "CM" ? "CM" : "IN",
    weight: value.weight.toString(),
    weightUnit: value.weightUnit === "KG" ? "KG" : "LB",
    standard: value.standard,
    responseDueDate: dateOnly(value.responseDueDate),
    requestedValidThrough: dateOnly(value.requestedValidThrough),
    notes: value.notes,
    status:
      value.status === "QUOTED" ? "QUOTED" : value.status === "EXPORTED" ? "EXPORTED" : "REQUESTED",
    exportedAt: value.exportedAt?.toISOString() ?? null,
    unitPrice: value.unitPrice?.toString() ?? null,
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
): BomItem {
  const base = {
    id: value.id,
    partNumber: value.partNumber,
    description: value.description,
    revision: value.revision,
    manufacturer: value.manufacturer,
    manufacturerPartNumber: value.manufacturerPartNumber,
    commodityCode: value.commodityCode,
    sourceType: value.sourceType,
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
    coverage: value.sourceType === "MAKE" ? "MAKE" : cost ? selected!.kind : "UNPRICED",
    selectedCost: value.sourceType === "BUY" ? cost?.total || null : null,
    recommendedQuoteId:
      value.sourceType === "BUY"
        ? recommendQuote(quotes, base, base.quantity, suppliers, asOf)?.id || null
        : null,
  };
}
