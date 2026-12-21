import { rfqEml, type RfqEmail } from "@/domain/rfqEmail";
import type { SourcingRules } from "@/shared/sourcingRules";
import type { PartPo } from "@/shared/dataSources";
import type { Act } from "./workbench";
import { downloadContent } from "./ui";

export type Draft = RfqEmail & { supplierId: string };

/** Drafts the emails of saved RFQs: one per supplier for each return date. */
export async function draftRfqEmails(act: Act, rfqIds: string[]): Promise<Draft[]> {
  const drafts = new Map<string, Draft>();
  for (const rfqId of rfqIds) {
    const result = await act("exportRfq", { rfqId });
    for (const email of (result.data?.emails ?? []) as Draft[]) {
      const key = [
        email.supplierId,
        email.returnDate,
        email.askReturnDate,
        email.validUntil,
      ].join();
      const same = drafts.get(key);
      drafts.set(
        key,
        same
          ? {
              ...same,
              proposals: [...new Set([...same.proposals, ...email.proposals])],
              lines: [...same.lines, ...email.lines],
            }
          : email,
      );
    }
  }
  return [...drafts.values()];
}

/** The latest PO number for each part, to show on the email. Prices are never included. */
export const lastPoNumbers = (pos: PartPo[]) => {
  const latest = new Map<string, PartPo>();
  for (const po of pos) {
    const key = po.partNumber.toUpperCase();
    if (!latest.has(key) || latest.get(key)!.poDate < po.poDate) latest.set(key, po);
  }
  return latest;
};

/** Hands each email to the computer's mail app as an unsent message. A person presses Send. */
export async function openInOutlook(
  drafts: Draft[],
  rules: SourcingRules,
  lastPos: PartPo[] | null,
) {
  const latest = lastPoNumbers(lastPos ?? []);
  for (const [index, draft] of drafts.entries()) {
    const { filename, content } = rfqEml(
      {
        ...draft,
        lines: draft.lines.map((line) => ({
          ...line,
          lastPo: latest.get(line.partNumber.toUpperCase())?.poNumber ?? "",
        })),
      },
      rules,
    );
    // Browsers drop files handed over in the same instant.
    if (index) await new Promise((resolve) => window.setTimeout(resolve, 350));
    downloadContent(filename, content, "message/rfc822");
  }
}
