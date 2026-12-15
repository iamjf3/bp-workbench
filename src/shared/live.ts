/**
 * How often open pages ask the server whether anyone saved something.
 *
 * Each check is a database query, and free hosting plans count queries per day, so pages check
 * every 15 seconds and stop while nobody is using them: when the tab is hidden, or after five
 * minutes without a key press, click, scroll or touch. Using the page again checks at once.
 */
export const LIVE_MS = 15_000;
export const IDLE_MS = 5 * 60_000;

const ACTIVITY = ["pointerdown", "keydown", "wheel", "touchstart", "focus"] as const;

/** Calls `check` on that schedule. Returns a function that stops it. */
export function watchForChanges(
  check: () => void,
  { every = LIVE_MS, idleAfter = IDLE_MS, now = () => Date.now() } = {},
): () => void {
  let lastActive = now();
  let paused = false;
  const visible = () => document.visibilityState === "visible";
  const tick = () => {
    if (!visible()) return;
    if (now() - lastActive >= idleAfter) {
      paused = true;
      return;
    }
    check();
  };
  const active = () => {
    lastActive = now();
    if (paused && visible()) {
      paused = false;
      check();
    }
  };
  const shown = () => {
    if (!visible()) return;
    lastActive = now();
    paused = false;
    check();
  };
  const timer = setInterval(tick, every);
  for (const name of ACTIVITY) window.addEventListener(name, active, { passive: true });
  document.addEventListener("visibilitychange", shown);
  return () => {
    clearInterval(timer);
    for (const name of ACTIVITY) window.removeEventListener(name, active);
    document.removeEventListener("visibilitychange", shown);
  };
}
