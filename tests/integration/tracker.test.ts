import { randomUUID } from "node:crypto";
import type { Prisma, TrackerRecord, User } from "@prisma/client";
import { afterAll, afterEach, beforeEach, expect, it } from "vitest";
import { performAction } from "@/server/actions";
import { db } from "@/server/db";
import { saveTracker } from "@/server/tracker/ops";
import { saveSchema } from "@/server/tracker/schema";
import { changeToken, trackerState } from "@/server/tracker/state";
import { workspace } from "@/server/workspace";
import type { AppData, Proposal as Card } from "@/tracker/app/domain/types";
import type { TrackerOp } from "@/tracker/bridge/protocol";
import { WorkbenchRepository } from "@/tracker/bridge/repository";

let tag: string;
let manager: User;
let analyst: User;
let peer: User;
let records: TrackerRecord[];
const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

/** As the route does it: what arrives is checked before anything is saved. */
async function save(user: User, ...ops: TrackerOp[]) {
  const parsed = saveSchema.parse(JSON.parse(JSON.stringify({ ops })));
  return saveTracker(user, parsed.ops as TrackerOp[]);
}
async function edit(user: User, id: string, fields: NonNullable<TrackerOp["fields"]>) {
  return (await save(user, { c: "proposals", id, fields }))[0];
}
const card = async (id: string) =>
  (await trackerState(manager)).data!.proposals.find((value) => value.id === id)!;
const withoutId = (value: object) => ({ ...value, id: undefined });
const note = (text: string, extra = {}) => ({
  id: `n-${randomUUID().slice(0, 8)}`,
  at: new Date().toISOString(),
  author: "Someone Else",
  text,
  pinned: false,
  ...extra,
});

async function intake(user = analyst, extra: Record<string, unknown> = {}) {
  const result = await performAction(user, "createProposal", {
    number: `${tag}-${randomUUID().slice(0, 6)}`,
    name: "Synthetic proposal",
    customer: "Synthetic Customer",
    contract: { number: `${tag}-C-${randomUUID().slice(0, 6)}`, name: "Synthetic contract" },
    materialDueDate: day(30),
    bidType: "COMPETITIVE",
    ...extra,
  });
  return String(result.data!.proposalId);
}
async function addBom(proposalId: string, user = analyst) {
  const bom = await performAction(user, "createBom", {
    proposalId,
    number: `${tag}-B-${randomUUID().slice(0, 6)}`,
    name: "Synthetic configuration",
    quantity: "10",
  });
  const bomId = String(bom.data!.bomId);
  const add = async (item: Record<string, unknown>) => {
    const { data } = await performAction(user, "addBomItem", {
      bomId,
      expectedVersion: (await db.bom.findUniqueOrThrow({ where: { id: bomId } })).version,
      description: "Synthetic component",
      revision: "AA",
      qualityClauses: [],
      quantity: "10",
      ...item,
    });
    return String(data!.itemId);
  };
  const parentId = await add({ partNumber: `${tag}-TOP`, sourceType: "MAKE" });
  const itemId = await add({
    partNumber: `${tag}-PART`,
    sourceType: "BUY",
    commodityCode: "TEST",
    parentId,
  });
  return { bomId, itemId };
}
const version = async (bomId: string) =>
  (await db.bom.findUniqueOrThrow({ where: { id: bomId } })).version;
async function supplier() {
  const result = await performAction(analyst, "createSupplier", {
    name: `${tag} Supplier`,
    email: `${tag.toLowerCase()}@example.invalid`,
    commodityCodes: ["TEST"],
    evidenceNote: "Synthetic supplier",
  });
  return String(result.data!.supplierId);
}
async function price(supplierId: string, extra: Record<string, unknown> = {}) {
  return performAction(analyst, "recordQuote", {
    supplierId,
    partNumber: `${tag}-PART`,
    revision: "AA",
    qualityClauses: [],
    quoteNumber: `${tag}-Q-${randomUUID().slice(0, 6)}`,
    validThrough: day(365),
    currency: "USD",
    leadTimeDays: 10,
    kind: "LTA",
    moq: "1",
    tiers: [{ min: "1", max: null, unitPrice: "10.25" }],
    nre: "0",
    tooling: "0",
    packaging: "0",
    freight: "0",
    otherCharges: "0",
    evidenceReference: "Synthetic document reference",
    ...extra,
  });
}
async function complete(bomId: string, itemId: string) {
  const supplierId = await supplier();
  await performAction(manager, "updateSupplier", {
    supplierId,
    eligibility: "ELIGIBLE",
    strategy: "GROW",
    commodityCodes: ["TEST"],
    evidenceNote: "Synthetic assessment",
  });
  const { data } = await price(supplierId, { kind: "QUOTE" });
  await performAction(analyst, "selectSource", {
    bomItemId: itemId,
    quoteId: data!.quoteId,
    expectedVersion: await version(bomId),
    reason: "Synthetic basis checked.",
  });
  const review = await performAction(analyst, "requestReview", {
    bomId,
    expectedVersion: await version(bomId),
  });
  await performAction(peer, "reviewBom", {
    bomId,
    reviewId: review.data!.reviewId,
    expectedVersion: await version(bomId),
    decision: "PASS",
    notes: "Independent synthetic check.",
  });
  await performAction(manager, "completeBom", { bomId, expectedVersion: await version(bomId) });
}

beforeEach(async () => {
  tag = `TT-${randomUUID().slice(0, 8).toUpperCase()}`;
  records = await db.trackerRecord.findMany();
  const user = (role: "MANAGER" | "ANALYST", name: string) =>
    db.user.create({
      data: {
        email: `${tag.toLowerCase()}-${name.toLowerCase()}@example.invalid`,
        name: `${tag} ${name}`,
        role,
      },
    });
  manager = await user("MANAGER", "Manager");
  analyst = await user("ANALYST", "Analyst");
  peer = await user("ANALYST", "Peer");
});
afterEach(async () => {
  const users = { in: [manager.id, analyst.id, peer.id] };
  const proposals = await db.proposal.findMany({
    where: { number: { startsWith: tag } },
    select: { id: true },
  });
  const proposalId = { in: proposals.map((value) => value.id) };
  const boms = await db.bom.findMany({ where: { proposalId }, select: { id: true } });
  const bomId = { in: boms.map((value) => value.id) };
  await db.review.deleteMany({ where: { bomId } });
  await db.bomItem.deleteMany({ where: { bomId } });
  await db.bom.deleteMany({ where: { id: bomId } });
  await db.proposal.deleteMany({ where: { id: proposalId } });
  await db.contract.deleteMany({ where: { number: { startsWith: tag } } });
  await db.quote.deleteMany({ where: { createdById: users } });
  await db.supplier.deleteMany({ where: { name: { startsWith: tag } } });
  // Put the tracker's own records, such as settings, back as they were.
  await db.$transaction([
    db.trackerRecord.deleteMany({}),
    db.trackerRecord.createMany({
      data: records.map((row) => ({ ...row, value: row.value as Prisma.InputJsonValue })),
    }),
  ]);
  await db.notification.deleteMany({ where: { userId: users } });
  await db.auditEntry.deleteMany({ where: { userId: users } });
  await db.user.deleteMany({ where: { id: users } });
});
afterAll(() => db.$disconnect());

it("shows one proposal in both places, and edits in either place reach the other", async () => {
  const id = await intake(analyst, { kickoffDate: day(-5), partNumber: "PN-100" });
  const first = await card(id);
  expect(first).toMatchObject({
    assigneeId: analyst.id,
    dueDate: day(30),
    kickoffDate: day(-5),
    partNumber: "PN-100",
    status: "active",
  });

  const before = await db.proposal.findUniqueOrThrow({ where: { id } });
  const result = await edit(analyst, id, {
    dueDate: { o: day(30), n: day(45) },
    bpNumber: { o: first.bpNumber, n: `${tag}-RENAMED` },
  });
  expect(result.refused).toBeUndefined();
  const shown = (await workspace(analyst)).proposals.find((value) => value.id === id)!;
  expect(shown).toMatchObject({ number: `${tag}-RENAMED`, materialDueDate: day(45) });
  // A form opened before that edit must not overwrite it.
  await expect(
    performAction(analyst, "updateProposal", {
      proposalId: id,
      expectedVersion: before.version,
      name: "Stale form",
    }),
  ).rejects.toMatchObject({ status: 409 });

  await performAction(analyst, "updateProposal", {
    proposalId: id,
    expectedVersion: shown.version,
    materialDueDate: day(60),
  });
  const last = await card(id);
  expect(last.dueDate).toBe(day(60));
  expect(last.activity.at(-1)?.type).toBe("dueDate");
});

it("fills the card from its BOMs and completes or reopens both together", async () => {
  const id = await intake();
  const { bomId, itemId } = await addBom(id);
  expect(await card(id)).toMatchObject({
    partNumber: `${tag}-TOP`,
    complexity: { lineItemCount: 2, commodityGroupCount: 1 },
  });
  const early = await edit(analyst, id, {
    status: { o: "active", n: "completed" },
    completedDate: { o: null, n: day(0) },
  });
  expect(early.refused).toMatch(/completes by itself/);
  expect((early.v as Card).status).toBe("active");

  await complete(bomId, itemId);
  const done = await card(id);
  expect(done).toMatchObject({ status: "completed", completedDate: day(0) });

  const reopened = await edit(analyst, id, { status: { o: "completed", n: "active" } });
  expect(reopened.refused).toBeUndefined();
  expect(reopened.v).toMatchObject({ status: "active", completedDate: null });
  expect((await db.bom.findUniqueOrThrow({ where: { id: bomId } })).status).not.toBe("COMPLETE");
  const reviews = await db.review.findMany({ where: { bomId } });
  expect(reviews.every((review) => review.status === "STALE")).toBe(true);
});

it("completes a proposal without BOMs from the tracker", async () => {
  const id = await intake();
  const result = await edit(analyst, id, {
    status: { o: "active", n: "completed" },
    completedDate: { o: null, n: day(0) },
    completedBy: { o: null, n: analyst.id },
  });
  expect(result.refused).toBeUndefined();
  expect((await db.proposal.findUniqueOrThrow({ where: { id } })).status).toBe("COMPLETE");
});

it("lets teammates add notes, but not change each other’s work or words", async () => {
  const id = await intake();
  const due = await edit(peer, id, { dueDate: { o: day(30), n: day(90) } });
  expect(due.refused).toMatch(/owner, a collaborator or a manager/);
  expect((await card(id)).dueDate).toBe(day(30));

  const theirs = note("Synthetic note from a teammate");
  const added = await edit(peer, id, { notes: { o: [], n: [theirs] } });
  expect(added.refused).toBeUndefined();
  // The name comes from the account, not from what the browser sent.
  const saved = (await card(id)).notes[0];
  expect(saved).toMatchObject({ author: expect.stringContaining(tag), authorId: peer.id });

  const changed = await edit(analyst, id, {
    notes: { o: [saved], n: [{ ...saved, text: "Rewritten" }] },
  });
  expect(changed.refused).toMatch(/person who wrote a note/);
  expect((await edit(analyst, id, { notes: { o: [saved], n: [] } })).refused).toMatch(/delete/);
  const pinned = await edit(analyst, id, {
    notes: { o: [saved], n: [{ ...saved, pinned: true }] },
  });
  expect(pinned.refused).toBeUndefined();

  // Undoing a deletion brings the note back as its author's, not as the person who undid it.
  const full = await card(id);
  await save(analyst, { c: "proposals", id, remove: true });
  expect(await db.proposal.findUnique({ where: { id } })).toBeNull();
  const value = withoutId(full);
  const restored = await save(analyst, { c: "proposals", id, create: value });
  expect(restored[0].refused).toBeUndefined();
  expect((await card(id)).notes[0]).toMatchObject({ authorId: peer.id, text: theirs.text });
});

it("keeps claiming and reassigning under the workbench’s rules", async () => {
  const id = await intake(manager);
  const { bomId } = await addBom(id, manager);
  expect((await card(id)).assigneeId).toBe("unassigned");
  const forPeer = await edit(analyst, id, { assigneeId: { o: "unassigned", n: peer.id } });
  expect(forPeer.refused).toMatch(/for yourself/);
  const claim = await edit(analyst, id, { assigneeId: { o: "unassigned", n: analyst.id } });
  expect(claim.refused).toBeUndefined();
  expect((await db.bom.findUniqueOrThrow({ where: { id: bomId } })).assigneeId).toBe(analyst.id);
  const steal = await edit(peer, id, { assigneeId: { o: analyst.id, n: peer.id } });
  expect(steal.refused).toMatch(/manager/);
  const moved = await edit(manager, id, { assigneeId: { o: analyst.id, n: peer.id } });
  expect(moved.refused).toBeUndefined();
  expect((await db.proposal.findUniqueOrThrow({ where: { id } })).ownerId).toBe(peer.id);
  const actions = (await db.auditEntry.findMany({ where: { entityId: id } })).map((e) => e.action);
  expect(actions).toEqual(expect.arrayContaining(["PROPOSAL_CLAIMED", "PROPOSAL_REASSIGNED"]));
});

it("refuses a number that is already in use, from either place", async () => {
  const id = await intake();
  const existing = await card(id);
  const value = withoutId(existing);
  const create = { ...value, notes: [], activity: [], source: "user" };
  const copy = `p-${randomUUID().slice(0, 8)}`;
  const [again] = await save(analyst, { c: "proposals", id: copy, create });
  expect(again.refused).toMatch(/already exists/);
  expect(again.v).toBeNull();
  await expect(intake(analyst, { number: existing.bpNumber.toLowerCase() })).rejects.toThrow(
    /already exists/,
  );
  // A card started on the tracker lists what the workbench still needs.
  const [made] = await save(analyst, {
    c: "proposals",
    id: copy,
    create: { ...create, bpNumber: `${tag}-TRACKER`, dueDate: null },
  });
  expect(made.refused).toBeUndefined();
  const shown = (await workspace(analyst)).proposals.find((row) => row.id === copy)!;
  // The material quote due date is optional: not every request gives one.
  expect(shown.missing).toEqual(["name", "contract"]);
  await performAction(analyst, "updateProposal", {
    proposalId: copy,
    expectedVersion: shown.version,
    name: "Filled in later",
    customer: "Synthetic Customer",
    contract: { number: `${tag}-C-NEW`, name: "Entered with the proposal" },
    materialDueDate: day(20),
  });
  const after = (await workspace(analyst)).proposals.find((row) => row.id === copy)!;
  expect(after.missing).toEqual([]);
  expect((await card(copy)).dueDate).toBe(day(20));
});

it("adds an LTA from its first price and reuses it for the next", async () => {
  const supplierId = await supplier();
  const first = await price(supplierId, {
    agreementSignedDate: day(-10),
    agreementCountsTowardGoal: false,
  });
  const agreementId = String(first.data!.agreementId);
  const { data } = await trackerState(analyst);
  expect(data!.agreements.find((value) => value.id === agreementId)).toMatchObject({
    supplier: `${tag} Supplier`,
    signedDate: day(-10),
    expiresDate: day(365),
    countsTowardGoal: false,
    partNumbers: [`${tag}-PART`],
  });
  await price(supplierId, { agreementId, partNumber: `${tag}-SECOND` });
  const option = (await workspace(analyst)).agreements.find((value) => value.id === agreementId)!;
  expect(option.partNumbers).toEqual([`${tag}-PART`, `${tag}-SECOND`]);
  const [removed] = await save(manager, { c: "agreements", id: agreementId, remove: true });
  expect(removed.refused).toMatch(/2 recorded prices use/);
});

it("deletes a proposal from either place, and it leaves the tracker, board and workbench", async () => {
  const fromTracker = await intake();
  const fromWorkbench = await intake();
  const now = new Date().toISOString();
  const taskId = `task-${randomUUID().slice(0, 8)}`;
  const task = {
    title: `${tag} follow up`,
    details: "",
    assigneeId: analyst.id,
    collaboratorIds: [],
    order: 5,
    status: "active",
    startDate: null,
    dueDate: null,
    completedDate: null,
    completedBy: null,
    tagIds: [],
    checklist: [],
    notes: [],
    activity: [],
    createdAt: now,
    updatedAt: now,
  };
  expect(
    (await save(analyst, { c: "tasks", id: taskId, create: task }))[0].refused,
  ).toBeUndefined();

  // Someone else's work can't be deleted by a teammate; it stays everywhere.
  const [refused] = await save(peer, { c: "proposals", id: fromTracker, remove: true });
  expect(refused.refused).toMatch(/Only the owner or a manager/);
  const [taskRefused] = await save(peer, { c: "tasks", id: taskId, remove: true });
  expect(taskRefused.refused).toMatch(/Only the people on this action item/);
  await expect(
    performAction(peer, "deleteProposal", { proposalId: fromWorkbench }),
  ).rejects.toThrow(/Only the owner or a manager/);

  // The tracker removes a proposal and an action item in one save.
  const removed = await save(
    analyst,
    { c: "proposals", id: fromTracker, remove: true },
    { c: "tasks", id: taskId, remove: true },
  );
  expect(removed.map((result) => result.refused)).toEqual([undefined, undefined]);
  // The workbench's proposal page deletes the same record.
  await performAction(analyst, "deleteProposal", { proposalId: fromWorkbench });
  await expect(
    performAction(analyst, "deleteProposal", { proposalId: fromWorkbench }),
  ).rejects.toThrow(/already deleted/);

  const { data } = await trackerState(manager);
  const gone = [fromTracker, fromWorkbench];
  expect(data!.proposals.filter((value) => gone.includes(value.id))).toEqual([]);
  expect(data!.tasks.find((value) => value.id === taskId)).toBeUndefined();
  const pages = await workspace(manager);
  expect(pages.proposals.filter((value) => gone.includes(value.id))).toEqual([]);
  expect(await db.proposal.count({ where: { id: { in: gone } } })).toBe(0);
  expect(
    await db.auditEntry.count({ where: { action: "PROPOSAL_DELETED", entityId: { in: gone } } }),
  ).toBe(2);

  // A proposal with BOMs is completed instead, from either place.
  const priced = await intake();
  await addBom(priced);
  const [kept] = await save(manager, { c: "proposals", id: priced, remove: true });
  expect(kept.refused).toMatch(/has BOMs/);
  await expect(performAction(manager, "deleteProposal", { proposalId: priced })).rejects.toThrow(
    /has BOMs/,
  );
});

it("deletes an LTA nobody has priced against", async () => {
  const now = new Date().toISOString();
  const lta = {
    supplier: `${tag} Supplier`,
    partNumbers: [`${tag}-PART`],
    owner: { employeeId: analyst.id, name: analyst.name },
    collaborators: [],
    signedDate: day(-5),
    expiresDate: null,
    fileRef: "",
    notes: "",
    createdAt: now,
    updatedAt: now,
    createdBy: analyst.name,
    source: "user",
  };
  const id = `lta-${randomUUID().slice(0, 8)}`;
  expect((await save(analyst, { c: "agreements", id, create: lta }))[0].refused).toBeUndefined();
  expect((await save(peer, { c: "agreements", id, remove: true }))[0].refused).toMatch(
    /Only the people on this LTA/,
  );
  expect((await save(analyst, { c: "agreements", id, remove: true }))[0].refused).toBeUndefined();
  expect((await trackerState(manager)).data!.agreements.find((a) => a.id === id)).toBeUndefined();
});

it("refuses new price agreements under 6 months unless the dates stay the same", async () => {
  const now = new Date().toISOString();
  const short = {
    supplier: `${tag} Supplier`,
    partNumbers: [`${tag}-SHORT`],
    owner: { employeeId: analyst.id, name: analyst.name },
    collaborators: [],
    signedDate: day(-5),
    expiresDate: day(60),
    fileRef: "",
    notes: "",
    createdAt: now,
    updatedAt: now,
    createdBy: analyst.name,
    source: "user",
  };
  const id = `lta-${randomUUID().slice(0, 8)}`;
  const [refused] = await save(analyst, { c: "agreements", id, create: short });
  expect(refused.refused).toMatch(/at least 6 months/);
  const [saved] = await save(analyst, {
    c: "agreements",
    id,
    create: { ...short, expiresDate: day(200), program: "Atlas", lta: true },
  });
  expect(saved.refused).toBeUndefined();
  expect(saved.v).toMatchObject({ program: "Atlas", lta: true });
});

it("lists alternate sources with who added them, once per part and supplier", async () => {
  const now = new Date().toISOString();
  const source = {
    partNumber: `${tag}-ALT`,
    supplier: `${tag} Second Supplier`,
    addedDate: day(-1),
    addedBy: "Someone else",
    notes: "",
    createdAt: now,
    updatedAt: now,
    source: "seed",
  };
  const id = `src-${randomUUID().slice(0, 8)}`;
  const [created] = await save(analyst, { c: "sources", id, create: source });
  expect(created.refused).toBeUndefined();
  expect(created.v).toMatchObject({
    addedBy: expect.not.stringMatching(/Someone else/),
    source: "user",
  });
  const [twice] = await save(peer, {
    c: "sources",
    id: `src-${randomUUID().slice(0, 8)}`,
    create: { ...source, supplier: source.supplier.toUpperCase() },
  });
  expect(twice.refused).toMatch(/already listed/);
  expect((await save(peer, { c: "sources", id, remove: true }))[0].refused).toMatch(
    /Only the person who added/,
  );
  expect((await trackerState(manager)).data!.sources.some((s) => s.id === id)).toBe(true);
  expect((await save(manager, { c: "sources", id, remove: true }))[0].refused).toBeUndefined();
  expect((await trackerState(manager)).data!.sources.some((s) => s.id === id)).toBe(false);
});

it("keeps shared settings, types and scoring with managers", async () => {
  const { data } = await trackerState(analyst);
  const { settings, scoringVersions, categories } = data!;
  const goal = { ltaGoal: { o: settings.ltaGoal, n: settings.ltaGoal + 5 } };
  const [refused] = await save(analyst, { c: "settings", id: "_", fields: goal });
  expect(refused.refused).toMatch(/Only a manager/);
  const [allowed] = await save(manager, { c: "settings", id: "_", fields: goal });
  expect(allowed.v).toMatchObject({ ltaGoal: settings.ltaGoal + 5 });

  const latest = scoringVersions.at(-1)!;
  const next = { ...latest, version: latest.version + 1, createdAt: new Date().toISOString() };
  const op = { c: "scoringVersions" as const, id: String(next.version), create: next };
  expect((await save(analyst, op))[0].refused).toMatch(/Only a manager/);
  expect((await save(manager, op))[0].refused).toBeUndefined();
  const rewrite = {
    c: "scoringVersions" as const,
    id: String(next.version),
    fields: { note: { o: next.note, n: "x" } },
  };
  expect((await save(manager, rewrite))[0].refused).toMatch(/can’t change/);

  const type = { ...categories[0], name: `${tag} type`, color: "javascript:alert(1)" };
  const value = withoutId(type);
  const [unsafe] = await save(manager, { c: "categories", id: "synthetic", create: value });
  expect(unsafe.refused).toMatch(/valid color/);
  const [person] = await save(analyst, {
    c: "employees",
    id: peer.id,
    fields: { displayName: { o: `${tag} Peer`, n: "Renamed" } },
  });
  expect(person.refused).toMatch(/your own name/);
});

it("keeps two open browsers on the same data and hands back what is refused", async () => {
  const id = await intake();
  const open = async (user: User) => {
    const refusals: string[] = [];
    let data: AppData;
    const repository = new WorkbenchRepository(
      { onRefused: (text) => refusals.push(text), onChanged() {}, onSignedOut() {} },
      async (path, init) => {
        if (init?.method === "POST") {
          const { ops } = saveSchema.parse(JSON.parse(String(init.body)));
          return Response.json({ results: await saveTracker(user, ops as TrackerOp[]) });
        }
        const since = new URL(path, "http://test.invalid").searchParams.get("since");
        const token = await changeToken(db);
        return Response.json(since === token ? { token } : await trackerState(user));
      },
    );
    repository.listen({
      beforeRemote() {},
      onStatus() {},
      onReplace() {},
      onOps(ops) {
        for (const op of ops)
          if (op.c === "proposals")
            data = {
              ...data,
              proposals: [
                ...data.proposals.filter((value) => value.id !== op.id),
                ...(op.v ? [op.v as Card] : []),
              ],
            };
      },
    });
    data = await repository.load();
    return {
      repository,
      refusals,
      card: () => data.proposals.find((value) => value.id === id)!,
      change(patch: Partial<Card>) {
        data = {
          ...data,
          proposals: data.proposals.map((row) => (row.id === id ? { ...row, ...patch } : row)),
        };
        return repository.save(data, new Set(["proposals"]));
      },
    };
  };
  const mine = await open(analyst);
  const boss = await open(manager);
  // Both start from the same version and change different things.
  await Promise.all([mine.change({ partNumber: "PN-MINE" }), boss.change({ dueDate: day(75) })]);
  await mine.repository.refresh();
  await boss.repository.refresh();
  for (const browser of [mine, boss])
    expect(browser.card()).toMatchObject({ partNumber: "PN-MINE", dueDate: day(75) });
  expect(mine.repository.hasUnsent).toBe(false);

  const other = await open(peer);
  await other.change({ partNumber: "PN-PEER" });
  expect(other.refusals).toHaveLength(1);
  expect(other.card().partNumber).toBe("PN-MINE");
  expect(other.repository.hasUnsent).toBe(false);
});
