import { Prisma } from "@prisma/client";

/**
 * Turns rows read with plain SQL (see `sql` in ./db) into the values Prisma would return, so the
 * same code can use either. Only decimals differ: PostgreSQL sends them as text.
 */
export const decimalFields: Partial<Record<Prisma.ModelName, string[]>> = {
  // Kept in step with prisma/schema.prisma by tests/unit/rows.test.ts. Prisma's own description
  // of the schema isn't available on Cloudflare Workers.
  Bom: ["quantity", "proposalAmount"],
  BomItem: ["quantity"],
  Quote: [
    "moq",
    "nre",
    "tooling",
    "packaging",
    "freight",
    "otherCharges",
    "packCost",
    "tariffEach",
    "base",
    "pcb",
    "solder",
    "stencils",
    "waveRouter",
    "pallet",
  ],
  PackagingRequest: ["length", "width", "height", "weight", "setupCharge"],
};

export function asModel<T>(model: Prisma.ModelName, rows: Record<string, unknown>[]): T[] {
  const fields = decimalFields[model] ?? [];
  if (fields.length)
    for (const row of rows)
      for (const field of fields)
        if (typeof row[field] === "string") row[field] = new Prisma.Decimal(row[field] as string);
  return rows as T[];
}

/** An id safe to write into SQL text. Every id here is a cuid or another simple token. */
export function idLiteral(value: string) {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(value)) throw new Error("Unexpected record id.");
  return `'${value}'`;
}
