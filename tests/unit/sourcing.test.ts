import { describe, expect, it } from "vitest";
import { lineRoles, makeBuyChecks, splitByHistory } from "../../src/domain/procurement";
import { rfqEml, rfqTables, rfqText, type RfqEmail } from "../../src/domain/rfqEmail";
import { DEFAULT_SOURCING_RULES, longLeadRule, oldQuotes } from "../../src/shared/sourcingRules";

const line = (
  id: string,
  parentId: string | null,
  sourceType: "MAKE" | "BUY",
  buyComponents = false,
) => ({ id, parentId, sourceType, buyComponents, partNumber: id });
const roles = (lines: ReturnType<typeof line>[]) =>
  Object.fromEntries([...lineRoles(lines)].map(([id, value]) => [id, value.role]));
const po = (partNumber: string) => ({
  partNumber,
  poNumber: `PO-${partNumber}`,
  poDate: "2026-01-01",
  supplier: "Any",
});

describe("make and buy", () => {
  it("quotes a Buy inside a Make", () => {
    expect(roles([line("top", null, "MAKE"), line("a", "top", "BUY")])).toEqual({
      top: "MAKE",
      a: "QUOTED",
    });
  });
  it("covers everything under a part bought whole, whatever its own code", () => {
    const lines = [
      line("top", null, "MAKE"),
      line("buy", "top", "BUY"),
      line("make", "buy", "MAKE"),
      line("inner", "make", "BUY"),
      line("deep", "inner", "BUY"),
    ];
    expect(roles(lines)).toEqual({
      top: "MAKE",
      buy: "QUOTED",
      make: "INCLUDED",
      inner: "INCLUDED",
      deep: "INCLUDED",
    });
    expect(lineRoles(lines).get("deep")!.includedIn).toBe("buy");
  });
  it("quotes the parts of a Buy that isn't bought whole, one level at a time", () => {
    expect(
      roles([
        line("buy", null, "BUY", true),
        line("inner", "buy", "BUY"),
        line("deep", "inner", "BUY"),
        line("alone", "buy", "BUY", true),
      ]),
    ).toEqual({ buy: "COMPONENTS", inner: "QUOTED", deep: "INCLUDED", alone: "QUOTED" });
  });
  it("survives a circular structure", () => {
    expect(() => lineRoles([line("a", "b", "BUY"), line("b", "a", "BUY")])).not.toThrow();
  });
  it("uses PO history to say what to buy", () => {
    const lines = [line("whole", null, "BUY"), line("part", "whole", "BUY")];
    expect(makeBuyChecks(lines, [po("whole")])[0]!.suggest).toBeNull();
    expect(makeBuyChecks(lines, [po("part")])[0]!.suggest).toBe("BUY_COMPONENTS");
    expect(makeBuyChecks([line("m", null, "MAKE")], [po("m")])[0]!.suggest).toBe("MARK_BUY");
  });
  it("splits a pulled BOM through nested Buys when only the lowest part was bought", () => {
    const pulled = [
      { partNumber: "a", sourceType: "BUY" as const, parentIndex: null },
      { partNumber: "b", sourceType: "BUY" as const, parentIndex: 0 },
      { partNumber: "c", sourceType: "BUY" as const, parentIndex: 1 },
    ];
    expect(splitByHistory(pulled, [po("c")]).map((row) => row.buyComponents)).toEqual([
      true,
      true,
      false,
    ]);
    expect(splitByHistory(pulled, []).every((row) => !row.buyComponents)).toBe(true);
  });
});

const email: RfqEmail = {
  rfqNumber: "RFQ-1",
  proposals: ["SYN-1"],
  supplier: "Synthetic, Inc.",
  to: ["a@example.invalid", "b@example.invalid"],
  cc: ["c@example.invalid"],
  returnDate: "2027-02-01",
  askReturnDate: false,
  validUntil: "2027-03-21",
  lines: [
    {
      partNumber: "P-1",
      description: "Board <b>",
      quantities: ["10", "25"],
      manufacturerPartNumber: "",
      commodityCode: "CCA",
      qualityClauses: ["QC-1"],
      lastPo: "PO-9",
    },
  ],
};
const decode = (content: string) => {
  const body = content.split("base64\r\n\r\n")[1]!.split("\r\n--")[0]!;
  return new TextDecoder().decode(
    Uint8Array.from(atob(body.replace(/\s/g, "")), (c) => c.charCodeAt(0)),
  );
};

describe("RFQ email", () => {
  it("follows the template, with or without a company name", () => {
    const named = rfqText(email, { ...DEFAULT_SOURCING_RULES, company: "Synthetic $& Co" });
    expect(named.body).toContain("Synthetic $& Co is requesting a quotation for SYN-1.");
    expect(named.body).toContain("pricing, lead time, MOQ and country of origin");
    expect(named.body).toContain(
      "valid until March 21, 2027. Please return quotes by February 1, 2027.",
    );
    expect(named.body).toContain("Do not include them in the unit cost.");
    expect(rfqText(email, DEFAULT_SOURCING_RULES).body).toContain("We are requesting a quotation");
    const ask = rfqText({ ...email, askReturnDate: true }, DEFAULT_SOURCING_RULES).body;
    expect(ask).toContain("When can you return this quote by?");
    expect(ask).not.toContain("February");
  });
  it("lists the parts and quality clauses, and drops Last PO when it's turned off", () => {
    expect(rfqTables(email).items).toEqual([
      [
        "Component number",
        "Description",
        "Extended quantity",
        "Manufacturer part number",
        "Last PO",
      ],
      ["P-1", "Board <b>", "10 / 25", "—", "PO-9"],
    ]);
    expect(rfqTables(email).quality).toEqual([
      ["Commodity", "Quality clauses / requirements"],
      ["CCA", "QC-1"],
    ]);
    const off = { ...email, lines: [{ ...email.lines[0]!, lastPo: "" }] };
    expect(rfqTables(off).items[0]).not.toContain("Last PO");
    expect(decode(rfqEml(off, DEFAULT_SOURCING_RULES).content)).not.toContain("PO-9");
  });
  it("makes an unsent draft with the workbook attached, and no header can be added by a value", () => {
    const { filename, content } = rfqEml(
      { ...email, proposals: ["SYN-1\r\nBcc: x@example.invalid"] },
      DEFAULT_SOURCING_RULES,
    );
    const headers = content.split("\r\n\r\n")[0]!;
    expect(filename).toMatch(/\.eml$/);
    expect(headers).toContain("X-Unsent: 1");
    expect(headers).toContain("To: a@example.invalid, b@example.invalid");
    expect(headers).toContain("Cc: c@example.invalid");
    expect(headers).not.toMatch(/^Bcc:/m);
    expect(content).toContain("_RFQ.xlsx");
    expect(decode(content)).toContain("Board &lt;b&gt;");
  });
});

describe("sourcing rules", () => {
  it("finds a CCA by commodity code or by a word in a quality clause", () => {
    const rules = DEFAULT_SOURCING_RULES;
    expect(longLeadRule({ commodityCode: "cca", qualityClauses: [] }, rules)?.id).toBe("cca");
    expect(longLeadRule({ commodityCode: "X", qualityClauses: ["QC-CCA-2"] }, rules)?.id).toBe(
      "cca",
    );
    expect(longLeadRule({ commodityCode: "X", qualityClauses: ["QC-ACCAB"] }, rules)).toBeNull();
  });
  it("drops only expired, unused quotes older than the keeping time", () => {
    const quote = (id: string, receivedAt: string, kind: "QUOTE" | "LTA" = "QUOTE") => ({
      id,
      kind,
      receivedAt,
      validThrough: "2025-06-01",
    });
    const quotes = [
      quote("old", "2025-01-01"),
      quote("used", "2025-01-01"),
      quote("lta", "2025-01-01", "LTA"),
      quote("recent", "2026-10-01"),
      { ...quote("valid", "2025-01-01"), validThrough: "2027-06-01" },
    ];
    const now = new Date("2026-12-21");
    expect(oldQuotes(quotes, new Set(["used"]), 12, now).map((row) => row.id)).toEqual(["old"]);
    expect(oldQuotes(quotes, new Set(), 0, now)).toEqual([]);
  });
});
