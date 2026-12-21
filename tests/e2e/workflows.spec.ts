import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createPrisma } from "../../src/server/db";
import { expect, test, type Page } from "@playwright/test";
import { requireTestDatabaseUrl } from "../../test-database.config";

const db = createPrisma(requireTestDatabaseUrl());
const tag = `UI-${randomUUID().slice(0, 8).toUpperCase()}`;
const analystEmail = `${tag.toLowerCase()}-analyst@example.invalid`;
const managerEmail = `${tag.toLowerCase()}-manager@example.invalid`;
const proposalNumber = `${tag}-P1`;
const proposalName = `${tag} control unit proposal`;
const bomName = "Base, 10 units";
const buyPart = `${tag}-COMPONENT`;
const makePart = `${tag}-ASSEMBLY`;
const supplierName = `${tag} synthetic source`;
let users: string[] = [];

test.beforeAll(async () => {
  const rows = await Promise.all([
    db.user.create({
      data: { email: analystEmail, name: `${tag} Analyst`, role: "ANALYST" },
    }),
    db.user.create({
      data: { email: managerEmail, name: `${tag} Manager`, role: "MANAGER" },
    }),
  ]);
  users = rows.map((user) => user.id);
});
test.afterAll(async () => {
  const proposals = await db.proposal.findMany({
    where: { number: { startsWith: tag } },
    select: { id: true },
  });
  const boms = await db.bom.findMany({
    where: { proposalId: { in: proposals.map((row) => row.id) } },
    select: { id: true },
  });
  const bomIds = boms.map((row) => row.id);
  await db.$transaction(async (tx) => {
    await tx.rfq.deleteMany({ where: { createdById: { in: users } } });
    await tx.review.deleteMany({ where: { bomId: { in: bomIds } } });
    await tx.bomItem.updateMany({
      where: { bomId: { in: bomIds } },
      data: { parentId: null, selectedQuoteId: null },
    });
    await tx.bomItem.deleteMany({ where: { bomId: { in: bomIds } } });
    await tx.bom.deleteMany({ where: { id: { in: bomIds } } });
    await tx.proposal.deleteMany({ where: { id: { in: proposals.map((row) => row.id) } } });
    await tx.contract.deleteMany({ where: { number: { startsWith: tag } } });
    await tx.quote.deleteMany({ where: { createdById: { in: users } } });
    await tx.supplier.deleteMany({ where: { name: { startsWith: tag } } });
    await tx.notification.deleteMany({ where: { userId: { in: users } } });
    await tx.auditEntry.deleteMany({ where: { userId: { in: users } } });
    await tx.user.deleteMany({ where: { id: { in: users } } });
  });
  await db.$disconnect();
});

/** There are no passwords: people choose themselves from the team list. */
async function signIn(page: Page, email: string) {
  const name = email === managerEmail ? `${tag} Manager` : `${tag} Analyst`;
  await page.goto("/login");
  await page.getByRole("button", { name: new RegExp(name) }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible({
    timeout: 30_000,
  });
}
async function saved(page: Page) {
  await expect(page.getByRole("dialog")).not.toBeVisible();
}
async function navigate(page: Page, name: string) {
  if (name === "Inbox") {
    await page
      .getByRole("banner")
      .getByRole("button", { name: /^Inbox, \d+ unread$/ })
      .click();
    return;
  }
  if (name === "About") {
    await page.getByRole("link", { name: /^About · v/ }).click();
    return;
  }
  const menu = page.getByRole("button", { name: "Open navigation", exact: true });
  if (await menu.isVisible()) await menu.click();
  await page
    .getByRole("navigation", { name: "Workspace", exact: true })
    .getByRole("button", { name, exact: true })
    .click();
}
function sectionTab(page: Page, section: string, name: string) {
  return page
    .getByRole("navigation", { name: section, exact: true })
    .getByRole("button", { name, exact: true });
}
async function openWork(page: Page) {
  await navigate(page, "Proposals & BOMs");
  await page.getByRole("button", { name: "All proposals", exact: true }).click();
  await page.getByRole("row", { name: `Open ${proposalNumber}, ${bomName}`, exact: true }).click();
}

test("real users can intake, structure, source, export and independently complete a BOM", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const browserErrors: string[] = [];
  page.on("pageerror", (error) => browserErrors.push(error.message));
  await signIn(page, analystEmail);
  await navigate(page, "Proposals & BOMs");
  await page.getByRole("button", { name: "New contract", exact: true }).click();
  let dialog = page.getByRole("dialog");
  await dialog.getByLabel("Contract number", { exact: true }).fill(`${tag}-C1`);
  await dialog.getByLabel("Contract name", { exact: true }).fill("Synthetic development contract");
  await dialog.getByLabel("Customer", { exact: true }).fill("Fictional test customer");
  await dialog.getByRole("button", { name: "Create contract", exact: true }).click();
  await saved(page);
  await page.getByRole("button", { name: "New proposal", exact: true }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Proposal number", { exact: true }).fill(proposalNumber);
  await dialog.getByLabel("Proposal name", { exact: true }).fill(proposalName);
  const contract = await db.contract.findUniqueOrThrow({ where: { number: `${tag}-C1` } });
  await dialog.getByLabel("Contract", { exact: true }).selectOption(contract.id);
  await dialog.getByLabel("Material quote due", { exact: true }).fill("2099-12-01");
  await dialog.getByRole("button", { name: "Create proposal", exact: true }).click();
  await saved(page);
  await page.getByRole("button", { name: new RegExp(proposalName) }).click();
  await page.getByRole("button", { name: "Add BOM", exact: true }).click();
  dialog = page.getByRole("dialog");
  // The BOM takes the proposal's number; only its configuration name is typed.
  await expect(dialog).toContainText(`BOM number ${proposalNumber}`);
  await dialog.getByLabel("Top-level quantity", { exact: true }).fill("10");
  await dialog.getByLabel("Configuration", { exact: true }).fill(bomName);
  await dialog.getByRole("button", { name: "Add BOM", exact: true }).click();
  await saved(page);
  await page.getByRole("button", { name: "Add a line", exact: true }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Part number", { exact: true }).fill(makePart);
  await dialog.getByLabel("Description", { exact: true }).fill("Synthetic internal assembly");
  await dialog.getByLabel("Make or buy", { exact: true }).selectOption("MAKE");
  await dialog.getByRole("button", { name: "Add line", exact: true }).click();
  await saved(page);
  await page.getByRole("button", { name: "Add a part", exact: true }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Part number", { exact: true }).fill(buyPart);
  await dialog.getByLabel("Description", { exact: true }).fill("Synthetic purchased component");
  await dialog.getByLabel("Total quantity", { exact: true }).fill("10");
  await dialog.getByLabel("Commodity code", { exact: false }).fill(tag);
  await dialog.getByLabel("Quality clauses", { exact: false }).fill("QC-TEST — inspection report");
  await dialog.getByRole("button", { name: "Add line", exact: true }).click();
  await saved(page);
  await expect(page.getByRole("row").filter({ hasText: buyPart })).toContainText("Level 1");
  await page.getByRole("button", { name: `Collapse ${makePart}`, exact: true }).click();
  await expect(page.getByRole("row").filter({ hasText: buyPart })).toHaveCount(0);
  await page.getByRole("button", { name: `Expand ${makePart}`, exact: true }).click();
  // Picking a line narrows the quality requirements to it and the lines under it.
  const quality = page.locator("section.panel").filter({
    has: page.getByRole("heading", { name: /^Quality requirements/ }),
  });
  await page.getByRole("row").filter({ hasText: buyPart }).getByText("Level 1").click();
  await expect(quality.getByRole("heading")).toContainText(buyPart);
  await expect(quality).toContainText("QC-TEST — inspection report");
  await quality.getByRole("button", { name: "Show all lines", exact: true }).click();
  await expect(quality.getByRole("heading")).toHaveText("Quality requirements");
  await navigate(page, "Suppliers");
  await page.getByRole("button", { name: "Add supplier", exact: true }).first().click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Supplier name", { exact: true }).fill(supplierName);
  await dialog
    .getByLabel("Email", { exact: true })
    .fill(`${tag.toLowerCase()}-source@example.invalid`);
  await dialog.getByLabel("Commodity codes they serve", { exact: true }).fill(tag);
  await dialog.getByRole("button", { name: "Add supplier", exact: true }).click();
  await saved(page);
  await expect(page.getByRole("row").filter({ hasText: supplierName })).toContainText(
    "Not checked",
  );

  const managerContext = await browser.newContext();
  const managerPage = await managerContext.newPage();
  await signIn(managerPage, managerEmail);
  await navigate(managerPage, "Suppliers");
  await managerPage.getByRole("row", { name: `Open ${supplierName}`, exact: true }).click();
  let managerDialog = managerPage.getByRole("dialog");
  await managerDialog.getByRole("button", { name: "Size & status", exact: true }).click();
  await managerDialog.getByLabel("RFQs", { exact: true }).selectOption("ELIGIBLE");
  await managerDialog.getByLabel("Strategy", { exact: true }).selectOption("GROW");
  await managerDialog
    .getByLabel("What was checked", { exact: true })
    .fill("Synthetic source checks only.");
  await managerDialog.getByRole("button", { name: "Save", exact: true }).click();
  await saved(managerPage);
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  // An analyst can change who gets the email, but not whether the supplier may quote.
  await page.getByRole("row", { name: `Open ${supplierName}`, exact: true }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Add a CC", exact: true }).click();
  await dialog.getByLabel("CC 1", { exact: true }).fill(`${tag.toLowerCase()}-cc@example.invalid`);
  await dialog.getByRole("button", { name: "Size & status", exact: true }).click();
  await expect(dialog.getByRole("combobox")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Contacts", exact: true }).click();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await saved(page);
  await openWork(page);
  await page
    .getByRole("row")
    .filter({ hasText: buyPart })
    .getByRole("button", { name: "RFQ", exact: true })
    .click();
  dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: new RegExp(supplierName) })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await dialog
    .getByLabel(`Quantities for ${proposalNumber} ${buyPart}`, { exact: true })
    .fill("10, 25");
  const drafted = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Open 1 email in Outlook", exact: true }).click();
  const draft = await drafted;
  expect(draft.suggestedFilename()).toMatch(/\.eml$/);
  const email = await readFile((await draft.path())!, "utf8");
  expect(email).toContain("X-Unsent: 1");
  expect(email).toContain(`To: ${tag.toLowerCase()}-source@example.invalid`);
  expect(email).toContain(`Cc: ${tag.toLowerCase()}-cc@example.invalid`);
  expect(email).toContain("_RFQ.xlsx");
  await page.getByRole("dialog").getByRole("button", { name: "Done", exact: true }).click();
  await saved(page);
  await openWork(page);
  await page
    .getByRole("row")
    .filter({ hasText: buyPart })
    .getByRole("button", { name: "Record quote", exact: true })
    .click();
  dialog = page.getByRole("dialog");
  const supplier = await db.supplier.findUniqueOrThrow({ where: { name: supplierName } });
  await dialog.getByLabel("Supplier", { exact: true }).selectOption(supplier.id);
  await dialog.getByLabel("Quote number", { exact: true }).fill(`${tag}-Q1`);
  await dialog.getByLabel("Lead time (days)", { exact: true }).fill("21");
  await dialog.getByLabel("Valid through", { exact: true }).fill("2099-12-31");
  await dialog.getByLabel("Range 1 unit price", { exact: true }).fill("10.25");
  await dialog.getByLabel("NRE", { exact: true }).fill("5.00");
  await dialog
    .getByLabel("Where the quote is saved", { exact: true })
    .fill("Synthetic test reference, no attachment or external delivery.");
  await dialog.getByRole("button", { name: "Record quote", exact: true }).click();
  await saved(page);
  await page
    .getByRole("row")
    .filter({ hasText: buyPart })
    .getByRole("button", { name: "View sources" })
    .click();
  dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("$107.50");
  await expect(dialog.getByLabel("How it was priced", { exact: true })).toHaveValue("");
  await dialog
    .getByLabel("Note", { exact: true })
    .fill("Lowest compatible total cost; requirements checked.");
  await dialog
    .getByRole("button", { name: `Select ${supplierName}, ${tag}-Q1`, exact: true })
    .click();
  await saved(page);
  await expect(page.getByRole("row").filter({ hasText: buyPart })).toContainText("$107.50");
  // How it was priced came from the price. It can be cleared, and stays cleared.
  const line = () => db.bomItem.findFirstOrThrow({ where: { partNumber: buyPart } });
  expect((await line()).sourcingBasis).toBe("SINGLE_SOURCE");
  for (const cleared of [false, true]) {
    await page
      .getByRole("row")
      .filter({ hasText: buyPart })
      .getByRole("button", { name: "View sources" })
      .click();
    dialog = page.getByRole("dialog");
    const priced = dialog.getByLabel("How it was priced", { exact: true });
    await expect(priced.locator("option:checked")).toHaveText(
      cleared ? "Leave blank" : "One supplier quoted",
    );
    if (cleared) {
      await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
    } else {
      await priced.selectOption({ label: "Leave blank" });
      await dialog.getByRole("button", { name: "Save changes", exact: true }).click();
      await saved(page);
      expect((await line()).sourcingBasis).toBe("");
    }
  }
  await page.getByRole("button", { name: "Request review", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Independent review requested");
  await page.screenshot({ path: "test-results/analyst-workspace.png", fullPage: true });
  await managerPage.getByRole("button", { name: "Refresh", exact: true }).click();
  await openWork(managerPage);
  await managerPage.getByRole("button", { name: "Review BOM", exact: true }).click();
  managerDialog = managerPage.getByRole("dialog");
  await managerDialog
    .getByLabel("Review notes", { exact: false })
    .fill("Independent verification of the synthetic pricing basis passed.");
  await managerDialog.getByRole("button", { name: "Pass this review", exact: true }).click();
  await saved(managerPage);
  await managerPage.getByRole("button", { name: "Complete BOM", exact: true }).click();
  await expect(managerPage.getByRole("status")).toContainText("BOM completed");
  expect((await db.bom.findFirstOrThrow({ where: { number: proposalNumber } })).status).toBe(
    "COMPLETE",
  );
  await navigate(managerPage, "Overview");
  await expect(managerPage.getByRole("link", { name: "Team", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await managerPage.screenshot({ path: "test-results/manager-team.png", fullPage: true });
  // Every page has its own address, so reloading stays on the proposal.
  await page.reload();
  await expect(page.getByRole("heading", { name: proposalName, exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /in the tracker\. / })).toBeVisible();
  // The finished BOM can be copied as a revision, and stays as it was.
  await openWork(page);
  await page.getByRole("button", { name: "Copy as revision", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByLabel("Name of the copy", { exact: true })
    .fill("Base, revision 2");
  await page.getByRole("dialog").getByRole("button", { name: "Copy BOM", exact: true }).click();
  await saved(page);
  await expect
    .poll(async () =>
      (
        await db.bom.findMany({ where: { number: proposalNumber }, orderBy: { createdAt: "asc" } })
      ).map((row) => [row.name, row.status]),
    )
    .toEqual([
      [bomName, "COMPLETE"],
      ["Base, revision 2", "SOURCING"],
    ]);
  await navigate(page, "Proposals & BOMs");
  await expect(page.getByRole("button", { name: "My BOMs", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByRole("heading", { name: proposalName, exact: true })).toHaveCount(0);
  await expect(page.getByRole("row", { name: `Open ${proposalNumber}, ${bomName}` })).toBeVisible();
  expect(browserErrors).toEqual([]);
  await managerContext.close();
});

test("mobile navigation, forms and message reading fit a narrow viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, analystEmail);
  await expect(page.getByRole("button", { name: "Open navigation", exact: true })).toBeVisible();
  await navigate(page, "Proposals & BOMs");
  await page.getByRole("button", { name: "New proposal", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const box = await dialog.boundingBox();
  expect(box!.width).toBeLessThanOrEqual(390);
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await navigate(page, "Inbox");
  await expect(page).toHaveURL(/#\/inbox$/);
  await expect(page.getByRole("heading", { name: "Inbox", exact: true })).toBeVisible();
  await page.screenshot({ path: "test-results/mobile-inbox.png", fullPage: true });
});

test("a proposal is entered once and stays the same in the workbench and the tracker", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const browserErrors: string[] = [];
  page.on("pageerror", (error) => browserErrors.push(error.message));
  const number = `${tag}-ONCE`;
  await signIn(page, analystEmail);
  await navigate(page, "Proposals & BOMs");
  await page.getByRole("button", { name: "New proposal", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Proposal number", { exact: true }).fill(number);
  await dialog.getByLabel("Proposal name", { exact: true }).fill("Entered once");
  await dialog.getByLabel("Contract", { exact: true }).selectOption("new");
  await dialog.getByLabel("Customer", { exact: true }).fill("Fictional test customer");
  await dialog.getByLabel("New contract number", { exact: true }).fill(`${tag}-C2`);
  await dialog.getByLabel("New contract name", { exact: true }).fill("Synthetic contract");
  await dialog.getByLabel("Proposal type", { exact: true }).selectOption({ label: "Repairs" });
  await dialog.getByLabel("Material quote due", { exact: true }).fill("2099-11-01");
  await dialog.getByLabel("Part number", { exact: true }).fill("PN-ONCE");
  await dialog.getByRole("button", { name: "Create proposal", exact: true }).click();
  await saved(page);

  await navigate(page, "Proposals & BOMs");
  await page.getByRole("button", { name: `Open ${number} in the tracker.` }).click();
  const drawer = page.getByRole("dialog").filter({ hasText: number });
  await expect(drawer.getByText("Entered once")).toBeVisible();
  await expect(drawer.getByLabel("Part number")).toHaveValue("PN-ONCE");
  await expect(drawer.getByLabel("Due date")).toHaveValue("2099-11-01");
  await drawer.getByLabel("Due date").fill("2099-11-15");
  await drawer.getByLabel("Due date").blur();
  await expect
    .poll(async () =>
      (await db.proposal.findFirstOrThrow({ where: { number } })).materialDueDate?.toISOString(),
    )
    .toBe("2099-11-15T00:00:00.000Z");
  await drawer.getByRole("button", { name: "Open BOM work" }).click();
  await expect(page.getByRole("heading", { name: "Entered once", exact: true })).toBeVisible();
  await expect(page.getByText("Nov 15, 2099")).toBeVisible();

  // A manager's change reaches the open tracker without reloading.
  await page.getByRole("button", { name: "Open in tracker", exact: true }).click();
  await expect(drawer.getByLabel("Due date")).toHaveValue("2099-11-15");
  const managerContext = await browser.newContext();
  const managerPage = await managerContext.newPage();
  await signIn(managerPage, managerEmail);
  await navigate(managerPage, "Proposals & BOMs");
  await managerPage.getByRole("button", { name: "All proposals", exact: true }).click();
  await managerPage.getByRole("button", { name: `${number} Entered once` }).click();
  await managerPage.getByRole("button", { name: "Edit details", exact: true }).click();
  await managerPage.getByLabel("Material quote due", { exact: true }).fill("2099-12-24");
  await managerPage.getByRole("button", { name: "Save proposal", exact: true }).click();
  await saved(managerPage);
  await expect(drawer.getByLabel("Due date")).toHaveValue("2099-12-24", { timeout: 30_000 });
  expect(browserErrors).toEqual([]);
  await managerContext.close();
});

test("people see each other's saves without refreshing, and an outdated form can't overwrite", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const browserErrors: string[] = [];
  page.on("pageerror", (error) => browserErrors.push(error.message));
  const number = `${tag}-LIVE`;
  await page.goto("/login");
  const loginMark = page.locator(".login-story .brand-mark");
  await expect(loginMark).toBeVisible();
  expect(await loginMark.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(
    0,
  );
  await signIn(page, analystEmail);
  const mark = page.locator(".topbar .brand-mark");
  expect(await mark.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await expect(page.locator(".topbar .brand")).toContainText("JF Concept");

  const managerContext = await browser.newContext();
  const managerPage = await managerContext.newPage();
  await signIn(managerPage, managerEmail);
  await navigate(managerPage, "Proposals & BOMs");
  await managerPage.getByRole("button", { name: "All proposals", exact: true }).click();

  // The analyst creates a proposal; the manager's open list shows it without a refresh.
  await navigate(page, "Proposals & BOMs");
  await page.getByRole("button", { name: "New proposal", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Proposal number", { exact: true }).fill(number);
  await dialog.getByLabel("Proposal name", { exact: true }).fill("Live first name");
  await dialog.getByLabel("Contract", { exact: true }).selectOption("new");
  await dialog.getByLabel("Customer", { exact: true }).fill("Fictional test customer");
  await dialog.getByLabel("New contract number", { exact: true }).fill(`${tag}-C3`);
  await dialog.getByLabel("New contract name", { exact: true }).fill("Synthetic contract");
  await dialog.getByLabel("Material quote due", { exact: true }).fill("2099-10-01");
  await dialog.getByRole("button", { name: "Create proposal", exact: true }).click();
  await saved(page);
  const row = managerPage.getByRole("button", { name: `${number} Live first name` });
  await expect(row).toBeVisible({ timeout: 30_000 });

  // Both open the same form. The manager saves first; the analyst's outdated form is refused.
  await navigate(page, "Proposals & BOMs");
  await page.getByRole("button", { name: "All proposals", exact: true }).click();
  await page.getByRole("button", { name: `${number} Live first name` }).click();
  await row.click();
  await page.getByRole("button", { name: "Edit details", exact: true }).click();
  await managerPage.getByRole("button", { name: "Edit details", exact: true }).click();
  await managerPage.getByLabel("Proposal name", { exact: true }).fill("Live manager name");
  await managerPage.getByRole("button", { name: "Save proposal", exact: true }).click();
  await saved(managerPage);
  // Give the analyst's page time to take in the manager's save behind the open form.
  await expect
    .poll(async () => page.locator(".page-heading h1, main h1").first().textContent(), {
      timeout: 30_000,
    })
    .toContain("Live manager name");
  await page.getByLabel("Proposal name", { exact: true }).fill("Live analyst name");
  await page.getByRole("button", { name: "Save proposal", exact: true }).click();
  await expect(page.getByRole("dialog").getByText(/changed since you opened it/)).toBeVisible();
  expect((await db.proposal.findFirstOrThrow({ where: { number } })).name).toBe(
    "Live manager name",
  );
  await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Live manager name", exact: true })).toBeVisible();
  expect(browserErrors).toEqual([]);
  await managerContext.close();
});

async function newProposal(page: Page, number: string, name: string) {
  await navigate(page, "Proposals & BOMs");
  await page.getByRole("button", { name: "New proposal", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Proposal number", { exact: true }).fill(number);
  await dialog.getByLabel("Proposal name", { exact: true }).fill(name);
  await dialog.getByLabel("Contract", { exact: true }).selectOption("new");
  await dialog.getByLabel("Customer", { exact: true }).fill("Fictional test customer");
  await dialog.getByLabel("New contract number", { exact: true }).fill(`${number}-C`);
  await dialog.getByLabel("New contract name", { exact: true }).fill("Synthetic contract");
  await dialog.getByLabel("Proposal type", { exact: true }).selectOption({ label: "Spares" });
  await dialog.getByLabel("Material quote due", { exact: true }).fill("2099-09-01");
  await dialog.getByRole("button", { name: "Create proposal", exact: true }).click();
  await saved(page);
}

test("a proposal deleted in one place leaves the tracker, the board and the workbench", async ({
  page,
  browser,
}) => {
  test.setTimeout(150_000);
  const browserErrors: string[] = [];
  page.on("pageerror", (error) => browserErrors.push(error.message));
  const fromTracker = `${tag}-DEL1`;
  const fromWorkbench = `${tag}-DEL2`;
  await signIn(page, analystEmail);
  await newProposal(page, fromTracker, "Delete from the tracker");
  await newProposal(page, fromWorkbench, "Delete from the workbench");

  // A manager watches the action board in another browser.
  const managerContext = await browser.newContext();
  const managerPage = await managerContext.newPage();
  await signIn(managerPage, managerEmail);
  await navigate(managerPage, "Action Item Board");
  const card = (number: string) =>
    managerPage.getByRole("article", { name: new RegExp(`^${number},`) });
  await expect(card(fromTracker)).toBeVisible();
  await expect(card(fromWorkbench)).toBeVisible();

  // Deleted from a row of the tracker table, after confirming.
  await navigate(page, "Proposal Tracker");
  await page.getByRole("button", { name: `Delete ${fromTracker}`, exact: true }).click();
  const confirm = page.getByRole("dialog", { name: `Delete ${fromTracker}?` });
  await expect(confirm).toContainText("the action board");
  await confirm.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: `Select ${fromTracker}` })).toHaveCount(0);
  await expect.poll(() => db.proposal.count({ where: { number: fromTracker } })).toBe(0);
  await expect(card(fromTracker)).toHaveCount(0, { timeout: 30_000 });

  // Deleted from the workbench's own proposal page.
  await navigate(page, "Proposals & BOMs");
  await page.getByRole("button", { name: "All proposals", exact: true }).click();
  await expect(
    page.getByRole("button", { name: `${fromTracker} Delete from the tracker` }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: `${fromWorkbench} Delete from the workbench` }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await page
    .getByRole("group", { name: `Delete ${fromWorkbench}` })
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: `${fromWorkbench} Delete from the workbench` }),
  ).toHaveCount(0);
  await expect.poll(() => db.proposal.count({ where: { number: fromWorkbench } })).toBe(0);
  // Back on the list, which no longer has it.
  await expect(page.getByRole("button", { name: "All proposals", exact: true })).toBeVisible();
  await expect(card(fromWorkbench)).toHaveCount(0, { timeout: 30_000 });
  expect(browserErrors).toEqual([]);
  await managerContext.close();
});

test("the manager menu groups pricing and supplier pages under their active item", async ({
  page,
}) => {
  await signIn(page, managerEmail);
  const menu = page.getByRole("navigation", { name: "Workspace", exact: true });
  await expect(menu.getByRole("button")).toHaveText([
    "Overview",
    "Proposals & BOMs",
    "Proposal Tracker",
    "Action Item Board",
    "RFQs",
    "Quotes & Agreements",
    "Suppliers",
    "Analytics",
    "People & Roles",
    "Configuration",
  ]);
  for (const [section, primary, secondary, first, second] of [
    ["Quotes & Agreements", "Quotes", "Price Agreements", "quotes", "ltas"],
    ["Suppliers", "Suppliers", "Alternate Sources", "suppliers", "sources"],
    ["Configuration", "Configuration", "Data Sources", "config", "data"],
  ]) {
    await navigate(page, section);
    const item = menu.getByRole("button", { name: section, exact: true });
    const expectActive = async (title: string, route: string) => {
      await expect(page).toHaveURL(new RegExp(`#/${route}$`));
      await expect(page.getByRole("heading", { level: 1, name: title, exact: true })).toBeVisible();
      await expect(item).toHaveClass(/\bactive\b/);
      await expect(item).toHaveAttribute("aria-current", "page");
      await expect(sectionTab(page, section, title)).toHaveAttribute("aria-current", "page");
    };
    await expectActive(primary, first);
    await sectionTab(page, section, secondary).click();
    await expectActive(secondary, second);
    await sectionTab(page, section, primary).click();
    await expectActive(primary, first);
  }
});

test("an assigned action item opens from the inbox", async ({ page }) => {
  const id = `task-${tag.toLowerCase()}`;
  const title = `${tag} call the supplier`;
  const [analyst] = users;
  try {
    await signIn(page, managerEmail);
    // Saved the way the board saves it, so the notification is the real one.
    const reply = await page.request.post("/api/tracker", {
      headers: { Origin: new URL(page.url()).origin },
      data: {
        ops: [
          {
            c: "tasks",
            id,
            create: {
              id,
              title,
              details: "Synthetic details",
              assigneeId: analyst,
              collaboratorIds: [],
              order: 1,
              status: "active",
              startDate: null,
              dueDate: null,
              completedDate: null,
              completedBy: null,
              tagIds: [],
              checklist: [],
              notes: [],
              activity: [],
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
          },
        ],
      },
    });
    expect(reply.ok(), await reply.text()).toBe(true);
    await signIn(page, analystEmail);
    await navigate(page, "Inbox");
    await page.getByText(`${title} was assigned to you`).first().click();
    await page.getByRole("button", { name: "Open the action item", exact: true }).click();
    await expect(page).toHaveURL(/#\/board$/);
    await expect(page.getByLabel("Details")).toHaveValue("Synthetic details");
  } finally {
    await db.trackerRecord.deleteMany({ where: { id } });
  }
});

test("old team links open the Team view on Overview", async ({ page }) => {
  await signIn(page, managerEmail);
  await page.getByRole("link", { name: "Individual", exact: true }).click();
  await page.goto("/#/team");
  await expect(page).toHaveURL(/#\/overview\?view=team$/);
  await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Team", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
});

test("every tracker page opens without errors or sideways scrolling", async ({ page }) => {
  test.setTimeout(120_000);
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  await signIn(page, managerEmail);
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [name, heading, tab] of [
      ["Overview", "Overview"],
      ["Action Item Board", "Action Item Board"],
      ["Proposal Tracker", "Proposal Tracker"],
      ["Quotes & Agreements", "Quotes"],
      ["Quotes & Agreements", "Price Agreements", true],
      ["Suppliers", "Suppliers"],
      ["Suppliers", "Alternate Sources", true],
      ["Analytics", "Analytics"],
      ["Configuration", "Configuration"],
      ["Configuration", "RFQs & Sourcing", true],
      ["Configuration", "Data Sources", true],
      // The About link is on the tracker's pages, so go back to one first.
      ["Configuration", "Configuration", true],
      ["About", "About"],
    ] as const) {
      if (tab) await sectionTab(page, name, heading).click();
      else await navigate(page, name);
      await expect(
        page.getByRole("heading", { level: 1, name: heading, exact: true }),
      ).toBeVisible();
      if (name === "Quotes & Agreements" || name === "Suppliers") {
        const tabs = page.getByRole("navigation", { name }).locator(".workspace-tabs");
        expect(await tabs.evaluate((row) => row.scrollWidth - row.clientWidth)).toBe(0);
      }
      if (tab && (await page.locator(".page-head .page-actions").count())) {
        const actions = page.locator(".page-head .page-actions");
        expect(await actions.evaluate((row) => row.scrollWidth - row.clientWidth)).toBe(0);
      }
      const extra = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      if (extra > 0) problems.push(`${heading} is ${extra}px too wide at ${width}px`);
    }
  }
  expect(problems).toEqual([]);
});
