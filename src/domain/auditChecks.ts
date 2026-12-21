import { bomLabel, isQuoted } from "./procurement";
import type { AuditSnapshot } from "../shared/audit";
import type { BomItem, Quote, Supplier } from "../shared/contracts";
import { quoteCost, requirementKey, undatedPrice } from "./commercial";
import { buildSmallBusinessPlan, PLAN_RULES } from "./smallBusiness";

/**
 * Audit-readiness checks for the bid: the documentation gaps proposal evaluations and DCAA proposal
 * audits (DFARS 252.215-7002, CAM chapters 5 and 9) cite most.
 *
 * Severity is judged for the proposal, not for purchasing:
 * - blocker: the submission itself needs it (a Buy line with no usable price, a required plan).
 * - warning (shown as a question): something an evaluator or auditor may ask, for the team to answer.
 * - info (a note): context for the reviewer.
 *
 * A passing check means the record is there and consistent, not that the reasoning in it is good
 * enough: that still takes a person. Nothing here says a proposal is approved or compliant.
 */

export type Severity = "blocker" | "warning" | "info";
export const SEVERITY_TEXT: Record<Severity, string> = {
  blocker: "Blocker",
  warning: "Question",
  info: "Note",
};
export const SEVERITY_PLURAL: Record<Severity, string> = {
  blocker: "blockers",
  warning: "questions",
  info: "notes",
};

/** Where in the proposal workspace a finding is fixed. Tabs are the proposal page's own. */
export type FixTarget = {
  /** Omitted when the fix is a dialog that doesn't belong to one tab (a supplier record). */
  tab?: "work" | "details" | "sbplan" | "packaging" | "evidence" | "reviews";
  bomId?: string;
  itemId?: string;
  supplierId?: string;
  dialog?: "proposal" | "bom" | "item" | "compare" | "supplier";
  /** A section of the tab to scroll to. */
  anchor?: "review";
};
export type Area =
  | "Proposal and dates"
  | "BOM and cost buildup"
  | "Quotes and evidence"
  | "Competition and source selection"
  | "Price agreements"
  | "Suppliers"
  | "Reviews and approvals"
  | "Small business plan";

export type Finding = {
  check: string;
  severity: Severity;
  area: Area;
  message: string;
  /** The clause or guidance the check comes from. */
  basis: string;
  bom?: string;
  line?: number;
  part?: string;
  entityType: "Proposal" | "Bom" | "BomItem" | "Quote" | "Supplier";
  entityId: string;
  /** Where to fix it. Absent when there is no one place. */
  fix?: FixTarget;
};

/** Screening values. Company policy may set others; every package records the ones it used. */
export const AUDIT_RULES = {
  rulesVersion: "2026-12-19",
  /** Warn when selected pricing expires this soon after the pricing date. */
  quoteExpiryWarningDays: 30,
  /** Fewer distinct suppliers than this with a usable quote is limited competition. */
  minimumComparableSuppliers: 2,
  /** References that say nothing. */
  placeholderReferences: ["TBD", "TBA", "UNKNOWN", "N/A", "NA", "NONE", "-", "?", "PENDING"],
  statusMaxAgeDays: PLAN_RULES.statusMaxAgeDays,
  smallBusinessPlanThresholdCents: Number(PLAN_RULES.planThreshold),
};
export type AuditRules = typeof AUDIT_RULES;

const BASIS = {
  est: "DFARS 252.215-7002 (estimating system)",
  cpsr: "DFARS 252.244-7001 (purchasing system)",
  pa: "FAR 15.404-1(b) (price analysis)",
  adeq: "FAR 15.408 Table 15-2, DCAA CAM ch. 9",
  sbp: "FAR 19.702, 52.219-9",
  cert: "FAR 15.403-4, 15.406-2 (certified data)",
};

/** A reference that says nothing, such as "TBD", counts as missing. */
export function isPlaceholder(
  value: string | null | undefined,
  rules: Pick<AuditRules, "placeholderReferences"> = AUDIT_RULES,
) {
  const plain = (value ?? "").trim();
  return plain.length < 3 || rules.placeholderReferences.includes(plain.toUpperCase());
}

/** Use the snapshot day for a reproducible check when neither date was set. */
export function pricingDate(snapshot: AuditSnapshot, today = snapshot.generatedAt.slice(0, 10)) {
  return snapshot.proposal.pricingAsOf || snapshot.proposal.materialDueDate || today;
}

export const PRICE_SOURCES: Record<Quote["kind"], string> = {
  QUOTE: "Supplier quote",
  LTA: "Price agreement",
  HISTORICAL: "PO history",
  ESTIMATE: "Estimate",
};

/** When a quote's response arrived. */
export const arrivedOn = (quote: Quote) =>
  quote.supplierReceivedOn ?? quote.receivedAt.slice(0, 10);

/**
 * Prices that could have competed for a line on the pricing date: current quotes that had arrived
 * by then, and LTA prices whose agreement was in effect, from eligible suppliers, with a price at
 * the line's quantity. One definition for the checks and the package.
 */
export function comparableQuotes(
  snapshot: AuditSnapshot,
  item: BomItem,
  index: Map<string, Quote[]> = quoteIndex(snapshot.quotes),
  currency?: string,
  asOf = pricingDate(snapshot),
) {
  const frozen = snapshot.proposal.pricingAsOf;
  return (index.get(requirementKey(item)) ?? [])
    .filter((quote) => {
      if (undatedPrice(quote.kind) || quote.validThrough < asOf) return false;
      if (currency && quote.currency !== currency) return false;
      if (quote.kind === "QUOTE" && frozen && arrivedOn(quote) > frozen) return false;
      if (quote.kind === "LTA") {
        const agreement = snapshot.agreements.find((row) => row.id === quote.agreementId);
        if (
          !agreement ||
          agreement.signedDate > asOf ||
          (agreement.expiresDate && agreement.expiresDate < asOf)
        )
          return false;
      }
      return (
        snapshot.suppliers.find((row) => row.id === quote.supplierId)?.eligibility === "ELIGIBLE"
      );
    })
    .map((quote) => ({ quote, cost: quoteCost(quote, item.quantity) }))
    .filter(
      (entry): entry is { quote: Quote; cost: NonNullable<ReturnType<typeof quoteCost>> } =>
        entry.cost !== null,
    )
    .sort((a, b) => Number(a.cost.total) - Number(b.cost.total));
}
export function quoteIndex(quotes: Quote[]) {
  const index = new Map<string, Quote[]>();
  for (const quote of quotes) {
    const key = requirementKey(quote);
    index.set(key, [...(index.get(key) ?? []), quote]);
  }
  return index;
}

const day = (value: string) => Date.parse(`${value.slice(0, 10)}T00:00:00Z`);
const daysBetween = (from: string, to: string) => Math.round((day(to) - day(from)) / 86_400_000);
const blank = (value: string | null | undefined) => !value || !value.trim();

export function runAuditChecks(
  snapshot: AuditSnapshot,
  rules: AuditRules = AUDIT_RULES,
  today = snapshot.generatedAt.slice(0, 10),
): Finding[] {
  const findings: Finding[] = [];
  const { proposal } = snapshot;
  const asOf = pricingDate(snapshot, today);
  const quotes = new Map(snapshot.quotes.map((quote) => [quote.id, quote]));
  const index = quoteIndex(snapshot.quotes);
  const suppliers = new Map(snapshot.suppliers.map((supplier) => [supplier.id, supplier]));
  const add = (finding: Finding) => findings.push(finding);
  const onProposal = {
    entityType: "Proposal" as const,
    entityId: proposal.id,
    fix: { tab: "details", dialog: "proposal" } satisfies FixTarget,
  };
  // Proposal and dates
  // Judged directly: the workspace excuses finished proposals from these, an audit doesn't.
  const missing = [
    !proposal.name.trim() && "name",
    !proposal.contractId && "contract",
    blank(proposal.number) && "number",
    blank(proposal.customer) && "customer",
    !proposal.kickoffDate && "kickoff date",
  ].filter(Boolean);
  if (missing.length)
    add({
      check: "A01",
      // Only the missing name or contract blocks the bid.
      severity: !proposal.name.trim() || !proposal.contractId ? "blocker" : "warning",
      area: "Proposal and dates",
      message: `Proposal is missing its ${missing.join(", ")}.`,
      basis: `${BASIS.est}; ${BASIS.adeq}`,
      ...onProposal,
    });
  if (!snapshot.boms.length)
    add({
      check: "A02",
      severity: "blocker",
      area: "BOM and cost buildup",
      message: "Add the priced BOM, or note why material pricing is outside this proposal.",
      basis: BASIS.est,
      ...onProposal,
      fix: { tab: "work", dialog: "bom" },
    });

  for (const bom of snapshot.boms) {
    const atBom = { tab: "work", bomId: bom.id } satisfies FixTarget;
    const onBom = { bom: bomLabel(bom), entityType: "Bom" as const, entityId: bom.id, fix: atBom };
    if (!bom.items.length)
      add({
        check: "A02",
        severity: "blocker",
        area: "BOM and cost buildup",
        message: `${bomLabel(bom)} has no lines.`,
        basis: BASIS.est,
        ...onBom,
        fix: { ...atBom, dialog: "item" },
      });
    if (bom.currency === "MIXED")
      add({
        check: "A09",
        severity: "blocker",
        area: "BOM and cost buildup",
        message: `${bomLabel(bom)} mixes currencies, so it has no reliable total.`,
        basis: `${BASIS.est}; ${BASIS.adeq}`,
        ...onBom,
      });

    // Reviews and approvals
    const passed = snapshot.reviews.filter(
      (review) =>
        review.bomId === bom.id && review.status === "PASSED" && review.bomVersion === bom.version,
    );
    if (!passed.length)
      add({
        check: "R01",
        severity: "blocker",
        area: "Reviews and approvals",
        message: `No independent review has passed version ${bom.version} of ${bomLabel(bom)}.`,
        basis: BASIS.est,
        ...onBom,
        fix: { ...atBom, anchor: "review" },
      });
    for (const review of passed)
      if (
        review.reviewerId &&
        (review.reviewerId === review.requestedById || review.reviewerId === bom.assigneeId)
      )
        add({
          check: "R02",
          severity: "blocker",
          area: "Reviews and approvals",
          message: `The review of ${bomLabel(bom)} was done by the person who prepared it.`,
          basis: BASIS.est,
          ...onBom,
          fix: { ...atBom, tab: "reviews" },
        });
    if (bom.status !== "COMPLETE")
      add({
        check: "R04",
        severity: "warning",
        area: "Reviews and approvals",
        message: `${bomLabel(bom)} has not been completed by a manager.`,
        basis: BASIS.est,
        ...onBom,
        fix: { ...atBom, anchor: "review" },
      });

    // Small business plan
    const plan = buildSmallBusinessPlan({
      items: bom.items,
      quotes: snapshot.quotes,
      suppliers: snapshot.suppliers,
      groups: snapshot.commodityGroups,
      proposalAmount: bom.proposalAmount,
      today: asOf,
    });
    // Only a plan this proposal is known to need can block it (FAR 19.702(a)).
    const planApplies = plan.planRequired === true;
    const atPlan = { tab: "sbplan", bomId: bom.id } satisfies FixTarget;
    for (const issue of plan.issues)
      if (issue.level !== "info" && issue.code !== "unpriced")
        add({
          check: `B-${issue.code}`,
          severity: issue.level === "blocker" && planApplies ? "blocker" : "warning",
          area: "Small business plan",
          message: `${bomLabel(bom)}: ${issue.message}`,
          basis: BASIS.sbp,
          ...onBom,
          fix: issue.itemIds?.length
            ? { ...atBom, itemId: issue.itemIds[0], dialog: "compare" }
            : issue.supplierIds?.length === 1
              ? { ...atPlan, supplierId: issue.supplierIds[0], dialog: "supplier" }
              : atPlan,
        });

    // One-time charges counted on every line that uses the same quote.
    const uses = new Map<string, number>();
    for (const item of bom.items)
      if (isQuoted(item) && item.selectedQuoteId)
        uses.set(item.selectedQuoteId, (uses.get(item.selectedQuoteId) ?? 0) + 1);

    for (const item of bom.items) {
      const onLine = {
        bom: bomLabel(bom),
        line: bom.positions[item.id],
        part: `${item.partNumber} rev ${item.revision}`,
        entityType: "BomItem" as const,
        entityId: item.id,
        fix: { ...atBom, itemId: item.id, dialog: "compare" } satisfies FixTarget,
      };
      const editLine = { ...onLine.fix, dialog: "item" } satisfies FixTarget;
      if (!isQuoted(item)) {
        if (item.sourceType === "MAKE" && item.selectedQuoteId)
          add({
            check: "A06",
            // Make lines aren't priced from quotes, so the total leaves it out.
            severity: "warning",
            area: "BOM and cost buildup",
            message:
              "A Make line still has a purchase price selected. Clear it or change the line to Buy.",
            basis: BASIS.est,
            ...onLine,
            fix: editLine,
          });
        continue;
      }
      if (blank(item.commodityCode))
        add({
          check: "A07",
          severity: "warning",
          area: "BOM and cost buildup",
          message: "Buy line has no commodity code, so it can't be grouped in the plan.",
          basis: `${BASIS.sbp}; ${BASIS.est}`,
          ...onLine,
          fix: editLine,
        });
      if (!item.selectedQuoteId) {
        add({
          check: "A04",
          severity: "blocker",
          area: "BOM and cost buildup",
          message: "Buy line has no selected price.",
          basis: `${BASIS.est}; ${BASIS.adeq}`,
          ...onLine,
        });
        continue;
      }
      const quote = quotes.get(item.selectedQuoteId);
      if (!quote) {
        add({
          check: "A05",
          severity: "blocker",
          area: "BOM and cost buildup",
          message: "The selected price record can't be found.",
          basis: BASIS.est,
          ...onLine,
        });
        continue;
      }
      const supplier = suppliers.get(quote.supplierId);
      lineChecks({
        add,
        item,
        quote,
        supplier,
        onLine,
        asOf,
        rules,
        snapshot,
        index,
        uses: uses.get(quote.id) ?? 0,
      });
    }
  }
  return findings.sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity));
}
const SEVERITIES: Severity[] = ["blocker", "warning", "info"];

function lineChecks({
  add,
  item,
  quote,
  supplier,
  onLine,
  asOf,
  rules,
  snapshot,
  index,
  uses,
}: {
  add: (finding: Finding) => void;
  item: BomItem;
  quote: Quote;
  supplier: Supplier | undefined;
  onLine: Pick<Finding, "bom" | "line" | "part" | "entityType" | "entityId"> & {
    fix: FixTarget;
  };
  asOf: string;
  rules: AuditRules;
  snapshot: AuditSnapshot;
  index: Map<string, Quote[]>;
  uses: number;
}) {
  const supplierPrice = !undatedPrice(quote.kind);
  const expired = supplierPrice && quote.validThrough < asOf;
  const matches = requirementKey(quote) === requirementKey(item);
  // Applicability
  if (!matches)
    add({
      check: "Q01",
      severity: "blocker",
      area: "Quotes and evidence",
      message: `The selected ${PRICE_SOURCES[quote.kind]} ${quote.quoteNumber} doesn't match this part's revision or quality requirements, so the line has no price.`,
      basis: `${BASIS.est}; ${BASIS.pa}`,
      ...onLine,
    });
  if (expired)
    add({
      check: "Q03",
      severity: "blocker",
      area: "Quotes and evidence",
      message: `Quote ${quote.quoteNumber} expired on ${quote.validThrough}, before the pricing date of ${asOf}, so the line has no price.`,
      basis: `${BASIS.est}; ${BASIS.pa}`,
      ...onLine,
    });
  else if (supplierPrice && daysBetween(asOf, quote.validThrough) <= rules.quoteExpiryWarningDays)
    add({
      check: "Q04",
      severity: "warning",
      area: "Quotes and evidence",
      message: `Quote ${quote.quoteNumber} expires ${quote.validThrough}, within ${rules.quoteExpiryWarningDays} days of the pricing date.`,
      basis: BASIS.est,
      ...onLine,
    });
  const cost = quoteCost(quote, item.quantity);
  // Q01, S01 and S02 name the reason when they apply; this catches the rest.
  if (!item.selectedCost && cost && !expired && matches && supplier?.eligibility === "ELIGIBLE")
    add({
      check: "A14",
      severity: "blocker",
      area: "BOM and cost buildup",
      message: `The selected price ${quote.quoteNumber} can't be used on the pricing date, so the line has no cost.`,
      basis: BASIS.est,
      ...onLine,
    });
  if (!cost)
    add({
      check: "A10",
      severity: "blocker",
      area: "BOM and cost buildup",
      message: `No price on ${quote.quoteNumber} applies at ${item.quantity} units after the minimum order.`,
      basis: `${BASIS.pa}; ${BASIS.est}`,
      ...onLine,
    });
  else {
    if (BigInt(cost.purchasedQuantity) > BigInt(item.quantity))
      add({
        check: "A11",
        severity: "warning",
        area: "BOM and cost buildup",
        message: `The minimum order adds ${BigInt(cost.purchasedQuantity) - BigInt(item.quantity)} units to this line. Explain how the excess is treated.`,
        basis: `${BASIS.est}; ${BASIS.pa}`,
        ...onLine,
      });
    if (Number(cost.total) === 0)
      add({
        check: "A12",
        severity: "warning",
        area: "BOM and cost buildup",
        message: "The selected price is zero. Confirm the terms that support it.",
        basis: BASIS.pa,
        ...onLine,
      });
  }
  if (uses > 1 && (Number(quote.nre) > 0 || Number(quote.tooling) > 0))
    add({
      check: "A13",
      severity: "warning",
      area: "BOM and cost buildup",
      message: `${PRICE_SOURCES[quote.kind]} ${quote.quoteNumber} has NRE or tooling and is used on ${uses} lines. Make sure one-time charges are counted once.`,
      basis: `${BASIS.est}; ${BASIS.adeq}`,
      ...onLine,
    });

  // Evidence and dates
  if (quote.kind === "ESTIMATE" && isPlaceholder(quote.evidenceReference, rules))
    add({
      check: "Q14",
      severity: "warning",
      area: "Quotes and evidence",
      message: `Estimated price ${quote.quoteNumber}: note which similar part or reason it's based on.`,
      basis: BASIS.est,
      ...onLine,
    });
  if (supplierPrice) {
    const reference = quote.evidenceReference.trim();
    if (!reference)
      add({
        check: "Q06",
        severity: "warning",
        area: "Quotes and evidence",
        message: `Where is quote ${quote.quoteNumber} filed? Record a reference to the original document.`,
        basis: `${BASIS.est}; ${BASIS.adeq}`,
        ...onLine,
      });
    else if (rules.placeholderReferences.includes(reference.toUpperCase()))
      add({
        check: "Q09",
        severity: "warning",
        area: "Quotes and evidence",
        message: `Quote ${quote.quoteNumber} has a placeholder reference (“${reference}”). Record where the document actually is.`,
        basis: BASIS.est,
        ...onLine,
      });
    if (!quote.issuedDate)
      add({
        check: "Q10",
        severity: "warning",
        area: "Quotes and evidence",
        message: `Record the date printed on quote ${quote.quoteNumber}.`,
        basis: `${BASIS.pa}; ${BASIS.est}`,
        ...onLine,
      });
    if (!quote.supplierReceivedOn)
      add({
        check: "Q11",
        severity: "warning",
        area: "Quotes and evidence",
        message: `Record when quote ${quote.quoteNumber} was received from the supplier.`,
        basis: `${BASIS.cert}; ${BASIS.est}`,
        ...onLine,
      });
    if (
      (quote.issuedDate &&
        quote.supplierReceivedOn &&
        quote.issuedDate > quote.supplierReceivedOn) ||
      (quote.issuedDate && quote.validThrough < quote.issuedDate)
    )
      add({
        check: "Q12",
        severity: "warning",
        area: "Quotes and evidence",
        message: `The dates on quote ${quote.quoteNumber} don't agree (issued, received, valid through). Correct them or explain.`,
        basis: BASIS.est,
        ...onLine,
      });
  }

  // Source selection and competition
  if (blank(item.sourcingBasis))
    add({
      check: "C05",
      severity: "warning",
      area: "Competition and source selection",
      message: "How was this line priced? Choose it when you select the source.",
      basis: `${BASIS.cpsr}; ${BASIS.est}`,
      ...onLine,
    });
  const alternatives = comparableQuotes(snapshot, item, index, quote.currency, asOf);
  const bidders = new Set(alternatives.map((entry) => entry.quote.supplierId)).size;
  if (item.sourcingBasis === "COMPETITIVE" && bidders < rules.minimumComparableSuppliers)
    add({
      check: "C10",
      severity: "warning",
      area: "Competition and source selection",
      message: `Marked competitive, but only ${bidders} supplier${bidders === 1 ? " has" : "s have"} a usable quote. Record the market search and who declined.`,
      basis: `${BASIS.cpsr}; ${BASIS.pa}`,
      ...onLine,
    });
  const lowest = alternatives[0];
  if (
    cost &&
    supplierPrice &&
    lowest &&
    lowest.quote.id !== quote.id &&
    Number(lowest.cost.total) < Number(cost.total)
  )
    add({
      check: "C06",
      severity: "warning",
      area: "Competition and source selection",
      message: `A lower usable quote exists (${lowest.quote.quoteNumber}). Explain why the selected one is better value.`,
      basis: `${BASIS.cpsr}; ${BASIS.pa}`,
      ...onLine,
    });

  // Price agreements
  if (quote.kind === "LTA") {
    const agreement = snapshot.agreements.find((row) => row.id === quote.agreementId);
    if (!agreement)
      add({
        check: "P07",
        severity: "warning",
        area: "Price agreements",
        message: `Which agreement supports LTA price ${quote.quoteNumber}? It isn't linked to one on record.`,
        basis: `${BASIS.est}; ${BASIS.cpsr}`,
        ...onLine,
      });
    else {
      const partListed = agreement.partNumbers.some(
        (part) => part.trim().toUpperCase() === item.partNumber.trim().toUpperCase(),
      );
      if (
        (supplier &&
          agreement.supplier.trim().toLowerCase() !== supplier.name.trim().toLowerCase()) ||
        !partListed
      )
        add({
          check: "P08",
          severity: "warning",
          area: "Price agreements",
          message: `The ${agreement.supplier} LTA doesn't list this part or supplier.`,
          basis: `${BASIS.pa}; ${BASIS.cpsr}`,
          ...onLine,
        });
      if (agreement.signedDate > asOf || (agreement.expiresDate && agreement.expiresDate < asOf))
        add({
          check: "P09",
          severity: "warning",
          area: "Price agreements",
          message: `The ${agreement.supplier} LTA wasn't in effect on the pricing date.`,
          basis: `${BASIS.pa}; ${BASIS.est}`,
          ...onLine,
        });
    }
  }
  if (supplier && supplier.eligibility !== "ELIGIBLE")
    add({
      check: "S02",
      // The workbench prices only eligible suppliers' quotes, so the line has no price.
      severity: "blocker",
      area: "Suppliers",
      message: `${supplier.name} is ${supplier.eligibility.toLowerCase().replaceAll("_", " ")}, so the line has no price. Choose another source or update the supplier.`,
      basis: BASIS.cpsr,
      ...onLine,
      fix: { ...onLine.fix, supplierId: supplier.id, dialog: "supplier" },
    });
  if (!supplier)
    add({
      check: "S01",
      severity: "blocker",
      area: "Suppliers",
      message: "The selected supplier record can't be found, so the line has no price.",
      basis: BASIS.cpsr,
      ...onLine,
    });
}

export type Readiness = {
  state: "INCOMPLETE" | "REVIEW_REQUIRED" | "STRUCTURED_CHECKS_PASSED";
  blockers: number;
  warnings: number;
  info: number;
};
export function readiness(findings: Finding[]): Readiness {
  const count = (severity: Severity) =>
    findings.filter((finding) => finding.severity === severity).length;
  const blockers = count("blocker");
  const warnings = count("warning");
  return {
    state: blockers ? "INCOMPLETE" : warnings ? "REVIEW_REQUIRED" : "STRUCTURED_CHECKS_PASSED",
    blockers,
    warnings,
    info: count("info"),
  };
}
export const READINESS_TEXT: Record<Readiness["state"], string> = {
  INCOMPLETE: "Incomplete: blockers to fix before submitting",
  REVIEW_REQUIRED: "No blockers: questions to answer or explain",
  STRUCTURED_CHECKS_PASSED: "Structured checks passed",
};
