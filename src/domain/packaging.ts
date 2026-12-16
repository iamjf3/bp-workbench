/** Packaging price math. Exact decimals; no floating point. */

/** Exact decimal total of quantity × unit price + setup, without floating point. */
export function packagingTotal(quantity: string, unitPrice: string, setupCharge: string): string {
  const scaled = (value: string, places: number) => {
    const [whole, fraction = ""] = value.split(".");
    return BigInt(whole + fraction.padEnd(places, "0").slice(0, places));
  };
  const cents = (BigInt(quantity) * scaled(unitPrice, 6) + 5000n) / 10000n + scaled(setupCharge, 2);
  return `${cents / 100n}.${String(cents % 100n).padStart(2, "0")}`;
}

/** Whole cents as a decimal string, such as 12345n → "123.45". */
export function centsText(cents: bigint): string {
  const sign = cents < 0n ? "-" : "";
  const value = cents < 0n ? -cents : cents;
  return `${sign}${value / 100n}.${String(value % 100n).padStart(2, "0")}`;
}
