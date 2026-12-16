import { useSyncExternalStore } from "react";
import { isTrackerPage, TRACKER_PAGES, type TrackerPage } from "@/tracker/pages";

export type WorkView =
  | "dashboard"
  | "proposals"
  | "rfqs"
  | "quotes"
  | "suppliers"
  | "inbox"
  | "team"
  | "people";
export type View = WorkView | TrackerPage;
export type NavItem = { id: View; label: string; icon: string; managerOnly?: boolean };

const tracker = (...ids: TrackerPage[]): NavItem[] =>
  TRACKER_PAGES.filter((page) => ids.includes(page.id)).map((page) => ({ ...page }));

export const NAVIGATION: { title: string; items: NavItem[] }[] = [
  {
    title: "Your workspace",
    items: [
      { id: "dashboard", label: "Dashboard", icon: "home" },
      { id: "proposals", label: "Proposals & BOMs", icon: "layers" },
      { id: "inbox", label: "Inbox", icon: "inbox" },
    ],
  },
  { title: "Tracker", items: tracker("overview", "board", "tracker", "ltas", "analytics") },
  {
    title: "Sourcing",
    items: [
      { id: "rfqs", label: "RFQ by parts", icon: "send" },
      { id: "quotes", label: "Quotes & agreements", icon: "quote" },
      { id: "suppliers", label: "Suppliers", icon: "supplier" },
    ],
  },
  {
    title: "Manage",
    items: [
      { id: "team", label: "Team overview", icon: "team", managerOnly: true },
      { id: "people", label: "People & roles", icon: "settings", managerOnly: true },
      ...tracker("config", "about"),
    ],
  },
];
const WORK_VIEWS = NAVIGATION.flatMap((section) => section.items).map((item) => item.id);

/**
 * Each page has its own address (#/board, #/proposals/<id>/<bom>), so reloading, the back button
 * and links work. The tracker reads the rest of its own addresses, such as #/tracker/<type>.
 */
let last = "#/dashboard";
function currentHash() {
  // Anything else, such as a link to a heading, stays on the current page.
  if (window.location.hash.startsWith("#/")) last = window.location.hash;
  return last;
}
function subscribe(listener: () => void) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

export function useLocation() {
  const hash = useSyncExternalStore(subscribe, currentHash, () => "#/dashboard");
  const [first, ...rest] = hash.slice(2).split("?")[0].split("/").map(decode);
  const view = WORK_VIEWS.find((id) => id === first) ?? "dashboard";
  const [proposalId = null, bomId = null] = view === "proposals" ? rest : [];
  return { view, proposalId, bomId, trackerPage: isTrackerPage(view) ? view : null };
}

function decode(part: string) {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

export function go(...path: string[]) {
  const hash = `#/${path.map(encodeURIComponent).join("/")}`;
  if (window.location.hash !== hash) window.location.hash = hash;
}
