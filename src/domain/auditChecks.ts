import type { AuditSnapshot } from "../shared/audit";
import type { BomItem, Quote, Supplier } from "../shared/contracts";
import { quoteCost, requirementKey } from "./commercial";
import { buildSmallBusinessPlan, cents, dollars, PLAN_RULES } from "./smallBusiness";

/**
 * Audit-readiness checks for the bid: the documentation gaps proposal evaluations and DCAA proposal
 * audits (DFARS 252.215-7002, CAM chapters 5 and 9) cite most.
 *
 * Severity is judged for the proposal, not for purchasing:
 * - blocker: the submission itself needs it (a Buy line with no usable price, a required plan).
 * - warning (shown as a question): something an evaluator or auditor may ask, for the team to answer.
 * - info (a note): context, including award-time items such as exclusion screening.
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
  | "Price analysis"
  | "LTAs and historical prices"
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
  rulesVersion: "2026-12-17",
  /** Warn when selected pricing expires this soon after the pricing date. */
  quoteExpiryWarningDays: 30,
  /** Warn when a historical price is older than this at the pricing date. */
  historicalAgeMonths: 12,
  /** How old a SAM.gov exclusion check may be. */
  exclusionMaxAgeDays: 365,
  /** Fewer distinct suppliers than this with a usable quote is limited competition. */
  minimumComparableSuppliers: 2,
  /** Above this extended amount, a line with limited competition gets a closer look. FAR 2.101 SAT. */
  singleSourceReviewCents: 350_000_00,
  /** References that say nothing. */
  placeholderReferences: ["TBD", "TBA", "UNKNOWN", "N/A", "NA", "NONE", "-", "?", "PENDING"],
  statusMaxAgeDays: PLAN_RULES.statusMaxAgeDays,
  smallBusinessPlanThresholdCents: Number(PLAN_RULES.planThreshold),
  /** A sole-source bid at or above this likely needs certified cost or pricing data (FAR 15.403-4). */
  certifiedPricingThresholdCents: 2_500_000_00,
};
export type AuditRules = typeof AUDIT_RULES;

const BASIS = {
  est: "DFARS 252.215-7002 (estimating system)",
  cpsr: "DFARS 252.244-7001 (purchasing system)",
  pa: "FAR 15.404-1(b) (price analysis)",
  sub: "FAR 15.404-3 (subcontract pricing)",
  adeq: "FAR 15.408 Table 15-2, DCAA CAM ch. 9",
  excl: "FAR 9.405 (excluded parties)",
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
) {
  const asOf = snapshot.proposal.pricingAsOf ?? snapshot.generatedAt.slice(0, 10);
  const frozen = snapshot.proposal.pricingAsOf;
  return (index.get(requirementKey(item)) ?? [])
    .filter((quote) => {
      if (quote.kind === "HISTORICAL" || quote.validThrough < asOf) return false;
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
  const asOf = proposal.pricingAsOf ?? today;
  const quotes = new Map(snapshot.quotes.map((quote) => [quote.id, quote]));
  const index = quoteIndex(snapshot.quotes);
  const suppliers = new Map(snapshot.suppliers.map((supplier) => [supplier.id, supplier]));
  const add = (finding: Finding) => findings.push(finding);
  const onProposal = {
    entityType: "Proposal" as const,
    entityId: proposal.id,
    fix: { tab: "details", dialog: "proposal" } satisfies FixTarget,
  };
  // Certified cost or pricing data is likely required: a sole-source bid at or above the threshold.
  // Then the pricing cutoff date and the subcontract price analysis go in the proposal itself.
  const certified =
    proposal.bidType === "SOLE_SOURCE" &&
    snapshot.boms.some(
      (bom) => (cents(bom.proposalAmount) ?? 0n) >= BigInt(rules.certifiedPricingThresholdCents),
    );

  // Proposal and dates
  // Judged directly: the workspace excuses finished proposals from these, an audit doesn't.
  const missing = [
    !proposal.name.trim() && "name",
    !proposal.contractId && "contract",
    !proposal.materialDueDate && "due date",
  ].filter(Boolean);
  if (missing.length)
    add({
      check: "A01",
      // The submission names the proposal and its contract; the due date is the team's own.
      severity: !proposal.name.trim() || !proposal.contractId ? "blocker" : "warning",
      area: "Proposal and dates",
      message: `Proposal is missing its ${missing.join(", ")}.`,
      basis: `${BASIS.est}; ${BASIS.adeq}`,
      ...onProposal,
    });
  if (blank(proposal.solicitationReference))
    add({
      check: "A15",
      severity: "warning",
      area: "Proposal and dates",
      message: "Record the solicitation (RFP or RFQ) number or where it is filed.",
      basis: BASIS.adeq,
      ...onProposal,
    });
  if (!proposal.pricingAsOf)
    add({
      check: "T01",
      severity: certified ? "blocker" : "warning",
      area: "Proposal and dates",
      message: certified
        ? "Set the date pricing was frozen (Pricing as of). Certified data likely applies, so the proposal needs its cutoff date."
        : "Set the date pricing was frozen (Pricing as of). Until then, quote validity is checked against today.",
      basis: `${BASIS.est}; ${BASIS.cert}`,
      ...onProposal,
    });
  if (proposal.pricingAsOf && proposal.submittedOn && proposal.pricingAsOf > proposal.submittedOn)
    add({
      check: "T08",
      severity: "warning",
      area: "Proposal and dates",
      message: `Pricing is dated ${proposal.pricingAsOf}, after the proposal was submitted on ${proposal.submittedOn}. Correct the date or explain the update.`,
      basis: `${BASIS.est}; ${BASIS.cert}`,
      ...onProposal,
    });
  if (proposal.submittedOn && isPlaceholder(proposal.submissionReference, rules))
    add({
      check: "T07",
      severity: "warning",
      area: "Proposal and dates",
      message: "Record where the submitted proposal and its receipt are filed.",
      basis: BASIS.adeq,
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

  const checkedSuppliers = new Set<string>();
  for (const bom of snapshot.boms) {
    const atBom = { tab: "work", bomId: bom.id } satisfies FixTarget;
    const onBom = { bom: bom.number, entityType: "Bom" as const, entityId: bom.id, fix: atBom };
    if (!bom.items.length)
      add({
        check: "A02",
        severity: "blocker",
        area: "BOM and cost buildup",
        message: `${bom.number} has no lines.`,
        basis: BASIS.est,
        ...onBom,
        fix: { ...atBom, dialog: "item" },
      });
    if (bom.currency === "MIXED")
      add({
        check: "A09",
        severity: "blocker",
        area: "BOM and cost buildup",
        message: `${bom.number} mixes currencies, so it has no reliable total.`,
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
        message: `No independent review has passed version ${bom.version} of ${bom.number}.`,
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
          message: `The review of ${bom.number} was done by the person who prepared it.`,
          basis: BASIS.est,
          ...onBom,
          fix: { ...atBom, tab: "reviews" },
        });
    if (bom.status !== "COMPLETE")
      add({
        check: "R04",
        severity: "warning",
        area: "Reviews and approvals",
        message: `${bom.number} has not been completed by a manager.`,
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
          message: `${bom.number}: ${issue.message}`,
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
      if (item.sourceType === "BUY" && item.selectedQuoteId)
        uses.set(item.selectedQuoteId, (uses.get(item.selectedQuoteId) ?? 0) + 1);

    for (const item of bom.items) {
      const onLine = {
        bom: bom.number,
        line: bom.positions[item.id],
        part: `${item.partNumber} rev ${item.revision}`,
        entityType: "BomItem" as const,
        entityId: item.id,
        fix: { ...atBom, itemId: item.id, dialog: "compare" } satisfies FixTarget,
      };
      const editLine = { ...onLine.fix, dialog: "item" } satisfies FixTarget;
      if (item.sourceType === "MAKE") {
        if (item.selectedQuoteId)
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
        certified,
      });
      if (supplier && !checkedSuppliers.has(supplier.id)) {
        checkedSuppliers.add(supplier.id);
        supplierChecks(add, supplier, asOf, rules);
      }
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
  certified,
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
  certified: boolean;
}) {
  const historical = quote.kind === "HISTORICAL";
  const matches = requirementKey(quote) === requirementKey(item);
  // Applicability
  if (!matches)
    add({
      check: "Q01",
      severity: "blocker",
      area: "Quotes and evidence",
      message: `The selected ${quote.kind.toLowerCase()} ${quote.quoteNumber} doesn't match this part's revision or quality requirements, so the line has no price.`,
      basis: `${BASIS.est}; ${BASIS.pa}`,
      ...onLine,
    });
  if (!historical && quote.validThrough < asOf)
    add({
      check: "Q03",
      severity: "blocker",
      area: "Quotes and evidence",
      message: `Quote ${quote.quoteNumber} expired on ${quote.validThrough}, before pricing as of ${asOf}, so the line has no price.`,
      basis: `${BASIS.est}; ${BASIS.pa}`,
      ...onLine,
    });
  else if (!historical && daysBetween(asOf, quote.validThrough) <= rules.quoteExpiryWarningDays)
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
  if (
    !item.selectedCost &&
    cost &&
    quote.validThrough >= asOf &&
    matches &&
    supplier?.eligibility === "ELIGIBLE"
  )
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
      message: `Quote ${quote.quoteNumber} has NRE or tooling and is used on ${uses} lines. Make sure one-time charges are counted once.`,
      basis: `${BASIS.est}; ${BASIS.adeq}`,
      ...onLine,
    });

  // Evidence and dates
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
  if (!historical) {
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
    const arrived = arrivedOn(quote);
    if (snapshot.proposal.pricingAsOf && arrived > snapshot.proposal.pricingAsOf)
      add({
        check: "Q13",
        severity: "warning",
        area: "Quotes and evidence",
        message: `Quote ${quote.quoteNumber} arrived ${arrived}, after pricing was frozen on ${snapshot.proposal.pricingAsOf}. Record how the update was handled.`,
        basis: BASIS.cert,
        ...onLine,
      });
  }

  // Source selection and competition
  if (item.selectionReason.trim().length < 5)
    add({
      check: "C05",
      severity: "warning",
      area: "Competition and source selection",
      message: "Why this source? Record the reason it was selected.",
      basis: `${BASIS.cpsr}; ${BASIS.est}`,
      ...onLine,
    });
  if (!item.sourcingBasis)
    add({
      check: "C16",
      severity: "warning",
      area: "Competition and source selection",
      message:
        "Record the sourcing basis (competitive, sole, single, directed, LTA, catalog or historical).",
      basis: BASIS.cpsr,
      ...onLine,
    });
  const restricted =
    item.sourcingBasis === "SOLE_SOURCE" ||
    item.sourcingBasis === "SINGLE_SOURCE" ||
    item.sourcingBasis === "DIRECTED_SOURCE";
  if (
    (item.sourcingBasis === "LTA" && quote.kind !== "LTA") ||
    (item.sourcingBasis === "HISTORICAL" && quote.kind !== "HISTORICAL") ||
    (item.analysisMethod === "LTA_PRICE" && quote.kind !== "LTA")
  )
    add({
      check: "C17",
      severity: "warning",
      area: "Competition and source selection",
      message: `The sourcing basis or method says ${quote.kind === "QUOTE" ? "an agreement or historical price" : "something else"}, but the selected price is a ${quote.kind.toLowerCase()}. Make them agree.`,
      basis: `${BASIS.cpsr}; ${BASIS.pa}`,
      ...onLine,
    });
  if (restricted && isPlaceholder(item.justificationReference, rules))
    add({
      check: "C14",
      severity: "warning",
      area: "Competition and source selection",
      message: "Why only this source? Record the sole, single or directed source justification.",
      basis: BASIS.cpsr,
      ...onLine,
    });
  const alternatives = comparableQuotes(snapshot, item, index, quote.currency);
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
  const amount = cents(item.selectedCost);
  if (
    (restricted ||
      (!historical && quote.kind !== "LTA" && bidders < rules.minimumComparableSuppliers)) &&
    amount !== null &&
    amount >= BigInt(rules.singleSourceReviewCents)
  )
    add({
      check: "C11",
      severity: "warning",
      area: "Competition and source selection",
      message: `${dollars(amount)} with limited competition. Make sure the justification and its approval are on file.`,
      basis: BASIS.cpsr,
      ...onLine,
    });
  const lowest = alternatives[0];
  if (
    cost &&
    !historical &&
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

  // Price analysis
  if (!item.analysisMethod)
    add({
      check: "P01",
      // With certified data the subcontract price analysis goes in the proposal (FAR 15.404-3(b)).
      severity: certified ? "blocker" : "warning",
      area: "Price analysis",
      message: "How was the price found fair and reasonable? Record the price analysis method.",
      basis: `${BASIS.pa}; ${BASIS.sub}`,
      ...onLine,
    });
  else if (
    blank(item.analysisNote) &&
    !(item.analysisMethod === "LTA_PRICE" && quote.kind === "LTA")
  )
    add({
      check: "P02",
      severity: "warning",
      area: "Price analysis",
      message: "Record what the price was compared with and the conclusion.",
      basis: `${BASIS.pa}; ${BASIS.cpsr}`,
      ...onLine,
    });

  // LTAs and historical prices
  if (historical) {
    if (isPlaceholder(quote.priorReasonablenessReference, rules))
      add({
        check: "P03",
        severity: "warning",
        area: "LTAs and historical prices",
        message: `Was historical price ${quote.quoteNumber} found fair and reasonable? Record where that is filed.`,
        basis: BASIS.pa,
        ...onLine,
      });
    if (quote.validThrough > asOf)
      add({
        check: "P06",
        severity: "warning",
        area: "LTAs and historical prices",
        message: `Historical price ${quote.quoteNumber} is dated ${quote.validThrough}, after the pricing date. Correct the date or explain.`,
        basis: `${BASIS.est}; ${BASIS.cert}`,
        ...onLine,
      });
    else if (daysBetween(quote.validThrough, asOf) > rules.historicalAgeMonths * 30.4)
      add({
        check: "P04",
        severity: "warning",
        area: "LTAs and historical prices",
        message: `Historical price ${quote.quoteNumber} is from ${quote.validThrough}. Show it is still comparable (quantity, terms, market).`,
        basis: `${BASIS.pa}; ${BASIS.est}`,
        ...onLine,
      });
  }
  if (quote.kind === "LTA") {
    const agreement = snapshot.agreements.find((row) => row.id === quote.agreementId);
    if (!agreement)
      add({
        check: "P07",
        severity: "warning",
        area: "LTAs and historical prices",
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
          area: "LTAs and historical prices",
          message: `The ${agreement.supplier} LTA doesn't list this part or supplier.`,
          basis: `${BASIS.pa}; ${BASIS.cpsr}`,
          ...onLine,
        });
      if (agreement.signedDate > asOf || (agreement.expiresDate && agreement.expiresDate < asOf))
        add({
          check: "P09",
          severity: "warning",
          area: "LTAs and historical prices",
          message: `The ${agreement.supplier} LTA wasn't in effect on the pricing date.`,
          basis: `${BASIS.pa}; ${BASIS.est}`,
          ...onLine,
        });
      if (blank(agreement.fileRef) || !agreement.expiresDate)
        add({
          check: "P10",
          severity: "warning",
          area: "LTAs and historical prices",
          message: `Record the ${agreement.supplier} LTA's end date and where the signed agreement is filed.`,
          basis: BASIS.cpsr,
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

function supplierChecks(
  add: (finding: Finding) => void,
  supplier: Supplier,
  asOf: string,
  rules: AuditRules,
) {
  // Supplier approval and exclusion screening are settled before award, not for the bid.
  const on = {
    entityType: "Supplier" as const,
    entityId: supplier.id,
    fix: { supplierId: supplier.id, dialog: "supplier" } satisfies FixTarget,
  };
  if (supplier.eligibility === "ELIGIBLE" && blank(supplier.evidenceNote))
    add({
      check: "S03",
      severity: "info",
      area: "Suppliers",
      message: `Before award: record the evidence for ${supplier.name}'s eligibility.`,
      basis: BASIS.cpsr,
      ...on,
    });
  if (supplier.exclusionResult === "ACTIVE_EXCLUSION")
    add({
      check: "S05",
      severity: "warning",
      area: "Suppliers",
      message: `${supplier.name} has an active exclusion. How will it be handled before award?`,
      basis: BASIS.excl,
      ...on,
    });
  else if (supplier.exclusionResult === "NOT_CHECKED" || !supplier.exclusionCheckedOn)
    add({
      check: "S06",
      severity: "info",
      area: "Suppliers",
      message: `Before award: record a SAM.gov exclusion check for ${supplier.name}.`,
      basis: BASIS.excl,
      ...on,
    });
  else if (daysBetween(supplier.exclusionCheckedOn, asOf) > rules.exclusionMaxAgeDays)
    add({
      check: "S07",
      severity: "info",
      area: "Suppliers",
      message: `Before award: the exclusion check for ${supplier.name} is from ${supplier.exclusionCheckedOn}. Check again.`,
      basis: BASIS.excl,
      ...on,
    });
  else if (supplier.exclusionCheckedOn > asOf)
    add({
      check: "S08",
      severity: "info",
      area: "Suppliers",
      message: `The exclusion check for ${supplier.name} (${supplier.exclusionCheckedOn}) is after the pricing date. If one was done before pricing, record it.`,
      basis: BASIS.excl,
      ...on,
    });
  if (
    supplier.exclusionResult !== "NOT_CHECKED" &&
    isPlaceholder(supplier.exclusionReference, rules)
  )
    add({
      check: "S06",
      severity: "info",
      area: "Suppliers",
      message: `Before award: say where the exclusion search result for ${supplier.name} is filed.`,
      basis: BASIS.excl,
      ...on,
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
