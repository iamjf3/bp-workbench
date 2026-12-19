import { z } from "zod";

/** What the server accepts from the tracker. Unknown fields are dropped. */

const id = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[\w.-]+$/, "That record has an invalid id.");
const line = (max = 200) => z.string().max(max, `Keep this under ${max} characters.`);
const filled = (message: string, max = 200) => line(max).trim().min(1, message);
const isDay = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`)) &&
  new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
const day = z.string().refine(isDay, "Use a valid calendar date.");
const time = z.iso.datetime();
const count = z.number().int().min(0).max(1_000_000_000);
const order = z.number().min(-1_000_000).max(1_000_000);
const color = z.string().regex(/^#[0-9a-fA-F]{3,8}$/, "Choose a valid color.");
const score = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]);
const CRITERIA = ["lineItems", "commodity", "supplier", "obsolescence", "otherEng"] as const;
const criterion = z.enum(CRITERIA);
const tier = z.enum(["C1", "C2", "C3", "C4", "C5"]);
const customValue = z.union([line(2000), z.number(), z.boolean(), z.null()]);
const custom = z.record(id, customValue);
const layout = z.object({
  order: z.array(line(100)).max(200),
  hidden: z.array(line(100)).max(200),
  shown: z.array(line(100)).max(200),
  labels: z.record(z.string().max(100), line(100)),
});

const notes = z
  .array(
    z.object({
      id,
      at: time,
      author: line(),
      authorId: id.optional(),
      text: filled("Write something in the note first.", 10_000),
      pinned: z.boolean(),
      editedAt: time.optional(),
    }),
  )
  .max(2000);
const activity = z
  .array(
    z.object({
      id,
      at: time,
      actor: line(),
      actorId: id.optional(),
      type: line(40),
      summary: line(2000),
    }),
  )
  .max(10_000);
const checklist = z
  .array(z.object({ id, text: filled("Checklist items need text.", 1000), done: z.boolean() }))
  .max(500);
const firstPass = z.object({
  status: z.enum(["accurate", "corrections"]),
  reason: line(500).optional(),
  notes: line(4000).optional(),
});
const deliveryException = z
  .object({ reason: line(500), recordedAt: time, recordedBy: line(), notes: line(4000).optional() })
  .nullable();
const snapshot = z
  .object({
    configVersion: z.number().int(),
    scores: z.record(criterion, score),
    base: z.number(),
    adjustment: z.number(),
    final: z.number(),
    rounded: z.number(),
    tier,
    capturedAt: time,
  })
  .nullable();
const untracked = z.array(z.enum(["complexity", "rangeBoms", "firstPass"])).max(3);
const complexity = z.object({
  lineItemCount: count.nullable(),
  commodityGroupCount: count.nullable(),
  scores: z.record(criterion, score.nullable()),
  rangeBoms: count.nullable(),
});
const round = z.object({
  isRefresh: z.boolean(),
  kickoffDate: day.nullable(),
  planningStartDate: day.nullable(),
  dueDate: day.nullable(),
  completedDate: day.nullable(),
  completedBy: id.nullable(),
  collaboratorIds: z.array(id).max(50),
  partNumber: line(400),
  // Rounds archived before the tracker kept their inputs don't have them.
  complexity: complexity.optional(),
  complexitySnapshot: snapshot,
  firstPass,
  deliveryException,
  untracked: untracked.optional(),
  archivedAt: time,
});

const proposals = z.object({
  id,
  bpNumber: filled("The B&P number is required.", 120),
  category: id,
  assigneeId: id,
  order,
  status: z.enum(["active", "completed"]),
  kickoffDate: day.nullable(),
  planningStartDate: day.nullable(),
  dueDate: day.nullable(),
  completedDate: day.nullable(),
  completedBy: id.nullable(),
  collaboratorIds: z.array(id).max(50),
  partNumber: line(400),
  tagIds: z.array(id).max(100),
  isRefresh: z.boolean(),
  originalId: id.nullable(),
  complexity,
  complexitySnapshot: snapshot,
  firstPass,
  deliveryException,
  rounds: z.array(round).max(200),
  checklist,
  untracked: untracked.optional(),
  custom: custom.optional(),
  notes,
  activity,
  createdAt: time,
  updatedAt: time,
  source: z.enum(["seed", "user", "import"]),
});

const tasks = z.object({
  id,
  title: filled("Give the action item a title.", 300),
  details: line(10_000),
  assigneeId: id,
  collaboratorIds: z.array(id).max(50),
  order,
  status: z.enum(["active", "completed"]),
  startDate: day.nullable(),
  dueDate: day.nullable(),
  completedDate: day.nullable(),
  completedBy: id.nullable(),
  tagIds: z.array(id).max(100),
  checklist,
  notes,
  activity,
  createdAt: time,
  updatedAt: time,
  createdById: id.optional(),
});

const person = z.object({
  employeeId: id.nullable(),
  name: filled("Name everyone on the agreement."),
  role: z.enum(["scpm", "buyer", "other"]).optional(),
});
const agreements = z.object({
  id,
  supplier: filled("Name the supplier."),
  partNumbers: z.array(line(120)).max(2000),
  owner: person,
  collaborators: z.array(person).max(50),
  signedDate: day,
  expiresDate: day.nullable(),
  lta: z.boolean().optional(),
  program: line(120).optional(),
  countsTowardGoal: z.boolean().optional(),
  fileRef: line(2000),
  notes: line(10_000),
  custom: custom.optional(),
  createdAt: time,
  updatedAt: time,
  createdBy: line(),
  createdById: id.optional(),
  source: z.enum(["seed", "user"]),
});

const sources = z.object({
  id,
  partNumber: filled("Add the part number.", 120),
  supplier: filled("Add the supplier."),
  addedDate: day,
  addedBy: line(),
  notes: line(3000),
  createdAt: time,
  updatedAt: time,
  createdById: id.optional(),
  source: z.enum(["seed", "user"]),
});

const employees = z.object({
  id,
  fullName: filled("A name is required."),
  displayName: filled("A display name is required.", 60),
  initials: filled("Initials are required.", 3),
  color,
  active: z.boolean(),
  order,
});
const tags = z.object({
  id,
  name: filled("Name the tag.", 80),
  color,
  order,
  archived: z.boolean(),
  system: z.literal("refresh").optional(),
});
const categories = z.object({
  id,
  name: filled("Name the proposal type.", 80),
  color,
  order,
  rangeBomsApply: z.boolean(),
  usesPlanningStart: z.boolean(),
  leadTimeBaseline: z.enum(["kickoff", "planningStart"]),
  criteria: z.array(criterion).max(5),
  archived: z.boolean().optional(),
  columns: layout.optional(),
});

const band = z.object({ min: z.number(), max: z.number().nullable() });
const scoringVersions = z.object({
  version: z.number().int().positive(),
  createdAt: time,
  note: line(1000),
  criteria: z
    .array(
      z.object({
        id: criterion,
        name: line(),
        short: line(60),
        description: line(2000),
        weight: z.number().min(0).max(100),
        definitions: z.array(line(1000)).length(5),
        thresholds: z.array(band).length(5).optional(),
        countLabel: line(100).optional(),
        provisional: z.array(score).max(5).optional(),
      }),
    )
    .length(5),
  rangeBomRules: z
    .array(band.extend({ points: z.number(), provisional: z.boolean().optional() }))
    .max(50),
  tiers: z
    .array(z.object({ code: tier, label: line(60), min: z.number(), max: z.number(), color }))
    .max(5),
  rounding: z.enum(["nearest", "floor", "ceil"]),
  maxScore: z.number(),
  capAtMax: z.boolean(),
});

const numbers = z.record(z.string().max(100), z.number());
const settings = z.object({
  leadTimeUnit: z.enum(["calendar", "business"]),
  holidays: z.array(day).max(1000),
  defaultPeriod: z.enum(["month", "ytd"]),
  refreshDefault: z.enum(["all", "original", "refresh"]),
  exceptionsAdjustOnTime: z.boolean(),
  defaultFirstPass: z.enum(["accurate", "corrections"]),
  fiscalYearStartMonth: z.number().int().min(1).max(12),
  simulatedUser: line(),
  density: z.enum(["comfortable", "compact"]),
  customColumns: z
    .array(
      z.object({
        id,
        name: filled("Name the column.", 100),
        type: z.enum(["text", "number", "date", "select", "checkbox"]),
        options: z.array(line()).max(200),
        categories: z.array(id).max(100),
        createdAt: time,
      }),
    )
    .max(100),
  updateNotes: z
    .array(
      z.object({
        id,
        version: line(20),
        date: day,
        title: line(),
        body: line(5000),
        author: line(),
      }),
    )
    .max(500),
  goals: z
    .array(
      z.object({
        id,
        name: filled("Name the goal.", 120),
        metric: z.enum([
          "ltas",
          "completed",
          "refreshes",
          "onTime",
          "firstPass",
          "leadTime",
          "manual",
        ]),
        target: z.number(),
        yearTargets: numbers,
        year: z.number().int().nullable(),
        categoryIds: z.array(id).max(100),
        individual: z.boolean(),
        personTargets: numbers,
        unit: line(60).optional(),
        values: numbers.optional(),
      }),
    )
    .max(100),
  ltaGoal: z.number(),
  ltaPersonGoals: numbers.optional(),
  ltaColumns: layout.optional(),
  ltaExpiringDays: z.number().int().min(0).max(3650),
});

export const recordSchemas = {
  proposals,
  tasks,
  agreements,
  sources,
  employees,
  tags,
  categories,
  scoringVersions,
  settings,
};

const op = z
  .object({
    c: z.enum([
      "employees",
      "categories",
      "tags",
      "proposals",
      "tasks",
      "agreements",
      "sources",
      "scoringVersions",
      "settings",
      "meta",
    ]),
    id,
    create: z.record(z.string(), z.unknown()).optional(),
    fields: z
      .record(z.string().max(60), z.object({ o: z.unknown(), n: z.unknown() }).partial())
      .optional(),
    remove: z.literal(true).optional(),
  })
  .strict()
  .refine(
    (value) => [value.create, value.fields, value.remove].filter(Boolean).length === 1,
    "Each change must create, edit or remove one record.",
  );
export const saveSchema = z.object({ ops: z.array(op).min(1).max(100) }).strict();
