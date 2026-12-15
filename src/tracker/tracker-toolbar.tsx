import { store, useStore } from "./app/state/store";
import { setUI, toast, useUI } from "./app/state/ui";
import { IconPlus, IconSearch, IconUndo } from "./app/ui/icons";
import { Button, cx } from "./app/ui/primitives";
import { useWorkbench } from "./bridge/workbench";

/** The tracker's own actions, in a bar under the workbench's header. */
export function TrackerToolbar() {
  const saveState = useStore((s) => s.saveState);
  const canUndo = useStore((s) => s.canUndo);
  const live = useStore((s) => s.live);
  const page = useUI((s) => s.route.path[0]);
  const analyst = useWorkbench()?.data.user.role === "ANALYST";
  const status =
    live === "offline"
      ? "Can’t reach the server. Your changes are sent when the connection returns."
      : live === "connecting"
        ? "Connecting to the shared workspace…"
        : saveState === "saving"
          ? "Saving…"
          : "Saved. Changes from your team appear within a few seconds.";
  const dot =
    live === "offline"
      ? "is-error"
      : live === "connecting" || saveState === "saving"
        ? "is-saving"
        : "";
  return (
    <>
      <div className="tracker-toolbar" role="toolbar" aria-label="Tracker actions">
        <button
          type="button"
          className="search-trigger"
          onClick={() => setUI({ searchOpen: true })}
          aria-label="Search tracker proposals"
        >
          <IconSearch size={16} />
          <span>Search B&amp;P, part, notes</span>
          <kbd>⌘K</kbd>
        </button>
        <span className={cx("save-dot", dot)} data-tip={status} role="status" aria-label={status} />
        <div className="tracker-toolbar-actions">
          <button
            type="button"
            className="top-icon"
            disabled={!canUndo}
            onClick={() => {
              const label = store.undo();
              if (label) toast(`Undid: ${label}`);
            }}
            aria-label="Undo last change"
            data-tip="Undo (⌘Z)"
          >
            <IconUndo size={18} />
          </button>
          <Button
            variant="primary"
            icon={<IconPlus size={17} />}
            onClick={() => setUI({ newProposal: {} })}
          >
            New Action
          </Button>
        </div>
      </div>
      {live === "offline" ? (
        <p className="tracker-notice is-error" role="alert">
          {status}
        </p>
      ) : page === "config" && analyst ? (
        <p className="tracker-notice">
          These settings are shared by the whole team, so only managers can save changes here. You
          can add tags and change how your own name looks.
        </p>
      ) : page === "about" && analyst ? (
        <p className="tracker-notice">Managers add and edit the update notes on this page.</p>
      ) : null}
    </>
  );
}
