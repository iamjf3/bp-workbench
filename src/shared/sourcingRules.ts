import type { BomItem, Quote } from "./contracts";

/** Parts that take longer to quote, found by commodity code or by a word in a quality clause. */
export type LongLeadRule = {
  id: string;
  name: string;
  commodityCodes: string[];
  clauseWords: string[];
  /** "weeks": a return date that many weeks out. "ask": ask the supplier when they can quote. */
  returnBy: "weeks" | "ask";
  weeks: number;
  /** Shown inside the workbench only. */
  notice: string;
};
export type StockSite = { name: string; url: string };
export type SourcingRules = {
  /** The name suppliers know you by, used in the RFQ email. */
  company: string;
  subject: string;
  body: string;
  returnBySentence: string;
  askReturnSentence: string;
  returnDays: number;
  validDays: number;
  includeLastPo: boolean;
  longLead: LongLeadRule[];
  /** What suggests a supplier for an RFQ, strongest first. */
  recommendBy: ("PO_HISTORY" | "COMMODITY")[];
  /** Searched with the manufacturer part number only; {part} is replaced. */
  stockSites: StockSite[];
  /** Quotes this old that no BOM uses are removed. 0 keeps them. */
  quoteMonths: number;
};

export const DEFAULT_SOURCING_RULES: SourcingRules = {
  company: "",
  subject: "Request for quote: {proposal}",
  body: `Hello,

{company} is requesting a quotation for {proposal}. Please provide pricing, lead time, MOQ and country of origin.

Quotes are to be valid until {validUntil}. {returnBy}

If tariffs apply, please list them separately. Do not include them in the unit cost.`,
  returnBySentence: "Please return quotes by {returnDate}.",
  askReturnSentence: "When can you return this quote by?",
  returnDays: 7,
  validDays: 90,
  includeLastPo: true,
  longLead: [
    {
      id: "cca",
      name: "CCA",
      commodityCodes: ["CCA"],
      clauseWords: ["CCA"],
      returnBy: "weeks",
      weeks: 6,
      notice:
        "There's a CCA component on this proposal. The quote will have around 6 to 8 weeks lead time. Please notify PM if extension is needed.",
    },
  ],
  recommendBy: ["PO_HISTORY", "COMMODITY"],
  stockSites: [
    { name: "Octopart", url: "https://octopart.com/search?q={part}" },
    { name: "FindChips", url: "https://www.findchips.com/search/{part}" },
  ],
  quoteMonths: 12,
};

/** Stored rules over the defaults, so a setting added later still has a value. */
export const sourcingRules = (stored: unknown): SourcingRules => ({
  ...DEFAULT_SOURCING_RULES,
  ...(stored && typeof stored === "object" ? (stored as Partial<SourcingRules>) : {}),
});

/** The first long-lead rule a line falls under. */
export function longLeadRule(
  item: Pick<BomItem, "commodityCode" | "qualityClauses">,
  rules: SourcingRules,
): LongLeadRule | null {
  const code = item.commodityCode.trim().toUpperCase();
  const words = item.qualityClauses.flatMap((clause) => clause.toUpperCase().split(/[^A-Z0-9]+/));
  return (
    rules.longLead.find(
      (rule) =>
        (code && rule.commodityCodes.some((value) => value.toUpperCase() === code)) ||
        rule.clauseWords.some((word) => words.includes(word.toUpperCase())),
    ) ?? null
  );
}

/**
 * Quotes past the keeping time that nothing uses. Agreement prices stay with their agreement, and
 * a price selected on any BOM stays as that BOM's record.
 */
export function oldQuotes<T extends Pick<Quote, "id" | "kind" | "receivedAt" | "validThrough">>(
  quotes: T[],
  selected: Set<string>,
  months: number,
  now = new Date(),
): T[] {
  if (!months) return [];
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - months);
  const today = now.toISOString().slice(0, 10);
  return quotes.filter(
    (quote) =>
      quote.kind !== "LTA" &&
      !selected.has(quote.id) &&
      Date.parse(quote.receivedAt) < cutoff.getTime() &&
      quote.validThrough.slice(0, 10) < today,
  );
}
