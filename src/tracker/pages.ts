/** The tracker's pages in the workbench's navigation. The key is also the page's address. */
export const TRACKER_PAGES = [
  { id: "overview", label: "Overview", icon: "grid" },
  { id: "board", label: "Action Item Board", icon: "board" },
  { id: "tracker", label: "Proposal Tracker", icon: "table" },
  // The address stays #/ltas so saved links keep working.
  { id: "ltas", label: "Price agreements", icon: "handshake" },
  { id: "sources", label: "Alternate sources", icon: "supplier" },
  { id: "analytics", label: "Analytics", icon: "chart" },
  { id: "config", label: "Configuration", icon: "settings" },
  { id: "about", label: "About", icon: "info" },
] as const;
export type TrackerPage = (typeof TRACKER_PAGES)[number]["id"];

export const isTrackerPage = (value: string): value is TrackerPage =>
  TRACKER_PAGES.some((page) => page.id === value);
