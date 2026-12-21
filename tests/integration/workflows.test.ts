import type { RfqEmail } from "../../src/domain/rfqEmail";
import { DEFAULT_SOURCING_RULES } from "../../src/shared/sourcingRules";
import { randomUUID } from "node:crypto";
import type { User } from "@prisma/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { requireTestDatabaseUrl } from "../../test-database.config";
import { performAction } from "@/server/actions";
import { db } from "@/server/db";
import { workspace } from "@/server/workspace";
import { auditSnapshot } from "@/server/auditSnapshot";
import { runAuditChecks } from "@/domain/auditChecks";

type Context = {
  tag: string;
  manager: User;
  analyst: User;
  peer: User;
  userIds: string[];
  entityIds: Set<string>;
};
let context: Context;

const futureDate = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

async function action(user: User, name: string, payload: unknown) {
  const result = await performAction(user, name, payload);
  for (const [key, value] of Object.entries(result.data || {})) {
    if (key.endsWith("Id") && typeof value === "string") context.entityIds.add(value);
    if (key.endsWith("Ids") && Array.isArray(value))
      for (const id of value) if (typeof id === "string") context.entityIds.add(id);
  }
  return result;
}
async function idAction(user: User, name: string, payload: unknown, field: string) {
  const value = (await action(user, name, payload)).data?.[field];
  if (typeof value !== "string") throw new Error(`${name} did not return ${field}.`);
  return value;
}
async function bomVersion(bomId: string) {
  return (await db.bom.findUniqueOrThrow({ where: { id: bomId } })).version;
}
async function scenario(
  user = context.analyst,
  quantity = "10",
  partNumber = `${context.tag}-PART`,
  options: { unassigned?: boolean; proposalNumber?: string } = {},
) {
  const suffix = randomUUID().slice(0, 8);
  const actor = options.unassigned ? context.manager : user;
  const contractId = await idAction(
    actor,
    "createContract",
    {
      number: `${context.tag}-C-${suffix}`,
      name: "Synthetic test contract",
      customer: "Synthetic Test Customer",
    },
    "contractId",
  );
  const proposalId = await idAction(
    actor,
    "createProposal",
    {
      number: options.proposalNumber || `${context.tag}-P-${suffix}`,
      name: "Synthetic test proposal",
      customer: "Synthetic Test Customer",
      contractId,
      materialDueDate: futureDate(30),
      bidType: "COMPETITIVE",
      notes: "Disposable integration test only",
    },
    "proposalId",
  );
  const bomId = await idAction(
    actor,
    "createBom",
    {
      proposalId,
      name: "Synthetic test configuration",
      quantity,
    },
    "bomId",
  );
  let itemId: string | undefined;
  if (!options.unassigned) itemId = await addItem(user, bomId, { partNumber, quantity });
  return { contractId, proposalId, bomId, itemId, partNumber };
}
const baseItem = (partNumber: string, quantity = "10") => ({
  partNumber,
  description: "Synthetic purchased component",
  revision: "AA",
  qualityClauses: ["QC-TEST"],
  manufacturer: "Fictional Components",
  manufacturerPartNumber: "TEST-MPN",
  commodityCode: "TEST",
  sourceType: "BUY",
  parentId: null as string | null,
  quantity,
});
async function addItem(
  user: User,
  bomId: string,
  overrides: Partial<ReturnType<typeof baseItem>> = {},
) {
  return idAction(
    user,
    "addBomItem",
    {
      bomId,
      expectedVersion: await bomVersion(bomId),
      ...baseItem(`${context.tag}-PART`),
      ...overrides,
    },
    "itemId",
  );
}
async function eligibleSupplier(suffix: string) {
  const supplierId = await idAction(
    context.analyst,
    "createSupplier",
    {
      name: `${context.tag} ${suffix}`,
      email: `${context.tag.toLowerCase()}-${suffix.toLowerCase()}@example.invalid`,
      commodityCodes: ["TEST"],
      evidenceNote: "Synthetic test supplier record",
    },
    "supplierId",
  );
  await action(context.manager, "updateSupplier", {
    supplierId,
    eligibility: "ELIGIBLE",
    strategy: "GROW",
    commodityCodes: ["TEST"],
    evidenceNote: "Eligibility confirmed for this synthetic integration test only.",
  });
  return supplierId;
}
async function quote(
  supplierId: string,
  partNumber = `${context.tag}-PART`,
  overrides: Record<string, unknown> = {},
) {
  return idAction(
    context.analyst,
    "recordQuote",
    {
      supplierId,
      partNumber,
      revision: "AA",
      qualityClauses: ["QC-TEST"],
      quoteNumber: `${context.tag}-Q-${randomUUID().slice(0, 8)}`,
      validThrough: futureDate(90),
      currency: "USD",
      leadTimeDays: 21,
      kind: "QUOTE",
      moq: "1",
      tiers: [{ min: "1", max: null, unitPrice: "10.25" }],
      nre: "5.00",
      tooling: "0",
      packaging: "0",
      freight: "0",
      otherCharges: "0",
      evidenceReference: "Synthetic evidence reference. No file or supplier confirmation exists.",
      ...overrides,
    },
    "quoteId",
  );
}
async function source(user: User, bomId: string, itemId: string, quoteId: string) {
  return action(user, "selectSource", {
    bomItemId: itemId,
    quoteId,
    expectedVersion: await bomVersion(bomId),
    reason: "Exact quantity, revision, quality and commercial basis checked.",
  });
}
async function preparedRfq(
  user: User,
  itemIds: string[],
  supplierIdsByItem: Record<string, string[]>,
  extras: Record<string, unknown> = {},
) {
  return idAction(
    user,
    "prepareRfq",
    {
      bomItemIds: itemIds,
      supplierIdsByItem,
      responseDueDate: futureDate(7),
      requestedValidThrough: futureDate(90),
      ...extras,
    },
    "rfqId",
  );
}
async function pendingReview(bomId: string, user = context.analyst) {
  return idAction(
    user,
    "requestReview",
    { bomId, expectedVersion: await bomVersion(bomId) },
    "reviewId",
  );
}
async function passReview(bomId: string, reviewId: string, user = context.peer) {
  return action(user, "reviewBom", {
    bomId,
    reviewId,
    expectedVersion: await bomVersion(bomId),
    decision: "PASS",
    notes: "Independent synthetic evidence check passed.",
  });
}

beforeAll(() => {
  expect(process.env.DATABASE_URL).toBe(requireTestDatabaseUrl());
});
beforeEach(async () => {
  const tag = `IT-${randomUUID().slice(0, 12).toUpperCase()}`;
  const users = await Promise.all([
    db.user.create({
      data: {
        email: `${tag.toLowerCase()}-manager@example.invalid`,
        name: `${tag} Manager`,
        role: "MANAGER",
      },
    }),
    db.user.create({
      data: {
        email: `${tag.toLowerCase()}-analyst@example.invalid`,
        name: `${tag} Analyst`,
        role: "ANALYST",
      },
    }),
    db.user.create({
      data: {
        email: `${tag.toLowerCase()}-peer@example.invalid`,
        name: `${tag} Peer`,
        role: "ANALYST",
      },
    }),
  ]);
  context = {
    tag,
    manager: users[0],
    analyst: users[1],
    peer: users[2],
    userIds: users.map((user) => user.id),
    entityIds: new Set(),
  };
});
afterEach(async () => {
  if (!context) return;
  // Delete only this test's uniquely tagged fixture graph, never reset the DB.
  const proposals = await db.proposal.findMany({
    where: { OR: [{ number: { contains: context.tag } }, { ownerId: { in: context.userIds } }] },
    select: { id: true },
  });
  const proposalIds = proposals.map((value) => value.id);
  const boms = await db.bom.findMany({
    where: { proposalId: { in: proposalIds } },
    select: { id: true },
  });
  const bomIds = boms.map((value) => value.id);
  await db.$transaction(async (tx) => {
    await tx.rfq.deleteMany({ where: { createdById: { in: context.userIds } } });
    await tx.review.deleteMany({ where: { bomId: { in: bomIds } } });
    await tx.bomItem.updateMany({
      where: { bomId: { in: bomIds } },
      data: { parentId: null, selectedQuoteId: null },
    });
    await tx.bomItem.deleteMany({ where: { bomId: { in: bomIds } } });
    await tx.bom.deleteMany({ where: { id: { in: bomIds } } });
    await tx.proposal.deleteMany({ where: { id: { in: proposalIds } } });
    await tx.contract.deleteMany({ where: { number: { startsWith: context.tag } } });
    await tx.quote.deleteMany({ where: { createdById: { in: context.userIds } } });
    await tx.supplier.deleteMany({ where: { name: { startsWith: context.tag } } });
    await tx.commodityGroup.deleteMany({ where: { name: { startsWith: context.tag } } });
    await tx.notification.deleteMany({
      where: {
        OR: [{ userId: { in: context.userIds } }, { entityId: { in: [...context.entityIds] } }],
      },
    });
    await tx.auditEntry.deleteMany({ where: { userId: { in: context.userIds } } });
    await tx.session.deleteMany({ where: { userId: { in: context.userIds } } });
    await tx.user.deleteMany({ where: { id: { in: context.userIds } } });
  });
});
afterAll(async () => {
  await db.$disconnect();
});

describe("trusted B&P service workflows", () => {
  it("manually creates, prices, exports, independently reviews and completes a BOM with durable provenance", async () => {
    const { proposalId, bomId, itemId, partNumber } = await scenario();
    const supplierId = await eligibleSupplier("SourceA");
    const rfqId = await preparedRfq(
      context.analyst,
      [itemId!],
      { [itemId!]: [supplierId] },
      { quantitiesByItem: { [itemId!]: ["25"] } },
    );
    const rfq = await db.rfq.findUniqueOrThrow({ where: { id: rfqId }, include: { items: true } });
    expect(rfq.items[0].quantities).toEqual(["10", "25"]);
    const exported = await action(context.analyst, "exportRfq", { rfqId });
    const [email] = exported.data?.emails as RfqEmail[];
    expect(email.lines[0].quantities).toEqual(["10", "25"]);
    expect(email.to).toHaveLength(1);
    expect(email.askReturnDate).toBe(false);
    const quoteId = await quote(supplierId, partNumber);
    const original = await db.quote.findUniqueOrThrow({ where: { id: quoteId } });
    await source(context.analyst, bomId, itemId!, quoteId);
    const snapshot = await workspace(context.analyst);
    const priced = snapshot.boms.find((bom) => bom.id === bomId)!;
    expect(priced.completion).toBe(100);
    expect(priced.quoteCoverage).toBe(100);
    expect(priced.materialTotal).toBe("107.50");
    const reviewId = await pendingReview(bomId);
    await expect(passReview(bomId, reviewId, context.analyst)).rejects.toMatchObject({
      status: 403,
    });
    await passReview(bomId, reviewId);
    await expect(
      action(context.analyst, "completeBom", { bomId, expectedVersion: await bomVersion(bomId) }),
    ).rejects.toMatchObject({ status: 403 });
    await action(context.manager, "completeBom", {
      bomId,
      expectedVersion: await bomVersion(bomId),
    });
    expect((await db.bom.findUniqueOrThrow({ where: { id: bomId } })).status).toBe("COMPLETE");
    expect((await db.proposal.findUniqueOrThrow({ where: { id: proposalId } })).status).toBe(
      "COMPLETE",
    );
    const review = await db.review.findUniqueOrThrow({ where: { id: reviewId } });
    expect(review.status).toBe("PASSED");
    expect(review.bomVersion).toBe(await bomVersion(bomId));
    expect(await db.quote.findUniqueOrThrow({ where: { id: quoteId } })).toEqual(original);
    expect(
      await db.auditEntry.count({
        where: { userId: { in: context.userIds }, action: "BOM_COMPLETED" },
      }),
    ).toBe(1);
    expect(
      await db.notification.count({
        where: { userId: context.analyst.id, entityId: bomId, title: "BOM completed" },
      }),
    ).toBe(1);
  });

  it("has one winner for simultaneous claims and preserves already-owned child BOMs", async () => {
    const { proposalId, bomId } = await scenario(context.analyst, "10", `${context.tag}-PART`, {
      unassigned: true,
    });
    const assignedBomId = await idAction(
      context.manager,
      "createBom",
      {
        proposalId,
        name: "Teammate-owned configuration",
        quantity: "25",
      },
      "bomId",
    );
    await action(context.manager, "assignWork", {
      bomId: assignedBomId,
      expectedVersion: 1,
      assigneeId: context.peer.id,
      reason: "Preserve prior teammate ownership.",
    });
    const results = await Promise.allSettled([
      action(context.analyst, "claimWork", { proposalId, expectedVersion: 1 }),
      action(context.peer, "claimWork", { proposalId, expectedVersion: 1 }),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find(
      (result) => result.status === "rejected",
    ) as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ status: 409 });
    const proposal = await db.proposal.findUniqueOrThrow({ where: { id: proposalId } });
    expect([context.analyst.id, context.peer.id]).toContain(proposal.ownerId);
    expect((await db.bom.findUniqueOrThrow({ where: { id: bomId } })).assigneeId).toBe(
      proposal.ownerId,
    );
    expect((await db.bom.findUniqueOrThrow({ where: { id: assignedBomId } })).assigneeId).toBe(
      context.peer.id,
    );
    await expect(
      action(context.manager, "updateProposal", {
        proposalId,
        expectedVersion: 1,
        notes: "Stale details must not overwrite.",
      }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      action(context.analyst, "assignWork", {
        bomId,
        expectedVersion: await bomVersion(bomId),
        assigneeId: context.analyst.id,
        reason: "Analyst may not assign another owner.",
      }),
    ).rejects.toMatchObject({ status: 403 });
    expect(
      await db.auditEntry.count({ where: { entityId: proposalId, action: "PROPOSAL_CLAIMED" } }),
    ).toBe(1);
  });

  it("rejects stale content edits and invalidates a passed review when the priced BOM changes", async () => {
    const { bomId, itemId, partNumber } = await scenario();
    const supplierId = await eligibleSupplier("SourceA");
    const quoteId = await quote(supplierId, partNumber);
    await source(context.analyst, bomId, itemId!, quoteId);
    const staleVersion = await bomVersion(bomId);
    const reviewId = await pendingReview(bomId);
    await passReview(bomId, reviewId);
    await expect(
      action(context.analyst, "updateBomItem", {
        bomId,
        itemId,
        expectedVersion: staleVersion,
        ...baseItem(partNumber),
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect((await db.review.findUniqueOrThrow({ where: { id: reviewId } })).status).toBe("PASSED");
    await action(context.analyst, "updateBomItem", {
      bomId,
      itemId,
      expectedVersion: await bomVersion(bomId),
      ...baseItem(partNumber),
      quantity: "25",
    });
    expect((await db.review.findUniqueOrThrow({ where: { id: reviewId } })).status).toBe("STALE");
    expect(
      (await db.bomItem.findUniqueOrThrow({ where: { id: itemId } })).selectedQuoteId,
    ).toBeNull();
    await expect(
      action(context.manager, "completeBom", { bomId, expectedVersion: await bomVersion(bomId) }),
    ).rejects.toThrow("current independent passed review");
    expect(
      (await workspace(context.analyst)).boms.find((value) => value.id === bomId)?.completion,
    ).toBe(0);
  });

  it("consolidates compatible proposal alternatives without expanding supplier audiences", async () => {
    const sharedPart = `${context.tag}-SHARED`;
    const first = await scenario(context.analyst, "10", sharedPart);
    const second = await scenario(context.peer, "25", sharedPart);
    const third = await scenario(context.peer, "10", sharedPart);
    const sourceA = await eligibleSupplier("SourceA"),
      sourceB = await eligibleSupplier("SourceB");
    const rfqId = await preparedRfq(context.analyst, [first.itemId!], {
      [first.itemId!]: [sourceA],
    });
    await action(context.analyst, "exportRfq", { rfqId });
    expect(await preparedRfq(context.peer, [second.itemId!], { [second.itemId!]: [sourceA] })).toBe(
      rfqId,
    );
    const revised = await db.rfq.findUniqueOrThrow({
      where: { id: rfqId },
      include: { items: { include: { bomItems: true } } },
    });
    expect(revised.status).toBe("DRAFT");
    expect(revised.items[0].quantities).toEqual(["10", "25"]);
    expect(revised.items[0].bomItems.map((link) => link.bomItemId).sort()).toEqual(
      [first.itemId, second.itemId].sort(),
    );
    expect(await preparedRfq(context.peer, [third.itemId!], { [third.itemId!]: [sourceA] })).toBe(
      rfqId,
    );
    const associated = await db.rfq.findUniqueOrThrow({
      where: { id: rfqId },
      include: { items: { include: { bomItems: true } } },
    });
    expect(associated.items[0].quantities).toEqual(["10", "25"]);
    expect(associated.items[0].bomItems).toHaveLength(3);
    const alternateAudienceId = await preparedRfq(context.peer, [second.itemId!], {
      [second.itemId!]: [sourceB],
    });
    expect(alternateAudienceId).not.toBe(rfqId);
    const originalAudience = await db.rfqItem.findFirstOrThrow({ where: { rfqId } });
    expect(originalAudience.supplierIds).toEqual([sourceA]);
    const exported = await action(context.peer, "exportRfq", {
      rfqId: alternateAudienceId,
    });
    const files = exported.data?.emails as (RfqEmail & { supplierId: string })[];
    expect(files).toHaveLength(1);
    expect(files[0].supplierId).toBe(sourceB);
    const firstProposal = await db.proposal.findUniqueOrThrow({ where: { id: first.proposalId } });
    const secondProposal = await db.proposal.findUniqueOrThrow({
      where: { id: second.proposalId },
    });
    expect(files[0].proposals).toEqual([secondProposal.number]);
    expect(files[0].proposals).not.toContain(firstProposal.number);
    expect(
      await db.notification.count({
        where: { userId: context.analyst.id, entityId: rfqId, title: "Shared RFQ updated" },
      }),
    ).toBeGreaterThan(0);
  });

  it("prevents exporting stale revision/quality demand and cannot select mismatched or expired evidence", async () => {
    const { bomId, itemId, partNumber } = await scenario();
    const supplierId = await eligibleSupplier("SourceA");
    const rfqId = await preparedRfq(context.analyst, [itemId!], { [itemId!]: [supplierId] });
    const mismatched = await quote(supplierId, partNumber, { revision: "AB" });
    await expect(source(context.analyst, bomId, itemId!, mismatched)).rejects.toThrow(
      "doesn't match",
    );
    const wrongQuality = await quote(supplierId, partNumber, { qualityClauses: ["QC-OTHER"] });
    await expect(source(context.analyst, bomId, itemId!, wrongQuality)).rejects.toThrow(
      "doesn't match",
    );
    const expired = await quote(supplierId, partNumber, { validThrough: "2020-01-01" });
    await expect(source(context.analyst, bomId, itemId!, expired)).rejects.toThrow("expired");
    await action(context.analyst, "updateBomItem", {
      bomId,
      itemId,
      expectedVersion: await bomVersion(bomId),
      ...baseItem(partNumber),
      revision: "AB",
      qualityClauses: ["QC-OTHER"],
    });
    await expect(action(context.analyst, "exportRfq", { rfqId })).rejects.toThrow(
      "changed on its BOM",
    );
    expect((await db.rfq.findUniqueOrThrow({ where: { id: rfqId } })).status).toBe("DRAFT");
    const newRfqId = await preparedRfq(context.analyst, [itemId!], { [itemId!]: [supplierId] });
    expect(newRfqId).not.toBe(rfqId);
  });

  it("an eligibility hold removes valid coverage, stales review and blocks RFQ/source use", async () => {
    const { bomId, itemId, partNumber } = await scenario();
    const supplierId = await eligibleSupplier("SourceA");
    const quoteId = await quote(supplierId, partNumber);
    const rfqId = await preparedRfq(context.analyst, [itemId!], { [itemId!]: [supplierId] });
    await source(context.analyst, bomId, itemId!, quoteId);
    const reviewId = await pendingReview(bomId);
    await passReview(bomId, reviewId);
    await action(context.manager, "updateSupplier", {
      supplierId,
      eligibility: "ON_HOLD",
      strategy: "MAINTAIN",
      commodityCodes: ["TEST"],
      evidenceNote: "Synthetic test hold; selected pricing must be reconsidered.",
    });
    expect((await db.review.findUniqueOrThrow({ where: { id: reviewId } })).status).toBe("STALE");
    const bom = (await workspace(context.analyst)).boms.find((value) => value.id === bomId)!;
    expect(bom.status).toBe("SOURCING");
    expect(bom.completion).toBe(0);
    expect(bom.quoteCoverage).toBe(0);
    await expect(source(context.analyst, bomId, itemId!, quoteId)).rejects.toThrow("eligible");
    await expect(
      preparedRfq(context.analyst, [itemId!], { [itemId!]: [supplierId] }),
    ).rejects.toThrow("eligible");
    await expect(action(context.analyst, "exportRfq", { rfqId })).rejects.toThrow(
      "no longer eligible",
    );
    expect(
      await db.notification.count({
        where: {
          userId: context.analyst.id,
          title: "Supplier eligibility changed",
          entityId: bomId,
        },
      }),
    ).toBe(1);
  });

  it("keeps historical evidence distinct, rejects mixed currencies and never edits quote snapshots", async () => {
    const { bomId, itemId, partNumber } = await scenario();
    const supplierId = await eligibleSupplier("SourceA");
    const historicalId = await quote(supplierId, partNumber, {
      kind: "HISTORICAL",
      validThrough: "2020-01-01",
      moq: "20",
    });
    await source(context.analyst, bomId, itemId!, historicalId);
    let bom = (await workspace(context.analyst)).boms.find((value) => value.id === bomId)!;
    expect(bom.completion).toBe(100);
    expect(bom.quoteCoverage).toBe(0);
    expect(bom.historicalCoverage).toBe(100);
    expect(bom.materialTotal).toBe("210.00");
    const secondPart = `${context.tag}-SECOND`;
    const secondItemId = await addItem(context.analyst, bomId, { partNumber: secondPart });
    const euroId = await quote(supplierId, secondPart, { currency: "EUR" });
    await expect(source(context.analyst, bomId, secondItemId, euroId)).rejects.toThrow(
      "same currency",
    );
    const snapshot = await db.quote.findUniqueOrThrow({ where: { id: historicalId } });
    await expect(
      action(context.analyst, "updateQuote", { quoteId: historicalId, unitPrice: "0.01" }),
    ).rejects.toMatchObject({ status: 400 });
    expect(await db.quote.findUniqueOrThrow({ where: { id: historicalId } })).toEqual(snapshot);
    bom = (await workspace(context.analyst)).boms.find((value) => value.id === bomId)!;
    expect(bom.completion).toBe(50);
  });

  it("rejects inactive accounts, forged role changes, cross-user inbox writes and empty reviews atomically", async () => {
    const { bomId } = await scenario();
    const before = await db.auditEntry.count({ where: { userId: context.analyst.id } });
    await expect(pendingReview(bomId)).rejects.toThrow("Every purchased line");
    expect((await db.bom.findUniqueOrThrow({ where: { id: bomId } })).version).toBe(2);
    expect(await db.auditEntry.count({ where: { userId: context.analyst.id } })).toBe(before);
    const notification = await db.notification.findFirstOrThrow({
      where: { userId: context.peer.id },
    });
    await expect(
      action(context.analyst, "markNotificationRead", { notificationId: notification.id }),
    ).rejects.toMatchObject({ status: 404 });
    expect((await db.notification.findUniqueOrThrow({ where: { id: notification.id } })).read).toBe(
      false,
    );
    await expect(
      performAction({ ...context.analyst, role: "MANAGER" }, "createContract", {
        number: `${context.tag}-FORGED`,
        name: "Invalid",
        customer: "Invalid",
      }),
    ).rejects.toMatchObject({ status: 401 });
    await db.user.update({ where: { id: context.analyst.id }, data: { active: false } });
    await expect(
      performAction(context.analyst, "createContract", {
        number: `${context.tag}-DISABLED`,
        name: "Invalid",
        customer: "Invalid",
      }),
    ).rejects.toMatchObject({ status: 401 });
    expect(
      await db.contract.count({
        where: { number: { in: [`${context.tag}-FORGED`, `${context.tag}-DISABLED`] } },
      }),
    ).toBe(0);
  });

  it("does not let manager edits become self-approved via reassignment", async () => {
    const { bomId, itemId, partNumber } = await scenario();
    const supplierId = await eligibleSupplier("SourceA");
    const quoteId = await quote(supplierId, partNumber);
    await source(context.manager, bomId, itemId!, quoteId);
    const reviewId = await pendingReview(bomId);
    await expect(passReview(bomId, reviewId, context.manager)).rejects.toMatchObject({
      status: 403,
    });
    await passReview(bomId, reviewId);
    await expect(
      action(context.manager, "completeBom", { bomId, expectedVersion: await bomVersion(bomId) }),
    ).rejects.toMatchObject({ status: 403 });
    await action(context.manager, "assignWork", {
      bomId,
      expectedVersion: await bomVersion(bomId),
      assigneeId: context.peer.id,
      reason: "Transfer must not erase last-editor provenance.",
    });
    expect((await db.bom.findUniqueOrThrow({ where: { id: bomId } })).lastEditedById).toBe(
      context.manager.id,
    );
  });

  it("preserves nested Make/Buy structure and rolls back invalid hierarchy edits", async () => {
    const { bomId, itemId, partNumber } = await scenario();
    const assemblyId = await addItem(context.analyst, bomId, {
      partNumber: `${context.tag}-ASSEMBLY`,
      sourceType: "MAKE",
    });
    const nestedId = await addItem(context.analyst, bomId, {
      partNumber: `${context.tag}-NESTED`,
      sourceType: "MAKE",
      parentId: assemblyId,
    });
    const childId = await addItem(context.analyst, bomId, {
      partNumber: `${context.tag}-CHILD`,
      parentId: nestedId,
      quantity: "20",
    });
    // A Buy part can hold parts. Bought whole, they come with it; split, they're quoted.
    const insideId = await addItem(context.analyst, bomId, {
      partNumber: `${context.tag}-INSIDE`,
      parentId: itemId!,
    });
    const role = async (id: string) =>
      (await workspace(context.analyst)).boms
        .find((value) => value.id === bomId)!
        .items.find((value) => value.id === id)!.role;
    expect(await role(insideId)).toBe("INCLUDED");
    await expect(
      preparedRfq(context.analyst, [insideId], { [insideId]: [await eligibleSupplier("IN")] }),
    ).rejects.toThrow();
    await action(context.analyst, "setMakeBuy", {
      bomId,
      itemId,
      expectedVersion: await bomVersion(bomId),
      sourceType: "BUY",
      buyComponents: true,
    });
    expect([await role(itemId!), await role(insideId)]).toEqual(["COMPONENTS", "QUOTED"]);
    await action(context.analyst, "removeBomItem", {
      bomId,
      itemId: insideId,
      expectedVersion: await bomVersion(bomId),
    });
    expect(await db.bomItem.count({ where: { id: insideId } })).toBe(0);
    const version = await bomVersion(bomId);
    await expect(
      action(context.analyst, "updateBomItem", {
        bomId,
        itemId: assemblyId,
        expectedVersion: version,
        ...baseItem(`${context.tag}-ASSEMBLY`),
        sourceType: "MAKE",
        parentId: nestedId,
      }),
    ).rejects.toThrow("circular");
    expect(await bomVersion(bomId)).toBe(version);
    const bom = (await workspace(context.analyst)).boms.find((value) => value.id === bomId)!;
    expect(bom.items.find((value) => value.id === assemblyId)?.coverage).toBe("MAKE");
    expect(bom.items.find((value) => value.id === nestedId)?.level).toBe(1);
    expect(bom.items.find((value) => value.id === childId)?.level).toBe(2);
    expect(bom.items.find((value) => value.id === itemId)?.partNumber).toBe(partNumber);
    expect(bom.completion).toBe(0);
  });

  it("copies a BOM as a revision, keeps the original, and refuses a name twice", async () => {
    const { proposalId, bomId, itemId, partNumber } = await scenario();
    const number = (await db.proposal.findUniqueOrThrow({ where: { id: proposalId } })).number;
    const childId = await addItem(context.analyst, bomId, {
      partNumber: `${context.tag}-CHILD`,
      parentId: itemId!,
    });
    const quoteId = await quote(await eligibleSupplier("SourceA"), partNumber);
    await source(context.analyst, bomId, itemId!, quoteId);
    const before = await db.bomItem.findMany({ where: { bomId }, orderBy: { position: "asc" } });
    const copyId = await idAction(
      context.analyst,
      "copyBom",
      { bomId, name: "Base Revision 2" },
      "bomId",
    );
    const [original, copy] = await Promise.all(
      [bomId, copyId].map((id) => db.bom.findUniqueOrThrow({ where: { id } })),
    );
    expect([original.number, copy.number]).toEqual([number, number]);
    expect(copy.status).toBe("SOURCING");
    const items = await db.bomItem.findMany({
      where: { bomId: copyId },
      orderBy: { position: "asc" },
    });
    expect(items.map((item) => item.partNumber)).toEqual(before.map((item) => item.partNumber));
    const top = items.find((item) => item.partNumber === partNumber)!;
    expect(top.selectedQuoteId).toBe(quoteId);
    expect(items.find((item) => item.parentId)!.parentId).toBe(top.id);
    // Removing the copy's assembly takes what's under it, and leaves the original alone.
    await action(context.analyst, "removeBomItem", {
      bomId: copyId,
      itemId: top.id,
      expectedVersion: await bomVersion(copyId),
    });
    expect(await db.bomItem.count({ where: { bomId: copyId } })).toBe(0);
    expect(await db.bomItem.count({ where: { id: { in: [itemId!, childId] } } })).toBe(2);
    await expect(
      action(context.analyst, "copyBom", { bomId, name: "base revision 2" }),
    ).rejects.toThrow("already has a BOM named");
    await expect(
      action(context.peer, "copyBom", { bomId, name: "Someone else's" }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("lets any teammate change a supplier's contacts and takes holds from the ERP", async () => {
    const supplierId = await eligibleSupplier("CONTACT");
    await action(context.peer, "updateSupplierContact", {
      supplierId,
      email: "Quotes@Example.invalid",
      contactName: "Synthetic Contact",
      extraEmails: ["second@example.invalid", "second@example.invalid"],
      ccEmails: ["copy@example.invalid"],
      commodityCodes: ["TEST"],
    });
    expect(await db.supplier.findUniqueOrThrow({ where: { id: supplierId } })).toMatchObject({
      email: "quotes@example.invalid",
      extraEmails: ["second@example.invalid"],
      ccEmails: ["copy@example.invalid"],
      eligibility: "ELIGIBLE",
    });
    // Matched by ERP number, so this one goes on hold there and becomes the ERP's to change.
    await db.supplier.update({ where: { id: supplierId }, data: { erpId: "DEMO-V109" } });
    await action(context.analyst, "syncSuppliers", {});
    const held = await db.supplier.findUniqueOrThrow({ where: { id: supplierId } });
    expect(held).toMatchObject({ eligibility: "ON_HOLD", businessSize: "SMALL" });
    expect(held.holdReason).not.toBe("");
    expect(held.ccEmails).toEqual(["copy@example.invalid"]);
    await expect(
      action(context.manager, "updateSupplier", {
        supplierId,
        eligibility: "ELIGIBLE",
        strategy: "MAINTAIN",
        commodityCodes: ["TEST"],
        evidenceNote: "Trying to clear an ERP hold here.",
      }),
    ).rejects.toThrow("come from the ERP");
  });

  it("removes expired quotes no BOM uses after the keeping time, and only managers set it", async () => {
    const { bomId, itemId, partNumber } = await scenario();
    const supplierId = await eligibleSupplier("SourceA");
    const [usedId, unusedId] = [
      await quote(supplierId, partNumber),
      await quote(supplierId, partNumber),
    ];
    await source(context.analyst, bomId, itemId!, usedId);
    await db.quote.updateMany({
      where: { id: { in: [usedId, unusedId] } },
      data: { receivedAt: new Date("2024-01-01"), validThrough: new Date("2024-06-01") },
    });
    const key = { collection_id: { collection: "workbench", id: "sourcingRules" } };
    const saved = await db.trackerRecord.findUnique({ where: key });
    const rules = { ...DEFAULT_SOURCING_RULES, company: "Synthetic Co" };
    try {
      await expect(action(context.analyst, "saveSourcingRules", rules)).rejects.toMatchObject({
        status: 403,
      });
      await action(context.manager, "saveSourcingRules", rules);
      expect((await workspace(context.analyst)).sourcingRules.company).toBe("Synthetic Co");
      expect(await db.quote.count({ where: { id: usedId } })).toBe(1);
      expect(await db.quote.count({ where: { id: unusedId } })).toBe(0);
      expect(
        await db.auditEntry.count({
          where: { userId: context.manager.id, action: "OLD_QUOTES_REMOVED" },
        }),
      ).toBe(1);
    } finally {
      await db.trackerRecord.deleteMany({
        where: { collection: "workbench", id: "sourcingRules" },
      });
      if (saved)
        await db.trackerRecord.create({
          data: { collection: saved.collection, id: saved.id, value: saved.value! },
        });
    }
  });

  it("records the audit timeline, price analysis and exclusion check, and snapshots one proposal", async () => {
    const { proposalId, bomId, itemId, partNumber } = await scenario();
    const supplierId = await eligibleSupplier("AUDIT");
    const today = new Date().toISOString().slice(0, 10);
    const proposal = await db.proposal.findUniqueOrThrow({ where: { id: proposalId } });
    await expect(
      action(context.analyst, "updateProposal", {
        proposalId,
        expectedVersion: proposal.version,
        submittedOn: futureDate(3),
      }),
    ).rejects.toThrow("future");
    await action(context.analyst, "updateProposal", {
      proposalId,
      expectedVersion: proposal.version,
      solicitationReference: "SYN-RFP-1",
      pricingAsOf: today,
    });
    await expect(
      quote(supplierId, partNumber, { issuedDate: today, supplierReceivedOn: futureDate(-2) }),
    ).rejects.toThrow("arrive before");
    const quoteId = await quote(supplierId, partNumber, {
      issuedDate: futureDate(-3),
      supplierReceivedOn: futureDate(-2),
    });
    const select = async (extra: Record<string, unknown>) =>
      action(context.analyst, "selectSource", {
        bomItemId: itemId,
        quoteId,
        expectedVersion: await bomVersion(bomId),
        reason: "Only qualified source for this synthetic part.",
        ...extra,
      });
    // A sole source no longer needs a justification reference: the B&P team notes how it priced.
    await select({ sourcingBasis: "SOLE_SOURCE" });
    await select({
      sourcingBasis: "SOLE_SOURCE",
      analysisMethod: "PRIOR_PRICE",
      analysisNote: "Within 2% of the synthetic prior price.",
      justificationReference: "SYN-JUST-1",
    });
    await expect(
      action(context.manager, "updateSupplier", {
        supplierId,
        eligibility: "ELIGIBLE",
        strategy: "GROW",
        commodityCodes: ["TEST"],
        evidenceNote: "Synthetic",
        exclusionResult: "ACTIVE_EXCLUSION",
        exclusionCheckedOn: today,
      }),
    ).rejects.toThrow("exclusion");
    await action(context.manager, "updateSupplier", {
      supplierId,
      eligibility: "ELIGIBLE",
      strategy: "GROW",
      commodityCodes: ["TEST"],
      evidenceNote: "Synthetic",
      exclusionResult: "NO_EXCLUSIONS",
      exclusionCheckedOn: today,
      exclusionReference: "SYN-SAM-1",
    });
    await action(context.analyst, "savePlanMethods", {
      bomId,
      goalMethod: "From the selected suppliers.",
      sourceMethod: "Synthetic search.",
      expected: { goalMethod: "", sourceMethod: "" },
    });
    await expect(
      action(context.analyst, "savePlanMethods", {
        bomId,
        goalMethod: "Stale",
        sourceMethod: "",
        expected: { goalMethod: "", sourceMethod: "" },
      }),
    ).rejects.toThrow();
    await action(context.analyst, "saveCommodityGroup", {
      name: `${context.tag} Test parts`,
      codes: ["TEST"],
    });

    const snapshot = await auditSnapshot(context.manager, proposalId, "package");
    expect(snapshot.scope).toBe("COMPLETE");
    expect(snapshot.proposal.pricingAsOf).toBe(today);
    expect(snapshot.proposal.solicitationReference).toBe("SYN-RFP-1");
    expect(snapshot.quotes.map((row) => row.id)).toContain(quoteId);
    expect(snapshot.suppliers[0].exclusionReference).toBe("SYN-SAM-1");
    const line = snapshot.boms[0].items[0];
    expect(line).toMatchObject({
      sourcingBasis: "SOLE_SOURCE",
      analysisMethod: "PRIOR_PRICE",
      justificationReference: "SYN-JUST-1",
    });
    expect(snapshot.boms[0]).toMatchObject({
      goalMethod: "From the selected suppliers.",
      positions: { [itemId!]: 1 },
    });
    expect(snapshot.audit.map((row) => row.action)).toEqual(
      expect.arrayContaining(["SOURCE_SELECTED", "PLAN_METHODS_SAVED"]),
    );
    const checks = runAuditChecks(snapshot).map((row) => row.check);
    expect(checks).not.toContain("C14");
    expect(checks).not.toContain("T01");
    expect(checks).toContain("R01");
    expect(
      await db.auditEntry.count({
        where: {
          action: "AUDIT_PACKAGE_REQUESTED",
          entityId: proposalId,
          userId: context.manager.id,
        },
      }),
    ).toBe(1);
    await auditSnapshot(context.manager, proposalId, "check");
    expect(
      await db.auditEntry.count({
        where: { action: "AUDIT_PACKAGE_REQUESTED", entityId: proposalId },
      }),
    ).toBe(1);

    const working = await auditSnapshot(context.peer, proposalId, "check");
    expect(working.scope).toBe("WORKING");
    expect(working.audit.every((row) => row.actor === context.peer.name)).toBe(true);
  });

  it("keeps a recorded exclusion through an older supplier form and refuses a stale one", async () => {
    const supplierId = await eligibleSupplier("EXCL");
    const base = {
      supplierId,
      strategy: "GROW",
      commodityCodes: ["TEST"],
      evidenceNote: "Synthetic decision record",
    };
    const today = new Date().toISOString().slice(0, 10);
    await action(context.manager, "updateSupplier", {
      ...base,
      eligibility: "ON_HOLD",
      exclusionResult: "ACTIVE_EXCLUSION",
      exclusionCheckedOn: today,
      exclusionReference: "SYN-SAM-2",
      expected: {
        eligibility: "ELIGIBLE",
        exclusionResult: "NOT_CHECKED",
        exclusionCheckedOn: null,
      },
    });
    // The old payload, without the new fields, can't silently clear the exclusion.
    await expect(
      action(context.manager, "updateSupplier", { ...base, eligibility: "ELIGIBLE" }),
    ).rejects.toThrow("exclusion");
    await action(context.manager, "updateSupplier", {
      ...base,
      eligibility: "ON_HOLD",
      evidenceNote: "Synthetic note edit",
    });
    const kept = await db.supplier.findUniqueOrThrow({ where: { id: supplierId } });
    expect(kept.exclusionResult).toBe("ACTIVE_EXCLUSION");
    expect(kept.exclusionReference).toBe("SYN-SAM-2");
    // A form opened before the exclusion was recorded is refused.
    await expect(
      action(context.manager, "updateSupplier", {
        ...base,
        eligibility: "ON_HOLD",
        expected: {
          eligibility: "ELIGIBLE",
          exclusionResult: "NOT_CHECKED",
          exclusionCheckedOn: null,
        },
      }),
    ).rejects.toThrow();
  });

  it("puts only the proposal's own lines of a shared RFQ in its audit snapshot", async () => {
    const first = await scenario();
    const second = await scenario(context.analyst, "10", `${context.tag}-OTHER`);
    const supplierId = await eligibleSupplier("RFQ");
    await preparedRfq(context.analyst, [first.itemId!, second.itemId!], {
      [first.itemId!]: [supplierId],
      [second.itemId!]: [supplierId],
    });
    const snapshot = await auditSnapshot(context.manager, first.proposalId, "check");
    const parts = snapshot.rfqs.flatMap((rfq) => rfq.items.map((item) => item.partNumber));
    expect(parts).toContain(first.partNumber);
    expect(parts).not.toContain(second.partNumber);
    expect(snapshot.rfqs.flatMap((rfq) => rfq.items.flatMap((item) => item.bomItemIds))).toEqual([
      first.itemId,
    ]);
    expect(snapshot.audit).toEqual([]);
  });

  it("sends packaging once per proposal with every BOM quantity, and tracks pushback", async () => {
    const { proposalId, bomId, partNumber } = await scenario();
    // A second quantity scenario with the same delivered part.
    const secondBom = await idAction(
      context.analyst,
      "createBom",
      {
        proposalId,
        name: "Full rate",
        quantity: "50",
      },
      "bomId",
    );
    await addItem(context.analyst, secondBom, { partNumber, quantity: "50" });
    const supplierId = await eligibleSupplier("PACK");
    const request = {
      proposalId,
      partNumber,
      revision: "AA",
      basis: "PART_NUMBER_ONLY",
      dimensionUnit: "IN",
      weightUnit: "LB",
      standard: "Please quote to the highest packaging standard you offer.",
      responseDueDate: futureDate(7),
      requestedValidThrough: futureDate(90),
    };
    const version = async () =>
      (await db.proposal.findUniqueOrThrow({ where: { id: proposalId } })).version;
    const setRequired = async (packagingRequired: boolean) =>
      action(context.analyst, "updateProposal", {
        proposalId,
        expectedVersion: await version(),
        packagingRequired,
      });
    // New proposals start with packaging on; with it off, requests are refused.
    await setRequired(false);
    await expect(action(context.analyst, "savePackagingRequest", request)).rejects.toThrow(
      /Packaging needed/,
    );
    // The proposal can turn packaging off and on at any point.
    await setRequired(true);
    await setRequired(false);
    await setRequired(true);
    // With no packaging company marked, the first request adds one instead of asking for a choice.
    await db.supplier.updateMany({
      where: { packagingCompany: true },
      data: { packagingCompany: false },
    });
    const first = await idAction(context.analyst, "savePackagingRequest", request, "requestId");
    const added = await db.supplier.findFirstOrThrow({ where: { packagingCompany: true } });
    expect(added.name).toBe("Packaging company");
    expect((await db.packagingRequest.findUniqueOrThrow({ where: { id: first } })).supplierId).toBe(
      added.id,
    );
    await db.packagingRequest.delete({ where: { id: first } });
    const current = added.id;
    await expect(
      action(context.analyst, "setPackagingCompany", { supplierId, expectedCurrentId: current }),
    ).rejects.toThrow();
    await action(context.manager, "setPackagingCompany", {
      supplierId,
      expectedCurrentId: current,
    });
    expect(await db.supplier.count({ where: { packagingCompany: true } })).toBe(1);
    // The standard is mandatory, and a placeholder doesn't count.
    for (const standard of ["", "  ", "TBD", "n/a"])
      await expect(
        action(context.analyst, "savePackagingRequest", { ...request, standard }),
      ).rejects.toThrow();
    // Dimensions: all three together, and something must be given unless it's part number only.
    await expect(
      action(context.analyst, "savePackagingRequest", { ...request, basis: "DIMENSIONS" }),
    ).rejects.toThrow(/dimensions, the weight/);
    await expect(
      action(context.analyst, "savePackagingRequest", {
        ...request,
        basis: "DIMENSIONS",
        length: "10",
        height: "4",
      }),
    ).rejects.toThrow(/length, width and height together/);
    await expect(
      action(context.analyst, "savePackagingRequest", { ...request, partNumber: "NOT-ON-BOM" }),
    ).rejects.toThrow(/delivered item/);
    await expect(action(context.peer, "savePackagingRequest", request)).rejects.toThrow(/owner/);
    // Part number only: no measurements are kept even if sent.
    const requestId = await idAction(
      context.analyst,
      "savePackagingRequest",
      { ...request, weight: "5" },
      "requestId",
    );
    let row = await db.packagingRequest.findUniqueOrThrow({ where: { id: requestId } });
    expect([row.basis, row.weight]).toEqual(["PART_NUMBER_ONLY", null]);
    await expect(action(context.analyst, "savePackagingRequest", request)).rejects.toThrow(
      /already/,
    );
    // One export for the whole proposal.
    const sha256 = "a".repeat(64);
    await action(context.analyst, "exportPackagingRequests", {
      proposalId,
      requestIds: [requestId],
      sha256,
    });
    row = await db.packagingRequest.findUniqueOrThrow({ where: { id: requestId } });
    expect(row.status).toBe("EXPORTED");
    // The packaging company pushes back; the team follows up with engineering.
    await action(context.analyst, "logPackagingFollowUp", {
      requestId,
      expectedVersion: row.version,
      method: "SUPPLIER_PUSHBACK",
      note: "No history for this part; need dimensions.",
    });
    row = await db.packagingRequest.findUniqueOrThrow({ where: { id: requestId } });
    expect([row.status, row.pushbackNote]).toEqual([
      "NEEDS_DIMENSIONS",
      "No history for this part; need dimensions.",
    ]);
    await action(context.analyst, "logPackagingFollowUp", {
      requestId,
      expectedVersion: row.version,
      method: "CONTACTED_ENGINEERING",
      note: "Asked design engineering for the envelope drawing.",
    });
    // Re-exporting while waiting keeps it marked.
    await action(context.analyst, "exportPackagingRequests", {
      proposalId,
      requestIds: [requestId],
      sha256,
    });
    row = await db.packagingRequest.findUniqueOrThrow({ where: { id: requestId } });
    expect(row.status).toBe("NEEDS_DIMENSIONS");
    // Dimensions arrive: entering them makes it ready to send again.
    await action(context.analyst, "savePackagingRequest", {
      ...request,
      requestId,
      expectedVersion: row.version,
      basis: "DIMENSIONS",
      length: "24",
      width: "18",
      height: "12.5",
      weight: "42",
      dimensionsSource: "Engineering",
    });
    row = await db.packagingRequest.findUniqueOrThrow({ where: { id: requestId } });
    expect([
      row.status,
      row.length?.toString(),
      row.width?.toString(),
      row.height?.toString(),
    ]).toEqual(["REQUESTED", "24", "18", "12.5"]);
    expect((row.followUps as unknown[]).length).toBe(2);
    // Prices for each quantity.
    await action(context.analyst, "recordPackagingQuote", {
      requestId,
      expectedVersion: row.version,
      tierPrices: [
        { quantity: "10", unitPrice: "3.25" },
        { quantity: "50", unitPrice: "2.5" },
      ],
      setupCharge: "40",
      currency: "usd",
      leadTimeDays: 10,
      validThrough: futureDate(60),
      quoteReference: "Synthetic packaging quote PQ-1",
    });
    row = await db.packagingRequest.findUniqueOrThrow({ where: { id: requestId } });
    expect([row.status, row.currency, row.tierPrices]).toEqual([
      "QUOTED",
      "USD",
      [
        { quantity: "10", unitPrice: "3.25" },
        { quantity: "50", unitPrice: "2.5" },
      ],
    ]);
    // A stale form is refused instead of overwriting.
    await expect(
      action(context.analyst, "savePackagingRequest", {
        ...request,
        requestId,
        expectedVersion: row.version - 1,
      }),
    ).rejects.toThrow();
    // A different standard is a different question, so the old price goes.
    await action(context.analyst, "savePackagingRequest", {
      ...request,
      requestId,
      expectedVersion: row.version,
      basis: "DIMENSIONS",
      length: "24",
      width: "18",
      height: "12.5",
      weight: "42",
      standard: "Quote to MIL-STD-2073-1, method 41.",
    });
    row = await db.packagingRequest.findUniqueOrThrow({ where: { id: requestId } });
    expect([row.status, row.tierPrices, row.quoteReference]).toEqual(["REQUESTED", null, ""]);
    // Turning packaging off keeps the request and stops exports.
    await setRequired(false);
    await expect(
      action(context.analyst, "exportPackagingRequests", {
        proposalId,
        requestIds: [requestId],
        sha256,
      }),
    ).rejects.toThrow(/no longer needs packaging/);
    expect(await db.packagingRequest.count({ where: { id: requestId } })).toBe(1);
    await setRequired(true);
    // A new packaging company takes over requests that aren't priced yet.
    const other = await eligibleSupplier("PACK2");
    await action(context.manager, "setPackagingCompany", {
      supplierId: other,
      expectedCurrentId: supplierId,
    });
    row = await db.packagingRequest.findUniqueOrThrow({ where: { id: requestId } });
    expect([row.supplierId, row.status]).toEqual([other, "REQUESTED"]);
    await expect(
      action(context.manager, "setPackagingCompany", { supplierId, expectedCurrentId: supplierId }),
    ).rejects.toThrow();
    const loaded = await workspace(context.analyst);
    expect(loaded.packaging.find((entry) => entry.id === requestId)).toMatchObject({
      proposalId,
      partNumber,
      length: "24",
      followUps: [
        { method: "SUPPLIER_PUSHBACK", by: context.analyst.name },
        { method: "CONTACTED_ENGINEERING" },
      ],
    });
    expect(bomId).toBeTruthy();
    const actions = (
      await db.auditEntry.findMany({
        where: { entityId: requestId },
        orderBy: { createdAt: "asc" },
      })
    ).map((entry) => entry.action);
    expect(actions).toEqual([
      "PACKAGING_REQUESTED",
      "PACKAGING_PUSHBACK",
      "PACKAGING_FOLLOW_UP",
      "PACKAGING_REQUEST_UPDATED",
      "PACKAGING_QUOTE_RECORDED",
      "PACKAGING_REQUEST_UPDATED",
    ]);
    if (current)
      await action(context.manager, "setPackagingCompany", {
        supplierId: current,
        expectedCurrentId: other,
      });
  });

  it("pulls a BOM structure, prices a line from PO history and another by estimate", async () => {
    const { proposalId } = await scenario();
    const top = `${context.tag}-TOP`;
    const sub = `${context.tag}-SUB`;
    const line = (partNumber: string, extra: Record<string, unknown>) => ({
      ...baseItem(partNumber),
      parentId: undefined,
      ...extra,
    });
    // Lines must follow their parent, and only Make lines can hold parts.
    await expect(
      action(context.analyst, "createBom", {
        proposalId,
        name: "Pulled",
        quantity: "2",
        lines: [line(sub, { parentIndex: 1, quantity: "4" }), line(top, { parentIndex: null })],
      }),
    ).rejects.toThrow("after the line it belongs to");
    const bomId = await idAction(
      context.analyst,
      "createBom",
      {
        proposalId,
        name: "Pulled",
        quantity: "2",
        pulledFrom: "ERP BOMs",
        lines: [
          line(top, { parentIndex: null, sourceType: "MAKE", quantity: "2" }),
          line("DEMO-F1032-08", { parentIndex: 0, quantity: "8" }),
          line(sub, { parentIndex: 0, quantity: "4" }),
        ],
      },
      "bomId",
    );
    const items = await db.bomItem.findMany({ where: { bomId }, orderBy: { position: "asc" } });
    expect(items.map((item) => [item.partNumber, item.quantity.toString()])).toEqual([
      [top, "2"],
      ["DEMO-F1032-08", "8"],
      [sub, "4"],
    ]);
    expect(items[1]!.parentId).toBe(items[0]!.id);
    const entry = await db.auditEntry.findFirstOrThrow({
      where: { entityId: bomId, action: "BOM_CREATED" },
    });
    expect(entry.reason).toContain("ERP BOMs");

    // PO history: the server looks the PO up itself and refuses one that isn't there.
    const fastener = items[1]!;
    const history = await import("@/server/dataSources").then((module) =>
      module.poHistory(new URLSearchParams({ part: "DEMO-F1032-08" })),
    );
    const po = history.prices[0]!;
    const usePo = async (poNumber: string) =>
      action(context.analyst, "usePoPrice", {
        bomItemId: fastener.id,
        expectedVersion: await bomVersion(bomId),
        partNumber: "DEMO-F1032-08",
        poNumber,
        poLine: po.poLine,
      });
    await expect(usePo("NOT-A-PO")).rejects.toThrow("isn't in the");
    await usePo(po.poNumber);
    const priced = await db.bomItem.findUniqueOrThrow({
      where: { id: fastener.id },
      include: { selectedQuote: true },
    });
    expect(priced.selectedQuote?.kind).toBe("HISTORICAL");
    expect(priced.sourcingBasis).toBe("HISTORICAL");
    expect(priced.selectedQuote?.quoteNumber).toContain(po.poNumber);

    // Estimate: no validity date of its own, and it can't be called a supplier quote.
    const supplierId = await eligibleSupplier("Estimator");
    const estimate = await quote(supplierId, sub, {
      kind: "ESTIMATE",
      validThrough: "2020-01-01",
      issuedDate: null,
      supplierReceivedOn: null,
      evidenceReference: "Similar synthetic part at 9.80, scaled for length.",
    });
    const subItem = items[2]!;
    await expect(
      action(context.analyst, "selectSource", {
        bomItemId: subItem.id,
        quoteId: estimate,
        expectedVersion: await bomVersion(bomId),
        sourcingBasis: "HISTORICAL",
      }),
    ).rejects.toThrow("must match");
    await action(context.analyst, "selectSource", {
      bomItemId: subItem.id,
      quoteId: estimate,
      expectedVersion: await bomVersion(bomId),
      sourcingBasis: "ESTIMATE",
    });
    const bom = (await workspace(context.analyst)).boms.find((row) => row.id === bomId)!;
    expect(bom.items.find((item) => item.id === subItem.id)?.coverage).toBe("ESTIMATE");
    expect(bom.completion).toBe(100);
  });
});
