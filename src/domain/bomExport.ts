/**
 * The BOM download: a "BOM Hierarchy" tab in the standard costed-BOM template's column order,
 * and a "Planning BOM" tab with a cost line per top-level assembly and where the material money
 * comes from: quotes (and agreements), PO history, or estimates from similar parts.
 * Everything comes from the BOM, its selected sources and the proposal's packaging prices.
 */
import { isQuoted } from "./procurement";
import type {
  Bom,
  BomItem,
  PackagingRequest,
  Proposal,
  Quote,
  Rfq,
  Supplier,
} from "../shared/contracts";
import { quoteBreakdown, undatedPrice, type QuoteBreakdown } from "./commercial";
import { packagingTotal, unitPriceFor } from "./packaging";
import { cents } from "./smallBusiness";
import { createWorkbook, type Cell, type CellStyle, type Column } from "./xlsx";

type Key =
  | "endPart"
  | "sort"
  | "endRevision"
  | "indent"
  | "part"
  | "description"
  | "revision"
  | "makeBuy"
  | "unit"
  | "perTop"
  | "commodity"
  | "shelfLifeType"
  | "shelfLifeDays"
  | "extended"
  | "unitCost"
  | "moq"
  | "moqQuantity"
  | "packCost"
  | "packQuantity"
  | "packs"
  | "extendedPrice"
  | "excess"
  | "base"
  | "pcb"
  | "solder"
  | "stencils"
  | "waveRouter"
  | "pallet"
  | "nre"
  | "tariffEach"
  | "tariffExtended"
  | "additional"
  | "totalCost"
  | "leadWeeks"
  | "notes"
  | "quoteNumber"
  | "validity"
  | "vendorStatus"
  | "basis"
  | "anc"
  | "sb"
  | "sdb"
  | "hbcu"
  | "hubzone"
  | "sdvosb"
  | "vosb"
  | "wosb"
  | "competition"
  | "quoteRequested";

/** The BOM tab's columns, in order. Change a heading here and the download follows. */
export const BOM_COLUMNS: {
  key: Key;
  header: string;
  width: number;
  style?: CellStyle;
  hidden?: boolean;
}[] = [
  { key: "endPart", header: "End Part", width: 18 },
  { key: "sort", header: "Sort Sequence", width: 9 },
  { key: "endRevision", header: "End Revision", width: 9 },
  { key: "indent", header: "Indent", width: 7 },
  { key: "part", header: "Component Part", width: 20 },
  { key: "description", header: "Component Description", width: 32 },
  { key: "revision", header: "Component Revision", width: 10 },
  { key: "makeBuy", header: "M/B", width: 6 },
  { key: "unit", header: "Unit of Measure", width: 8 },
  { key: "perTop", header: "Component Quantity", width: 11 },
  { key: "commodity", header: "Commodity", width: 12 },
  { key: "shelfLifeType", header: "Shelf Life Type", width: 10 },
  { key: "shelfLifeDays", header: "Shelf Life (Days)", width: 10 },
  { key: "extended", header: "Extended Quantity", width: 11 },
  { key: "unitCost", header: "Unit Cost", width: 12, style: "price" },
  { key: "moq", header: "MOQ", width: 9 },
  { key: "moqQuantity", header: "Total Quantity for MOQ", width: 12 },
  { key: "packCost", header: "Pack Cost", width: 11, style: "price", hidden: true },
  { key: "packQuantity", header: "Pack Quantity", width: 9, hidden: true },
  { key: "packs", header: "Total Number of Packs", width: 10, hidden: true },
  { key: "extendedPrice", header: "Total Extended Price", width: 14, style: "money" },
  { key: "excess", header: "Excess Material", width: 12, style: "money" },
  { key: "base", header: "Base", width: 10, style: "money" },
  { key: "pcb", header: "PCB", width: 10, style: "money" },
  { key: "solder", header: "Solder", width: 10, style: "money" },
  { key: "stencils", header: "Stencils", width: 10, style: "money" },
  { key: "waveRouter", header: "Wave/Router", width: 10, style: "money" },
  { key: "pallet", header: "Pallet", width: 10, style: "money" },
  { key: "nre", header: "NRE", width: 10, style: "money" },
  { key: "tariffEach", header: "Tariff Each", width: 10, style: "price" },
  { key: "tariffExtended", header: "Tariff Extended", width: 12, style: "money" },
  { key: "additional", header: "Additional Cost", width: 12, style: "money" },
  { key: "totalCost", header: "Total Cost", width: 14, style: "money" },
  { key: "leadWeeks", header: "Lead Time (Weeks)", width: 9 },
  { key: "notes", header: "Exceptions/Notes", width: 28 },
  { key: "quoteNumber", header: "Quote Number", width: 16 },
  { key: "validity", header: "Validity", width: 11 },
  { key: "vendorStatus", header: "Vendor Status", width: 9 },
  { key: "basis", header: "Quote/Historical/Estimate", width: 12 },
  { key: "anc", header: "ANC", width: 6 },
  { key: "sb", header: "SB", width: 6 },
  { key: "sdb", header: "SDB", width: 6 },
  { key: "hbcu", header: "HBCU", width: 6 },
  { key: "hubzone", header: "HUBZone", width: 8 },
  { key: "sdvosb", header: "Disabled Veteran", width: 9 },
  { key: "vosb", header: "Veteran", width: 8 },
  { key: "wosb", header: "Woman Owned", width: 8 },
  { key: "competition", header: "Competition", width: 13 },
  { key: "quoteRequested", header: "Quote Requested", width: 9 },
];

const COMPETITION: Record<string, string> = {
  COMPETITIVE: "Competitive",
  SOLE_SOURCE: "Sole source",
  SINGLE_SOURCE: "Single source",
  DIRECTED_SOURCE: "Directed",
  LTA: "LTA",
  CATALOG: "Catalog",
  HISTORICAL: "Historical",
};
/** Amounts that are usually empty are left blank rather than shown as 0.00. */
const amount = (value: string | undefined) => {
  const parsed = Number(value ?? 0);
  return parsed ? parsed : null;
};
const toCents = (value: string | null | undefined) => cents(value ?? "0") ?? 0n;
const fromCents = (value: bigint) => Number(value) / 100;
/** YYYY-MM-DD to MM/DD/YYYY. */
const usDate = (value: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return match ? `${match[2]}/${match[3]}/${match[1]}` : value;
};

export type BomExportLine = {
  item: BomItem;
  sort: number;
  level: number;
  root: BomItem;
  quote: Quote | null;
  cost: QuoteBreakdown | null;
  values: Record<Key, string | number | null>;
};

type Input = {
  proposal: Proposal;
  bom: Bom;
  quotes: Quote[];
  suppliers: Supplier[];
  rfqs: Rfq[];
  packaging: PackagingRequest[];
};

/** Lines in assembly order: each part followed by its subcomponents, by position. */
function ordered(items: BomItem[]): { item: BomItem; level: number; root: BomItem }[] {
  const children = new Map<string | null, BomItem[]>();
  const ids = new Set(items.map((item) => item.id));
  for (const item of items) {
    const parent = item.parentId && ids.has(item.parentId) ? item.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), item]);
  }
  const out: { item: BomItem; level: number; root: BomItem }[] = [];
  const visit = (item: BomItem, level: number, root: BomItem) => {
    out.push({ item, level, root });
    for (const child of children.get(item.id) ?? []) visit(child, level + 1, root);
  };
  for (const top of children.get(null) ?? []) visit(top, 0, top);
  return out;
}

export function bomExportLines({ bom, quotes, suppliers, rfqs }: Input): BomExportLine[] {
  const tops = Number(bom.quantity) || 1;
  const requested = new Set(rfqs.flatMap((rfq) => rfq.items.flatMap((item) => item.bomItemIds)));
  return ordered(bom.items).map(({ item, level, root }, index) => {
    const quote = isQuoted(item)
      ? (quotes.find((value) => value.id === item.selectedQuoteId) ?? null)
      : null;
    const cost = quote ? quoteBreakdown(quote, item.quantity) : null;
    const supplier = quote ? suppliers.find((value) => value.id === quote.supplierId) : undefined;
    const has = (status: string) =>
      supplier?.socioeconomic.includes(status as Supplier["socioeconomic"][number]) ? "X" : null;
    const additional = cost
      ? fromCents(
          toCents(cost.charges.tooling) +
            toCents(cost.charges.packaging) +
            toCents(cost.charges.freight) +
            toCents(cost.charges.otherCharges),
        ) || null
      : null;
    const values: Record<Key, string | number | null> = {
      endPart: root.partNumber,
      sort: index + 1,
      endRevision: root.revision,
      indent: level,
      part: item.partNumber,
      description: item.description,
      revision: item.revision,
      makeBuy: item.sourceType === "MAKE" ? "M" : "B",
      unit: "EA",
      perTop: Math.round((Number(item.quantity) / tops) * 10_000) / 10_000,
      commodity: item.commodityCode,
      shelfLifeType: null,
      shelfLifeDays: null,
      extended: Number(item.quantity),
      unitCost: cost ? Number(cost.unitPrice) : null,
      moq: quote ? Number(quote.moq) : null,
      moqQuantity: cost ? Number(cost.purchasedQuantity) : null,
      packCost: quote?.packCost ? Number(quote.packCost) : null,
      packQuantity: quote?.packQuantity ?? null,
      packs: cost?.packs ? Number(cost.packs) : null,
      extendedPrice: cost ? Number(cost.extendedPrice) : null,
      excess: amount(cost?.excess),
      base: amount(cost?.charges.base),
      pcb: amount(cost?.charges.pcb),
      solder: amount(cost?.charges.solder),
      stencils: amount(cost?.charges.stencils),
      waveRouter: amount(cost?.charges.waveRouter),
      pallet: amount(cost?.charges.pallet),
      nre: amount(cost?.charges.nre),
      tariffEach: amount(quote?.tariffEach),
      tariffExtended: amount(cost?.tariffExtended),
      additional,
      totalCost: cost ? Number(cost.total) : null,
      leadWeeks: quote ? Math.ceil(quote.leadTimeDays / 7) : null,
      notes: item.exceptionsNote || null,
      quoteNumber: quote?.quoteNumber ?? null,
      validity: quote && !undatedPrice(quote.kind) ? usDate(quote.validThrough) : null,
      vendorStatus: supplier
        ? supplier.eligibility === "ELIGIBLE" && supplier.exclusionResult !== "ACTIVE_EXCLUSION"
          ? "OK"
          : "Not OK"
        : null,
      basis: quote
        ? quote.kind === "HISTORICAL"
          ? "Historical"
          : quote.kind === "ESTIMATE"
            ? "Estimate"
            : "Quote"
        : null,
      anc: has("ANC"),
      sb: supplier?.businessSize === "SMALL" ? "X" : null,
      sdb: has("SDB"),
      hbcu: has("HBCU_MI"),
      hubzone: has("HUBZONE"),
      sdvosb: has("SDVOSB"),
      vosb: has("VOSB") ?? has("SDVOSB"),
      wosb: has("WOSB"),
      competition: item.sourcingBasis ? (COMPETITION[item.sourcingBasis] ?? null) : null,
      quoteRequested: isQuoted(item) ? (requested.has(item.id) ? "Yes" : "No") : null,
    };
    return { item, sort: index + 1, level, root, quote, cost, values };
  });
}

export type PlanningLine = {
  partNumber: string;
  description: string;
  quantity: number;
  startSort: number;
  endSort: number;
  material: bigint;
  tariff: bigint;
  packagingUnit: string | null;
  orderProcessing: bigint;
  packaging: bigint;
  leadWeeks: number | null;
};
export type MaterialBreakdown = { quoted: bigint; historical: bigint; estimate: bigint };

/** One line per top-level assembly, and where the material money comes from. */
export function planning(input: Input, lines = bomExportLines(input)) {
  const { proposal, packaging } = input;
  const tops: PlanningLine[] = [];
  const breakdown: MaterialBreakdown = { quoted: 0n, historical: 0n, estimate: 0n };
  for (const line of lines) {
    if (!line.cost || !line.quote) continue;
    const total = toCents(line.cost.total);
    if (line.quote.kind === "HISTORICAL") breakdown.historical += total;
    else if (line.quote.kind === "ESTIMATE") breakdown.estimate += total;
    else breakdown.quoted += total;
  }
  for (const top of lines.filter((line) => line.level === 0)) {
    const subtree = lines.filter((line) => line.root.id === top.item.id);
    let material = 0n;
    let tariff = 0n;
    for (const line of subtree) {
      if (!line.cost) continue;
      const lineTariff = toCents(line.cost.tariffExtended);
      tariff += lineTariff;
      material += toCents(line.cost.total) - lineTariff;
    }
    const request = proposal.packagingRequired
      ? packaging.find(
          (row) =>
            row.proposalId === proposal.id &&
            row.status === "QUOTED" &&
            row.partNumber.toUpperCase() === top.item.partNumber.toUpperCase() &&
            row.revision.toUpperCase() === top.item.revision.toUpperCase(),
        )
      : undefined;
    const packagingUnit = request ? unitPriceFor(request.tierPrices, top.item.quantity) : null;
    const orderProcessing = request && packagingUnit ? toCents(request.setupCharge) : 0n;
    const packagingCost =
      request && packagingUnit
        ? toCents(packagingTotal(top.item.quantity, packagingUnit, request.setupCharge ?? "0"))
        : 0n;
    breakdown.quoted += packagingCost;
    const weeks = subtree
      .filter((line) => line.level === 1 && line.quote)
      .map((line) => Math.ceil(line.quote!.leadTimeDays / 7));
    tops.push({
      partNumber: top.item.partNumber,
      description: top.item.description,
      quantity: Number(top.item.quantity),
      startSort: Math.min(...subtree.map((line) => line.sort)),
      endSort: Math.max(...subtree.map((line) => line.sort)),
      material,
      tariff,
      packagingUnit,
      orderProcessing,
      packaging: packagingCost,
      leadWeeks: weeks.length ? Math.max(...weeks) : null,
    });
  }
  return { tops, breakdown };
}

const styled = (value: string | number | null, style: CellStyle): Cell => ({ value, style });
const PLANNING_HEADERS = [
  "Item Number",
  "Item Description",
  "Quantity",
  "Start Sort",
  "End Sort",
  "Total Material",
  "MLA",
  "Packaging Unit Cost",
  "Order Processing",
  "Total Packaging Cost",
  "Total Cost",
  "Material Unit Cost",
  "Max Lead Time of Level 1s (Weeks)",
];

export function bomWorkbook(input: Input): Uint8Array {
  const lines = bomExportLines(input);
  const bomRows: Cell[][] = [
    BOM_COLUMNS.map((column) => styled(column.header, "header")),
    ...lines.map((line) =>
      BOM_COLUMNS.map((column) =>
        column.style ? styled(line.values[column.key], column.style) : line.values[column.key],
      ),
    ),
  ];
  const { tops, breakdown } = planning(input, lines);
  const money = (value: bigint) => styled(fromCents(value), "money");
  const planRows: Cell[][] = [
    [
      styled(
        `${input.proposal.number} · ${input.bom.name} (${input.bom.number}) · ${Number(input.bom.quantity)} units`,
        "title",
      ),
    ],
    [],
    PLANNING_HEADERS.map((header) => styled(header, "header")),
  ];
  let grand = 0n;
  for (const top of tops) {
    const total = top.material + top.packaging;
    grand += total + top.tariff;
    planRows.push([
      top.partNumber,
      top.description,
      top.quantity,
      top.startSort,
      top.endSort,
      money(top.material),
      null,
      top.packagingUnit ? styled(Number(top.packagingUnit), "price") : null,
      top.orderProcessing ? money(top.orderProcessing) : null,
      top.packaging ? money(top.packaging) : null,
      money(total),
      top.quantity
        ? styled(Math.round((Number(top.material) / top.quantity) * 10_000) / 1_000_000, "price")
        : null,
      top.leadWeeks,
    ]);
    planRows.push([
      `${top.partNumber} Tariff`,
      "Tariff",
      top.quantity,
      null,
      null,
      money(top.tariff),
      null,
      null,
      null,
      null,
      money(top.tariff),
      null,
      null,
    ]);
  }
  planRows.push([
    styled("Total Cost", "bold"),
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    styled(fromCents(grand), "boldMoney"),
  ]);
  const whole = breakdown.quoted + breakdown.historical + breakdown.estimate;
  const share = (value: bigint) => (whole ? Number(value) / Number(whole) : 0);
  planRows.push(
    [],
    [],
    [
      styled("Material Breakdown", "header"),
      styled("Amount", "header"),
      styled("Percent", "header"),
    ],
    ["Quoted", money(breakdown.quoted), styled(share(breakdown.quoted), "percent")],
    [
      "Historical (PO history)",
      money(breakdown.historical),
      styled(share(breakdown.historical), "percent"),
    ],
    ["Estimates", money(breakdown.estimate), styled(share(breakdown.estimate), "percent")],
    [
      styled("Total", "bold"),
      styled(fromCents(whole), "boldMoney"),
      styled(whole ? 1 : 0, "boldPercent"),
    ],
  );
  const planColumns: Column[] = [22, 30, 10, 9, 9, 14, 10, 13, 13, 14, 14, 13, 14].map((width) => ({
    width,
  }));
  return createWorkbook([
    {
      name: "BOM Hierarchy",
      rows: bomRows,
      columns: BOM_COLUMNS.map(({ width, hidden }) => ({ width, hidden })),
      headerRow: 1,
    },
    { name: "Planning BOM", rows: planRows, columns: planColumns },
  ]);
}
