/**
 * Outside data the workbench reads but never writes: the parts list, BOM structures and PO
 * price history. Each comes from a data source set by the server's settings (see
 * docs/DATA_SOURCES.md): built-in demo data, an internal web address, or off.
 */

export type DataSourceId = "parts" | "bom" | "poHistory" | "suppliers";
export type DataSourceMode = "demo" | "connected" | "off";

export type DataSourceStatus = {
  id: DataSourceId;
  /** What people call it, e.g. the name of the data mart. Set by the server's settings. */
  label: string;
  mode: DataSourceMode;
};

/** One part from the parts list. */
export type PartMatch = {
  partNumber: string;
  revision: string;
  description: string;
  /** Given when the parts list has them, so a line added by hand is filled in too. */
  makeBuy?: "MAKE" | "BUY";
  commodityCode?: string;
  manufacturer?: string;
  manufacturerPartNumber?: string;
  qualityClauses?: string[];
};

/** One line of a BOM structure. The top-level part is the line whose parent is null. */
export type SourceBomLine = {
  partNumber: string;
  revision: string;
  description: string;
  parentPartNumber: string | null;
  /** Units per one of its parent, as a decimal string. */
  quantityPer: string;
  makeBuy: "MAKE" | "BUY";
  commodityCode?: string;
  manufacturer?: string;
  manufacturerPartNumber?: string;
  /** Quality clauses the ERP requires on this part. */
  qualityClauses?: string[];
};

export type SourceBom = {
  partNumber: string;
  revision: string;
  description: string;
  lines: SourceBomLine[];
};

/** One purchase order line that bought the part. */
export type PoPrice = {
  poNumber: string;
  poLine: string;
  /** YYYY-MM-DD */
  poDate: string;
  supplier: string;
  quantity: string;
  /** Decimal string in `currency`. */
  unitPrice: string;
  currency: string;
  /** A link to the supplier quote attached to the PO, when the source has one. */
  quoteFileUrl: string | null;
  /** The quote's number or name as the source records it. */
  quoteReference: string;
};

/** The latest purchase orders for one of several parts. */
export type PartPo = PoPrice & { partNumber: string };

/** A supplier as the ERP has it. Contacts are kept in the workbench. */
export type SourceSupplier = {
  /** The ERP's supplier number. */
  supplierId: string;
  name: string;
  businessSize: "SMALL" | "OTHER_THAN_SMALL" | "UNKNOWN";
  socioeconomic: string[];
  /** OK: okay to quote. HOLD: on hold. */
  status: "OK" | "HOLD";
  holdReason: string;
  commodityCodes?: string[];
  email?: string;
};

export type DataSourcesResponse = { sources: DataSourceStatus[] };
export type PartsResponse = { source: DataSourceStatus; parts: PartMatch[] };
export type BomResponse = { source: DataSourceStatus; bom: SourceBom | null };
export type PoHistoryResponse = { source: DataSourceStatus; prices: PoPrice[] };
export type LastPosResponse = { source: DataSourceStatus; pos: PartPo[] };
