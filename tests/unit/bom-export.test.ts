import { describe, expect, it } from "vitest";
import readXlsxFile from "read-excel-file/node";
import { quoteBreakdown, quoteCost, validateQuoteCommercial } from "../../src/domain/commercial";
import { BOM_COLUMNS, bomExportLines, bomWorkbook, planning } from "../../src/domain/bomExport";
import { columnName } from "../../src/domain/xlsx";
import type {
  Bom,
  BomItem,
  PackagingRequest,
  Proposal,
  Quote,
  Supplier,
} from "../../src/shared/contracts";

const quote = (changes: Partial<Quote> = {}): Quote => ({
  id: "q1",
  supplierId: "s1",
  partNumber: "PART-100",
  revision: "A",
  qualityClauses: [],
  quoteNumber: "Q-1",
  validThrough: "2099-12-31",
  currency: "USD",
  leadTimeDays: 30,
  kind: "QUOTE",
  moq: "1",
  tiers: [{ min: "1", max: null, unitPrice: "2.00" }],
  nre: "0",
  tooling: "0",
  packaging: "0",
  freight: "0",
  otherCharges: "0",
  issuedDate: null,
  supplierReceivedOn: null,
  priorReasonablenessReference: "",
  evidenceReference: "Synthetic reference",
  receivedAt: "2026-01-01",
  createdById: "u1",
  agreementId: null,
  ...changes,
});
const item = (changes: Partial<BomItem>): BomItem => ({
  id: "i1",
  partNumber: "PART-100",
  description: "Synthetic part",
  revision: "A",
  qualityClauses: [],
  manufacturer: "",
  manufacturerPartNumber: "",
  commodityCode: "ELEC",
  sourceType: "BUY",
  parentId: null,
  level: 0,
  quantity: "10",
  selectedQuoteId: null,
  selectionReason: "",
  sourcingBasis: "",
  analysisMethod: "",
  analysisNote: "",
  justificationReference: "",
  coverage: "UNPRICED",
  selectedCost: null,
  recommendedQuoteId: null,
  ...changes,
});

describe("pack pricing and charges", () => {
  it("keeps the old total when no new fields are used", () => {
    const cost = quoteCost(quote({ moq: "25", nre: "100" }), "10")!;
    expect(cost).toMatchObject({ total: "150.00", purchasedQuantity: "25", unitPrice: "2.00" });
  });

  it("rounds up to whole packs and prices them by the pack", () => {
    const breakdown = quoteBreakdown(
      quote({ tiers: [], packQuantity: 5, packCost: "12.50", tariffEach: "0.10", pcb: "40" }),
      "12",
    )!;
    expect(breakdown).toMatchObject({
      packs: "3",
      purchasedQuantity: "15",
      unitPrice: "2.50",
      extendedPrice: "30.00",
      excess: "7.50",
      tariffExtended: "1.20",
      // 3 packs × 12.50 + 12 × 0.10 tariff + 40 PCB.
      total: "78.70",
    });
    expect(breakdown.charges.pcb).toBe("40.00");
  });

  it("uses range prices on whole packs when no pack price is given", () => {
    const breakdown = quoteBreakdown(quote({ packQuantity: 10 }), "12")!;
    expect(breakdown).toMatchObject({ purchasedQuantity: "20", total: "40.00", excess: "16.00" });
  });

  it("needs a pack quantity with a pack price, and ranges without one", () => {
    expect(validateQuoteCommercial(quote({ tiers: [], packCost: "5" }))).toMatch(
      /units are in a pack/,
    );
    expect(validateQuoteCommercial(quote({ tiers: [] }))).toMatch(/quantity price ranges/);
    expect(
      validateQuoteCommercial(quote({ tiers: [], packQuantity: 4, packCost: "5" })),
    ).toBeNull();
  });
});

const proposal = {
  id: "p1",
  number: "SYN-1",
  name: "Synthetic proposal",
  packagingRequired: true,
} as Proposal;
const top = item({
  id: "top",
  partNumber: "TOP-1",
  description: "Top assembly",
  sourceType: "MAKE",
  quantity: "4",
});
const buy = item({
  id: "buy",
  parentId: "top",
  level: 1,
  partNumber: "PART-100",
  quantity: "8",
  selectedQuoteId: "q1",
  sourcingBasis: "COMPETITIVE",
  exceptionsNote: "Lead time after receipt of order",
});
const old = item({
  id: "old",
  parentId: "top",
  level: 1,
  partNumber: "PART-200",
  quantity: "4",
  selectedQuoteId: "q2",
});
const bom = {
  id: "b1",
  number: "SYN-1-A",
  name: "Base",
  quantity: "4",
  items: [top, buy, old],
} as Bom;
const supplier = {
  id: "s1",
  name: "Synthetic Supply",
  eligibility: "ELIGIBLE",
  exclusionResult: "NO_EXCLUSIONS",
  businessSize: "SMALL",
  socioeconomic: ["WOSB", "HBCU_MI"],
} as unknown as Supplier;
const input = {
  proposal,
  bom,
  quotes: [
    quote({ moq: "10", tariffEach: "0.50", nre: "25", leadTimeDays: 15 }),
    quote({ id: "q2", partNumber: "PART-200", kind: "HISTORICAL", leadTimeDays: 70 }),
  ],
  suppliers: [supplier],
  rfqs: [
    {
      id: "r1",
      number: "RFQ-1",
      status: "DRAFT" as const,
      version: 1,
      createdById: "u1",
      createdAt: "",
      responseDueDate: "",
      requestedValidThrough: "",
      askReturnDate: false,
      items: [
        {
          id: "ri",
          partNumber: "PART-100",
          revision: "A",
          qualityClauses: [],
          quantities: ["8"],
          supplierIds: ["s1"],
          bomItemIds: ["buy"],
        },
      ],
    },
  ],
  packaging: [
    {
      proposalId: "p1",
      partNumber: "TOP-1",
      revision: "A",
      status: "QUOTED",
      tierPrices: [{ quantity: "1", unitPrice: "3.00" }],
      setupCharge: "15.00",
    } as PackagingRequest,
  ],
};

describe("BOM download", () => {
  it("lays out each line in the template's columns", () => {
    const [first, second, third] = bomExportLines(input);
    expect(first.values).toMatchObject({ endPart: "TOP-1", sort: 1, indent: 0, makeBuy: "M" });
    expect(first.values.totalCost).toBeNull();
    expect(second.values).toMatchObject({
      endPart: "TOP-1",
      part: "PART-100",
      indent: 1,
      makeBuy: "B",
      perTop: 2,
      extended: 8,
      unitCost: 2,
      moq: 10,
      moqQuantity: 10,
      extendedPrice: 16,
      excess: 4,
      nre: 25,
      tariffEach: 0.5,
      tariffExtended: 4,
      totalCost: 49,
      leadWeeks: 3,
      notes: "Lead time after receipt of order",
      vendorStatus: "OK",
      basis: "Quote",
      sb: "X",
      wosb: "X",
      hbcu: "X",
      sdvosb: null,
      competition: "Competitive",
      quoteRequested: "Yes",
    });
    expect(third.values).toMatchObject({ basis: "Historical", quoteRequested: "No", totalCost: 8 });
  });

  it("totals each top level, its tariff and the material breakdown", () => {
    const { tops, breakdown } = planning(input);
    expect(tops).toHaveLength(1);
    expect(tops[0]).toMatchObject({
      partNumber: "TOP-1",
      startSort: 1,
      endSort: 3,
      material: 5300n,
      tariff: 400n,
      packagingUnit: "3.00",
      orderProcessing: 1500n,
      packaging: 2700n,
      leadWeeks: 10,
    });
    // Quoted includes packaging; historical is from the BOM only.
    expect(breakdown).toEqual({ quoted: 4900n + 2700n, historical: 800n, estimate: 0n });
  });

  it("counts an estimate from a similar part as Estimate, with no validity date", () => {
    const estimated = {
      ...input,
      quotes: input.quotes.map((row) =>
        row.id === "q2" ? { ...row, kind: "ESTIMATE" as const, validThrough: "2020-01-01" } : row,
      ),
    };
    const line = bomExportLines(estimated).find((row) => row.item.partNumber === "PART-200")!;
    expect(line.values).toMatchObject({ basis: "Estimate", validity: null, totalCost: 8 });
    expect(planning(estimated).breakdown).toEqual({
      quoted: 4900n + 2700n,
      historical: 0n,
      estimate: 800n,
    });
  });

  it("writes a workbook Excel can read, with both tabs", async () => {
    const sheets = await readXlsxFile(Buffer.from(bomWorkbook(input)));
    expect(sheets.map((sheet) => sheet.sheet)).toEqual(["BOM Hierarchy", "Planning BOM"]);
    const [header, ...rows] = sheets[0].data;
    expect(header).toEqual(BOM_COLUMNS.map((column) => column.header));
    expect(header).toHaveLength(49);
    expect(rows).toHaveLength(3);
    expect(rows[1][BOM_COLUMNS.findIndex((column) => column.key === "totalCost")]).toBe(49);
    const planning = sheets[1].data.map((row) => row.filter((cell) => cell !== null));
    expect(planning).toContainEqual(["Total Cost", 84]);
    expect(planning).toContainEqual(["Total", 84, 1]);
    expect(columnName(48)).toBe("AW");
  });
});
