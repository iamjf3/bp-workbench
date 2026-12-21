"use client";

import "./tracker.css";
import "./workbench.css";
import { useEffect, useRef, useState } from "react";
import { setWorkbench, type WorkbenchContext } from "./bridge/workbench";

type Runtime = typeof import("./runtime");
let runtime: Runtime | null = null;

/** Tells an open tracker that something was saved elsewhere in the workbench. */
export const refreshTracker = () => runtime?.refreshTracker();

/** The tracker's current page. Its address decides which one, as in the tracker itself. */
export function TrackerWorkspace({
  data,
  openProposal,
  editProposal,
  card,
  onChanged,
  onSignedOut,
}: WorkbenchContext & {
  /** Opens this proposal's card once the tracker is ready. A new object opens it again. */
  card: { id: string; task?: boolean } | null;
  onChanged: () => void;
  onSignedOut: () => void;
}) {
  const [tracker, setTracker] = useState<Runtime | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // The workspace is replaced on every refresh; the tracker restarts only for a different person.
  const { id: userId } = data.user;
  const user = useRef(data.user);
  useEffect(() => {
    user.current = data.user;
    setWorkbench({ data, openProposal, editProposal });
  }, [data, openProposal, editProposal]);

  useEffect(() => {
    let current = true;
    let stop: (() => void) | undefined;
    const title = document.title;
    void (async () => {
      try {
        const loaded = await import("./runtime");
        await loaded.openTracker(user.current, { onChanged, onSignedOut });
        if (!current) return;
        runtime = loaded;
        stop = loaded.watchTracker();
        setTracker(loaded);
      } catch {
        if (current) setError(true);
      }
    })();
    return () => {
      current = false;
      stop?.();
      document.title = title;
    };
  }, [userId, onChanged, onSignedOut, attempt]);

  useEffect(() => {
    if (tracker && card)
      void (card.task ? tracker.showTask(card.id) : tracker.showProposal(card.id));
  }, [tracker, card]);

  if (tracker)
    return (
      <div className="bpt bpt-embedded">
        <tracker.App />
      </div>
    );
  return (
    <div className="bpt">
      {error ? (
        <div className="loading" role="alert">
          <p>The tracker could not be loaded. Nothing was changed.</p>
          <button
            type="button"
            className="btn btn-secondary btn-md"
            onClick={() => {
              setError(false);
              setAttempt((value) => value + 1);
            }}
          >
            Try again
          </button>
        </div>
      ) : (
        <div className="loading" role="status">
          <div className="loading-bar" />
          Loading the tracker…
        </div>
      )}
    </div>
  );
}
