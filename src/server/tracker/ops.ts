import type { User } from "@prisma/client";
import { z } from "zod";
import { same } from "@/tracker/app/domain/merge";
import { agreementIssues } from "@/tracker/app/domain/lta";
import { validateScoringConfig } from "@/tracker/app/domain/scoring";
import { sourceIssues } from "@/tracker/app/domain/sources";
import type {
  ActionTask,
  Agreement,
  AltSource,
  Category,
  ComplexityConfig,
  Employee,
  Proposal as Card,
} from "@/tracker/app/domain/types";
import {
  applyFields,
  ONLY,
  UNASSIGNED_ID,
  type TrackerOp,
  type TrackerResult,
} from "@/tracker/bridge/protocol";
import { AppError } from "../errors";
import { audit, currentAccount, notify, plain, serializable, team, type Tx } from "../records";
import {
  assertNumberFree,
  claimOpenBoms,
  loadCard,
  loadCatalog,
  people,
  refreshProposal,
  renumberBoms,
  reopenBoms,
} from "./cards";
import {
  activeScoring,
  CARD_FIELDS,
  fromCard,
  PERSON_FIELDS,
  removedRecord,
  toCard,
} from "./project";
import { recordSchemas } from "./schema";

/**
 * Saves changes made on the tracker. The same rules apply as everywhere in the workbench: each
 * change is checked against the signed-in account on the server, combined with what others saved
 * first, and written to the audit trail in the same transaction.
 */

type Rec = Record<string, unknown>;
const isManager = (user: User) => user.role === "MANAGER";
const refuse = (message: string) => new AppError(message, 403);
const gone = () => new AppError("Someone else deleted this record.", 404);

/** Fields anyone may change: they don't alter the work itself. */
const OPEN = new Set(["order", "updatedAt"]);
/** Long lists whose content is in the record itself; the audit entry names them. */
const BULKY = new Set(["notes", "activity", "rounds", "checklist", "complexity", "custom"]);

const changedKeys = (before: object, after: object) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (key) => !same((before as Rec)[key], (after as Rec)[key]),
  );

/** The edited fields for the audit trail, without copying whole note histories each time. */
function summary(record: object, keys: string[]) {
  const shown = keys.filter((key) => key !== "updatedAt");
  return Object.fromEntries(
    shown.map((key) => [key, BULKY.has(key) ? "(changed)" : ((record as Rec)[key] ?? null)]),
  );
}

type Signed = { id: string; authorId?: string; author?: string; actorId?: string; actor?: string };
/**
 * Notes and activity carry the signed-in person's name, whatever the browser sent. Only the author
 * or a manager may change or remove an entry; anyone may pin one.
 */
function signed<T extends Signed>(
  before: T[],
  after: T[],
  user: User,
  name: string,
  kind: "author" | "actor",
): T[] {
  const idKey = `${kind}Id` as "authorId" | "actorId";
  const had = new Map(before.map((item) => [item.id, item]));
  const mine = (item: T) => isManager(user) || item[idKey] === user.id;
  const kept = after.map((item): T => {
    const was = had.get(item.id);
    if (!was) return { ...item, [kind]: name, [idKey]: user.id };
    if (same(was, item)) return was;
    const fixed = { ...item, [kind]: was[kind], [idKey]: was[idKey] };
    if (mine(was)) return fixed;
    if (kind === "author" && same({ ...was, pinned: null }, { ...fixed, pinned: null }))
      return fixed;
    if (kind === "actor") return was;
    throw refuse("Only the person who wrote a note, or a manager, can change it.");
  });
  const left = new Set(after.map((item) => item.id));
  const lost = before.filter((item) => !left.has(item.id) && !mine(item));
  if (lost.length && kind === "author")
    throw refuse("Only the person who wrote a note, or a manager, can delete it.");
  return [...lost, ...kept];
}

/** Throws unless every id belongs to someone the tracker knows. */
function assertPeople(known: Employee[], ids: (string | null)[]) {
  for (const id of ids)
    if (id && id !== UNASSIGNED_ID && !known.some((person) => person.id === id))
      throw new AppError("Someone on this record is no longer on the team. Reload and try again.");
}

/** Undoing a deletion creates the record again. Its notes must keep the people who wrote them. */
async function lastDeleted<T>(tx: Tx, action: string, entityId: string): Promise<T | null> {
  const found = await tx.auditEntry.findFirst({
    where: { action, entityId },
    orderBy: { createdAt: "desc" },
    select: { before: true },
  });
  return (found?.before as unknown as T) ?? null;
}

/* ───────── Proposals ───────── */

async function assertOwner(tx: Tx, user: User, from: string, to: string, known: Employee[]) {
  if (from === to) return;
  assertPeople(known, [to]);
  if (isManager(user)) return;
  if (from !== UNASSIGNED_ID)
    throw refuse("Ask a manager to reassign this. You can claim work that is unassigned.");
  if (to !== user.id)
    throw refuse(
      "You can claim unassigned work for yourself. Ask a manager to assign it to a teammate.",
    );
}

async function createCard(tx: Tx, user: User, id: string, value: Rec): Promise<unknown> {
  const input = recordSchemas.proposals.parse({ ...value, id }) as Card;
  if (await tx.proposal.findUnique({ where: { id }, select: { id: true } }))
    throw new AppError("This proposal already exists. Reload to see it.", 409);
  const catalog = await loadCatalog(tx);
  const known = await people(tx, catalog);
  const name = known.find((person) => person.id === user.id)?.displayName ?? user.name;
  if (!catalog.categories.some((category) => category.id === input.category))
    throw new AppError("Choose a proposal type.");
  assertPeople(known, [input.assigneeId, input.completedBy, ...input.collaboratorIds]);
  if (!isManager(user) && ![user.id, UNASSIGNED_ID].includes(input.assigneeId))
    throw refuse(
      "Assign new work to yourself or leave it unassigned. A manager can assign teammates.",
    );
  if (input.source !== "import" && !input.isRefresh) await assertNumberFree(tx, input.bpNumber);
  if (input.status === "completed" && !input.completedDate)
    throw new AppError("A completed proposal needs its completion date.");
  const deleted = await lastDeleted<Card>(tx, "PROPOSAL_DELETED", id);
  const card: Card = {
    ...input,
    source: input.source === "import" ? "import" : "user",
    notes: signed(deleted?.notes ?? [], input.notes, user, name, "author"),
    activity: signed(deleted?.activity ?? [], input.activity, user, name, "actor"),
  };
  const accounts = new Set((await tx.user.findMany({ select: { id: true } })).map((row) => row.id));
  const { columns, tracker } = fromCard(card, [], catalog.categories, (who) => accounts.has(who));
  const row = await tx.proposal.create({
    data: {
      id,
      ...columns,
      tracker: plain(tracker),
      status: card.status === "completed" ? "COMPLETE" : "DRAFT",
      createdAt: new Date(card.createdAt),
    },
    include: CARD_FIELDS,
  });
  await audit(tx, user, "PROPOSAL_CREATED", "Proposal", id, undefined, {
    ...columns,
    status: row.status,
    source: card.source,
  });
  // A spreadsheet can hold hundreds of rows; only new work is announced.
  if (card.source === "user")
    await notify(
      tx,
      await team(tx),
      "New proposal",
      `${card.bpNumber} was started on the tracker.`,
      id,
    );
  return toCard(row, catalog.categories, catalog.settings);
}

async function updateCard(tx: Tx, user: User, op: TrackerOp): Promise<unknown> {
  const loaded = await loadCard(tx, op.id);
  if (!loaded) throw gone();
  const { card, row, catalog, team: known } = loaded;
  const name = known.find((person) => person.id === user.id)?.displayName ?? user.name;
  let next = recordSchemas.proposals.parse({
    ...applyFields(card, op.fields!),
    id: card.id,
    createdAt: card.createdAt,
    source: card.source,
  }) as Card;
  next = {
    ...next,
    notes: signed(card.notes, next.notes, user, name, "author"),
    activity: signed(card.activity, next.activity, user, name, "actor"),
  };
  const keys = changedKeys(card, next);
  if (!keys.length) return card;

  await assertOwner(tx, user, card.assigneeId, next.assigneeId, known);
  const editor =
    isManager(user) ||
    [card.assigneeId, next.assigneeId, ...card.collaboratorIds].includes(user.id);
  if (!editor && keys.some((key) => !OPEN.has(key) && key !== "notes" && key !== "activity"))
    throw refuse(
      "Only the owner, a collaborator or a manager can change this proposal. You can still add notes.",
    );
  if (keys.includes("category") && !catalog.categories.some((value) => value.id === next.category))
    throw new AppError("Choose a proposal type.");
  if (keys.includes("collaboratorIds")) assertPeople(known, next.collaboratorIds);
  if (keys.includes("bpNumber") && next.source !== "import")
    await assertNumberFree(tx, next.bpNumber, card.id);

  const finishing = card.status === "active" && next.status === "completed";
  const reopening = card.status === "completed" && next.status === "active";
  if (finishing && row.boms.length)
    throw new AppError(
      "This proposal has BOMs, so it completes by itself when the last one passes review and a manager completes it.",
    );
  if (next.status === "completed" && !next.completedDate)
    throw new AppError("A completed proposal needs its completion date.");
  if (next.status === "active") next = { ...next, completedDate: null, completedBy: null };

  const accounts = new Set((await tx.user.findMany({ select: { id: true } })).map((who) => who.id));
  const { columns, tracker } = fromCard(next, row.boms, catalog.categories, (who) =>
    accounts.has(who),
  );
  const before = fromCard(card, row.boms, catalog.categories, (who) => accounts.has(who)).columns;
  const shared = changedKeys(before, columns);
  await tx.proposal.update({
    where: { id: card.id },
    data: {
      ...columns,
      tracker: plain(tracker),
      ...(finishing ? { status: "COMPLETE" as const } : {}),
      ...(reopening ? { status: "DRAFT" as const } : {}),
      // Forms open on the shared details must not save over this.
      ...(shared.length || finishing || reopening ? { version: { increment: 1 } } : {}),
    },
  });
  if (card.bpNumber !== next.bpNumber)
    await renumberBoms(tx, card.id, card.bpNumber, next.bpNumber);
  if (reopening) {
    await reopenBoms(tx, user, card.id, next.bpNumber);
    await refreshProposal(tx, user, card.id);
  }
  if (columns.ownerId !== row.ownerId) {
    const claimedBomIds = columns.ownerId ? await claimOpenBoms(tx, card.id, columns.ownerId) : [];
    const claimed = !row.ownerId && columns.ownerId === user.id;
    const to = known.find((person) => person.id === next.assigneeId)?.fullName ?? "Unassigned";
    await audit(
      tx,
      user,
      claimed ? "PROPOSAL_CLAIMED" : "PROPOSAL_REASSIGNED",
      "Proposal",
      card.id,
      { ownerId: row.ownerId },
      { assigneeId: columns.ownerId, claimedBomIds },
      "Changed on the tracker.",
    );
    await notify(
      tx,
      [columns.ownerId, row.ownerId].filter((who) => who !== user.id),
      "Proposal ownership updated",
      `${next.bpNumber} is now assigned to ${to}; previously assigned BOMs were preserved.`,
      card.id,
    );
  }
  const rest = keys.filter((key) => key !== "assigneeId" && key !== "updatedAt");
  if (rest.length)
    await audit(
      tx,
      user,
      finishing
        ? "PROPOSAL_COMPLETED"
        : reopening
          ? "PROPOSAL_REOPENED"
          : "PROPOSAL_TRACKER_UPDATED",
      "Proposal",
      card.id,
      summary(card, rest),
      summary(next, rest),
    );
  if (shared.includes("materialDueDate") && row.ownerId && row.ownerId !== user.id)
    await notify(
      tx,
      [row.ownerId],
      "Proposal details updated",
      `${next.bpNumber} is now due ${next.dueDate ?? "on a date to be set"}.`,
      card.id,
    );
  return (await loadCard(tx, card.id))!.card;
}

/**
 * Deletes a proposal everywhere at once: the tracker, the action board and the workbench pages
 * all show this one record. Used by the tracker and by the workbench's own proposal page.
 */
export async function removeCard(tx: Tx, user: User, id: string): Promise<null> {
  const loaded = await loadCard(tx, id);
  if (!loaded) return null;
  if (loaded.row.boms.length)
    throw new AppError("This proposal has BOMs, so it can’t be deleted. Complete it instead.");
  if (!isManager(user) && loaded.card.assigneeId !== user.id)
    throw refuse("Only the owner or a manager can delete a proposal.");
  await tx.proposal.delete({ where: { id } });
  await audit(tx, user, "PROPOSAL_DELETED", "Proposal", id, loaded.card);
  return null;
}

/* ───────── Records kept only for the tracker ───────── */

type StoredName =
  | "tasks"
  | "agreements"
  | "sources"
  | "employees"
  | "tags"
  | "categories"
  | "scoringVersions";
const where = (collection: string, id: string) => ({ collection_id: { collection, id } });
async function put(tx: Tx, collection: string, id: string, value: unknown) {
  await tx.trackerRecord.upsert({
    where: where(collection, id),
    create: { collection, id, value: plain(value) },
    update: { value: plain(value) },
  });
}

/** Creates, edits or removes one stored record once `check` has allowed it. */
async function saveRecord<T extends object>(
  tx: Tx,
  user: User,
  op: TrackerOp,
  label: string,
  current: T | null,
  check: (current: T | null, next: T | null, keys: string[]) => Promise<T | void> | T | void,
): Promise<unknown> {
  const c = op.c as StoredName;
  if (op.remove) {
    if (!current) return null;
    await check(current, null, []);
    if (c === "categories" || c === "tags") await put(tx, c, op.id, removedRecord());
    else await tx.trackerRecord.delete({ where: where(c, op.id) });
    await audit(tx, user, `${label}_DELETED`, "Tracker", op.id, current);
    return null;
  }
  if (op.create && current)
    throw new AppError("This record already exists. Reload to see it.", 409);
  if (op.fields && !current) throw gone();
  const raw = op.create ? { ...op.create, id: op.id } : applyFields(current!, op.fields!);
  let next = recordSchemas[c].parse(raw) as unknown as T;
  const keys = current ? changedKeys(current, next) : Object.keys(next);
  if (!keys.length) return current;
  next = (await check(current, next, keys)) ?? next;
  await put(tx, c, op.id, next);
  await audit(
    tx,
    user,
    `${label}_${current ? "UPDATED" : "CREATED"}`,
    "Tracker",
    op.id,
    current ? summary(current, keys) : undefined,
    current ? summary(next, keys) : next,
  );
  return next;
}

async function stored<T>(tx: Tx, collection: string, id: string): Promise<T | null> {
  const record = await tx.trackerRecord.findUnique({ where: where(collection, id) });
  return record ? (record.value as unknown as T) : null;
}

async function saveTask(tx: Tx, user: User, op: TrackerOp) {
  type Task = ActionTask & { createdById?: string };
  const known = await people(tx, await loadCatalog(tx, ["employees"]));
  const name = known.find((person) => person.id === user.id)?.displayName ?? user.name;
  return saveRecord<Task>(
    tx,
    user,
    op,
    "ACTION_ITEM",
    await stored<Task>(tx, "tasks", op.id),
    async (was, next, keys) => {
      const editor =
        !was ||
        isManager(user) ||
        [was.createdById, was.assigneeId, ...was.collaboratorIds].includes(user.id);
      const free =
        next && keys.every((key) => OPEN.has(key) || key === "notes" || key === "activity");
      if (!editor && !free)
        throw refuse(
          "Only the people on this action item or a manager can change it. You can still add notes.",
        );
      if (!next) return;
      assertPeople(known, [next.assigneeId, ...next.collaboratorIds]);
      if (next.assigneeId !== was?.assigneeId && next.assigneeId !== user.id)
        await notify(
          tx,
          known.filter((who) => who.active && who.id === next.assigneeId).map((who) => who.id),
          "Action item assigned",
          `${next.title} was assigned to you by ${user.name}.`,
          op.id,
        );
      const past = was ?? (await lastDeleted<Task>(tx, "ACTION_ITEM_DELETED", op.id));
      return {
        ...next,
        id: op.id,
        createdById: past ? past.createdById : user.id,
        notes: signed(past?.notes ?? [], next.notes, user, name, "author"),
        activity: signed(past?.activity ?? [], next.activity, user, name, "actor"),
      };
    },
  );
}

async function saveAgreement(tx: Tx, user: User, op: TrackerOp) {
  type Lta = Agreement & { createdById?: string };
  const known = await people(tx, await loadCatalog(tx, ["employees"]));
  return saveRecord<Lta>(
    tx,
    user,
    op,
    "AGREEMENT",
    await stored<Lta>(tx, "agreements", op.id),
    async (was, next) => {
      const on = was && [was.owner, ...was.collaborators].some((who) => who.employeeId === user.id);
      if (was && !on && was.createdById !== user.id && !isManager(user))
        throw refuse("Only the people on this LTA or a manager can change it.");
      if (!next) {
        const prices = await tx.quote.count({ where: { agreementId: op.id } });
        if (prices)
          throw new AppError(
            `${prices} recorded price${prices === 1 ? " uses" : "s use"} this LTA, so it can’t be deleted. Set its expiration date instead.`,
          );
        return;
      }
      // The editor's rules. An older agreement under 6 months can still change as long as its dates don't.
      const termChanged =
        !was || was.signedDate !== next.signedDate || was.expiresDate !== next.expiresDate;
      const issue = agreementIssues(next, termChanged)[0];
      if (issue) throw new AppError(issue);
      const added = [next.owner, ...next.collaborators].map((who) => who.employeeId);
      assertPeople(known, added);
      return {
        ...next,
        id: op.id,
        source: "user",
        createdById: was ? was.createdById : user.id,
        createdBy:
          was?.createdBy ?? known.find((who) => who.id === user.id)?.displayName ?? user.name,
      };
    },
  );
}

/** Anyone may add an alternate source; the person who added it or a manager may change it. */
async function saveSource(tx: Tx, user: User, op: TrackerOp) {
  type Source = AltSource & { createdById?: string };
  const all = await tx.trackerRecord.findMany({ where: { collection: "sources" } });
  const others = all.map((record) => record.value as unknown as Source);
  const known = await people(tx, await loadCatalog(tx, ["employees"]));
  return saveRecord<Source>(
    tx,
    user,
    op,
    "ALT_SOURCE",
    others.find((value) => value.id === op.id) ?? null,
    (was, next) => {
      if (was && was.createdById !== user.id && !isManager(user))
        throw refuse("Only the person who added this source or a manager can change it.");
      if (!next) return;
      const issue = sourceIssues({ ...next, id: op.id }, others)[0];
      if (issue) throw new AppError(issue, issue.includes("already listed") ? 409 : 400);
      return {
        ...next,
        id: op.id,
        source: "user",
        createdById: was ? was.createdById : user.id,
        addedBy: was?.addedBy ?? known.find((who) => who.id === user.id)?.displayName ?? user.name,
      };
    },
  );
}

const managersOnly = (user: User, what: string) => {
  if (!isManager(user)) throw refuse(`Only a manager can change ${what}.`);
};

async function saveCategory(tx: Tx, user: User, op: TrackerOp) {
  const layout = op.fields && Object.keys(op.fields).every((key) => key === "columns");
  managersOnly(user, layout ? "the column layout, which the whole team shares" : "proposal types");
  const { categories, settings } = await loadCatalog(tx, ["categories", "settings"]);
  const current = categories.find((value) => value.id === op.id) ?? null;
  return saveRecord<Category>(tx, user, op, "PROPOSAL_TYPE", current, async (_was, next) => {
    const others = categories.filter((value) => value.id !== op.id);
    if ((!next || next.archived) && !others.some((value) => !value.archived))
      throw new AppError("Keep at least one proposal type in use.");
    if (next) return { ...next, id: op.id };
    const used = await tx.proposal.count({ where: { category: op.id } });
    if (used || settings.goals.some((goal) => goal.categoryIds.includes(op.id)))
      throw new AppError("This proposal type is in use. Archive it instead.");
  });
}

async function saveTag(tx: Tx, user: User, op: TrackerOp) {
  const { tags } = await loadCatalog(tx, ["tags"]);
  const current = tags.find((value) => value.id === op.id) ?? null;
  return saveRecord<(typeof tags)[number]>(tx, user, op, "TAG", current, (was, next) => {
    if (was) managersOnly(user, "tags. Anyone can add one");
    const name = next?.name.toLowerCase();
    if (next && tags.some((tag) => tag.id !== op.id && tag.name.toLowerCase() === name))
      throw new AppError(`A tag named ${next.name} already exists.`, 409);
    if (next) return { ...next, id: op.id, system: was?.system };
  });
}

async function saveScoring(tx: Tx, user: User, op: TrackerOp) {
  managersOnly(user, "complexity scoring");
  const catalog = await loadCatalog(tx, ["scoringVersions"]);
  const current = catalog.scoringVersions.find((value) => String(value.version) === op.id) ?? null;
  return saveRecord<ComplexityConfig>(tx, user, op, "SCORING_VERSION", current, (was, next) => {
    if (was || !next)
      throw new AppError("Saved scoring versions can’t change. Activate a new version instead.");
    if (next.version !== activeScoring(catalog).version + 1 || String(next.version) !== op.id)
      throw new AppError(
        "Someone else activated a scoring version first. Review it, then try again.",
        409,
      );
    const issue = validateScoringConfig(next)[0];
    if (issue) throw new AppError(issue.message);
  });
}

async function saveSettings(tx: Tx, user: User, op: TrackerOp) {
  const { settings } = await loadCatalog(tx, ["settings"]);
  if (!op.fields) throw new AppError("Settings can be changed, but not replaced or removed.");
  managersOnly(user, "shared settings, columns, goals and update notes");
  const next = recordSchemas.settings.parse(applyFields(settings, op.fields));
  const keys = changedKeys(settings, next);
  if (!keys.length) return settings;
  await put(tx, "settings", ONLY, next);
  await audit(
    tx,
    user,
    "TRACKER_SETTINGS_UPDATED",
    "Tracker",
    "settings",
    summary(settings, keys),
    summary(next, keys),
  );
  return next;
}

async function savePerson(tx: Tx, user: User, op: TrackerOp) {
  const known = await people(tx, await loadCatalog(tx, ["employees"]));
  const current = known.find((person) => person.id === op.id) ?? null;
  const account = await tx.user.findUnique({ where: { id: op.id }, select: { id: true } });
  if (op.remove) throw new AppError("People can’t be removed. Their work stays in the history.");
  if (op.create) {
    // Only people from imported history. Anyone who signs in needs an account.
    managersOnly(user, "the team list. Ask one to import this file");
    const next = recordSchemas.employees.parse({ ...op.create, id: op.id });
    if (current || account || op.id === UNASSIGNED_ID || next.active)
      throw new AppError("Team members need a workbench account. Ask an administrator to add one.");
    await put(tx, "employees", op.id, { ...next, id: op.id });
    await audit(tx, user, "FORMER_TEAMMATE_ADDED", "Tracker", op.id, undefined, next);
    return { ...next, id: op.id };
  }
  if (!current || op.id === UNASSIGNED_ID) throw gone();
  const next = recordSchemas.employees.parse(applyFields(current, op.fields!));
  const keys = changedKeys(current, next);
  if (!keys.length) return current;
  const display: readonly string[] = PERSON_FIELDS;
  if (keys.some((key) => !display.includes(key)))
    throw new AppError("Names and access come from workbench accounts. Ask an administrator.");
  if (!isManager(user) && (op.id !== user.id || keys.includes("order")))
    throw refuse("You can change how your own name looks. A manager can change the rest.");
  const look = Object.fromEntries(PERSON_FIELDS.map((key) => [key, next[key]]));
  await put(tx, "employees", op.id, account ? look : next);
  await audit(
    tx,
    user,
    "TEAM_DISPLAY_UPDATED",
    "Tracker",
    op.id,
    summary(current, keys),
    summary(next, keys),
  );
  return next;
}

/* ───────── Entry point ───────── */

function applyOne(tx: Tx, user: User, op: TrackerOp): Promise<unknown> {
  switch (op.c) {
    case "proposals":
      return op.remove
        ? removeCard(tx, user, op.id)
        : op.create
          ? createCard(tx, user, op.id, op.create)
          : updateCard(tx, user, op);
    case "tasks":
      return saveTask(tx, user, op);
    case "agreements":
      return saveAgreement(tx, user, op);
    case "sources":
      return saveSource(tx, user, op);
    case "categories":
      return saveCategory(tx, user, op);
    case "tags":
      return saveTag(tx, user, op);
    case "scoringVersions":
      return saveScoring(tx, user, op);
    case "settings":
      return saveSettings(tx, user, op);
    case "employees":
      return savePerson(tx, user, op);
    case "meta":
      throw new AppError("This can’t be changed.");
  }
}

/** The record as it stands, for a browser whose change was refused. */
async function currentValue(tx: Tx, op: TrackerOp): Promise<unknown> {
  if (op.c === "proposals") return (await loadCard(tx, op.id))?.card ?? null;
  if (op.c === "tasks" || op.c === "agreements" || op.c === "sources")
    return stored(tx, op.c, op.id);
  const catalog = await loadCatalog(tx, [op.c]);
  if (op.c === "settings") return catalog.settings;
  if (op.c === "employees")
    return (await people(tx, catalog)).find((person) => person.id === op.id) ?? null;
  if (op.c === "scoringVersions")
    return catalog.scoringVersions.find((value) => String(value.version) === op.id) ?? null;
  if (op.c === "categories") return catalog.categories.find((value) => value.id === op.id) ?? null;
  if (op.c === "tags") return catalog.tags.find((value) => value.id === op.id) ?? null;
  return null;
}

const onlyOrder = (op: TrackerOp) =>
  (op.c === "proposals" || op.c === "tasks") &&
  !!op.fields &&
  Object.keys(op.fields).every((key) => key === "order");

/** Moving one card renumbers the cards around it, so those are saved and audited as one change. */
async function reorder(tx: Tx, user: User, ops: TrackerOp[]): Promise<TrackerResult[]> {
  const catalog = await loadCatalog(tx, ["categories", "settings"]);
  const results: TrackerResult[] = [];
  for (const { c, id, fields } of ops) {
    const order = z.number().min(-1_000_000).max(1_000_000).parse(fields!.order.n);
    if (c === "proposals") {
      const row = await tx.proposal.findUnique({ where: { id }, include: CARD_FIELDS });
      if (!row) {
        results.push({ c, id, v: null });
        continue;
      }
      const tracker = plain({ ...(row.tracker as Rec), order });
      const saved = await tx.proposal.update({
        where: { id },
        data: { tracker },
        include: CARD_FIELDS,
      });
      results.push({ c, id, v: toCard(saved, catalog.categories, catalog.settings) });
    } else {
      const task = await stored<ActionTask>(tx, c, id);
      if (task) await put(tx, c, id, { ...task, order });
      results.push({ c, id, v: task && { ...task, order } });
    }
  }
  await audit(tx, user, "BOARD_REORDERED", "Tracker", "board", undefined, {
    ids: ops.map((op) => op.id),
  });
  return results;
}

/** Saves each change on its own, so one that is refused doesn't undo the others. */
export async function saveTracker(user: User, ops: TrackerOp[]): Promise<TrackerResult[]> {
  const results: TrackerResult[] = [];
  for (const op of ops.filter((value) => !onlyOrder(value))) {
    try {
      const v = await serializable(async (tx) => applyOne(tx, await currentAccount(tx, user), op));
      results.push({ c: op.c, id: op.id, v });
    } catch (error) {
      const refused =
        error instanceof z.ZodError
          ? error.issues[0]?.message || "Review the values you entered."
          : error instanceof AppError && error.status !== 401
            ? error.message
            : null;
      if (!refused) throw error;
      results.push({
        c: op.c,
        id: op.id,
        v: await serializable((tx) => currentValue(tx, op)),
        refused,
      });
    }
  }
  const moves = ops.filter(onlyOrder);
  if (moves.length)
    results.push(
      ...(await serializable(async (tx) => reorder(tx, await currentAccount(tx, user), moves))),
    );
  return results;
}
