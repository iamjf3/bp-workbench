import type {
  AgreementOption,
  Bom,
  CommodityGroup,
  Proposal,
  Quote,
  Rfq,
  Review,
  Role,
  Supplier,
} from "./contracts";

/** One proposal's complete record, read in one consistent snapshot, for its audit package. */
export type AuditSnapshot = {
  generatedAt: string;
  generatedBy: { id: string; name: string; role: Role };
  /**
   * COMPLETE for a manager. WORKING for an analyst: the change history holds only their own
   * actions, as in the rest of the workbench, and the package says so.
   */
  scope: "COMPLETE" | "WORKING";
  proposal: Proposal & {
    ownerName: string | null;
    contract: { number: string; name: string; customer: string } | null;
  };
  boms: (Bom & {
    createdAt: string;
    updatedAt: string;
    assigneeName: string | null;
    lastEditedByName: string | null;
    /** Line number in BOM order, by item id. */
    positions: Record<string, number>;
  })[];
  /** Every quote, LTA price and historical price for a part on these BOMs, chosen or not. */
  quotes: Quote[];
  suppliers: Supplier[];
  agreements: AgreementOption[];
  rfqs: Rfq[];
  reviews: (Review & { requestedByName: string | null; reviewerName: string | null })[];
  commodityGroups: CommodityGroup[];
  notes: { at: string; author: string; text: string }[];
  activity: { at: string; actor: string; summary: string }[];
  audit: {
    id: string;
    at: string;
    actor: string;
    action: string;
    entityType: string;
    entityId: string;
    reason: string;
    before: unknown;
    after: unknown;
  }[];
  users: { id: string; name: string; role: Role }[];
  /** Anything the snapshot had to leave out, said plainly in the package. */
  limits: string[];
};
