/**
 * Runs the tracker inside the workbench. Loaded on demand (see tracker-workspace), so people who
 * never open it don't download it.
 */
import type { User } from "@/shared/contracts";
import { setLocalUser, store } from "./app/state/store";
import { closeProposal, getUI, navigate, openProposal, setUI, toast } from "./app/state/ui";
import { WorkbenchRepository, type RepositoryEvents } from "./bridge/repository";

export { App } from "./app/App";

let repository: WorkbenchRepository | null = null;
let opened: { userId: string; ready: Promise<void> } | null = null;

/** Loads the shared data, or loads it again when someone else has signed in. */
export function openTracker(user: User, events: Omit<RepositoryEvents, "onRefused">) {
  if (opened?.userId === user.id) return opened.ready;
  void repository?.clear();
  const current = new WorkbenchRepository({
    ...events,
    onRefused: (message) => toast(message, { tone: "error" }),
  });
  repository = current;
  const ready = store.init(current).then(() => {
    const me = store.data.employees.find((person) => person.id === user.id);
    setLocalUser(me?.displayName ?? user.name);
  });
  opened = { userId: user.id, ready };
  ready.catch(() => {
    if (repository === current) opened = null;
  });
  return ready;
}

/** Follows other people's changes, and saves the last edits when the page is left. */
export function watchTracker(): () => void {
  const stop = repository?.watch();
  const save = () => void store.flush();
  const hide = () => document.visibilityState === "hidden" && save();
  const warn = (event: BeforeUnloadEvent) => {
    save();
    if (repository?.hasUnsent && store.getState().live === "offline") event.preventDefault();
  };
  window.addEventListener("pagehide", save);
  window.addEventListener("beforeunload", warn);
  document.addEventListener("visibilitychange", hide);
  return () => {
    save();
    stop?.();
    window.removeEventListener("pagehide", save);
    window.removeEventListener("beforeunload", warn);
    document.removeEventListener("visibilitychange", hide);
    closeProposal();
    setUI({ records: null, newProposal: null, refreshFrom: null, searchOpen: false, toasts: [] });
  };
}

/** Something was saved elsewhere in the workbench. */
export const refreshTracker = () => void repository?.refresh();

/** Opens an action item on the board, such as from an inbox message. */
export async function showTask(id: string) {
  const known = () => store.data.tasks.some((task) => task.id === id);
  if (!known()) await repository?.refresh();
  if (known()) openProposal(id);
  else toast("That action item was deleted.");
}

export async function showProposal(id: string) {
  let card = store.get(id);
  // The tracker may have loaded before this proposal was made: catch up, then open it.
  if (!card && repository) {
    await repository.refresh();
    card = store.get(id);
  }
  if (!card) return;
  if (getUI().route.path[0] === "tracker") navigate(`tracker/${card.category}`);
  openProposal(id);
}
