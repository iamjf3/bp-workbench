import { useEffect, useSyncExternalStore } from "react";
import { isTrackerPage, TRACKER_PAGES, type TrackerPage } from "@/tracker/pages";

const WORK_VIEWS = [
  "proposals",
  "rfqs",
  "quotes",
  "suppliers",
  "inbox",
  "people",
  "data",
  "sourcing",
] as const;
export type WorkView = (typeof WORK_VIEWS)[number];
export type View = WorkView | TrackerPage;
type PageLink = { id: View; label: string };
export type NavItem = PageLink & { icon: string; managerOnly?: boolean; tabs?: PageLink[] };

const tracker = (id: TrackerPage) => TRACKER_PAGES.find((page) => page.id === id)!;

export const NAVIGATION: { title: string; items: NavItem[] }[] = [
  {
    title: "Work",
    items: [
      tracker("overview"),
      { id: "proposals", label: "Proposals & BOMs", icon: "layers" },
      tracker("tracker"),
      tracker("board"),
    ],
  },
  {
    title: "Sourcing",
    items: [
      { id: "rfqs", label: "RFQs", icon: "send" },
      {
        id: "quotes",
        label: "Quotes & Agreements",
        icon: "quote",
        tabs: [{ id: "quotes", label: "Quotes" }, tracker("ltas")],
      },
      {
        id: "suppliers",
        label: "Suppliers",
        icon: "supplier",
        tabs: [{ id: "suppliers", label: "Suppliers" }, tracker("sources")],
      },
    ],
  },
  {
    title: "Manage",
    items: [
      tracker("analytics"),
      { id: "people", label: "People & Roles", icon: "team", managerOnly: true },
      {
        ...tracker("config"),
        tabs: [
          { id: "config", label: "Configuration" },
          { id: "sourcing", label: "RFQs & Sourcing" },
          { id: "data", label: "Data Sources" },
        ],
      },
    ],
  },
];
const menuItems = NAVIGATION.flatMap((section) => section.items);

/**
 * Each page has its own address (#/board, #/proposals/<id>/<bom>), so reloading, the back button
 * and links work. The tracker reads the rest of its own addresses, such as #/tracker/<type>.
 */
let last = "#/overview";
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
  const hash = useSyncExternalStore(subscribe, currentHash, () => "#/overview");
  const [first, ...rest] = hash.slice(2).split("?")[0].split("/").map(decode);
  useEffect(() => {
    if (first === "team") window.location.replace("#/overview?view=team");
  }, [first]);
  const view = isTrackerPage(first) ? first : (WORK_VIEWS.find((id) => id === first) ?? "overview");
  const menuItem = menuItems.find(
    (item) => item.id === view || item.tabs?.some((tab) => tab.id === view),
  );
  const [proposalId = null, bomId = null] = view === "proposals" ? rest : [];
  return { view, menuItem, proposalId, bomId, trackerPage: isTrackerPage(view) ? view : null };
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
