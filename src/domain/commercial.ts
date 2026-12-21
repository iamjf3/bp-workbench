import type { BomItem, Quote, Supplier } from "../shared/contracts";
import { isQuoted } from "./procurement";

/** Six-place fixed point. No binary floating-point arithmetic enters authoritative costs. */
const SCALE = 1_000_000n;
const MAX_QUANTITY = 1_000_000_000n;
function decimal(value: string, places = 6): bigint | null {
  if (!new RegExp(`^\\d{1,12}(?:\\.\\d{1,${places}})?$`).test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * SCALE + BigInt(fraction.padEnd(6, "0"));
}
function units(value: string): bigint | null {
  if (!/^\d{1,10}$/.test(value)) return null;
  const parsed = BigInt(value);
  return parsed > 0n && parsed <= MAX_QUANTITY ? parsed : null;
}
function money(value: bigint): string {
  const cents = (value + 5_000n) / 10_000n;
  return `${cents / 100n}.${(cents % 100n).toString().padStart(2, "0")}`;
}
export function validQuantity(value: string): boolean {
  return units(value) !== null;
}

/** One-time charges, each counted once per line that uses the quote. */
export const ONE_TIME_CHARGES = [
  "nre",
  "tooling",
  "packaging",
  "freight",
  "otherCharges",
  "base",
  "pcb",
  "solder",
  "stencils",
  "waveRouter",
  "pallet",
] as const;
export type OneTimeCharge = (typeof ONE_TIME_CHARGES)[number];
type Commercial = Pick<
  Quote,
  "tiers" | "moq" | "currency" | "packQuantity" | "packCost" | "tariffEach" | OneTimeCharge
>;
const charge = (quote: Partial<Record<OneTimeCharge, string>>, name: OneTimeCharge) =>
  quote[name] ?? "0";
const packCostOf = (quote: Pick<Quote, "packCost">) =>
  quote.packCost === null || quote.packCost === undefined || quote.packCost === ""
    ? null
    : quote.packCost;

export function validateQuoteCommercial(quote: Commercial): string | null {
  if (!/^[A-Z]{3}$/.test(quote.currency)) return "Use a three-letter currency code.";
  if (units(quote.moq) === null) return "MOQ must be a positive whole number (up to one billion).";
  const packQuantity = quote.packQuantity ?? null;
  if (packQuantity !== null && units(String(packQuantity)) === null)
    return "Pack quantity must be a positive whole number.";
  const packCost = packCostOf(quote);
  if (packCost !== null) {
    if (decimal(packCost) === null)
      return "Pack price must be a nonnegative number with at most six decimal places.";
    if (packQuantity === null) return "Enter how many units are in a pack.";
  }
  if (quote.tiers.length > 50 || (!quote.tiers.length && packCost === null))
    return "Add between one and fifty quantity price ranges.";
  const sorted = [...quote.tiers].sort((a, b) => Number(a.min) - Number(b.min));
  let lastMax = 0n;
  for (const [index, tier] of sorted.entries()) {
    const min = units(tier.min);
    const max = tier.max === null ? null : units(tier.max);
    if (min === null || (tier.max !== null && max === null) || (max !== null && max < min))
      return "Each quantity range needs valid, ordered whole-number bounds.";
    if (min <= lastMax || (tier.max === null && index !== sorted.length - 1))
      return "Quantity price ranges must not overlap; only the final range may be open-ended.";
    if (decimal(tier.unitPrice) === null)
      return "Unit prices must be nonnegative numbers with at most six decimal places.";
    lastMax = max ?? MAX_QUANTITY;
  }
  for (const name of ONE_TIME_CHARGES)
    if (decimal(charge(quote, name), 2) === null)
      return "Additional charges must be nonnegative amounts with at most two decimal places.";
  if (decimal(quote.tariffEach ?? "0") === null)
    return "Tariff must be a nonnegative amount with at most six decimal places.";
  return null;
}

export type CommercialCost = {
  total: string;
  unitPrice: string;
  purchasedQuantity: string;
  currency: string;
};
/** Every amount behind a line's cost, as the standard BOM template lays it out. */
export type QuoteBreakdown = CommercialCost & {
  requestedQuantity: string;
  /** Whole packs bought, when the supplier sells in packs. */
  packs: string | null;
  /** Requested quantity at the unit price. */
  extendedPrice: string;
  /** What buying up to the MOQ or a whole pack adds. */
  excess: string;
  tariffExtended: string;
  charges: Record<OneTimeCharge, string>;
};
/** Six-place fixed point to text, without trailing zeros past two places. */
function price(value: bigint): string {
  const whole = value / SCALE;
  const fraction = (value % SCALE)
    .toString()
    .padStart(6, "0")
    .replace(/0{1,4}$/, "");
  return `${whole}.${fraction.padEnd(2, "0")}`;
}
/**
 * A tier applies to actual purchased quantity after MOQ and whole packs. Gaps do not extrapolate
 * pricing. A pack price sets the unit price instead.
 */
export function quoteBreakdown(quote: Quote, quantity: string): QuoteBreakdown | null {
  if (validateQuoteCommercial(quote)) return null;
  const requested = units(quantity);
  const moq = units(quote.moq);
  if (requested === null || moq === null) return null;
  const packSize = quote.packQuantity ? BigInt(quote.packQuantity) : null;
  const needed = requested > moq ? requested : moq;
  const packs = packSize ? (needed + packSize - 1n) / packSize : null;
  const purchased = packs && packSize ? packs * packSize : needed;
  const packCost = packCostOf(quote);
  let material: bigint;
  let unitPrice: bigint;
  let unitText: string;
  if (packCost !== null && packs && packSize) {
    const perPack = decimal(packCost)!;
    material = perPack * packs;
    unitPrice = (perPack + packSize / 2n) / packSize;
    unitText = price(unitPrice);
  } else {
    const tier = quote.tiers.find((value) => {
      const min = units(value.min)!;
      const max = value.max === null ? null : units(value.max)!;
      return purchased >= min && (max === null || purchased <= max);
    });
    if (!tier) return null;
    unitPrice = decimal(tier.unitPrice)!;
    material = unitPrice * purchased;
    unitText = tier.unitPrice;
  }
  // The requested share of what is bought; the rest is excess.
  const extended =
    packCost !== null && packSize
      ? (decimal(packCost)! * requested + packSize / 2n) / packSize
      : unitPrice * requested;
  const tariff = decimal(quote.tariffEach ?? "0")! * requested;
  const charges = Object.fromEntries(
    ONE_TIME_CHARGES.map((name) => [name, decimal(charge(quote, name), 2)!]),
  ) as Record<OneTimeCharge, bigint>;
  const oneTime = Object.values(charges).reduce((sum, value) => sum + value, 0n);
  return {
    total: money(material + tariff + oneTime),
    unitPrice: unitText,
    purchasedQuantity: purchased.toString(),
    currency: quote.currency,
    requestedQuantity: requested.toString(),
    packs: packs === null ? null : packs.toString(),
    extendedPrice: money(extended),
    excess: money(material - extended),
    tariffExtended: money(tariff),
    charges: Object.fromEntries(
      ONE_TIME_CHARGES.map((name) => [name, money(charges[name])]),
    ) as Record<OneTimeCharge, string>,
  };
}
export function quoteCost(quote: Quote, quantity: string): CommercialCost | null {
  const breakdown = quoteBreakdown(quote, quantity);
  if (!breakdown) return null;
  const { total, unitPrice, purchasedQuantity, currency } = breakdown;
  return { total, unitPrice, purchasedQuantity, currency };
}
export const calculateQuoteCost = quoteCost;

export function requirementKey(
  item: Pick<BomItem, "partNumber" | "revision" | "qualityClauses">,
): string {
  return JSON.stringify([
    item.partNumber.trim().toUpperCase(),
    item.revision.trim().toUpperCase(),
    [...new Set(item.qualityClauses.map((clause) => clause.trim()).filter(Boolean))].sort(),
  ]);
}
/** PO history and estimates have no expiry date: they describe a price, not an offer. */
export function undatedPrice(kind: Quote["kind"]): boolean {
  return kind === "HISTORICAL" || kind === "ESTIMATE";
}
export function compatibleQuote(
  quote: Quote,
  item: Pick<BomItem, "partNumber" | "revision" | "qualityClauses">,
  asOf = new Date(),
): boolean {
  // An agreement's quality requirements are in the agreement, not repeated on its price.
  const asked = quote.kind === "LTA" ? { ...item, qualityClauses: quote.qualityClauses } : item;
  if (requirementKey(quote) !== requirementKey(asked)) return false;
  if (undatedPrice(quote.kind)) return true;
  const dateOnly = quote.validThrough.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOnly)) return false;
  const expiry = Date.parse(`${dateOnly}T23:59:59.999Z`);
  return Number.isFinite(expiry) && expiry >= asOf.getTime();
}
export function recommendQuote(
  quotes: Quote[],
  item: Pick<BomItem, "partNumber" | "revision" | "qualityClauses">,
  quantity: string,
  suppliers?: Supplier[],
  asOf = new Date(),
): Quote | null {
  const candidates = quotes.filter(
    (quote) =>
      !undatedPrice(quote.kind) &&
      compatibleQuote(quote, item, asOf) &&
      (!suppliers ||
        suppliers.some(
          (supplier) => supplier.id === quote.supplierId && supplier.eligibility === "ELIGIBLE",
        )) &&
      quoteCost(quote, quantity),
  );
  if (new Set(candidates.map((quote) => quote.currency)).size > 1) return null;
  return (
    candidates.sort((a, b) => {
      const difference =
        decimal(quoteCost(a, quantity)!.total)! - decimal(quoteCost(b, quantity)!.total)!;
      return difference < 0n ? -1 : difference > 0n ? 1 : a.id.localeCompare(b.id);
    })[0] ?? null
  );
}

export function deriveBomMetrics(
  items: BomItem[],
  quotes: Quote[],
  suppliers?: Supplier[],
  asOf = new Date(),
) {
  const buy = items.filter(isQuoted);
  let sourced = 0,
    current = 0,
    historical = 0;
  let total = 0n;
  const currencies = new Set<string>();
  for (const item of buy) {
    const quote = quotes.find((value) => value.id === item.selectedQuoteId);
    if (
      !quote ||
      !compatibleQuote(quote, item, asOf) ||
      (suppliers &&
        !suppliers.some(
          (supplier) => supplier.id === quote.supplierId && supplier.eligibility === "ELIGIBLE",
        ))
    )
      continue;
    const cost = quoteCost(quote, item.quantity);
    if (!cost) continue;
    sourced++;
    if (quote.kind === "HISTORICAL") historical++;
    else if (quote.kind !== "ESTIMATE") current++;
    total += decimal(cost.total)!;
    currencies.add(cost.currency);
  }
  // Never round incomplete evidence up to 100% (for example 199 of 200 lines).
  const percent = (count: number) => (buy.length ? Math.floor((count / buy.length) * 100) : 0);
  return {
    completion: !items.length ? 0 : !buy.length ? 100 : percent(sourced),
    quoteCoverage: percent(current),
    historicalCoverage: percent(historical),
    materialTotal: currencies.size > 1 ? "0.00" : money(total),
    currency: currencies.size > 1 ? "MIXED" : ([...currencies][0] ?? null),
  };
}
