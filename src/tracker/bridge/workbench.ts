import { useSyncExternalStore } from "react";
import type { Workspace } from "@/shared/contracts";
import type { ActionTask, Agreement, AltSource, Employee, Proposal } from "../app/domain/types";
import { UNASSIGNED_ID } from "./protocol";

/** What the tracker's screens can use from the workbench around them. */
export type WorkbenchContext = {
  data: Workspace;
  openProposal: (id: string) => void;
  editProposal: (id: string) => void;
};

let context: WorkbenchContext | null = null;
const listeners = new Set<() => void>();

export function setWorkbench(next: WorkbenchContext | null) {
  context = next;
  listeners.forEach((listener) => listener());
}

/** Who can be given a new proposal: anyone by a manager, or yourself or nobody yet by an analyst. */
export function possibleOwners(people: Employee[]): Employee[] {
  const user = context?.data.user;
  return people.filter(
    ({ id, active }) =>
      id === UNASSIGNED_ID || (active && (user?.role === "MANAGER" || id === user?.id)),
  );
}
/** The owner a new action starts with: the one asked for if possible, otherwise the person signed in. */
export function defaultOwner(wanted?: string): string | undefined {
  return wanted ?? context?.data.user.id;
}

/**
 * Why the signed-in person can't delete a record, or null if they can. The server applies the same
 * rules; this only keeps a button from offering what it would refuse.
 */
export function whyNotDelete(
  record:
    | { kind: "proposal"; value: Proposal }
    | { kind: "task"; value: ActionTask & { createdById?: string } }
    | { kind: "agreement"; value: Agreement & { createdById?: string } }
    | { kind: "source"; value: AltSource & { createdById?: string } },
): string | null {
  const data = context?.data;
  if (!data) return null;
  const me = data.user.id;
  const manager = data.user.role === "MANAGER";
  if (record.kind === "proposal") {
    const p = record.value;
    if (data.boms.some((bom) => bom.proposalId === p.id))
      return "It has BOMs, so it can’t be deleted. Complete it instead.";
    if (!manager && p.assigneeId !== me) return "Only its owner or a manager can delete it.";
    return null;
  }
  if (record.kind === "task") {
    const t = record.value;
    if (!manager && ![t.createdById, t.assigneeId, ...t.collaboratorIds].includes(me))
      return "Only the people on it or a manager can delete it.";
    return null;
  }
  if (record.kind === "source") {
    if (!manager && record.value.createdById !== me)
      return "Only the person who added it or a manager can delete it.";
    return null;
  }
  const a = record.value;
  const on = [a.owner, ...a.collaborators].some((who) => who.employeeId === me);
  if (!manager && !on && a.createdById !== me)
    return "Only the people on it or a manager can delete it.";
  const prices = data.quotes.filter((quote) => quote.agreementId === a.id).length;
  if (prices)
    return `${prices} recorded price${prices === 1 ? " uses" : "s use"} it, so it can’t be deleted. Set its expiration date instead.`;
  return null;
}

export function useWorkbench(): WorkbenchContext | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => context,
    () => null,
  );
}
