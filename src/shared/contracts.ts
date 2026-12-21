import type { LineRole } from "@/domain/procurement";
import type { SourcingRules } from "./sourcingRules";
/** What a person may do: approve, configure and manage people take MANAGER. */
export type Role = "ANALYST" | "MANAGER";
/**
 * The views the app can show. A team role points at one; today everyone uses the B&P view. A new
 * function such as program manager gets an entry here and a page of its own.
 */
export const VIEWS = { bp: "B&P workbench" } as const;
export type ViewId = keyof typeof VIEWS;
export const isViewId = (value: string): value is ViewId => Object.hasOwn(VIEWS, value);
/** A person's function on the team (B&P, program manager…). It picks their view. */
export type TeamRole = { id: string; name: string; view: string; active: boolean; order: number };
export type User = {
  id: string;
  name: string;
  email: string;
  role: Role;
  teamRoleId: string;
  /** The team role's name, such as "B&P". */
  teamRole: string;
  view: string;
};
/** A person as a manager sees them on the People page, including those turned off. */
export type Person = User & { active: boolean };
export type Contract = { id: string; number: string; name: string; customer: string };
export type Proposal = {
  id: string;
  number: string;
  name: string;
  customer: string;
  contractId: string | null;
  ownerId: string | null;
  /** Null until it is set, for a proposal started on the tracker without a due date. */
  materialDueDate: string | null;
  kickoffDate: string | null;
  completedDate: string | null;
  category: string;
  /** Entered by hand, or taken from the top-level parts of its BOMs. */
  partNumber: string;
  /** What is still to be filled in before the proposal is fully described. */
  missing: string[];
  tier: { code: string; label: string; color: string } | null;
  latestNote: { text: string; author: string; at: string } | null;
  bidType: string;
  status: "DRAFT" | "SOURCING" | "IN_REVIEW" | "COMPLETE";
  version: number;
  createdAt: string;
  updatedAt: string;
  notes: string;
  /** The solicitation (RFP or RFQ) number or document reference. */
  solicitationReference: string;
  /** The date pricing was frozen for this proposal; checks of quote validity use it. */
  pricingAsOf: string | null;
  submittedOn: string | null;
  submissionReference: string;
  /** Whether the delivered items need packaging quoted. */
  packagingRequired: boolean;
};
export type BomItem = {
  id: string;
  partNumber: string;
  description: string;
  revision: string;
  manufacturer: string;
  manufacturerPartNumber: string;
  commodityCode: string;
  sourceType: "MAKE" | "BUY";
  parentId: string | null;
  level: number;
  quantity: string;
  qualityClauses: string[];
  selectedQuoteId: string | null;
  selectionReason: string;
  sourcingBasis: SourcingBasis | "";
  analysisMethod: AnalysisMethod | "";
  /** The comparison made and the conclusion that the price is fair and reasonable. */
  analysisNote: string;
  /** Where a sole, single or directed source justification and its approval are kept. */
  justificationReference: string;
  /** The supplier's exceptions or notes for this line. */
  exceptionsNote?: string;
  /** A Buy part whose own parts are quoted instead of it. */
  buyComponents?: boolean;
  /** What the line is for sourcing (see domain/procurement.ts). */
  role?: LineRole;
  /** For an INCLUDED line: the bought part it comes with. */
  includedIn?: string | null;
  coverage:
    | "MAKE"
    | "INCLUDED"
    | "COMPONENTS"
    | "UNPRICED"
    | "QUOTE"
    | "LTA"
    | "HISTORICAL"
    | "ESTIMATE";
  selectedCost: string | null;
  recommendedQuoteId: string | null;
};
export type Bom = {
  id: string;
  proposalId: string;
  number: string;
  name: string;
  quantity: string;
  assigneeId: string | null;
  status: "DRAFT" | "SOURCING" | "IN_REVIEW" | "COMPLETE";
  version: number;
  items: BomItem[];
  completion: number;
  materialTotal: string;
  currency: string | null;
  lastEditedById: string | null;
  /** The total proposal price for this configuration, entered for the small business plan. */
  proposalAmount: string | null;
  goalMethod: string;
  sourceMethod: string;
  quoteCoverage: number;
  historicalCoverage: number;
};
export type Supplier = {
  id: string;
  name: string;
  email: string;
  contactName: string;
  extraEmails: string[];
  ccEmails: string[];
  /** The ERP's supplier number, once matched. Its size, status and hold then come from there. */
  erpId: string;
  erpSyncedAt: string | null;
  holdReason: string;
  commodityCodes: string[];
  eligibility: "ELIGIBLE" | "ON_HOLD" | "NOT_VERIFIED";
  /** The one company packaging is quoted with. */
  packagingCompany: boolean;
  strategy: "GROW" | "MAINTAIN" | "EXIT";
  evidenceNote: string;
  /** Size under the NAICS code that applies to the work, from the supplier's representation. */
  businessSize: BusinessSize;
  /** Socioeconomic statuses the supplier represents or is certified for. */
  socioeconomic: Socioeconomic[];
  uei: string;
  naics: string;
  /** Where the size and status come from, for example a SAM.gov representation or an SBA certificate. */
  statusSource: string;
  /** When someone last checked that source. */
  statusVerifiedOn: string | null;
  exclusionResult: ExclusionResult;
  exclusionCheckedOn: string | null;
  exclusionReference: string;
};
export const EXCLUSION_RESULTS = ["NOT_CHECKED", "NO_EXCLUSIONS", "ACTIVE_EXCLUSION"] as const;
export type ExclusionResult = (typeof EXCLUSION_RESULTS)[number];
/** How a BOM line was priced, in the team's words. Sole, single and directed sources are "restricted". */
export const SOURCING_BASES = {
  COMPETITIVE: "Competitive quotes",
  SINGLE_SOURCE: "One supplier quoted",
  SOLE_SOURCE: "Only one supplier makes it",
  DIRECTED_SOURCE: "Customer-directed source",
  LTA: "Price agreement",
  CATALOG: "Catalog price",
  HISTORICAL: "PO history",
  ESTIMATE: "Estimate from a similar part",
} as const;
export type SourcingBasis = keyof typeof SOURCING_BASES;
/** Price analysis techniques, after FAR 15.404-1(b)(2). */
export const ANALYSIS_METHODS = {
  QUOTE_COMPARISON: "Comparison of quotes received",
  PRIOR_PRICE: "Comparison with prior prices paid or proposed",
  CATALOG_MARKET: "Comparison with catalog, published or market prices",
  MARKET_RESEARCH: "Comparison with prices found in market research",
  PARAMETRIC: "Parametric estimate or rough yardstick",
  INDEPENDENT_ESTIMATE: "Comparison with an independent estimate",
  COST_ANALYSIS: "Cost analysis of the supplier's cost data",
  LTA_PRICE: "Price set by a long-term agreement already found reasonable",
} as const;
export type AnalysisMethod = keyof typeof ANALYSIS_METHODS;
export type BusinessSize = "SMALL" | "OTHER_THAN_SMALL" | "UNKNOWN";
export const SOCIOECONOMIC = [
  "VOSB",
  "SDVOSB",
  "HUBZONE",
  "SDB",
  "WOSB",
  "ANC",
  "INDIAN_TRIBE",
  "HBCU_MI",
] as const;
export type Socioeconomic = (typeof SOCIOECONOMIC)[number];
/** Commodity codes reported together as one line of the small business plan. */
export type CommodityGroup = {
  id: string;
  name: string;
  codes: string[];
  position: number;
  version: number;
  updatedAt: string;
  updatedBy: string | null;
};
export type PriceTier = { min: string; max: string | null; unitPrice: string };
export type Quote = {
  id: string;
  supplierId: string;
  partNumber: string;
  revision: string;
  qualityClauses: string[];
  quoteNumber: string;
  validThrough: string;
  currency: string;
  leadTimeDays: number;
  kind: "QUOTE" | "LTA" | "HISTORICAL" | "ESTIMATE";
  moq: string;
  tiers: PriceTier[];
  nre: string;
  tooling: string;
  packaging: string;
  freight: string;
  otherCharges: string;
  /** Sold in packs of this many units. Purchases round up to whole packs. */
  packQuantity?: number | null;
  /** The price of one pack. When given, it sets the unit price instead of the ranges. */
  packCost?: string | null;
  /** Tariff per unit. */
  tariffEach?: string;
  /** One-time charges listed on their own in the standard BOM template. */
  base?: string;
  pcb?: string;
  solder?: string;
  stencils?: string;
  waveRouter?: string;
  pallet?: string;
  evidenceReference: string;
  /** The date on the supplier's document. */
  issuedDate: string | null;
  /** When the supplier's response arrived. receivedAt is when it was entered here. */
  supplierReceivedOn: string | null;
  priorReasonablenessReference: string;
  receivedAt: string;
  createdById: string;
  agreementId: string | null;
};
export type Category = { id: string; name: string; color: string; archived: boolean };
/** A long-term agreement, as listed when recording an agreement price. */
export type AgreementOption = {
  id: string;
  supplier: string;
  partNumbers: string[];
  signedDate: string;
  expiresDate: string | null;
  fileRef: string;
  program?: string;
  /** Whether it's an LTA; otherwise it's a price agreement. */
  lta: boolean;
};
export type RfqItem = {
  id: string;
  partNumber: string;
  revision: string;
  qualityClauses: string[];
  quantities: string[];
  supplierIds: string[];
  bomItemIds: string[];
};
export type Rfq = {
  id: string;
  number: string;
  status: "DRAFT" | "EXPORTED" | "CLOSED";
  version: number;
  createdById: string;
  createdAt: string;
  responseDueDate: string;
  requestedValidThrough: string;
  askReturnDate: boolean;
  items: RfqItem[];
};
export type Review = {
  id: string;
  bomId: string;
  bomVersion: number;
  requestedById: string;
  reviewerId: string | null;
  status: "PENDING" | "PASSED" | "RETURNED" | "STALE";
  notes: string;
  createdAt: string;
  decidedAt: string | null;
};
export type Notification = {
  id: string;
  title: string;
  message: string;
  read: boolean;
  createdAt: string;
  entityId: string | null;
};
export type AuditEntry = {
  id: string;
  actor: string;
  action: string;
  entityType: string;
  entityId: string;
  reason: string;
  createdAt: string;
};
export type Workspace = {
  user: User;
  users: User[];
  teamRoles: TeamRole[];
  /** Everyone, including people turned off. Managers only; empty for others. */
  people: Person[];
  /** "choose": people pick themselves; "header": single sign-on names them. */
  identityMode: "choose" | "header";
  contracts: Contract[];
  proposals: Proposal[];
  categories: Category[];
  agreements: AgreementOption[];
  boms: Bom[];
  suppliers: Supplier[];
  commodityGroups: CommodityGroup[];
  packaging: PackagingRequest[];
  quotes: Quote[];
  rfqs: Rfq[];
  reviews: Review[];
  notifications: Notification[];
  audit: AuditEntry[];
  /** RFQ email wording, long-lead parts, supplier recommendations and how long quotes are kept. */
  sourcingRules: SourcingRules;
  /** Each person's color on the tracker, by user id. */
  colors: Record<string, string>;
  /** Changes whenever anyone saves anything; compare with GET /api/changes to stay current. */
  changes: string;
};
export const DIMENSION_UNITS = ["IN", "CM"] as const;
export const WEIGHT_UNITS = ["LB", "KG"] as const;
/** What we can give the packaging company for a part. */
export const PACKAGING_BASES = ["DIMENSIONS", "PART_NUMBER_ONLY"] as const;
/** Ways the team gets dimensions the packaging company asked for. */
export const FOLLOW_UP_METHODS = [
  "SUPPLIER_PUSHBACK",
  "CONTACTED_ENGINEERING",
  "CHECKED_DRAWING",
  "MEASURED_PART",
  "ASKED_CUSTOMER",
  "OTHER",
] as const;
export type FollowUp = {
  at: string;
  by: string;
  method: (typeof FOLLOW_UP_METHODS)[number];
  note: string;
};
export type TierPrice = { quantity: string; unitPrice: string };
/**
 * A packaging quote request for one delivered part on a proposal. It covers every BOM's quantity,
 * so the proposal's packaging goes out once.
 */
export type PackagingRequest = {
  id: string;
  proposalId: string;
  partNumber: string;
  revision: string;
  supplierId: string;
  basis: (typeof PACKAGING_BASES)[number];
  length: string | null;
  width: string | null;
  height: string | null;
  dimensionUnit: (typeof DIMENSION_UNITS)[number];
  weight: string | null;
  weightUnit: (typeof WEIGHT_UNITS)[number];
  dimensionsSource: string;
  /** The packaging standard to quote to, such as a named specification or "the highest standard". */
  standard: string;
  responseDueDate: string;
  requestedValidThrough: string;
  notes: string;
  status: "REQUESTED" | "EXPORTED" | "NEEDS_DIMENSIONS" | "QUOTED";
  exportedAt: string | null;
  pushbackNote: string;
  followUps: FollowUp[];
  tierPrices: TierPrice[];
  setupCharge: string | null;
  currency: string | null;
  leadTimeDays: number | null;
  quoteValidThrough: string | null;
  quoteReference: string;
  quotedAt: string | null;
  createdById: string;
  version: number;
  updatedAt: string;
};
export type ActionResult = { ok: boolean; message: string; data?: Record<string, unknown> };
