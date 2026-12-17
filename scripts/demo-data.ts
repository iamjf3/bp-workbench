import type { User } from "@prisma/client";
import { performAction } from "@/server/actions";
import { db } from "@/server/db";

/**
 * Fills an empty workbench with a little made-up work so people can try it: five proposals in
 * different states, four suppliers with quotes, one RFQ, one review waiting and one finished BOM.
 * Every name, number and price is invented, and it all goes in through the app's own actions, so
 * the usual rules, notifications and audit trail apply.
 *
 * It needs at least two active analysts and one active manager on the team list, and it refuses
 * to run if the database already holds any proposal, supplier or contract. Never run it against
 * a database with real work in it.
 *
 *   npm run demo:data        this computer's database (DATABASE_URL)
 *   npm run cf:demo          the Cloudflare deployment's database (MIGRATION_DATABASE_URL)
 */

const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const clauses = ["QC-DEMO-1"];

async function main() {
  const [proposals, suppliers, contracts] = await Promise.all([
    db.proposal.count(),
    db.supplier.count(),
    db.contract.count(),
  ]);
  if (proposals || suppliers || contracts)
    throw new Error(
      "This database already has proposals, suppliers or contracts. Demo data goes only into an empty workbench. Nothing changed.",
    );
  const people = await db.user.findMany({ where: { active: true }, orderBy: { name: "asc" } });
  const analysts = people.filter((person) => person.role === "ANALYST");
  const manager = people.find((person) => person.role === "MANAGER");
  if (analysts.length < 2 || !manager)
    throw new Error(
      "Add at least two active analysts and one active manager first (npm run users:provision). Nothing changed.",
    );
  const [first, second, third = analysts[0]] = analysts;

  const act = async (user: User, action: string, payload: unknown) =>
    (await performAction(user, action, payload)).data ?? {};
  const idOf = async (user: User, action: string, payload: unknown, field: string) => {
    const value = (await act(user, action, payload))[field];
    if (typeof value !== "string") throw new Error(`${action} did not return ${field}.`);
    return value;
  };
  const version = async (bomId: string) =>
    (await db.bom.findUniqueOrThrow({ where: { id: bomId } })).version;

  // Suppliers, checked and made eligible by the manager.
  const supplier = async (name: string, code: string, strategy: "GROW" | "MAINTAIN") => {
    const supplierId = await idOf(
      first,
      "createSupplier",
      {
        name,
        email: `${code.toLowerCase()}-sales@example.invalid`,
        commodityCodes: [code],
        evidenceNote: "Demo supplier. Invented for trying the workbench.",
      },
      "supplierId",
    );
    await act(manager, "updateSupplier", {
      supplierId,
      eligibility: "ELIGIBLE",
      strategy,
      commodityCodes: [code],
      evidenceNote: "Demo supplier marked eligible for trying the workbench. Not a real check.",
    });
    return supplierId;
  };
  const fasteners = await supplier("Demo Fastener Supply", "FAST", "MAINTAIN");
  const cables = await supplier("Demo Cable Works", "CABLE", "GROW");
  const machining = await supplier("Demo Precision Machining", "MACH", "GROW");
  const electronics = await supplier("Demo Electronics Depot", "ELEC", "MAINTAIN");

  // A proposal with one BOM, created and owned by `owner` (or unassigned, made by the manager).
  const proposal = async (
    owner: User | null,
    number: string,
    name: string,
    customer: string,
    dueInDays: number,
    extra: Record<string, unknown> = {},
  ) =>
    idOf(
      owner ?? manager,
      "createProposal",
      {
        number,
        name,
        customer,
        contract: { number: `${number}-K`, name: `${customer} demo contract` },
        materialDueDate: day(dueInDays),
        bidType: "COMPETITIVE",
        notes: "Demo proposal. Invented for trying the workbench.",
        ...extra,
      },
      "proposalId",
    );
  const bom = async (owner: User, proposalId: string, number: string, name: string, qty: string) =>
    idOf(owner, "createBom", { proposalId, number, name, quantity: qty }, "bomId");
  const line = async (
    owner: User,
    bomId: string,
    partNumber: string,
    description: string,
    commodityCode: string,
    quantity: string,
    sourceType: "BUY" | "MAKE" = "BUY",
  ) =>
    idOf(
      owner,
      "addBomItem",
      {
        bomId,
        expectedVersion: await version(bomId),
        partNumber,
        description,
        revision: "A",
        qualityClauses: clauses,
        manufacturer: sourceType === "BUY" ? "Demo Manufacturing" : "",
        manufacturerPartNumber: sourceType === "BUY" ? `MPN-${partNumber}` : "",
        commodityCode,
        sourceType,
        quantity,
      },
      "itemId",
    );
  const quote = async (
    supplierId: string,
    partNumber: string,
    unitPrice: string,
    leadTimeDays: number,
  ) =>
    idOf(
      first,
      "recordQuote",
      {
        supplierId,
        partNumber,
        revision: "A",
        qualityClauses: clauses,
        quoteNumber: `DQ-${partNumber}-${unitPrice.replace(".", "")}`,
        validThrough: day(90),
        currency: "USD",
        leadTimeDays,
        kind: "QUOTE",
        moq: "1",
        tiers: [{ min: "1", max: null, unitPrice }],
        nre: "0",
        tooling: "0",
        packaging: "0",
        freight: "25.00",
        otherCharges: "0",
        evidenceReference: "Demo quote. No supplier document exists.",
      },
      "quoteId",
    );
  const select = async (owner: User, bomId: string, itemId: string, quoteId: string) =>
    act(owner, "selectSource", {
      bomItemId: itemId,
      quoteId,
      expectedVersion: await version(bomId),
      reason: "Demo: lowest price at the required quantity, revision and quality clauses.",
    });

  // 1. Finished: priced, independently reviewed and completed.
  const p1 = await proposal(
    first,
    "DEMO-1001",
    "Ground radio mount kit",
    "Demo Ground Systems",
    21,
  );
  const b1 = await bom(first, p1, "DEMO-1001-B1", "Mount kit, standard", "40");
  const b1a = await line(first, b1, "DEMO-FS-100", "Hex bolt, 1/4-20 x 1", "FAST", "320");
  const b1b = await line(first, b1, "DEMO-MC-210", "Mounting bracket, machined", "MACH", "40");
  const b1c = await line(first, b1, "DEMO-CB-300", "Power cable assembly, 2 m", "CABLE", "40");
  await quote(fasteners, "DEMO-FS-100", "0.42", 10);
  await select(first, b1, b1a, await quote(fasteners, "DEMO-FS-100", "0.38", 14));
  await select(first, b1, b1b, await quote(machining, "DEMO-MC-210", "18.75", 35));
  await select(first, b1, b1c, await quote(cables, "DEMO-CB-300", "12.40", 28));
  const r1 = await idOf(
    first,
    "requestReview",
    { bomId: b1, expectedVersion: await version(b1) },
    "reviewId",
  );
  await act(second, "reviewBom", {
    bomId: b1,
    reviewId: r1,
    expectedVersion: await version(b1),
    decision: "PASS",
    notes: "Demo review: quotes match part, revision, quantity and quality clauses.",
  });
  await act(manager, "completeBom", { bomId: b1, expectedVersion: await version(b1) });

  // 2. Waiting for review.
  const p2 = await proposal(
    third,
    "DEMO-1002",
    "Shipboard display harness",
    "Demo Naval Programs",
    14,
  );
  const b2 = await bom(third, p2, "DEMO-1002-B1", "Display harness set", "12");
  const b2a = await line(third, b2, "DEMO-CB-410", "Shielded harness, 12-way", "CABLE", "24");
  const b2b = await line(third, b2, "DEMO-EL-500", "Panel connector, 12-pin", "ELEC", "48");
  await line(third, b2, "DEMO-AS-900", "Harness final assembly (in house)", "", "12", "MAKE");
  await select(third, b2, b2a, await quote(cables, "DEMO-CB-410", "64.00", 30));
  await select(third, b2, b2b, await quote(electronics, "DEMO-EL-500", "7.85", 21));
  await act(third, "requestReview", { bomId: b2, expectedVersion: await version(b2) });

  // 3. Part priced, one line out for quote on an RFQ.
  const p3 = await proposal(
    second,
    "DEMO-1003",
    "Sensor enclosure refresh",
    "Demo Air Systems",
    30,
  );
  const b3 = await bom(second, p3, "DEMO-1003-B1", "Enclosure, lot 1", "25");
  const b3a = await line(second, b3, "DEMO-MC-620", "Enclosure housing, aluminum", "MACH", "25");
  await line(second, b3, "DEMO-EL-640", "Sensor interface board", "ELEC", "25");
  const b3c = await line(second, b3, "DEMO-FS-660", "Captive screw, M4", "FAST", "200");
  await select(second, b3, b3a, await quote(machining, "DEMO-MC-620", "142.00", 42));
  await select(second, b3, b3c, await quote(fasteners, "DEMO-FS-660", "1.10", 7));
  const b3b = (
    await db.bomItem.findFirstOrThrow({ where: { bomId: b3, partNumber: "DEMO-EL-640" } })
  ).id;
  await act(second, "prepareRfq", {
    bomItemIds: [b3b],
    supplierIdsByItem: { [b3b]: [electronics] },
    responseDueDate: day(7),
    requestedValidThrough: day(90),
  });

  // 4. Just started, packaging needed, nothing priced yet.
  const p4 = await proposal(
    first,
    "DEMO-1004",
    "Vehicle antenna spares",
    "Demo Ground Systems",
    45,
    {
      packagingRequired: true,
    },
  );
  const b4 = await bom(first, p4, "DEMO-1004-B1", "Antenna spares kit", "60");
  await line(first, b4, "DEMO-EL-710", "Antenna base, coaxial", "ELEC", "60");
  await line(first, b4, "DEMO-CB-720", "Coax jumper, 1 m", "CABLE", "120");

  // 5. Waiting for someone to pick it up.
  await proposal(null, "DEMO-1005", "Test set cable kit", "Demo Air Systems", 60);

  console.log(
    "Added demo data: 5 proposals, 4 BOMs, 4 suppliers, quotes, 1 RFQ, 1 review waiting and 1 completed BOM.",
  );
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
