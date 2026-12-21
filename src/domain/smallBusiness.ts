import { isQuoted } from "./procurement";
import type { BomItem, CommodityGroup, Quote, Socioeconomic, Supplier } from "../shared/contracts";

/**
 * The two small business subcontracting plan tables (FAR 52.219-9(d)(1)-(3)), worked out from the
 * suppliers selected on a bill of materials.
 *
 * Counting rules, each from FAR 19.7 / 52.219-9:
 * - Only Buy lines with a current selected price are planned subcontracts. Make lines are work we do.
 * - Small and large (other than small) split every subcontract dollar, so together they are 100%.
 * - The categories below small are subsets of small and overlap: one supplier can be HUBZone and
 *   woman-owned, so those percentages are not added up.
 * - Subcontracts with an Alaska Native Corporation or Indian tribe count as small and as small
 *   disadvantaged business, whatever its size (52.219-9(c)(3), (d)(1)).
 * - Service-disabled veteran-owned is a kind of veteran-owned business, so it counts in both.
 * - VOSB, SDVOSB, HUBZone, SDB and WOSB status counts only for a small business.
 * - A supplier whose size isn't recorded is counted as other than small: credit is never claimed
 *   without a representation to rely on (FAR 19.703(b)).
 */

export const PLAN_COLUMNS = ["large", "small", "vosb", "sdvosb", "hubzone", "sdb", "wosb"] as const;
export type PlanColumn = (typeof PLAN_COLUMNS)[number];

/** Headings of the second table, in the order a plan lists them. */
export const COLUMN_HEADINGS: Record<PlanColumn, string> = {
  large: "Large",
  small: "Small",
  vosb: "VOSB",
  sdvosb: "SDVOSB",
  hubzone: "HUBZone",
  sdb: "SDB",
  wosb: "WOSB",
};

/** The numbered lines of the first table. */
export const PLAN_LINES: { column: PlanColumn | "total"; label: string }[] = [
  { column: "total", label: "Total dollars to be subcontracted" },
  { column: "large", label: "Large Businesses (Other than Small)" },
  { column: "small", label: "All Small Businesses (including ANCs and Indian Tribes)" },
  { column: "vosb", label: "Veteran-Owned Small Businesses (VOSB)" },
  { column: "sdvosb", label: "Service-Disabled Veteran-Owned Small Businesses (SDVOSB)" },
  { column: "hubzone", label: "HUBZone Small Business (HUBZone)" },
  {
    column: "sdb",
    label: "Small Disadvantaged Businesses (SDB) (including ANCs and Indian Tribes)",
  },
  { column: "wosb", label: "Woman-Owned Small Businesses (WOSB)" },
];

export const SOCIOECONOMIC_LABELS: Record<Socioeconomic, string> = {
  VOSB: "Veteran-owned (VOSB)",
  SDVOSB: "Service-disabled veteran-owned (SDVOSB)",
  HUBZONE: "HUBZone",
  SDB: "Small disadvantaged (SDB)",
  WOSB: "Woman-owned (WOSB)",
  ANC: "Alaska Native Corporation (ANC)",
  INDIAN_TRIBE: "Indian tribe",
  HBCU_MI: "Historically Black college or university / minority institution (HBCU/MI)",
};

/**
 * Thresholds that change by regulation. FAR 19.702(a): a subcontracting plan is required above
 * $900,000 ($2 million for construction of a public facility) since October 1, 2025 (FAC 2025-06).
 */
export const PLAN_RULES = {
  planThreshold: 900_000_00n,
  constructionThreshold: 2_000_000_00n,
  /** How old a size and status check may be before the plan asks for it to be checked again. */
  statusMaxAgeDays: 365,
};

export type Credit = Record<PlanColumn, boolean>;

/** Which plan columns a dollar spent with this supplier counts toward. */
export function supplierCredit(supplier: Pick<Supplier, "businessSize" | "socioeconomic">): Credit {
  const has = (status: Socioeconomic) => supplier.socioeconomic.includes(status);
  const tribal = has("ANC") || has("INDIAN_TRIBE");
  const small = supplier.businessSize === "SMALL";
  const counted = small || tribal;
  return {
    large: !counted,
    small: counted,
    vosb: small && (has("VOSB") || has("SDVOSB")),
    sdvosb: small && has("SDVOSB"),
    hubzone: small && has("HUBZONE"),
    sdb: (small && has("SDB")) || tribal,
    wosb: small && has("WOSB"),
  };
}

const empty = (): Record<PlanColumn, bigint> =>
  Object.fromEntries(PLAN_COLUMNS.map((column) => [column, 0n])) as Record<PlanColumn, bigint>;

/** "123.45" to cents. Anything that isn't a plain amount is rejected rather than guessed. */
export function cents(amount: string | null | undefined): bigint | null {
  if (!amount || !/^\d{1,15}(\.\d{1,2})?$/.test(amount.trim())) return null;
  const [whole, fraction = ""] = amount.trim().split(".");
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
}
export function dollars(value: bigint): string {
  const whole = (value / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `$${whole}.${(value % 100n).toString().padStart(2, "0")}`;
}

/** A share in tenths of a percent, rounded half up. */
function tenths(part: bigint, whole: bigint): number {
  return whole > 0n ? Number((part * 2000n + whole) / (whole * 2n)) : 0;
}
/** Shares of a total where small and large always add up to exactly 100.0%. */
function shares(values: Record<PlanColumn, bigint>, whole: bigint): Record<PlanColumn, number> {
  const out = Object.fromEntries(
    PLAN_COLUMNS.map((column) => [column, tenths(values[column], whole)]),
  ) as Record<PlanColumn, number>;
  if (whole > 0n) out.large = 1000 - out.small;
  return out;
}
export function percent(tenthsOfPercent: number | null, hasDollars = true): string {
  if (tenthsOfPercent === null) return "";
  if (tenthsOfPercent === 0 && hasDollars) return "<0.1%";
  return `${(tenthsOfPercent / 10).toFixed(1)}%`;
}

export type IssueLevel = "blocker" | "warning" | "info";
export type PlanIssue = {
  level: IssueLevel;
  code: string;
  message: string;
  itemIds?: string[];
  supplierIds?: string[];
};
export type PlanLine = {
  itemId: string;
  partNumber: string;
  description: string;
  commodityCode: string;
  group: string;
  supplierId: string;
  amount: bigint;
  credit: Credit;
};
export type GroupRow = {
  key: string;
  name: string;
  codes: string[];
  /** A code with no group, shown on its own until someone groups it. */
  ungrouped: boolean;
  lines: number;
  amount: bigint;
  dollars: Record<PlanColumn, bigint>;
  shares: Record<PlanColumn, number>;
};
export type SupplierRow = {
  supplier: Supplier;
  lines: number;
  amount: bigint;
  credit: Credit;
};
export type SmallBusinessPlan = {
  proposalAmount: bigint | null;
  subcontracted: bigint;
  dollars: Record<PlanColumn, bigint>;
  shares: Record<PlanColumn, number>;
  /** Share of the proposal amount that is subcontracted, when the amount is known. */
  subcontractedShare: number | null;
  groups: GroupRow[];
  suppliers: SupplierRow[];
  lines: PlanLine[];
  notCounted: { make: number; unpriced: BomItem[]; otherCurrency: BomItem[] };
  issues: PlanIssue[];
  planRequired: boolean | null;
};

const NO_CODE = "No commodity code";

/** Code to group, checking for a code claimed by two groups (the first one listed wins). */
function groupIndex(groups: CommodityGroup[], issues: PlanIssue[]) {
  const index = new Map<string, CommodityGroup>();
  for (const group of [...groups].sort(
    (a, b) => a.position - b.position || a.name.localeCompare(b.name),
  ))
    for (const code of group.codes.map((value) => value.trim().toUpperCase()).filter(Boolean)) {
      const first = index.get(code);
      if (first && first.id !== group.id)
        issues.push({
          level: "warning",
          code: "code-in-two-groups",
          message: `Commodity code ${code} is in both “${first.name}” and “${group.name}”. It is reported under “${first.name}”.`,
        });
      else index.set(code, group);
    }
  return index;
}

export function buildSmallBusinessPlan(input: {
  items: BomItem[];
  quotes: Quote[];
  suppliers: Supplier[];
  groups: CommodityGroup[];
  proposalAmount: string | null;
  today?: string;
}): SmallBusinessPlan {
  const issues: PlanIssue[] = [];
  const quotes = new Map(input.quotes.map((quote) => [quote.id, quote]));
  const suppliers = new Map(input.suppliers.map((supplier) => [supplier.id, supplier]));
  const index = groupIndex(input.groups, issues);
  const lines: PlanLine[] = [];
  const notCounted: SmallBusinessPlan["notCounted"] = { make: 0, unpriced: [], otherCurrency: [] };

  for (const item of input.items) {
    if (!isQuoted(item)) {
      notCounted.make++;
      continue;
    }
    const quote = item.selectedQuoteId ? quotes.get(item.selectedQuoteId) : undefined;
    const supplier = quote && suppliers.get(quote.supplierId);
    const amount = cents(item.selectedCost);
    if (!quote || !supplier || amount === null) {
      notCounted.unpriced.push(item);
      continue;
    }
    // Currency is never converted implicitly; the plan is in U.S. dollars.
    if (quote.currency !== "USD") {
      notCounted.otherCurrency.push(item);
      continue;
    }
    const code = item.commodityCode.trim().toUpperCase();
    lines.push({
      itemId: item.id,
      partNumber: item.partNumber,
      description: item.description,
      commodityCode: code,
      group: code ? (index.get(code)?.id ?? `code:${code}`) : "none",
      supplierId: supplier.id,
      amount,
      credit: supplierCredit(supplier),
    });
  }

  const totals = empty();
  let subcontracted = 0n;
  const groupRows = new Map<string, GroupRow>();
  const supplierRows = new Map<string, SupplierRow>();
  for (const line of lines) {
    subcontracted += line.amount;
    const group = input.groups.find((value) => value.id === line.group);
    let row = groupRows.get(line.group);
    if (!row) {
      row = {
        key: line.group,
        name: group?.name ?? (line.commodityCode || NO_CODE),
        codes: group ? group.codes : line.commodityCode ? [line.commodityCode] : [],
        ungrouped: !group,
        lines: 0,
        amount: 0n,
        dollars: empty(),
        shares: empty() as unknown as Record<PlanColumn, number>,
      };
      groupRows.set(line.group, row);
    }
    row.lines++;
    row.amount += line.amount;
    let supplierRow = supplierRows.get(line.supplierId);
    if (!supplierRow) {
      supplierRow = {
        supplier: suppliers.get(line.supplierId)!,
        lines: 0,
        amount: 0n,
        credit: line.credit,
      };
      supplierRows.set(line.supplierId, supplierRow);
    }
    supplierRow.lines++;
    supplierRow.amount += line.amount;
    for (const column of PLAN_COLUMNS)
      if (line.credit[column]) {
        totals[column] += line.amount;
        row.dollars[column] += line.amount;
      }
  }
  const groups = [...groupRows.values()]
    .map((row) => ({ ...row, shares: shares(row.dollars, row.amount) }))
    .sort(
      (a, b) =>
        Number(a.ungrouped) - Number(b.ungrouped) ||
        (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : a.name.localeCompare(b.name)),
    );

  const proposalAmount = input.proposalAmount === null ? null : cents(input.proposalAmount);
  checkIssues({
    issues,
    notCounted,
    supplierRows,
    groups,
    proposalAmount,
    subcontracted,
    today: input.today,
  });

  return {
    proposalAmount,
    subcontracted,
    dollars: totals,
    shares: shares(totals, subcontracted),
    subcontractedShare: proposalAmount ? tenths(subcontracted, proposalAmount) : null,
    groups,
    suppliers: [...supplierRows.values()].sort((a, b) =>
      b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : 0,
    ),
    lines,
    notCounted,
    issues: issues.sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level)),
    planRequired: proposalAmount === null ? null : proposalAmount > PLAN_RULES.planThreshold,
  };
}
const LEVELS: IssueLevel[] = ["blocker", "warning", "info"];

function days(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}
const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

function checkIssues({
  issues,
  notCounted,
  supplierRows,
  groups,
  proposalAmount,
  subcontracted,
  today = new Date().toISOString().slice(0, 10),
}: {
  issues: PlanIssue[];
  notCounted: SmallBusinessPlan["notCounted"];
  supplierRows: Map<string, SupplierRow>;
  groups: GroupRow[];
  proposalAmount: bigint | null;
  subcontracted: bigint;
  today?: string;
}) {
  if (notCounted.unpriced.length)
    issues.push({
      level: "blocker",
      code: "unpriced",
      message: `${plural(notCounted.unpriced.length, "Buy line")} ${notCounted.unpriced.length === 1 ? "has" : "have"} no current selected price, so ${notCounted.unpriced.length === 1 ? "it is" : "they are"} left out of the plan.`,
      itemIds: notCounted.unpriced.map((item) => item.id),
    });
  if (notCounted.otherCurrency.length)
    issues.push({
      level: "blocker",
      code: "currency",
      message: `${plural(notCounted.otherCurrency.length, "line")} ${notCounted.otherCurrency.length === 1 ? "is" : "are"} priced in another currency. Record a U.S. dollar price to include ${notCounted.otherCurrency.length === 1 ? "it" : "them"}; currency is never converted automatically.`,
      itemIds: notCounted.otherCurrency.map((item) => item.id),
    });
  if (proposalAmount === null)
    issues.push({
      level: "warning",
      code: "no-proposal-amount",
      message: "Enter the total proposal amount to show what share of it is subcontracted.",
    });
  else if (subcontracted > proposalAmount)
    issues.push({
      level: "blocker",
      code: "over-proposal-amount",
      message: `Subcontracted dollars (${dollars(subcontracted)}) are more than the total proposal amount (${dollars(proposalAmount)}).`,
    });
  const rows = [...supplierRows.values()];
  const isTribal = (row: SupplierRow) =>
    row.supplier.socioeconomic.some((status) => status === "ANC" || status === "INDIAN_TRIBE");
  // ANCs and Indian tribes count as small whatever their size, so an unknown size doesn't make them large.
  const unknown = rows.filter((row) => row.supplier.businessSize === "UNKNOWN" && !isTribal(row));
  if (unknown.length)
    issues.push({
      level: "warning",
      code: "size-unknown",
      message: `${plural(unknown.length, "supplier")} ${unknown.length === 1 ? "has" : "have"} no recorded business size and ${unknown.length === 1 ? "is" : "are"} counted as large: ${names(unknown)}.`,
      supplierIds: unknown.map((row) => row.supplier.id),
    });
  const unverified = rows.filter(
    (row) =>
      (row.supplier.businessSize !== "UNKNOWN" || isTribal(row)) &&
      (!row.supplier.statusVerifiedOn ||
        days(row.supplier.statusVerifiedOn, today) > PLAN_RULES.statusMaxAgeDays),
  );
  if (unverified.length)
    issues.push({
      level: "warning",
      code: "status-stale",
      message: `Size and status of ${plural(unverified.length, "supplier")} ${unverified.length === 1 ? "was" : "were"} not checked in the last ${PLAN_RULES.statusMaxAgeDays} days: ${names(unverified)}.`,
      supplierIds: unverified.map((row) => row.supplier.id),
    });
  const noSource = rows.filter(
    (row) =>
      (row.supplier.businessSize !== "UNKNOWN" || isTribal(row)) &&
      !row.supplier.statusSource.trim(),
  );
  if (noSource.length)
    issues.push({
      level: "warning",
      code: "status-no-source",
      message: `Say where the size and status of ${names(noSource)} come from (for example a SAM.gov representation).`,
      supplierIds: noSource.map((row) => row.supplier.id),
    });
  const ignored = rows.filter(
    (row) =>
      row.supplier.businessSize !== "SMALL" &&
      row.supplier.socioeconomic.some((status) => status !== "ANC" && status !== "INDIAN_TRIBE"),
  );
  if (ignored.length)
    issues.push({
      level: "info",
      code: "status-needs-small",
      message: `VOSB, SDVOSB, HUBZone, SDB and WOSB count only for a small business, so they are not counted for ${names(ignored)}.`,
      supplierIds: ignored.map((row) => row.supplier.id),
    });
  const tribal = rows.filter(isTribal);
  if (tribal.length)
    issues.push({
      level: "info",
      code: "tribal",
      message: `${names(tribal)} ${tribal.length === 1 ? "counts" : "count"} as small and SDB as an ANC or Indian tribe. Keep its written designation if it splits the credit between contractors (FAR 19.703(c)).`,
      supplierIds: tribal.map((row) => row.supplier.id),
    });
  const ungrouped = groups.filter((row) => row.ungrouped);
  if (ungrouped.length)
    issues.push({
      level: "info",
      code: "ungrouped",
      message: `${plural(ungrouped.length, "commodity code")} ${ungrouped.length === 1 ? "is" : "are"} not in a group and ${ungrouped.length === 1 ? "is" : "are"} listed on ${ungrouped.length === 1 ? "its own line" : "their own lines"}: ${ungrouped.map((row) => row.name).join(", ")}.`,
    });
  if (proposalAmount !== null && proposalAmount <= PLAN_RULES.planThreshold)
    issues.push({
      level: "info",
      code: "below-threshold",
      message: `At ${dollars(proposalAmount)} this proposal is below the ${dollars(PLAN_RULES.planThreshold)} subcontracting plan threshold (FAR 19.702(a)), unless the solicitation asks for a plan anyway.`,
    });
}
function names(rows: SupplierRow[]) {
  const list = rows.slice(0, 5).map((row) => row.supplier.name);
  return rows.length > 5 ? `${list.join(", ")} and ${rows.length - 5} more` : list.join(", ");
}
