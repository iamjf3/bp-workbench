import { describe, expect, it } from "vitest";
import {
  bomTotals,
  centsText,
  distinctQuantities,
  packagingLines,
  packagingTotal,
  partKey,
  sizeText,
  unitPriceFor,
} from "@/domain/packaging";

const item = (partNumber: string, quantity: string, parentId: string | null = null) => ({
  partNumber,
  revision: "A",
  description: `${partNumber} assembly`,
  quantity,
  parentId,
});
const boms = [
  {
    id: "b1",
    proposalId: "p",
    number: "P-A",
    name: "Low rate",
    items: [item("TOP", "10"), item("CHILD", "40", "x")],
  },
  {
    id: "b2",
    proposalId: "p",
    number: "P-B",
    name: "Full rate",
    items: [item("TOP", "50"), item("SPARE", "5")],
  },
  { id: "b3", proposalId: "other", number: "O-A", name: "Other", items: [item("TOP", "99")] },
];

describe("packaging", () => {
  it("lists each delivered part once with every BOM's quantity", () => {
    const lines = packagingLines(boms, "p");
    expect(lines.map((line) => line.partNumber)).toEqual(["TOP", "SPARE"]);
    expect(lines[0].quantities.map((entry) => [entry.bomNumber, entry.quantity])).toEqual([
      ["P-A", "10"],
      ["P-B", "50"],
    ]);
    expect(distinctQuantities(lines[0])).toEqual(["10", "50"]);
  });
  it("picks the exact or next lower priced quantity", () => {
    const tiers = [
      { quantity: "10", unitPrice: "4" },
      { quantity: "50", unitPrice: "3" },
    ];
    expect(unitPriceFor(tiers, "10")).toBe("4");
    expect(unitPriceFor(tiers, "49")).toBe("4");
    expect(unitPriceFor(tiers, "60")).toBe("3");
    expect(unitPriceFor(tiers, "5")).toBeNull();
  });
  it("totals each BOM from current prices only, by currency", () => {
    const lines = packagingLines(boms, "p");
    const requests = new Map([
      [
        partKey("TOP", "A"),
        {
          status: "QUOTED",
          currency: "USD",
          quoteValidThrough: "2027-01-01",
          setupCharge: "40",
          tierPrices: [
            { quantity: "10", unitPrice: "3.25" },
            { quantity: "50", unitPrice: "2.5" },
          ],
        },
      ],
    ]);
    const totals = bomTotals(lines, requests, "2026-12-16");
    expect(
      totals.map((row) => [
        row.bomNumber,
        centsText(row.cents.get("USD") ?? 0n),
        row.priced,
        row.lines,
      ]),
    ).toEqual([
      ["P-A", "72.50", 1, 1],
      ["P-B", "165.00", 1, 2],
    ]);
    expect(bomTotals(lines, requests, "2027-01-02")[0].priced).toBe(0);
  });
  it("multiplies exactly and formats cents", () => {
    expect(packagingTotal("3", "0.333333", "0")).toBe("1.00");
    expect(packagingTotal("1000000000", "1234567.123456", "99.99")).toBe("1234567123456099.99");
    expect(packagingTotal("1", "0.005", "0")).toBe("0.01");
    expect(centsText(-5n)).toBe("-0.05");
  });
  it("describes the size", () => {
    const base = {
      basis: "DIMENSIONS",
      length: "12",
      width: "8",
      height: "4",
      dimensionUnit: "IN",
      weight: "6",
      weightUnit: "LB",
    };
    expect(sizeText(base)).toBe("12 × 8 × 4 in · 6 lb");
    expect(sizeText({ ...base, length: null })).toBe("6 lb");
    expect(sizeText({ ...base, basis: "PART_NUMBER_ONLY" })).toBe("Part number only");
  });
});
