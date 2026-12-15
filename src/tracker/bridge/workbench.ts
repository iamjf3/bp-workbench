import { useSyncExternalStore } from "react";
import type { Workspace } from "@/shared/contracts";
import type { Employee } from "../app/domain/types";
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
