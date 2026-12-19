import { describe, expect, it } from "vitest";
import { AUDIT_RULES, readiness, runAuditChecks, type Finding } from "../../src/domain/auditChecks";
import { buildAuditPackage, PACKAGE_FOLDERS, safeName } from "../../src/domain/auditPackage";
import type { AuditSnapshot } from "../../src/shared/audit";
import type { BomItem, Quote, Supplier } from "../../src/shared/contracts";

const supplier = (id: string, changes: Partial<Supplier> = {}): Supplier => ({
  id,
  name: `Synthetic Supplier ${id}`,
  email: `${id}@example.invalid`,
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

  it("requires a pricing date and judges validity against it", () => {
    const value = snapshot();
    value.proposal.pricingAsOf = null;
    expect(checks(value)).toContain("T01");
    const expired = snapshot();
    expired.quotes[0].validThrough = "2026-11-30";
    expect(checks(expired)).toContain("Q03");
    const soon = snapshot();
    soon.quotes[0].validThrough = "2026-12-20";
    expect(checks(soon)).toContain("Q04");
    expect(checks(soon)).not.toContain("Q03");
  });

  it("flags undated, placeholder and inconsistent quote evidence", () => {
    const value = snapshot();
    value.quotes[0] = {
      ...value.quotes[0],
      issuedDate: null,
      supplierReceivedOn: null,
      evidenceReference: "TBD",
    };
    expect(checks(value)).toEqual(expect.arrayContaining(["Q09", "Q10", "Q11"]));
    const backwards = snapshot();
    backwards.quotes[0] = {
      ...backwards.quotes[0],
      issuedDate: "2026-11-25",
      supplierReceivedOn: "2026-11-21",
    };
    expect(checks(backwards)).toContain("Q12");
    const late = snapshot();
    late.quotes[0].supplierReceivedOn = "2026-12-02";
    expect(checks(late)).toContain("Q13");
  });

  it("requires a price analysis method and a justification for sole sources", () => {
    expect(checks(snapshot({}, { analysisMethod: "" }))).toContain("P01");
    expect(checks(snapshot({}, { analysisNote: "" }))).toContain("P02");
    const sole = checks(snapshot({}, { sourcingBasis: "SOLE_SOURCE" }));
    expect(sole).toContain("C14");
    expect(
      checks(snapshot({}, { sourcingBasis: "SOLE_SOURCE", justificationReference: "SYN-JUST-1" })),
    ).not.toContain("C14");
  });

  it("notices a cheaper usable quote and competition that is claimed but missing", () => {
    expect(checks(snapshot({}, { selectedQuoteId: "q2", selectedCost: "1110.00" }))).toContain(
      "C06",
    );
    const one = snapshot();
    one.quotes = [one.quotes[0]];
    expect(checks(one)).toContain("C10");
  });

  it("checks historical prices for a prior reasonableness record and age", () => {
    const value = snapshot({}, { sourcingBasis: "HISTORICAL", analysisMethod: "PRIOR_PRICE" });
    value.quotes[0] = { ...value.quotes[0], kind: "HISTORICAL", validThrough: "2025-01-15" };
    expect(checks(value)).toEqual(expect.arrayContaining(["P03", "P04"]));
    value.quotes[0].priorReasonablenessReference = "SYN-PA-2025";
    expect(checks(value)).not.toContain("P03");
  });

  it("checks LTA prices against the agreement on the pricing date", () => {
    const value = snapshot({}, { sourcingBasis: "LTA", analysisMethod: "LTA_PRICE" });
    value.quotes[0] = { ...value.quotes[0], kind: "LTA", agreementId: "a1" };
    expect(checks(value)).toContain("P07");
    value.agreements = [
      {
        id: "a1",
        supplier: "Synthetic Supplier s1",
        partNumbers: ["SYN-P1"],
        signedDate: "2027-01-01",
        expiresDate: "2028-01-01",
        fileRef: "",
      },
    ];
    expect(checks(value)).toEqual(expect.arrayContaining(["P09", "P10"]));
    value.agreements[0].signedDate = "2026-01-01";
    value.agreements[0].fileRef = "SYN-LTA";
    expect(checks(value).filter((check) => check.startsWith("P"))).toEqual([]);
  });

  it("checks supplier exclusion screening and its age", () => {
    const value = snapshot();
    value.suppliers[0] = {
      ...value.suppliers[0],
      exclusionResult: "NOT_CHECKED",
      exclusionCheckedOn: null,
    };
    expect(checks(value)).toContain("S06");
    value.suppliers[0] = {
      ...value.suppliers[0],
      exclusionResult: "NO_EXCLUSIONS",
      exclusionCheckedOn: "2025-06-01",
    };
    expect(checks(value)).toContain("S07");
    // Screening is settled before award: never a blocker for the bid.
    expect(severity(value, "S07")).toBe("info");
    value.suppliers[0].exclusionResult = "ACTIVE_EXCLUSION";
    expect(severity(value, "S05")).toBe("warning");
    expect(readiness(runAuditChecks(value)).blockers).toBe(0);
  });

  it("requires an independent review of the current BOM version", () => {
    const stale = snapshot();
    stale.reviews[0].bomVersion = 3;
    expect(checks(stale)).toContain("R01");
    const self = snapshot();
    self.reviews[0].reviewerId = "u1";
    expect(checks(self)).toContain("R02");
  });

  it("flags unpriced lines, missing codes and make lines with a price", () => {
    expect(checks(snapshot({}, { selectedQuoteId: null, selectedCost: null }))).toContain("A04");
    expect(checks(snapshot({}, { commodityCode: "" }))).toContain("A07");
    expect(checks(snapshot({}, { sourceType: "MAKE" }))).toContain("A06");
  });

  it("closes the gaps the review found", () => {
    // A placeholder is not a justification.
    expect(
      checks(snapshot({}, { sourcingBasis: "SOLE_SOURCE", justificationReference: "TBD" })),
    ).toContain("C14");
    // An ordinary quote can't claim the LTA exemption.
    const claimed = checks(
      snapshot({}, { sourcingBasis: "LTA", analysisMethod: "LTA_PRICE", analysisNote: "" }),
    );
    expect(claimed).toEqual(expect.arrayContaining(["C17", "P02"]));
    // A competing quote that arrived after pricing was frozen isn't competition.
    const late = snapshot();
    late.quotes[1].supplierReceivedOn = "2026-12-12";
    expect(checks(late)).toContain("C10");
    // Pricing after submission.
    const order = snapshot();
    order.proposal.pricingAsOf = "2026-12-10";
    expect(checks(order)).toContain("T08");
    // Completed proposals still need their contract for an audit.
    const done = snapshot();
    done.proposal.contractId = null;
    done.proposal.missing = [];
    expect(checks(done)).toContain("A01");
    // A selected price that can't be used leaves the line without a cost.
    expect(checks(snapshot({}, { selectedCost: null }))).toContain("A14");
  });

  it("blocks only what the submission needs", () => {
    // Questions an evaluator may ask, not blockers.
    const questions = snapshot(
      {},
      {
        selectionReason: "",
        sourcingBasis: "SOLE_SOURCE",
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
    for (const check of ["C05", "C14", "P01", "Q06", "Q12"])
      expect(findings.find((row) => row.check === check)?.severity).toBe("warning");
    expect(findings.find((row) => row.check === "S03")?.severity).toBe("info");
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
    // The due date is the team's own; the contract is part of the submission.
    const due = snapshot();
    due.proposal.materialDueDate = null;
    expect(severity(due, "A01")).toBe("warning");
    due.proposal.contractId = null;
    expect(severity(due, "A01")).toBe("blocker");
  });

  it("names the reason a selected price can't be used, once", () => {
    const held = snapshot({}, { selectedCost: null });
    held.suppliers[0] = { ...held.suppliers[0], eligibility: "ON_HOLD" };
    const found = checks(held);
    expect(found).toContain("S02");
    expect(found).not.toContain("A14");
    expect(severity(held, "S02")).toBe("blocker");
  });

  it("makes the pricing date and price analysis blockers when certified data likely applies", () => {
    const value = snapshot({}, { analysisMethod: "" });
    value.proposal.pricingAsOf = null;
    expect(severity(value, "T01")).toBe("warning");
    expect(severity(value, "P01")).toBe("warning");
    value.proposal.bidType = "SOLE_SOURCE";
    value.boms[0].proposalAmount = "3000000.00";
    expect(severity(value, "T01")).toBe("blocker");
    expect(severity(value, "P01")).toBe("blocker");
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
    details.proposal.solicitationReference = "";
    expect(find(details, "A15")?.fix).toEqual({ tab: "details", dialog: "proposal" });
    expect(find(snapshot({}, { selectionReason: "" }), "C05")?.fix).toEqual({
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
    const screening = snapshot();
    screening.suppliers[0] = { ...screening.suppliers[0], exclusionCheckedOn: null };
    expect(find(screening, "S06")?.fix).toEqual({ supplierId: "s1", dialog: "supplier" });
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
  it("builds the numbered folders, placeholders and a manifest that matches", async () => {
    const value = snapshot();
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
    expect(text).toContain('"Question","T01",');
    expect(result.findings.some((row) => row.check === "T01")).toBe(true);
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
