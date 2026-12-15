export type Role = "ANALYST" | "MANAGER";
export type User = { id: string; name: string; email: string; role: Role };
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
  coverage: "MAKE" | "UNPRICED" | "QUOTE" | "LTA" | "HISTORICAL";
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
  quoteCoverage: number;
  historicalCoverage: number;
};
export type Supplier = {
  id: string;
  name: string;
  email: string;
  commodityCodes: string[];
  eligibility: "ELIGIBLE" | "ON_HOLD" | "NOT_VERIFIED";
  strategy: "GROW" | "MAINTAIN" | "EXIT";
  evidenceNote: string;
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
  kind: "QUOTE" | "LTA" | "HISTORICAL";
  moq: string;
  tiers: PriceTier[];
  nre: string;
  tooling: string;
  packaging: string;
  freight: string;
  otherCharges: string;
  evidenceReference: string;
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
  contracts: Contract[];
  proposals: Proposal[];
  categories: Category[];
  agreements: AgreementOption[];
  boms: Bom[];
  suppliers: Supplier[];
  quotes: Quote[];
  rfqs: Rfq[];
  reviews: Review[];
  notifications: Notification[];
  audit: AuditEntry[];
  /** Changes whenever anyone saves anything; compare with GET /api/changes to stay current. */
  changes: string;
};
export type ActionResult = { ok: boolean; message: string; data?: Record<string, unknown> };
