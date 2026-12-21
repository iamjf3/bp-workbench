import type { BomItem } from "../shared/contracts";

type Line = Pick<BomItem, "id" | "parentId" | "sourceType"> & { buyComponents?: boolean };

/**
 * What a BOM line is for sourcing:
 * - QUOTED: a Buy part we ask suppliers to price.
 * - COMPONENTS: a Buy part we don't buy whole; its own parts are quoted instead.
 * - INCLUDED: somewhere under a Buy part that is bought whole, so its supplier provides it. This
 *   holds whatever the line's own code: a Make or a Buy inside a bought part isn't quoted.
 * - MAKE: built in house.
 */
export type LineRole = "QUOTED" | "COMPONENTS" | "INCLUDED" | "MAKE";

/** Every line's role, and the bought part that covers an INCLUDED line. */
export function lineRoles(
  lines: Line[],
): Map<string, { role: LineRole; includedIn: string | null }> {
  const byId = new Map(lines.map((line) => [line.id, line]));
  const parents = new Set(lines.map((line) => line.parentId).filter(Boolean));
  const split = (line: Line) => Boolean(line.buyComponents) && parents.has(line.id);
  const roles = new Map<string, { role: LineRole; includedIn: string | null }>();
  for (const line of lines) {
    let includedIn: string | null = null;
    const seen = new Set([line.id]);
    // The outermost bought part is the one on the purchase order.
    for (
      let parent = line.parentId ? byId.get(line.parentId) : undefined;
      parent && !seen.has(parent.id);
      parent = parent.parentId ? byId.get(parent.parentId) : undefined
    ) {
      seen.add(parent.id);
      if (parent.sourceType === "BUY" && !split(parent)) includedIn = parent.id;
    }
    roles.set(line.id, {
      includedIn,
      role: includedIn
        ? "INCLUDED"
        : line.sourceType === "MAKE"
          ? "MAKE"
          : split(line)
            ? "COMPONENTS"
            : "QUOTED",
    });
  }
  return roles;
}

/** Whether suppliers are asked to price this line. */
export const isQuoted = (item: Pick<BomItem, "sourceType"> & { role?: LineRole }) =>
  item.role ? item.role === "QUOTED" : item.sourceType === "BUY";

export type LastPo = { partNumber: string; poNumber: string; poDate: string; supplier: string };
export type MakeBuyCheck = {
  itemId: string;
  partNumber: string;
  message: string;
  /** The change that follows the advice, if there is one to make. */
  suggest: "BUY_WHOLE" | "BUY_COMPONENTS" | "MARK_BUY" | null;
};

/** Lines where the make or buy code needs a person's judgment, with what past POs say about it. */
export function makeBuyChecks(
  items: (Pick<BomItem, "id" | "parentId" | "sourceType" | "partNumber"> & {
    buyComponents?: boolean;
  })[],
  pos: LastPo[],
): MakeBuyCheck[] {
  const lastPo = new Map<string, LastPo>();
  for (const po of pos) {
    const key = po.partNumber.toUpperCase();
    if (!lastPo.has(key) || lastPo.get(key)!.poDate < po.poDate) lastPo.set(key, po);
  }
  const po = (part: string) => lastPo.get(part.toUpperCase());
  const children = (id: string) => items.filter((item) => item.parentId === id);
  const under = (id: string, seen = new Set<string>()): typeof items =>
    seen.has(id)
      ? []
      : children(id).flatMap((item) => [item, ...under(item.id, new Set([...seen, id]))]);
  const roles = lineRoles(items);
  const checks: MakeBuyCheck[] = [];
  for (const item of items) {
    // A part someone else provides needs no decision of its own.
    if (roles.get(item.id)!.role === "INCLUDED") continue;
    const own = po(item.partNumber);
    const parts = children(item.id).length;
    const add = (message: string, suggest: MakeBuyCheck["suggest"]) =>
      checks.push({ itemId: item.id, partNumber: item.partNumber, message, suggest });
    if (item.sourceType === "BUY" && parts) {
      const bought = under(item.id).filter((line) => po(line.partNumber));
      if (own && item.buyComponents)
        add(`Bought whole on PO ${own.poNumber}, but its parts are being quoted.`, "BUY_WHOLE");
      else if (own) add(`Bought whole on PO ${own.poNumber}, so its parts aren't quoted.`, null);
      else if (item.buyComponents) add("Its parts are quoted instead of the part itself.", null);
      else if (bought.length)
        add(
          `Never bought whole, but ${bought.length} of its parts ${bought.length === 1 ? "has" : "have"} been. Buying the parts may be right.`,
          "BUY_COMPONENTS",
        );
      else add("A Buy part with parts of its own and no PO history. It's quoted whole.", null);
    } else if (item.sourceType === "MAKE" && own)
      add(`Marked Make, but bought on PO ${own.poNumber}. Check the code.`, "MARK_BUY");
    else if (item.sourceType === "MAKE" && !parts)
      add("Marked Make with no parts under it, so nothing is quoted for it.", null);
  }
  return checks;
}

/** At BOM pull time: Buy parts to split, because only their parts have been bought before. */
export function splitByHistory<T extends { partNumber: string; sourceType: "MAKE" | "BUY" }>(
  lines: (T & { parentIndex: number | null })[],
  pos: LastPo[],
): (T & { parentIndex: number | null; buyComponents: boolean })[] {
  const items = lines.map((line, index) => ({
    id: String(index),
    parentId: line.parentIndex === null ? null : String(line.parentIndex),
    sourceType: line.sourceType,
    partNumber: line.partNumber,
    buyComponents: false,
  }));
  // Splitting one part can uncover another below it, so look again until nothing changes.
  for (let round = 0; round < 20; round++) {
    const split = makeBuyChecks(items, pos).filter((check) => check.suggest === "BUY_COMPONENTS");
    if (!split.length) break;
    for (const check of split) items[Number(check.itemId)]!.buyComponents = true;
  }
  return lines.map((line, index) => ({ ...line, buyComponents: items[index]!.buyComponents }));
}

/** BOMs carry the proposal's number and differ by name, so a report needs both. */
export const bomLabel = (bom: { number: string; name: string }) =>
  `${bom.number} ${bom.name}`.trim();
