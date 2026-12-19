import type { Prisma, User, WorkStatus } from "@prisma/client";
import {
  DEFAULT_CATEGORIES,
  DEFAULT_SETTINGS,
  DEFAULT_TAGS,
  EMPLOYEE_SWATCHES,
  defaultScoringConfig,
} from "@/tracker/app/domain/defaults";
import { normalizeSettings } from "@/tracker/app/domain/normalize";
import { emptyComplexity } from "@/tracker/app/domain/scoring";
import type {
  AppData,
  Category,
  ComplexityConfig,
  Employee,
  Proposal as Card,
  Settings,
} from "@/tracker/app/domain/types";
import { UNASSIGNED_ID } from "@/tracker/bridge/protocol";
import { dateOnly } from "../dto";

/**
 * One proposal, two views. A tracker card is the workbench proposal itself: the number, type,
 * owner, dates, part number and status are the proposal's own columns, and only details the
 * workbench has no place for are kept in `Proposal.tracker`. Everything here is pure.
 */

export type ProposalRow = {
  id: string;
  number: string;
  category: string;
  ownerId: string | null;
  kickoffDate: Date | null;
  materialDueDate: Date | null;
  completedDate: Date | null;
  partNumber: string;
  status: WorkStatus;
  tracker: Prisma.JsonValue;
  createdAt: Date;
  updatedAt: Date;
  boms: {
    status: WorkStatus;
    items: {
      partNumber: string;
      revision: string;
      commodityCode: string;
      sourceType: string;
      parentId: string | null;
    }[];
  }[];
};
/** Everything `toCard` reads. */
export const CARD_FIELDS = {
  boms: {
    select: {
      status: true,
      items: {
        select: {
          partNumber: true,
          revision: true,
          commodityCode: true,
          sourceType: true,
          parentId: true,
        },
      },
    },
  },
} satisfies Prisma.ProposalInclude;

type Shared =
  | "id"
  | "bpNumber"
  | "category"
  | "assigneeId"
  | "status"
  | "kickoffDate"
  | "dueDate"
  | "completedDate"
  | "partNumber"
  | "createdAt";
/** `assigneeId` here only names a former teammate who never had an account. */
export type CardDetails = Omit<Card, Shared> & { assigneeId?: string };

const day = (value: Date | null) => (value ? dateOnly(value) : null);

/** What the BOMs already say, so nobody has to type it on the tracker. */
export function fromBoms(boms: ProposalRow["boms"], rangeBomsApply: boolean) {
  const items = boms.flatMap((bom) => bom.items);
  const count = (values: string[]) => new Set(values.filter(Boolean)).size || null;
  const tops = items.filter((item) => item.sourceType === "MAKE" && !item.parentId);
  return {
    partNumber: [...new Set(tops.map((item) => item.partNumber))].join(", ").slice(0, 400),
    lineItemCount: count(items.map((item) => `${item.partNumber}\n${item.revision}`)),
    commodityGroupCount: count(items.map((item) => item.commodityCode)),
    rangeBoms: rangeBomsApply && items.length ? (boms.length > 1 ? boms.length : 0) : null,
  };
}

export function toCard(row: ProposalRow, categories: Category[], settings: Settings): Card {
  const own = (row.tracker ?? {}) as Partial<CardDetails>;
  const known = fromBoms(
    row.boms,
    categories.find((category) => category.id === row.category)?.rangeBomsApply ?? false,
  );
  const inputs = { ...emptyComplexity(), ...own.complexity };
  const completed = row.status === "COMPLETE";
  return {
    planningStartDate: null,
    collaboratorIds: [],
    tagIds: [],
    isRefresh: false,
    originalId: null,
    complexitySnapshot: null,
    firstPass: { status: settings.defaultFirstPass },
    deliveryException: null,
    rounds: [],
    checklist: [],
    notes: [],
    activity: [],
    order: 1000,
    source: "user",
    updatedAt: row.updatedAt.toISOString(),
    ...own,
    completedBy: completed ? (own.completedBy ?? row.ownerId) : null,
    complexity: {
      ...inputs,
      lineItemCount: inputs.lineItemCount ?? known.lineItemCount,
      commodityGroupCount: inputs.commodityGroupCount ?? known.commodityGroupCount,
      rangeBoms: inputs.rangeBoms ?? known.rangeBoms,
    },
    id: row.id,
    bpNumber: row.number,
    category: row.category,
    assigneeId: row.ownerId ?? own.assigneeId ?? UNASSIGNED_ID,
    status: completed ? "completed" : "active",
    kickoffDate: day(row.kickoffDate),
    dueDate: day(row.materialDueDate),
    completedDate: completed ? day(row.completedDate) : null,
    partNumber: row.partNumber || known.partNumber,
    createdAt: row.createdAt.toISOString(),
  };
}

const asDate = (value: string | null) => (value ? new Date(`${value}T00:00:00.000Z`) : null);

/** The columns and details to save for a card. Values that only repeat the BOMs are not stored. */
export function fromCard(
  card: Card,
  boms: ProposalRow["boms"],
  categories: Category[],
  isAccount: (id: string) => boolean,
) {
  const {
    id: _id,
    bpNumber,
    category,
    assigneeId,
    status: _status,
    kickoffDate,
    dueDate,
    completedDate,
    partNumber,
    createdAt: _createdAt,
    ...details
  } = card;
  void [_id, _status, _createdAt];
  const known = fromBoms(
    boms,
    categories.find((value) => value.id === category)?.rangeBomsApply ?? false,
  );
  const own = <T>(value: T, derived: T | null) => (value === derived ? null : value);
  const tracker: CardDetails = {
    ...details,
    complexity: {
      ...details.complexity,
      lineItemCount: own(details.complexity.lineItemCount, known.lineItemCount),
      commodityGroupCount: own(details.complexity.commodityGroupCount, known.commodityGroupCount),
      rangeBoms: own(details.complexity.rangeBoms, known.rangeBoms),
    },
    ...(isAccount(assigneeId) || assigneeId === UNASSIGNED_ID ? {} : { assigneeId }),
  };
  return {
    columns: {
      number: bpNumber,
      category,
      ownerId: isAccount(assigneeId) ? assigneeId : null,
      kickoffDate: asDate(kickoffDate),
      materialDueDate: asDate(dueDate),
      completedDate: asDate(completedDate),
      partNumber: partNumber === known.partNumber ? "" : partNumber,
    },
    tracker,
  };
}

/* ───────── People ───────── */

type Person = Pick<User, "id" | "name" | "active">;
const UNASSIGNED: Employee = {
  id: UNASSIGNED_ID,
  fullName: "Unassigned",
  displayName: "Unassigned",
  initials: "–",
  color: "#6B7280",
  active: false,
  order: 100000,
};
/** How a person looks on the tracker. Who they are always comes from their account. */
export const PERSON_FIELDS = ["displayName", "initials", "color", "order"] as const;

/** Accounts first, then people who appear only in imported history. */
export function toEmployees(users: Person[], records: Map<string, unknown>): Employee[] {
  const names = new Set<string>();
  const accounts = [...users]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((user, order) => {
      const words = user.name.trim().split(/\s+/);
      const last = words.length > 1 ? words[words.length - 1] : "";
      const short = names.has(words[0]) && last ? `${words[0]} ${last[0]}.` : words[0];
      names.add(words[0]);
      const saved = (records.get(user.id) ?? {}) as Partial<Employee>;
      return {
        id: user.id,
        fullName: user.name,
        displayName: saved.displayName || short,
        initials: saved.initials || `${words[0][0]}${last[0] ?? words[0][1] ?? ""}`.toUpperCase(),
        color: saved.color || EMPLOYEE_SWATCHES[order % EMPLOYEE_SWATCHES.length],
        order: saved.order ?? order,
        active: user.active,
      };
    });
  const known = new Set(accounts.map((person) => person.id));
  const former = [...records]
    .filter(([id]) => !known.has(id))
    .map(([, value]) => ({ ...(value as Employee), active: false }));
  return [...accounts, ...former].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

/* ───────── Everything else ───────── */

const START = "2026-12-14T00:00:00.000Z";
const REMOVED = { removed: true };
export const removedRecord = () => REMOVED;
const isRemoved = (value: unknown) => (value as { removed?: boolean } | null)?.removed === true;

export function defaultSettings(): Settings {
  return {
    ...DEFAULT_SETTINGS,
    updateNotes: [
      {
        id: "note-one-record",
        version: "v0.2",
        date: "2026-12-14",
        title: "One record for every proposal",
        body: [
          "The proposal tracker is now part of the workbench.",
          "- A proposal, its board card and its BOM work are one record, entered once",
          "- Line items, commodity groups and the part number come from the BOMs",
          "- Completing the last reviewed BOM completes the card",
          "- A long-term agreement price and its LTA are linked",
        ].join("\n"),
        author: "",
      },
    ],
  };
}

export type StoredRecord = { collection: string; id: string; value: Prisma.JsonValue };
export type Catalog = {
  records: Map<string, Map<string, unknown>>;
  categories: Category[];
  scoringVersions: ComplexityConfig[];
  settings: Settings;
  tags: AppData["tags"];
};

/** Saved records over the starting configuration, which is used until someone changes it. */
export function toCatalog(stored: StoredRecord[]): Catalog {
  const records = new Map<string, Map<string, unknown>>();
  for (const { collection, id, value } of stored) {
    if (!records.has(collection)) records.set(collection, new Map());
    records.get(collection)!.set(id, value);
  }
  const over = <T>(collection: string, defaults: T[], key: (value: T) => string): T[] => {
    const values = new Map<string, unknown>(defaults.map((value) => [key(value), value]));
    for (const [id, value] of records.get(collection) ?? []) values.set(id, value);
    return [...values.values()].filter((value) => !isRemoved(value)) as T[];
  };
  const settings = records.get("settings")?.get("_") as Settings | undefined;
  return {
    records,
    categories: over("categories", DEFAULT_CATEGORIES, (value) => value.id),
    tags: over("tags", DEFAULT_TAGS, (value) => value.id),
    scoringVersions: over("scoringVersions", [defaultScoringConfig(START)], (value) =>
      String(value.version),
    ),
    settings: settings ? normalizeSettings(settings) : defaultSettings(),
  };
}

export const activeScoring = (catalog: Catalog) =>
  catalog.scoringVersions.reduce((a, b) => (b.version > a.version ? b : a));

export function toAppData(users: Person[], proposals: ProposalRow[], catalog: Catalog): AppData {
  const list = <T>(collection: string) =>
    [...(catalog.records.get(collection)?.values() ?? [])] as T[];
  const cards = proposals.map((row) => toCard(row, catalog.categories, catalog.settings));
  const tasks = list<AppData["tasks"][number]>("tasks");
  const employees = toEmployees(users, catalog.records.get("employees") ?? new Map());
  if ([...cards, ...tasks].some((item) => item.assigneeId === UNASSIGNED_ID))
    employees.push(UNASSIGNED);
  return {
    employees,
    categories: catalog.categories,
    tags: catalog.tags,
    proposals: cards,
    tasks,
    agreements: list("agreements"),
    sources: list("sources"),
    scoringVersions: catalog.scoringVersions,
    settings: catalog.settings,
    meta: {
      schemaVersion: 4,
      seededAt: START,
      seedAnchor: "2026-12-14",
      seed: 0,
      ltaSamples: true,
    },
  };
}
