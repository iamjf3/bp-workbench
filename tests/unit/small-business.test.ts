import { describe, expect, it } from "vitest";
import {
  buildSmallBusinessPlan,
  cents,
  dollars,
  percent,
  supplierCredit,
} from "../../src/domain/smallBusiness";
import {
  goalsTable,
  plansDocx,
  tableHtml,
  tablesCsv,
  tableText,
  typesTable,
} from "../../src/domain/planExport";
import { createZip, crc32 } from "../../src/domain/zip";
import type { BomItem, CommodityGroup, Quote, Supplier } from "../../src/shared/contracts";

const supplier = (id: string, changes: Partial<Supplier> = {}): Supplier => ({
  id,
  name: `Supplier ${id}`,
  email: `${id}@example.invalid`,
  contactName: "",
  extraEmails: [],
  ccEmails: [],
  erpId: "",
  erpSyncedAt: null,
  holdReason: "",
  commodityCodes: [],
  eligibility: "ELIGIBLE",
  packagingCompany: false,
  strategy: "MAINTAIN",
  evidenceNote: "Synthetic",
  businessSize: "SMALL",
  socioeconomic: [],
  uei: "",
  naics: "334419",
  statusSource: "SAM.gov representation",
  exclusionResult: "NOT_CHECKED",
  exclusionCheckedOn: null,
  exclusionReference: "",
  statusVerifiedOn: "2026-11-01",
  ...changes,
});
const quote = (id: string, supplierId: string, currency = "USD"): Quote => ({
  id,
  supplierId,
  partNumber: "P",
  revision: "A",
  qualityClauses: [],
  quoteNumber: id,
  validThrough: "2099-01-01",
  currency,
  leadTimeDays: 10,
  kind: "QUOTE",
  moq: "1",
  tiers: [{ min: "1", max: null, unitPrice: "1" }],
  nre: "0",
  tooling: "0",
  packaging: "0",
  freight: "0",
  otherCharges: "0",
  issuedDate: null,
  supplierReceivedOn: null,
  priorReasonablenessReference: "",
  evidenceReference: "Q",
  receivedAt: "2026-12-01T00:00:00.000Z",
  createdById: "u",
  agreementId: null,
});
let n = 0;
const item = (
  quoteId: string | null,
  cost: string | null,
  code = "COTS",
  changes: Partial<BomItem> = {},
): BomItem => ({
  id: `i${++n}`,
  partNumber: `P${n}`,
  description: "Part",
  revision: "A",
  manufacturer: "",
  manufacturerPartNumber: "",
  commodityCode: code,
  sourceType: "BUY",
  parentId: null,
  level: 1,
  quantity: "1",
  qualityClauses: [],
  selectedQuoteId: quoteId,
  selectionReason: "",
  sourcingBasis: "",
  analysisMethod: "",
  analysisNote: "",
  justificationReference: "",
  coverage: cost ? "QUOTE" : "UNPRICED",
  selectedCost: cost,
  recommendedQuoteId: null,
  ...changes,
});
const group = (id: string, name: string, codes: string[], position = 0): CommodityGroup => ({
  id,
  name,
  codes,
  position,
  version: 1,
  updatedAt: "2026-12-01T00:00:00.000Z",
  updatedBy: null,
});

describe("who gets credit", () => {
  it("counts ANCs and Indian tribes as small and SDB whatever their size", () => {
    const credit = supplierCredit({ businessSize: "OTHER_THAN_SMALL", socioeconomic: ["ANC"] });
    expect(credit).toMatchObject({
      large: false,
      small: true,
      sdb: true,
      vosb: false,
      hubzone: false,
    });
  });
  it("counts service-disabled veteran-owned in both veteran columns", () => {
    expect(supplierCredit({ businessSize: "SMALL", socioeconomic: ["SDVOSB"] })).toMatchObject({
      vosb: true,
      sdvosb: true,
    });
  });
  it("ignores socioeconomic status for a large business and treats an unknown size as large", () => {
    expect(
      supplierCredit({ businessSize: "OTHER_THAN_SMALL", socioeconomic: ["WOSB", "HUBZONE"] }),
    ).toMatchObject({
      large: true,
      small: false,
      wosb: false,
      hubzone: false,
    });
    expect(supplierCredit({ businessSize: "UNKNOWN", socioeconomic: ["SDB"] })).toMatchObject({
      large: true,
      small: false,
      sdb: false,
    });
  });
});

describe("the plan", () => {
  const suppliers = [
    supplier("big", { businessSize: "OTHER_THAN_SMALL", socioeconomic: ["WOSB"] }),
    supplier("hz", { socioeconomic: ["HUBZONE", "WOSB"] }),
    supplier("sd", { socioeconomic: ["SDVOSB"] }),
    supplier("eur"),
  ];
  const quotes = [
    quote("qb", "big"),
    quote("qh", "hz"),
    quote("qs", "sd"),
    quote("qe", "eur", "EUR"),
  ];
  const groups = [group("g1", "COTS", ["COTS", "COTS-ALT"]), group("g2", "Packaging", ["PKG"], 1)];
  const items = [
    item("qb", "600.00", "COTS"),
    item("qh", "300.00", "COTS-ALT"),
    item("qs", "100.00", "PKG"),
    item("qh", "33.33", "WIRE"),
    item(null, null, "COTS"),
    item("qe", "50.00", "COTS"),
    item(null, null, "", { sourceType: "MAKE", coverage: "MAKE" }),
  ];
  const plan = buildSmallBusinessPlan({
    items,
    quotes,
    suppliers,
    groups,
    proposalAmount: "5000.00",
    today: "2026-12-16",
  });

  it("adds up dollars by category, with categories overlapping", () => {
    expect(plan.subcontracted).toBe(103333n);
    expect(plan.dollars).toMatchObject({
      large: 60000n,
      small: 43333n,
      hubzone: 33333n,
      wosb: 33333n,
      vosb: 10000n,
      sdvosb: 10000n,
      sdb: 0n,
    });
  });
  it("keeps small and large at exactly 100% and reports the subcontracted share of the proposal", () => {
    expect(plan.shares.small + plan.shares.large).toBe(1000);
    expect(plan.shares.small).toBe(419);
    expect(plan.subcontractedShare).toBe(207);
  });
  it("puts grouped codes together and lists ungrouped codes on their own", () => {
    expect(plan.groups.map((row) => [row.name, row.amount, row.ungrouped])).toEqual([
      ["COTS", 90000n, false],
      ["Packaging", 10000n, false],
      ["WIRE", 3333n, true],
    ]);
    const cots = plan.groups[0];
    expect(cots.shares.large + cots.shares.small).toBe(1000);
    expect(cots.shares.hubzone).toBe(333);
  });
  it("leaves out Make, unpriced and other-currency lines, and says so", () => {
    expect(plan.notCounted.make).toBe(1);
    expect(plan.notCounted.unpriced).toHaveLength(1);
    expect(plan.notCounted.otherCurrency).toHaveLength(1);
    expect(
      plan.issues.filter((issue) => issue.level === "blocker").map((issue) => issue.code),
    ).toEqual(["unpriced", "currency"]);
    expect(plan.issues.map((issue) => issue.code)).toContain("ungrouped");
    expect(plan.issues.map((issue) => issue.code)).toContain("status-needs-small");
  });
  it("flags unknown sizes, stale checks and missing sources", () => {
    const other = buildSmallBusinessPlan({
      items: [item("qa", "10.00"), item("qb2", "10.00")],
      quotes: [quote("qa", "a"), quote("qb2", "b")],
      suppliers: [
        supplier("a", { businessSize: "UNKNOWN" }),
        supplier("b", { statusVerifiedOn: "2025-01-01", statusSource: "" }),
      ],
      groups: [],
      proposalAmount: null,
      today: "2026-12-16",
    });
    expect(other.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining([
        "size-unknown",
        "status-stale",
        "status-no-source",
        "no-proposal-amount",
      ]),
    );
    expect(other.dollars.large).toBe(1000n);
  });
  it("warns when a code is in two groups and uses the first", () => {
    const twice = buildSmallBusinessPlan({
      items: [item("qh", "1.00", "COTS")],
      quotes,
      suppliers,
      groups: [group("a", "Second", ["COTS"], 2), group("b", "First", ["COTS"], 1)],
      proposalAmount: "100",
    });
    expect(twice.groups[0].name).toBe("First");
    expect(twice.issues.map((issue) => issue.code)).toContain("code-in-two-groups");
  });
  it("says whether a plan is required at the FAR 19.702 threshold", () => {
    const at = (amount: string) =>
      buildSmallBusinessPlan({ items: [], quotes, suppliers, groups, proposalAmount: amount })
        .planRequired;
    expect(at("900000.00")).toBe(false);
    expect(at("900000.01")).toBe(true);
  });
  it("handles an empty BOM without dividing by zero", () => {
    const none = buildSmallBusinessPlan({
      items: [],
      quotes: [],
      suppliers: [],
      groups: [],
      proposalAmount: null,
    });
    expect(none.shares.large).toBe(0);
    expect(goalsTable(none)[3][2].text).toBe("");
  });

  it("renders both tables in the plan's layout", () => {
    const goals = goalsTable(plan);
    expect(goals[0][0]).toMatchObject({ text: "BASE GOALS", title: true, span: 3 });
    expect(goals.map((row) => row[0].text).slice(1)).toEqual([
      "Planned Subcontracting To:",
      "Total Proposal Amount",
      "1. Total dollars to be subcontracted",
      "2. Large Businesses (Other than Small)",
      "3. All Small Businesses (including ANCs and Indian Tribes)",
      "4. Veteran-Owned Small Businesses (VOSB)",
      "5. Service-Disabled Veteran-Owned Small Businesses (SDVOSB)",
      "6. HUBZone Small Business (HUBZone)",
      "7. Small Disadvantaged Businesses (SDB) (including ANCs and Indian Tribes)",
      "8. Woman-Owned Small Businesses (WOSB)",
    ]);
    expect(goals[3].map((cell) => cell.text)).toEqual([
      "1. Total dollars to be subcontracted",
      "$1,033.33",
      "20.7%",
    ]);
    expect(goals[4][2].text).toBe("58.1%");
    expect(goals[9][2].text).toBe("0.0%");
    const types = typesTable(plan);
    expect(types[1].map((cell) => cell.text)).toEqual([
      "Supplies/Services",
      "Large",
      "Small",
      "VOSB",
      "SDVOSB",
      "HUBZone",
      "SDB",
      "WOSB",
    ]);
    expect(types[2].map((cell) => cell.text)).toEqual([
      "COTS",
      "66.7%",
      "33.3%",
      "0.0%",
      "0.0%",
      "33.3%",
      "0.0%",
      "33.3%",
    ]);
  });
  it("exports HTML with inline styles, text, CSV and a Word file", () => {
    const html = tableHtml(goalsTable(plan, "Option 1 <goals>"));
    expect(html).toContain('colspan="3"');
    expect(html).toContain("background:#DDEBF7");
    expect(html).toContain("OPTION 1 &lt;GOALS&gt;");
    expect(tableText(goalsTable(plan)).split("\n")[0]).toBe("BASE GOALS\t\t");
    expect(tablesCsv([goalsTable(plan)])).toContain('"$1,033.33"');
    const docx = plansDocx([goalsTable(plan), typesTable(plan)], "Plan", "Source");
    expect(Array.from(docx.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
    expect(new TextDecoder().decode(docx)).toContain('<w:gridSpan w:val="8"/>');
  });
});

describe("formats", () => {
  it("parses and prints money without floating point", () => {
    expect(cents("1234.5")).toBe(123450n);
    expect(cents("1,234")).toBeNull();
    expect(dollars(123456789n)).toBe("$1,234,567.89");
    expect(percent(0, true)).toBe("<0.1%");
    expect(percent(0, false)).toBe("0.0%");
  });
  it("writes a ZIP with correct checksums and refuses unsafe paths", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    const zip = createZip([{ path: "00_Index/README.txt", data: "hello" }]);
    expect(new DataView(zip.buffer).getUint32(zip.length - 22, true)).toBe(0x06054b50);
    expect(() => createZip([{ path: "../x", data: "" }])).toThrow();
    expect(() =>
      createZip([
        { path: "a", data: "" },
        { path: "a", data: "" },
      ]),
    ).toThrow();
  });
});

describe("review fixes", () => {
  it("drops characters XML forbids, so Word opens the file", () => {
    const docx = new TextDecoder().decode(
      plansDocx([[[{ text: "A\u000BB" }]]], "Heading", "Source"),
    );
    expect(docx).toContain("A B");
    expect(docx).not.toContain("A\u000BB");
  });
  it("doesn't call an ANC of unknown size large", () => {
    const anc = supplier("anc", {
      businessSize: "UNKNOWN",
      socioeconomic: ["ANC"],
      statusSource: "",
    });
    const plan = buildSmallBusinessPlan({
      items: [item("qa", "100.00")],
      quotes: [quote("qa", "anc")],
      suppliers: [anc],
      groups: [],
      proposalAmount: "1000.00",
      today: "2026-12-01",
    });
    expect(plan.issues.map((issue) => issue.code)).not.toContain("size-unknown");
    expect(plan.issues.map((issue) => issue.code)).toContain("status-no-source");
    expect(plan.shares.small).toBe(1000);
  });
});
