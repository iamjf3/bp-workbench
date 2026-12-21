import { isLta } from "@/tracker/app/domain/lta";
import { Prisma, type User } from "@prisma/client";
import type { AuditSnapshot } from "@/shared/audit";
import type { Agreement } from "@/tracker/app/domain/types";
import { db } from "./db";
import { AppError } from "./errors";
import { dateOnly, quoteDto, strings, supplierDto } from "./dto";
import { audit, currentAccount, serializable } from "./records";
import { loadCatalog } from "./tracker/cards";
import { toCard } from "./tracker/project";
import { bomDto, proposalDto } from "./workspace";

const MAX_AUDIT = 50_000;

/**
 * Everything one proposal's audit package needs, read in one consistent snapshot. Scoped to the
 * proposal: its BOMs, every price recorded for their parts, the suppliers behind those prices,
 * linked RFQs and agreements, reviews and the full change history of those records.
 */
export async function auditSnapshot(
  user: User,
  proposalId: string,
  purpose: "check" | "package" = "package",
): Promise<AuditSnapshot> {
  const snapshot = await db.$transaction(
    async (tx) => {
      const account = await currentAccount(tx, user);
      const proposal = await tx.proposal.findUnique({
        where: { id: proposalId },
        include: {
          contract: true,
          owner: { select: { name: true } },
          boms: {
            include: { items: { orderBy: { position: "asc" } } },
            orderBy: { number: "asc" },
          },
        },
      });
      if (!proposal) throw new AppError("Proposal not found.", 404);
      const items = proposal.boms.flatMap((bom) => bom.items);
      // One IN list on the indexed part number, then the exact revision here: a 5,000-way OR is slow.
      const wanted = new Set(items.map((item) => `${item.partNumber}\u0000${item.revision}`));
      const partNumbers = [...new Set(items.map((item) => item.partNumber))];
      const [candidates, users, catalog, groups] = await Promise.all([
        partNumbers.length
          ? tx.quote.findMany({
              where: { partNumber: { in: partNumbers } },
              orderBy: { receivedAt: "asc" },
            })
          : [],
        tx.user.findMany({ select: { id: true, name: true, role: true } }),
        loadCatalog(tx),
        tx.commodityGroup.findMany({ orderBy: [{ position: "asc" }, { name: "asc" }] }),
      ]);
      const quotes = candidates.filter((quote) =>
        wanted.has(`${quote.partNumber}\u0000${quote.revision}`),
      );
      const supplierIds = [...new Set(quotes.map((quote) => quote.supplierId))];
      const itemIds = items.map((item) => item.id);
      const inProposal = new Set(itemIds);
      // Only this proposal's lines of an RFQ: a shared RFQ may also carry other proposals' parts.
      const rfqs = (
        await tx.rfq.findMany({
          where: { items: { some: { bomItems: { some: { bomItemId: { in: itemIds } } } } } },
          include: { items: { include: { bomItems: true } } },
          orderBy: { createdAt: "asc" },
        })
      ).map((rfq) => ({
        ...rfq,
        items: rfq.items
          .filter((item) => item.bomItems.some((link) => inProposal.has(link.bomItemId)))
          .map((item) => ({
            ...item,
            bomItems: item.bomItems.filter((link) => inProposal.has(link.bomItemId)),
          })),
      }));
      const audience = rfqs.flatMap((rfq) =>
        rfq.items.flatMap((item) => strings(item.supplierIds)),
      );
      const [suppliers, reviews] = await Promise.all([
        tx.supplier.findMany({
          where: { id: { in: [...new Set([...supplierIds, ...audience])] } },
          orderBy: { name: "asc" },
        }),
        tx.review.findMany({
          where: { bomId: { in: proposal.boms.map((bom) => bom.id) } },
          orderBy: { createdAt: "asc" },
        }),
      ]);
      const quoteRows = quotes.map(quoteDto);
      // Prices are judged as of the proposal's pricing date, so an old proposal keeps its prices.
      // The same date the audit checks use: pricing date, else material quote due, else today.
      const priced = proposal.pricingAsOf ?? proposal.materialDueDate;
      const asOf = priced ? new Date(`${dateOnly(priced)}T00:00:00.000Z`) : new Date();
      const supplierRows = suppliers.map(supplierDto);
      const agreementIds = new Set(quotes.map((quote) => quote.agreementId).filter(Boolean));
      const agreements = [...(catalog.records.get("agreements")?.values() ?? [])]
        .map((value) => value as Agreement)
        .filter((value) => agreementIds.has(value.id));
      // By record type, so the (entityType, entityId) index is used.
      const codes = new Set(items.map((item) => item.commodityCode.trim().toUpperCase()));
      const scoped: Record<string, string[]> = {
        Proposal: [proposal.id],
        Bom: proposal.boms.map((bom) => bom.id),
        BomItem: itemIds,
        Quote: quotes.map((quote) => quote.id),
        Supplier: supplierIds,
        Rfq: rfqs.map((rfq) => rfq.id),
        Review: reviews.map((review) => review.id),
        CommodityGroup: groups
          .filter((group) =>
            strings(group.codes).some((code) => codes.has(code.trim().toUpperCase())),
          )
          .map((group) => group.id),
        Agreement: [...agreementIds] as string[],
        Tracker: [...agreementIds] as string[],
      };
      const entityFilter = Object.entries(scoped)
        .filter(([, ids]) => ids.length)
        .map(([entityType, ids]) => ({ entityType, entityId: { in: ids } }));
      const complete = account.role === "MANAGER";
      const history = await tx.auditEntry.findMany({
        where: { OR: entityFilter, ...(complete ? {} : { userId: account.id }) },
        include: { user: { select: { name: true } } },
        orderBy: { createdAt: "asc" },
        take: MAX_AUDIT + 1,
      });
      const name = (id: string | null) => users.find((row) => row.id === id)?.name ?? null;
      const card = toCard(
        { ...proposal, boms: proposal.boms },
        catalog.categories,
        catalog.settings,
      );
      const limits: string[] = [];
      if (!complete)
        limits.push(
          "Working package: the change history holds only the actions of the analyst who made it. A manager's package holds everyone's.",
        );
      const truncated = history.length > MAX_AUDIT;
      if (truncated)
        limits.push(`The change history was cut at ${MAX_AUDIT.toLocaleString("en-US")} entries.`);
      limits.push(
        "Original documents (quote PDFs, agreements, SAM.gov printouts) are not stored in the workbench. The package lists each one and where it should be filed.",
      );
      const result: AuditSnapshot = {
        generatedAt: new Date().toISOString(),
        generatedBy: { id: account.id, name: account.name, role: account.role },
        scope: complete && !truncated ? "COMPLETE" : "WORKING",
        proposal: {
          ...proposalDto(proposal, proposal.boms, catalog),
          ownerName: proposal.owner?.name ?? null,
          contract: proposal.contract && {
            number: proposal.contract.number,
            name: proposal.contract.name,
            customer: proposal.contract.customer,
          },
        },
        boms: proposal.boms.map((bom) => ({
          ...bomDto(bom, quoteRows, supplierRows, asOf),
          createdAt: bom.createdAt.toISOString(),
          updatedAt: bom.updatedAt.toISOString(),
          assigneeName: name(bom.assigneeId),
          lastEditedByName: name(bom.lastEditedById),
          positions: Object.fromEntries(bom.items.map((item, index) => [item.id, index + 1])),
        })),
        quotes: quoteRows,
        suppliers: supplierRows,
        agreements: agreements.map(
          ({ id, supplier, partNumbers, signedDate, expiresDate, fileRef, ...rest }) => ({
            id,
            supplier,
            partNumbers,
            signedDate,
            expiresDate,
            fileRef,
            lta: isLta({ signedDate, expiresDate, ...rest }),
          }),
        ),
        rfqs: rfqs.map((rfq) => ({
          id: rfq.id,
          number: rfq.number,
          status: rfq.status,
          version: rfq.version,
          createdById: rfq.createdById,
          createdAt: rfq.createdAt.toISOString(),
          responseDueDate: dateOnly(rfq.responseDueDate),
          requestedValidThrough: dateOnly(rfq.requestedValidThrough),
          askReturnDate: rfq.askReturnDate,
          items: rfq.items.map((item) => ({
            id: item.id,
            partNumber: item.partNumber,
            revision: item.revision,
            qualityClauses: strings(item.qualityClauses),
            quantities: strings(item.quantities),
            supplierIds: strings(item.supplierIds),
            bomItemIds: item.bomItems.map((link) => link.bomItemId),
          })),
        })),
        reviews: reviews.map((review) => ({
          id: review.id,
          bomId: review.bomId,
          bomVersion: review.bomVersion,
          requestedById: review.requestedById,
          reviewerId: review.reviewerId,
          status: review.status,
          notes: review.notes,
          createdAt: review.createdAt.toISOString(),
          decidedAt: review.decidedAt?.toISOString() ?? null,
          requestedByName: name(review.requestedById),
          reviewerName: name(review.reviewerId),
        })),
        commodityGroups: groups.map((group) => ({
          id: group.id,
          name: group.name,
          codes: strings(group.codes),
          position: group.position,
          version: group.version,
          updatedAt: group.updatedAt.toISOString(),
          updatedBy: name(group.updatedById),
        })),
        notes: card.notes.map(({ at, author, text }) => ({ at, author, text })),
        activity: card.activity.map(({ at, actor, summary }) => ({ at, actor, summary })),
        audit: history.slice(0, MAX_AUDIT).map((entry) => ({
          id: entry.id,
          at: entry.createdAt.toISOString(),
          actor: entry.user.name,
          action: entry.action,
          entityType: entry.entityType,
          entityId: entry.entityId,
          reason: entry.reason,
          before: entry.before,
          after: entry.after,
        })),
        users,
        limits,
      };
      return result;
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 30000 },
  );
  // A readiness check needs the records, not their history: that is only in the recorded package.
  if (purpose === "check") return { ...snapshot, audit: [], notes: [], activity: [] };
  // Who took a copy of what, and when, is itself part of the record.
  await serializable(async (tx) =>
    audit(tx, user, "AUDIT_PACKAGE_REQUESTED", "Proposal", proposalId, undefined, {
      scope: snapshot.scope,
      proposalVersion: snapshot.proposal.version,
      boms: snapshot.boms.map((bom) => ({
        id: bom.id,
        version: bom.version,
        lines: bom.items.length,
      })),
      quotes: snapshot.quotes.length,
      historyEntries: snapshot.audit.length,
    }),
  );
  return snapshot;
}
