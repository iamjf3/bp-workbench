import { describe, expect, it } from "vitest";
import {
  AUDIT_RULES,
  pricingDate,
  readiness,
  runAuditChecks,
  type Finding,
} from "../../src/domain/auditChecks";
import { buildAuditPackage, PACKAGE_FOLDERS, safeName } from "../../src/domain/auditPackage";
import type { AuditSnapshot } from "../../src/shared/audit";
import {
  SOURCING_BASES,
  type BomItem,
  type Quote,
  type Supplier,
} from "../../src/shared/contracts";

const supplier = (id: string, changes: Partial<Supplier> = {}): Supplier => ({
  id,
  name: `Synthetic Supplier ${id}`,
  email: `${id}@example.invalid`,
  contactName: "",
  extraEmails: [],
  ccEmails: [],
  erpId: "",
  erpSyncedAt: null,
  holdReason: "",
  commodityCodes: ["COTS"],
  eligibility: "ELIGIBLE",
  packagingCompany: false,
  strategy: "MAINTAIN",
  evidenceNote: "Synthetic approval record SYN-1",
  businessSize: "SMALL",
  socioeconomic: [],
  uei: "",
  naics: "334419",
  statusSource: "SAM.gov representation",
  statusVerifiedOn: "2026-11-01",
  exclusionResult: "NO_EXCLUSIONS",
  exclusionCheckedOn: "2026-11-15",
  exclusionReference: "SYN-SAM-001",
  ...changes,
});
const quote = (
  id: string,
  supplierId: string,
  unitPrice: string,
  changes: Partial<Quote> = {},
): Quote => ({
  id,
  supplierId,
  partNumber: "SYN-P1",
  revision: "A",
  qualityClauses: [],
  quoteNumber: `Q-${id}`,
  validThrough: "2027-06-30",
  currency: "USD",
  leadTimeDays: 10,
  kind: "QUOTE",
  moq: "1",
  tiers: [{ min: "1", max: null, unitPrice }],
  nre: "0",
  tooling: "0",
  packaging: "0",
  freight: "0",
  otherCharges: "0",
  evidenceReference: `SYN-DOC-${id}`,
  issuedDate: "2026-11-20",
  supplierReceivedOn: "2026-11-21",
  priorReasonablenessReference: "",
  receivedAt: "2026-11-21T15:00:00.000Z",
  createdById: "u1",
  agreementId: null,
  ...changes,
});
const line = (changes: Partial<BomItem> = {}): BomItem => ({
  id: "i1",
  partNumber: "SYN-P1",
  description: "Synthetic part",
  revision: "A",
  manufacturer: "",
  manufacturerPartNumber: "",
  commodityCode: "COTS",
  sourceType: "BUY",
  parentId: null,
  level: 1,
  quantity: "10",
  qualityClauses: [],
  selectedQuoteId: "q1",
  selectionReason: "Lowest of two compliant quotes",
  sourcingBasis: "COMPETITIVE",
  analysisMethod: "QUOTE_COMPARISON",
  analysisNote: "Q-q1 is 10% below Q-q2; both current and compliant.",
  justificationReference: "",
  coverage: "QUOTE",
  selectedCost: "1000.00",
  recommendedQuoteId: "q1",
  ...changes,
});

function snapshot(
  changes: Partial<AuditSnapshot> = {},
  item: Partial<BomItem> = {},
): AuditSnapshot {
  const items = [line(item)];
  return {
    generatedAt: "2026-12-16T18:30:05.123Z",
    generatedBy: { id: "u2", name: "Synthetic Manager", role: "MANAGER" },
    scope: "COMPLETE",
    proposal: {
      id: "p1",
      number: "SYN-001",
      name: "Synthetic proposal",
      customer: "Synthetic customer",
      contractId: "c1",
      ownerId: "u1",
      materialDueDate: "2026-12-01",
      kickoffDate: "2026-11-01",
      completedDate: null,
      category: "STANDARD",
      missing: [],
      bidType: "COMPETITIVE",
      status: "IN_REVIEW",
      version: 3,
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-12-10T00:00:00.000Z",
      notes: "",
      solicitationReference: "SYN-RFP-1",
      pricingAsOf: "2026-12-01",
      submittedOn: "2026-12-05",
      submissionReference: "SYN-SUB-1",
      ownerName: "Synthetic Analyst",
      contract: { number: "SYN-C", name: "Synthetic contract", customer: "Synthetic customer" },
    } as unknown as AuditSnapshot["proposal"],
    boms: [
      {
        id: "b1",
        proposalId: "p1",
        number: "SYN-001-A",
        name: "Config A",
        quantity: "1",
        assigneeId: "u1",
        lastEditedById: "u1",
        proposalAmount: "500000.00",
        goalMethod: "From selected suppliers.",
        sourceMethod: "SBA search.",
        status: "COMPLETE",
        version: 4,
        items,
        completion: 100,
        materialTotal: "1000.00",
        currency: "USD",
        quoteCoverage: 100,
        historicalCoverage: 0,
        createdAt: "2026-11-01T00:00:00.000Z",
        updatedAt: "2026-12-01T00:00:00.000Z",
        assigneeName: "Synthetic Analyst",
        lastEditedByName: "Synthetic Analyst",
        positions: { i1: 1 },
      },
    ],
    quotes: [quote("q1", "s1", "100"), quote("q2", "s2", "111")],
    suppliers: [supplier("s1"), supplier("s2", { businessSize: "OTHER_THAN_SMALL" })],
    agreements: [],
    rfqs: [],
    reviews: [
      {
        id: "r1",
        bomId: "b1",
        bomVersion: 4,
        requestedById: "u1",
        reviewerId: "u2",
        status: "PASSED",
        notes: "",
        createdAt: "2026-12-02T00:00:00.000Z",
        decidedAt: "2026-12-03T00:00:00.000Z",
        requestedByName: "Synthetic Analyst",
        reviewerName: "Synthetic Manager",
      },
    ],
    commodityGroups: [],
    notes: [],
    activity: [],
    audit: [],
    users: [
      { id: "u1", name: "Synthetic Analyst", role: "ANALYST" },
      { id: "u2", name: "Synthetic Manager", role: "MANAGER" },
    ],
    limits: [],
    ...changes,
  };
}
const checks = (value: AuditSnapshot) => runAuditChecks(value).map((row) => row.check);
const find = (value: AuditSnapshot, check: string): Finding | undefined =>
  runAuditChecks(value).find((row) => row.check === check);
const severity = (value: AuditSnapshot, check: string) => find(value, check)?.severity;

describe("audit readiness checks", () => {
  it("passes a complete, consistent record", () => {
    const findings = runAuditChecks(snapshot());
    expect(findings.filter((row) => row.severity !== "info")).toEqual([]);
    expect(readiness(findings).state).toBe("STRUCTURED_CHECKS_PASSED");
  });

  it("checks validity on the saved pricing date, then material due, then the snapshot day", () => {
    const value = snapshot();
    value.proposal.pricingAsOf = "2026-11-25";
    value.quotes[0].validThrough = "2026-11-25";
    expect(pricingDate(value)).toBe("2026-11-25");
    expect(severity(value, "Q04")).toBe("warning");
    expect(checks(value)).not.toContain("Q03");

    value.proposal.pricingAsOf = null;
    expect(pricingDate(value)).toBe("2026-12-01");
    expect(severity(value, "Q03")).toBe("blocker");
    value.quotes[0].validThrough = "2026-12-05";
    expect(checks(value)).toContain("Q04");
    value.boms[0].items[0].selectedCost = null;
    expect(severity(value, "A14")).toBe("blocker");

    value.proposal.materialDueDate = null;
    expect(pricingDate(value)).toBe("2026-12-16");
    expect(severity(value, "Q03")).toBe("blocker");
    expect(checks(value)).not.toContain("A14");
    expect(checks(value)).not.toContain("Q04");
  });

  it("doesn't ask for solicitation, submission or certification details even on a large sole-source bid", () => {
    const value = snapshot(
      {},
      {
        sourcingBasis: "SOLE_SOURCE",
        selectedCost: "400000.00",
        selectionReason: "",
        analysisMethod: "",
        analysisNote: "",
        justificationReference: "",
      },
    );
    value.boms[0].proposalAmount = "3000000.00";
    Object.assign(value.proposal, {
      bidType: "SOLE_SOURCE",
      solicitationReference: "",
      pricingAsOf: null,
      submissionReference: "",
      materialDueDate: null,
    });
    expect(checks(value)).toEqual([]);
    value.proposal.pricingAsOf = "2026-12-10";
    value.quotes[0].supplierReceivedOn = "2026-12-12";
    value.boms[0].items[0].analysisMethod = "LTA_PRICE";
    expect(checks(value)).toEqual([]);
  });

  it("asks about kickoff, number and customer without requiring a material quote date", () => {
    const value = snapshot();
    Object.assign(value.proposal, {
      bidType: "",
      solicitationReference: "",
      pricingAsOf: null,
      submittedOn: null,
      submissionReference: "",
      materialDueDate: null,
    });
    expect(checks(value)).toEqual([]);
    Object.assign(value.proposal, { number: "", customer: "", kickoffDate: null });
    expect(find(value, "A01")).toMatchObject({
      message: "Proposal is missing its number, customer, kickoff date.",
      severity: "warning",
    });
  });

  it.each(["QUOTE", "LTA"] as const)("checks document references and dates for %s", (kind) => {
    const value = snapshot();
    const price = value.quotes[0];
    Object.assign(price, {
      kind,
      issuedDate: null,
      supplierReceivedOn: null,
      evidenceReference: "TBD",
    });
    expect(checks(value)).toEqual(expect.arrayContaining(["Q09", "Q10", "Q11"]));
    price.evidenceReference = "";
    price.issuedDate = "2026-11-25";
    price.supplierReceivedOn = "2026-11-21";
    expect(checks(value)).toEqual(expect.arrayContaining(["Q06", "Q12"]));
  });

  it("asks how a line was priced only when the basis is missing, regardless of the note", () => {
    expect(checks(snapshot({}, { selectionReason: "" }))).toEqual([]);
    expect(checks(snapshot({}, { selectionReason: "OK" }))).toEqual([]);
    const value = snapshot({}, { sourcingBasis: "" });
    expect(checks(value)).toEqual(["C05"]);
    expect(find(value, "C05")).toMatchObject({
      severity: "warning",
      message: "How was this line priced? Choose it when you select the source.",
    });
  });

  it("notices a cheaper usable quote and competition that is claimed but missing", () => {
    expect(checks(snapshot({}, { selectedQuoteId: "q2", selectedCost: "1110.00" }))).toContain(
      "C06",
    );
    const one = snapshot();
    one.quotes = [one.quotes[0]];
    expect(checks(one)).toContain("C10");
  });

  it.each(["HISTORICAL", "ESTIMATE"] as const)(
    "skips supplier validity and evidence checks for %s",
    (kind) => {
      const value = snapshot({}, { sourcingBasis: kind, selectionReason: "" });
      const price = value.quotes[0];
      Object.assign(price, {
        kind,
        validThrough: "2025-01-15",
        issuedDate: null,
        supplierReceivedOn: null,
        evidenceReference: kind === "ESTIMATE" ? "Similar to SYN-P2" : "",
      });
      expect(checks(value)).toEqual([]);
      price.validThrough = "2026-12-05";
      price.issuedDate = "2026-12-06";
      if (kind === "HISTORICAL") price.evidenceReference = "TBD";
      expect(checks(value)).toEqual([]);
      // Neither a PO nor an estimate represents another supplier bid.
      value.boms[0].items[0] = line({ selectedQuoteId: "q2" });
      expect(checks(value)).toEqual(["C10"]);
    },
  );

  it.each(["", "  ", " tBd ", "N/A"])(
    "asks for the basis of an estimate with reference %j",
    (evidenceReference) => {
      const value = snapshot({}, { sourcingBasis: "ESTIMATE", selectionReason: "" });
      value.quotes[0] = quote("q1", "s1", "100", {
        kind: "ESTIMATE",
        validThrough: "",
        evidenceReference,
      });
      expect(checks(value)).toEqual(["Q14"]);
      expect(find(value, "Q14")).toMatchObject({
        severity: "warning",
        message: "Estimated price Q-q1: note which similar part or reason it's based on.",
        fix: { tab: "work", bomId: "b1", itemId: "i1", dialog: "compare" },
      });
    },
  );

  it("checks LTA prices against the agreement on the pricing date", () => {
    const value = snapshot({}, { sourcingBasis: "LTA", analysisMethod: "LTA_PRICE" });
    value.quotes[0] = { ...value.quotes[0], kind: "LTA", agreementId: "a1" };
    expect(checks(value)).toContain("P07");
    value.agreements = [
      {
        id: "a1",
        supplier: "Synthetic Supplier s1",
        lta: true,
        partNumbers: ["SYN-P1"],
        signedDate: "2027-01-01",
        expiresDate: "2028-01-01",
        fileRef: "",
      },
    ];
    expect(checks(value)).toEqual(["P09"]);
    value.agreements[0].signedDate = "2026-12-10";
    value.agreements[0].expiresDate = null;
    value.proposal.pricingAsOf = null;
    expect(severity(value, "P09")).toBe("warning");
    value.proposal.materialDueDate = null;
    expect(checks(value)).toEqual([]);
    value.agreements[0].partNumbers = [];
    expect(severity(value, "P08")).toBe("warning");
  });

  it("does not ask the bid team for eligibility evidence or exclusion screening", () => {
    const value = snapshot();
    const vendor = value.suppliers[0];
    vendor.evidenceNote = "";
    vendor.exclusionReference = "";
    vendor.exclusionResult = "NOT_CHECKED";
    vendor.exclusionCheckedOn = null;
    expect(checks(value)).toEqual([]);
    vendor.exclusionResult = "NO_EXCLUSIONS";
    vendor.exclusionCheckedOn = "2025-06-01";
    expect(checks(value)).toEqual([]);
    vendor.exclusionCheckedOn = "2027-06-01";
    expect(checks(value)).toEqual([]);
    vendor.exclusionResult = "ACTIVE_EXCLUSION";
    expect(checks(value)).toEqual([]);
  });

  it("requires an independent review of the current BOM version", () => {
    const stale = snapshot();
    stale.reviews[0].bomVersion = 3;
    expect(severity(stale, "R01")).toBe("blocker");
    const self = snapshot();
    self.reviews[0].reviewerId = "u1";
    expect(severity(self, "R02")).toBe("blocker");
  });

  it("flags unpriced lines, missing codes and make lines with a price", () => {
    expect(checks(snapshot({}, { selectedQuoteId: null, selectedCost: null }))).toContain("A04");
    expect(checks(snapshot({}, { commodityCode: "" }))).toContain("A07");
    expect(checks(snapshot({}, { sourceType: "MAKE" }))).toContain("A06");
  });

  it("counts only offers available by an explicit pricing cutoff", () => {
    // A competing quote that arrived after pricing was frozen isn't competition.
    const late = snapshot();
    late.quotes[1].supplierReceivedOn = "2026-12-12";
    expect(checks(late)).toContain("C10");
  });

  it("blocks only what the submission needs", () => {
    // Questions an evaluator may ask, not blockers.
    const questions = snapshot(
      {},
      {
        selectionReason: "",
        sourcingBasis: "",
        analysisMethod: "",
      },
    );
    questions.quotes[0] = {
      ...questions.quotes[0],
      evidenceReference: "",
      issuedDate: "2026-11-25",
      supplierReceivedOn: "2026-11-21",
    };
    questions.suppliers[0] = { ...questions.suppliers[0], evidenceNote: "" };
    const findings = runAuditChecks(questions);
    for (const check of ["C05", "Q06", "Q12"])
      expect(findings.find((row) => row.check === check)?.severity).toBe("warning");
    expect(readiness(findings).state).toBe("REVIEW_REQUIRED");
    // A Buy line with no price, or one whose price can't be used, still blocks.
    expect(severity(snapshot({}, { selectedQuoteId: null, selectedCost: null }), "A04")).toBe(
      "blocker",
    );
    const expired = snapshot({}, { selectedCost: null });
    expired.quotes[0].validThrough = "2026-11-30";
    expect(severity(expired, "Q03")).toBe("blocker");
    // A Make line's leftover price isn't in the total.
    expect(severity(snapshot({}, { sourceType: "MAKE" }), "A06")).toBe("warning");
    const value = snapshot();
    value.proposal.contractId = null;
    expect(severity(value, "A01")).toBe("blocker");
    value.proposal.contractId = "c1";
    value.proposal.name = "";
    expect(severity(value, "A01")).toBe("blocker");
    expect(severity(snapshot({ boms: [] }), "A02")).toBe("blocker");
    expect(severity(snapshot({ quotes: [] }), "A05")).toBe("blocker");
    const mixed = snapshot();
    mixed.boms[0].currency = "MIXED";
    expect(severity(mixed, "A09")).toBe("blocker");
    const price = snapshot();
    price.quotes[0].revision = "B";
    expect(severity(price, "Q01")).toBe("blocker");
    price.quotes[0].tiers = [];
    expect(severity(price, "A10")).toBe("blocker");
  });

  it("blocks plan errors only when a plan is required", () => {
    const value = snapshot();
    value.quotes[0].currency = "EUR";
    expect(severity(value, "B-currency")).toBe("warning");
    value.boms[0].proposalAmount = "1000000.00";
    expect(severity(value, "B-currency")).toBe("blocker");
  });

  it("names the reason a selected price can't be used, once", () => {
    const held = snapshot({}, { selectedCost: null });
    held.suppliers[0] = { ...held.suppliers[0], eligibility: "ON_HOLD" };
    const found = checks(held);
    expect(found).toContain("S02");
    expect(found).not.toContain("A14");
    expect(severity(held, "S02")).toBe("blocker");
    held.suppliers = [];
    expect(severity(held, "S01")).toBe("blocker");
    expect(checks(held)).not.toContain("A14");
  });

  it("doesn't ask for the goal and source narratives, which were removed", () => {
    const required = snapshot();
    required.boms[0] = {
      ...required.boms[0],
      proposalAmount: "1000000.00",
      goalMethod: "",
      sourceMethod: "",
    };
    expect(checks(required).some((check) => check.includes("methods"))).toBe(false);
  });

  it("says where each finding is fixed", () => {
    const details = snapshot();
    details.proposal.kickoffDate = null;
    expect(find(details, "A01")?.fix).toEqual({ tab: "details", dialog: "proposal" });
    expect(find(snapshot({}, { sourcingBasis: "" }), "C05")?.fix).toEqual({
      tab: "work",
      bomId: "b1",
      itemId: "i1",
      dialog: "compare",
    });
    expect(find(snapshot({}, { commodityCode: "" }), "A07")?.fix).toMatchObject({
      itemId: "i1",
      dialog: "item",
    });
    const held = snapshot({}, { selectedCost: null });
    held.suppliers[0] = { ...held.suppliers[0], eligibility: "ON_HOLD" };
    expect(find(held, "S02")?.fix).toEqual({
      tab: "work",
      bomId: "b1",
      itemId: "i1",
      supplierId: "s1",
      dialog: "supplier",
    });
    const stale = snapshot();
    stale.reviews[0].bomVersion = 3;
    expect(find(stale, "R01")?.fix).toEqual({ tab: "work", bomId: "b1", anchor: "review" });
    const self = snapshot();
    self.reviews[0].reviewerId = "u1";
    expect(find(self, "R02")?.fix).toEqual({ tab: "reviews", bomId: "b1" });
    const empty = snapshot();
    empty.boms[0].items = [];
    expect(find(empty, "A02")?.fix).toEqual({ tab: "work", bomId: "b1", dialog: "item" });
    expect(find(snapshot({ boms: [] }), "A02")?.fix).toEqual({ tab: "work", dialog: "bom" });
    const unknown = snapshot();
    unknown.suppliers[0] = { ...unknown.suppliers[0], businessSize: "UNKNOWN" };
    expect(find(unknown, "B-size-unknown")?.fix).toEqual({
      tab: "sbplan",
      bomId: "b1",
      supplierId: "s1",
      dialog: "supplier",
    });
  });

  it("writes its thresholds into one rules object", () => {
    expect(AUDIT_RULES.smallBusinessPlanThresholdCents).toBe(900_000_00);
    expect(AUDIT_RULES.rulesVersion).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("audit package", () => {
  it.each([
    ["QUOTE", "Supplier quote", "COMPETITIVE", "SYN-Q1", "SYN-DOC-1"],
    ["LTA", "Price agreement", "LTA", "SYN-LTA1", "Agreement schedule A"],
    ["HISTORICAL", "PO history", "HISTORICAL", "PO-987", ""],
    ["ESTIMATE", "Estimate", "ESTIMATE", "E-321", "Similar to SYN-P2"],
  ] as const)(
    "exports how a %s line was priced and omits retired fields",
    async (kind, source, basis, quoteNumber, evidenceReference) => {
      const value = snapshot(
        { quotes: [quote("q1", "s1", "100", { kind, quoteNumber, evidenceReference })] },
        {
          sourcingBasis: basis,
          selectionReason: "For the first lot",
          analysisNote: "Retired comparison",
          justificationReference: "Retired justification",
        },
      );
      const text = new TextDecoder().decode((await buildAuditPackage(value)).zip);
      expect(text).toContain('"How it was priced","Note"');
      const detail = `"${source}","${quoteNumber}","${evidenceReference}","${SOURCING_BASES[basis]}","For the first lot"`;
      // Both the BOM cost buildup and the source selection log have the same details.
      expect(text.split(detail)).toHaveLength(3);
      expect(text).not.toMatch(
        /Price analysis method|Comparison and conclusion|Justification reference|Retired comparison|Retired justification/i,
      );
      expect(text).not.toMatch(
        /Solicitation reference|Bid type|Submitted on|Submission reference|Pricing as of|SYN-RFP-1|SYN-SUB-1/i,
      );
      expect(text).not.toMatch(
        /Eligibility evidence|Exclusion (check|record|search)|SYN-SAM-001|Synthetic approval record|Historical price/i,
      );
      if (kind === "ESTIMATE" || kind === "HISTORICAL")
        expect(text).not.toContain("ORIGINAL DOCUMENT NOT INCLUDED");
      if (kind === "ESTIMATE") expect(text).not.toContain("2027-06-30");
      if (kind === "HISTORICAL") expect(text).toContain('"PO number","Supplier"');
    },
  );

  it("builds the numbered folders, placeholders and a manifest that matches", async () => {
    const value = snapshot({}, { sourcingBasis: "" });
    value.proposal.pricingAsOf = null;
    const result = await buildAuditPackage(value);
    expect(result.name).toBe("SYN-001__AUDIT__2026-12-16__183005Z__V0003.zip");
    const text = new TextDecoder().decode(result.zip);
    for (const [folder] of PACKAGE_FOLDERS) expect(text).toContain(`/${folder}/`);
    expect(text).toContain("00_INDEX_AND_README/07_MANIFEST.json");
    expect(text).toContain("__MISSING.txt");
    expect(text).toContain("ORIGINAL DOCUMENT NOT INCLUDED");
    expect(text).toContain("01_SUBCONTRACTING_GOALS.docx");
    expect(text).not.toMatch(/DCMA approved|DCAA certified|audit guaranteed|100% compliant/i);
    // Counts and labels use the bid-side severities.
    expect(text).toMatch(/\d+ blockers, \d+ questions, \d+ notes/);
    expect(text).toContain('"Question","C05",');
    expect(text).toContain("Quote and agreement validity checked for 2026-12-01.");
    // The manifest's digest of the readme matches the readme's bytes.
    const manifestAt = text.indexOf('{\n  "package"');
    const manifest = JSON.parse(text.slice(manifestAt, text.indexOf("\n}", manifestAt) + 2)) as {
      files: { path: string; sha256: string; bytes: number }[];
    };
    const readme = manifest.files.find(
      (file) => file.path === "00_INDEX_AND_README/00_README.txt",
    )!;
    const readmeText = text.slice(
      text.indexOf("AUDIT PACKAGE: SYN-001"),
      text.indexOf("AUDIT PACKAGE: SYN-001") + readme.bytes,
    );
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(readmeText));
    expect(
      [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join(""),
    ).toBe(readme.sha256);
  });

  it("keeps folder and file names safe", () => {
    expect(safeName("../B&P 12/34")).toBe("B_P_12_34");
    expect(safeName("")).toBe("unnamed");
    expect(safeName("a".repeat(100), 10)).toHaveLength(10);
    expect(safeName("AUX")).toBe("_AUX");
    expect(safeName("com1.txt")).toBe("_com1.txt");
    expect(safeName("Name.")).toBe("Name");
  });
});
