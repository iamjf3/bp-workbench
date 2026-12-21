"use client";

import { initials } from "@/shared/initials";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { ActionResult, Workspace } from "@/shared/contracts";
import { watchForChanges } from "@/shared/live";
import { refreshTracker, TrackerWorkspace } from "@/tracker/tracker-workspace";
import {
  InboxPage,
  ProposalList,
  ProposalWorkspace,
  QuotesPage,
  RfqPage,
  SuppliersPage,
} from "./workspace-pages";
import { WorkspaceDialogs, type DialogState } from "./workspace-dialogs";
import { PeoplePage } from "./people";
import { DataSourcesPage } from "./data-sources";
import { SourcingRulesPage } from "./sourcing-rules";
import { SlideGroup } from "./motion";
import { go, NAVIGATION, useLocation, type NavItem, type View } from "./navigation";
import { BrandLockup, BrandMark, Icon } from "./ui";

/** How often an open page asks whether anyone saved something. */

export type Act = (action: string, payload: Record<string, unknown>) => Promise<ActionResult>;
export type PageProps = {
  data: Workspace;
  act: Act;
  open: (dialog: DialogState) => void;
  openProposal: (id: string, bomId?: string) => void;
  /** Opens the proposal's card in the tracker. */
  openCard: (id: string) => void;
  /** Opens an action item on the board. */
  openTask: (id: string) => void;
};

/** Today, such as "Monday, December 21, 2026". Follows midnight on a page left open. */
function Today() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <time className="topbar-date" dateTime={now.toLocaleDateString("en-CA")}>
      {now.toLocaleDateString("en-US", {
        weekday: "long",
        month: "long",
        day: "numeric",
        year: "numeric",
      })}
    </time>
  );
}

/** The page list, with a marker that slides to the current page. */
function Navigation({
  view,
  manager,
  onSelect,
}: {
  view: View;
  manager: boolean;
  onSelect: (view: View) => void;
}) {
  const nav = useRef<HTMLElement>(null);
  const [marker, setMarker] = useState<{ top: number; height: number } | null>(null);
  const [animate, setAnimate] = useState(false);
  useLayoutEffect(() => {
    const measure = () => {
      const active = nav.current?.querySelector<HTMLElement>(".nav-item.active");
      setMarker(active ? { top: active.offsetTop, height: active.offsetHeight } : null);
    };
    measure();
    // Item heights change when fonts load and between screen sizes.
    const observer = new ResizeObserver(measure);
    if (nav.current) observer.observe(nav.current);
    return () => observer.disconnect();
  }, [view, manager]);
  const item = ({ id, label, icon }: NavItem, section: string) => (
    <button
      key={id}
      type="button"
      data-section={section}
      className={`nav-item${view === id ? " active" : ""}`}
      aria-current={view === id ? "page" : undefined}
      onClick={() => {
        setAnimate(true);
        onSelect(id);
      }}
    >
      <Icon name={icon} />
      <span>{label}</span>
    </button>
  );
  return (
    <nav ref={nav} aria-label="Workspace">
      <span
        className={`nav-indicator${animate ? "" : " no-anim"}`}
        data-section={
          NAVIGATION.find((section) => section.items.some((entry) => entry.id === view))?.title
        }
        aria-hidden="true"
        style={
          marker
            ? { transform: `translateY(${marker.top}px)`, height: marker.height }
            : { display: "none" }
        }
      />
      {NAVIGATION.map((section) => [
        <div className="sidebar-caption" data-section={section.title} key={section.title}>
          {section.title}
        </div>,
        ...section.items
          .filter((entry) => manager || !entry.managerOnly)
          .map((entry) => item(entry, section.title)),
      ])}
    </nav>
  );
}

function SectionTabs({
  item,
  view,
  onSelect,
}: {
  item: NavItem;
  view: View;
  onSelect: (view: View) => void;
}) {
  return (
    <nav className="section-tabs" aria-label={item.label}>
      <SlideGroup active={view} variant="underline" className="workspace-tabs">
        {item.tabs?.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            data-active={view === id}
            aria-current={view === id ? "page" : undefined}
            onClick={() => onSelect(id)}
          >
            {label}
          </button>
        ))}
      </SlideGroup>
    </nav>
  );
}

export function Workbench() {
  const router = useRouter();
  const [data, setData] = useState<Workspace | null>(null);
  const [loadError, setLoadError] = useState("");
  const { view, menuItem, proposalId, bomId, trackerPage } = useLocation();
  const [card, setCard] = useState<{ id: string; task?: boolean } | null>(null);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  // An open form keeps the data it opened with. Saving it after someone else changed the record is
  // then refused with a conflict, instead of quietly overwriting their change.
  const [dialogData, setDialogData] = useState<Workspace | null>(null);
  const [message, setMessage] = useState("");
  const [mobileMenu, setMobileMenu] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const reload = useCallback(
    async (signal?: AbortSignal) => {
      const response = await fetch("/api/workspace", {
        credentials: "same-origin",
        cache: "no-store",
        signal,
      });
      if (response.status === 401) {
        router.replace("/login");
        return;
      }
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(result?.message || "The workspace could not be loaded.");
      }
      setData(await response.json());
      setLoadError("");
    },
    [router],
  );
  useEffect(() => {
    const controller = new AbortController();
    void reload(controller.signal).catch((cause) => {
      if (cause.name !== "AbortError")
        setLoadError(cause instanceof Error ? cause.message : "Unable to load your workspace.");
    });
    return () => controller.abort();
  }, [reload]);
  const latest = useRef(data);
  useEffect(() => {
    latest.current = data;
  }, [data]);
  const openDialog = useCallback((next: DialogState) => {
    setDialogData(latest.current);
    setDialog(next);
  }, []);
  const closeDialog = useCallback(() => {
    setDialog(null);
    setDialogData(null);
  }, []);
  // Other people's saves appear without pressing Refresh. The tracker pages follow on their own.
  const seen = data?.changes;
  useEffect(() => {
    if (trackerPage || seen === undefined) return;
    let busy = false;
    const check = async () => {
      if (busy) return;
      busy = true;
      try {
        const response = await fetch("/api/changes", {
          credentials: "same-origin",
          cache: "no-store",
        });
        if (response.status === 401) return router.replace("/login");
        if (!response.ok) return;
        const { changes } = (await response.json()) as { changes: string };
        if (changes !== seen) await reload();
      } catch {
        // Offline for a moment: the next check tries again.
      } finally {
        busy = false;
      }
    };
    return watchForChanges(() => void check());
  }, [trackerPage, seen, reload, router]);
  const act: Act = async (action, payload) => {
    const response = await fetch("/api/actions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ action, payload }),
    });
    const result: ActionResult = await response.json().catch(() => ({
      ok: false,
      message: "The server returned an unexpected response. Refresh before trying again.",
    }));
    if (response.status === 401) {
      router.replace("/login");
      throw new Error("Your session has ended. Choose who you are again.");
    }
    if (!response.ok || !result.ok) {
      if (response.status === 409) await reload();
      throw new Error(result.message || "The change could not be saved.");
    }
    // Success is shown only after the durable action AND the refreshed shared state.
    try {
      await reload();
    } catch {
      throw new Error(
        "Your change was saved, but the updated workspace could not be loaded. Refresh before retrying.",
      );
    }
    if (trackerPage) void refreshTracker();
    setMessage(result.message);
    return result;
  };
  async function refresh() {
    setRefreshing(true);
    try {
      await reload();
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : "Refresh failed.");
    } finally {
      setRefreshing(false);
    }
  }
  const signedOut = useCallback(() => router.replace("/login"), [router]);
  // The tracker saves on its own; the rest of the workspace then catches up.
  const follow = useCallback(() => void reload().catch(() => undefined), [reload]);
  const openProposal = useCallback((id: string, selectedBom?: string) => {
    go("proposals", id, ...(selectedBom ? [selectedBom] : []));
    setMobileMenu(false);
    window.scrollTo({ top: 0, behavior: "instant" });
  }, []);
  const editProposal = useCallback(
    (id: string) => openDialog({ type: "proposal", proposalId: id }),
    [openDialog],
  );
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(""), 6000);
    return () => window.clearTimeout(timer);
  }, [message]);
  function navigate(next: View) {
    go(next);
    setCard(null);
    setMessage("");
    setMobileMenu(false);
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  function openCard(id: string) {
    setCard({ id });
    go("tracker");
  }
  function openTask(id: string) {
    setCard({ id, task: true });
    go("board");
  }
  async function logout() {
    try {
      const response = await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "same-origin",
      });
      if (!response.ok) throw new Error("Unable to switch person. Please try again.");
      router.replace("/login");
      router.refresh();
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : "Switching person failed.");
    }
  }
  if (!data)
    return (
      <main className="loading-page">
        <BrandMark />
        <h1>B&amp;P Workbench</h1>
        {loadError ? (
          <>
            <div className="notice error" role="alert">
              {loadError}
            </div>
            <button className="button primary" onClick={() => void refresh()} type="button">
              Try again
            </button>
          </>
        ) : (
          <p role="status">Opening your shared workspace…</p>
        )}
      </main>
    );
  const props: PageProps = { data, act, open: openDialog, openProposal, openCard, openTask };
  const proposal = data.proposals.find((row) => row.id === proposalId);
  const bom = data.boms.find((row) => row.id === bomId);
  const unread = data.notifications.filter((row) => !row.read).length;
  const manager = data.user.role === "MANAGER";
  const tabs = menuItem?.tabs ? (
    <SectionTabs item={menuItem} view={view} onSelect={navigate} />
  ) : null;
  return (
    <div className="app-shell">
      <a
        className="skip-link"
        href="#main-content"
        onClick={(event) => {
          // The address after # names the page, so move the focus without changing it.
          event.preventDefault();
          document.getElementById("main-content")?.focus();
        }}
      >
        Skip to content
      </a>
      <header className="topbar">
        <button
          className="icon-button menu-button"
          type="button"
          aria-label={mobileMenu ? "Close navigation" : "Open navigation"}
          aria-expanded={mobileMenu}
          onClick={() => setMobileMenu((value) => !value)}
        >
          <Icon name={mobileMenu ? "close" : "menu"} />
        </button>
        <Link
          className="brand"
          href="/"
          prefetch={false}
          onClick={(event) => {
            event.preventDefault();
            navigate("overview");
          }}
        >
          <BrandLockup />
        </Link>
        <Today />
        <div className="topbar-actions">
          <button
            className="button secondary compact"
            onClick={() => void refresh()}
            disabled={refreshing}
            type="button"
          >
            {refreshing ? "Refreshing…" : "Refresh"}
          </button>
          <button
            className="topbar-inbox icon-button"
            type="button"
            aria-label={`Inbox, ${unread} unread`}
            aria-current={view === "inbox" ? "page" : undefined}
            onClick={() => navigate("inbox")}
          >
            <Icon name="inbox" />
            {unread ? <span className="notification-dot" /> : null}
          </button>
          <div className="user-summary">
            <span className="avatar" style={{ background: data.colors[data.user.id] }}>
              {initials(data.user.name)}
            </span>
            <span>
              <strong>{data.user.name}</strong>
              <small>
                {data.user.teamRole} {manager ? "Manager" : "Analyst"}
              </small>
            </span>
            {data.identityMode === "choose" ? (
              <button
                className="icon-button"
                onClick={() => void logout()}
                type="button"
                aria-label="Switch person"
                title="Switch person"
              >
                <Icon name="logout" size={18} />
              </button>
            ) : null}
          </div>
        </div>
      </header>
      <aside className={`sidebar${mobileMenu ? " is-open" : ""}`} aria-label="Workspace navigation">
        <Navigation view={menuItem?.id ?? view} manager={manager} onSelect={navigate} />
        <div className="sidebar-bottom">
          <div className="local-boundary">
            <Icon name="shield" size={17} />
            <span>
              Shared team workspace
              <br />
              <small>You send RFQs from Outlook</small>
            </span>
          </div>
        </div>
      </aside>
      {mobileMenu ? (
        <button
          type="button"
          className="sidebar-scrim"
          onClick={() => setMobileMenu(false)}
          aria-label="Close navigation menu"
        />
      ) : null}
      {message ? (
        <div className="save-message" role="status">
          <Icon name="check" size={18} />
          {message}
          <button
            className="icon-button"
            type="button"
            aria-label="Dismiss notification"
            onClick={() => setMessage("")}
          >
            <Icon name="close" size={16} />
          </button>
        </div>
      ) : null}
      {trackerPage ? (
        <main id="main-content" className="main-content is-tracker" tabIndex={-1}>
          {tabs}
          <TrackerWorkspace
            data={data}
            openProposal={openProposal}
            editProposal={editProposal}
            card={card}
            onChanged={follow}
            onSignedOut={signedOut}
          />
        </main>
      ) : (
        <main id="main-content" className={`main-content view-${view}`} tabIndex={-1}>
          {tabs}
          {loadError ? (
            <div className="notice error" role="alert">
              {loadError}
            </div>
          ) : null}
          {view === "proposals" ? (
            proposal ? (
              <ProposalWorkspace
                {...props}
                proposal={proposal}
                selectedBom={bom}
                onSelectBom={(id) => go("proposals", proposal.id, id)}
                onBack={() => go("proposals")}
              />
            ) : (
              <ProposalList {...props} />
            )
          ) : null}
          {view === "rfqs" ? <RfqPage {...props} /> : null}
          {view === "quotes" ? <QuotesPage {...props} /> : null}
          {view === "suppliers" ? <SuppliersPage {...props} /> : null}
          {view === "inbox" ? <InboxPage {...props} /> : null}
          {view === "people" && manager ? <PeoplePage {...props} /> : null}
          {view === "data" ? <DataSourcesPage /> : null}
          {view === "sourcing" ? <SourcingRulesPage {...props} /> : null}
        </main>
      )}
      {dialog ? (
        <WorkspaceDialogs
          data={dialogData ?? data}
          dialog={dialog}
          act={act}
          onClose={closeDialog}
        />
      ) : null}
    </div>
  );
}
