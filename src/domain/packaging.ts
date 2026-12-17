/**
 * Packaging rules: which parts need packaging on a proposal, the quantity each BOM asks for,
 * which recorded price applies to a quantity, and totals. Exact decimals; no floating point.
 */

type Line = {
  partNumber: string;
  revision: string;
  description: string;
  quantity: string;
  parentId: string | null;
};
type BomLike = { id: string; proposalId: string; number: string; name: string; items: Line[] };
type Priced = { tierPrices: { quantity: string; unitPrice: string }[]; setupCharge: string | null };

export type PackagingQuantity = {
  bomId: string;
  bomNumber: string;
  bomName: string;
  quantity: string;
};
export type PackagingLine = {
  key: string;
  partNumber: string;
  revision: string;
  description: string;
  /** One entry per BOM (quantity scenario) that delivers this part. */
  quantities: PackagingQuantity[];
};

export const partKey = (partNumber: string, revision: string) => `${partNumber}\u0000${revision}`;

/**
 * The delivered (top-level) parts across every BOM of a proposal, each with the quantity every
 * BOM asks for. The same part in two BOMs is one line with two quantities, so it is sent once.
 */
export function packagingLines(boms: BomLike[], proposalId: string): PackagingLine[] {
  const lines = new Map<string, PackagingLine>();
  for (const bom of boms.filter((row) => row.proposalId === proposalId)) {
    for (const item of bom.items.filter((row) => !row.parentId)) {
      const key = partKey(item.partNumber, item.revision);
      const line =
        lines.get(key) ??
        lines
          .set(key, {
            key,
            partNumber: item.partNumber,
            revision: item.revision,
            description: item.description,
            quantities: [],
          })
          .get(key)!;
      const same = line.quantities.find((entry) => entry.bomId === bom.id);
      if (same) same.quantity = (BigInt(same.quantity) + BigInt(item.quantity)).toString();
      else
        line.quantities.push({
          bomId: bom.id,
          bomNumber: bom.number,
          bomName: bom.name,
          quantity: item.quantity,
        });
    }
  }
  return [...lines.values()];
}

/** The distinct quantities to price, smallest first. */
export function distinctQuantities(line: PackagingLine): string[] {
  return [...new Set(line.quantities.map((entry) => entry.quantity))].sort((a, b) =>
    BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0,
  );
}

/** The unit price for a quantity: an exact match, or else the largest priced quantity below it. */
export function unitPriceFor(tiers: Priced["tierPrices"], quantity: string): string | null {
  const wanted = BigInt(quantity);
  let best: { quantity: bigint; unitPrice: string } | null = null;
  for (const tier of tiers) {
    const at = BigInt(tier.quantity);
    if (at <= wanted && (!best || at > best.quantity))
      best = { quantity: at, unitPrice: tier.unitPrice };
  }
  return best?.unitPrice ?? null;
}

const scaled = (value: string, places: number) => {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole + fraction.padEnd(places, "0").slice(0, places));
};

/** Exact decimal total of quantity × unit price + setup, without floating point. */
export function packagingTotal(quantity: string, unitPrice: string, setupCharge: string): string {
  return centsText(totalCents(quantity, unitPrice, setupCharge));
}
function totalCents(quantity: string, unitPrice: string, setupCharge: string): bigint {
  return (BigInt(quantity) * scaled(unitPrice, 6) + 5000n) / 10000n + scaled(setupCharge, 2);
}

/** Whole cents as a decimal string, such as 12345n → "123.45". */
export function centsText(cents: bigint): string {
  const sign = cents < 0n ? "-" : "";
  const value = cents < 0n ? -cents : cents;
  return `${sign}${value / 100n}.${String(value % 100n).padStart(2, "0")}`;
}

export type BomPackagingTotal = {
  bomId: string;
  bomNumber: string;
  bomName: string;
  /** Cents by currency. Currencies are never converted into each other. */
  cents: Map<string, bigint>;
  priced: number;
  lines: number;
};

/** Packaging totals for each BOM, from current prices only. */
export function bomTotals(
  lines: PackagingLine[],
  requests: Map<
    string,
    Priced & { currency: string | null; quoteValidThrough: string | null; status: string }
  >,
  today: string,
): BomPackagingTotal[] {
  const totals = new Map<string, BomPackagingTotal>();
  for (const line of lines) {
    const request = requests.get(line.key);
    const current =
      request?.status === "QUOTED" && request.currency && (request.quoteValidThrough ?? "") >= today
        ? request
        : null;
    for (const entry of line.quantities) {
      const total =
        totals.get(entry.bomId) ??
        totals
          .set(entry.bomId, { ...entry, cents: new Map(), priced: 0, lines: 0 })
          .get(entry.bomId)!;
      total.lines += 1;
      const unitPrice = current && unitPriceFor(current.tierPrices, entry.quantity);
      if (current?.currency && unitPrice) {
        total.priced += 1;
        total.cents.set(
          current.currency,
          (total.cents.get(current.currency) ?? 0n) +
            totalCents(entry.quantity, unitPrice, current.setupCharge ?? "0"),
        );
      }
    }
  }
  return [...totals.values()];
}

/** A short size description, such as "12 × 8 × 4 in · 6 lb". */
export function sizeText(request: {
  basis: string;
  length: string | null;
  width: string | null;
  height: string | null;
  dimensionUnit: string;
  weight: string | null;
  weightUnit: string;
}): string {
  if (request.basis === "PART_NUMBER_ONLY") return "Part number only";
  const parts: string[] = [];
  if (request.length && request.width && request.height)
    parts.push(
      `${request.length} × ${request.width} × ${request.height} ${request.dimensionUnit.toLowerCase()}`,
    );
  if (request.weight) parts.push(`${request.weight} ${request.weightUnit.toLowerCase()}`);
  return parts.join(" · ") || "Not entered";
}

/** The team quotes packaging with one company. Until it's renamed, its supplier record has this name. */
export const DEFAULT_PACKAGING_COMPANY = "Packaging company";
