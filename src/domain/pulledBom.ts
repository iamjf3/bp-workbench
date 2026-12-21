import type { SourceBom } from "../shared/dataSources";

/**
 * Turns a BOM structure from the ERP data mart into BOM lines with total required units, each
 * line after its parent. Each keeps the ERP's own make or buy code and quality clauses.
 */
export function pulledLines(source: SourceBom, topQuantity: number) {
  const top = source.lines.find((line) => line.parentPartNumber === null);
  const rows = top
    ? source.lines
    : [
        {
          partNumber: source.partNumber,
          revision: source.revision,
          description: source.description,
          parentPartNumber: null,
          quantityPer: "1",
          makeBuy: "MAKE" as const,
        },
        ...source.lines.map((line) => ({
          ...line,
          parentPartNumber: line.parentPartNumber ?? source.partNumber,
        })),
      ];
  const out: {
    partNumber: string;
    revision: string;
    description: string;
    sourceType: "MAKE" | "BUY";
    quantity: string;
    commodityCode: string;
    manufacturer: string;
    manufacturerPartNumber: string;
    qualityClauses: string[];
    parentIndex: number | null;
  }[] = [];
  const latest = new Map<string, number>();
  let pending = rows.slice();
  while (pending.length) {
    const next: typeof pending = [];
    for (const line of pending) {
      const parentIndex =
        line.parentPartNumber === null ? null : latest.get(line.parentPartNumber.toUpperCase());
      if (parentIndex === undefined) {
        next.push(line);
        continue;
      }
      const parentTotal = parentIndex === null ? topQuantity : Number(out[parentIndex]!.quantity);
      const per = Number(line.quantityPer);
      const total = Math.max(
        1,
        Math.ceil((Number.isFinite(per) && per > 0 ? per : 1) * parentTotal),
      );
      latest.set(line.partNumber.toUpperCase(), out.length);
      out.push({
        partNumber: line.partNumber,
        revision: line.revision || "A",
        description: line.description || line.partNumber,
        sourceType: line.makeBuy,
        quantity: String(total),
        commodityCode: line.commodityCode ?? "",
        manufacturer: line.manufacturer ?? "",
        manufacturerPartNumber: line.manufacturerPartNumber ?? "",
        qualityClauses: line.qualityClauses ?? [],
        parentIndex,
      });
    }
    if (next.length === pending.length) break; // Lines whose parent never appears are left out.
    pending = next;
  }
  return out;
}
