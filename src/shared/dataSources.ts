/**
 * Outside data the workbench reads but never writes: the parts list, BOM structures and PO
 * price history. Each comes from a data source set by the server's settings (see
 * docs/DATA_SOURCES.md): built-in demo data, an internal web address, or off.
 */

export type DataSourceId = "parts" | "bom" | "poHistory";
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

export type DataSourcesResponse = { sources: DataSourceStatus[] };
export type PartsResponse = { source: DataSourceStatus; parts: PartMatch[] };
export type BomResponse = { source: DataSourceStatus; bom: SourceBom | null };
export type PoHistoryResponse = { source: DataSourceStatus; prices: PoPrice[] };
