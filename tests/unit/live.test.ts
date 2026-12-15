import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { IDLE_MS, LIVE_MS, watchForChanges } from "@/shared/live";

/** Just enough of a browser page for the change checks: events and whether the tab shows. */
function fakePage() {
  const listeners = new Map<string, Set<() => void>>();
  const target = {
    addEventListener: (name: string, fn: () => void) => {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name)!.add(fn);
    },
    removeEventListener: (name: string, fn: () => void) => listeners.get(name)?.delete(fn),
  };
  const page = { visibilityState: "visible", ...target };
  vi.stubGlobal("window", target);
  vi.stubGlobal("document", page);
  return {
    fire: (name: string) => listeners.get(name)?.forEach((fn) => fn()),
    hide: () => (page.visibilityState = "hidden"),
    show: () => (page.visibilityState = "visible"),
    count: () => [...listeners.values()].reduce((n, set) => n + set.size, 0),
  };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("checks every 15 seconds while the page is in use", () => {
  fakePage();
  const check = vi.fn();
  const stop = watchForChanges(check);
  vi.advanceTimersByTime(LIVE_MS * 4);
  expect(check).toHaveBeenCalledTimes(4);
  stop();
  vi.advanceTimersByTime(LIVE_MS * 4);
  expect(check).toHaveBeenCalledTimes(4);
});

it("stops after five minutes without use and checks again at once when someone returns", () => {
  const page = fakePage();
  const check = vi.fn();
  const stop = watchForChanges(check);
  vi.advanceTimersByTime(IDLE_MS + LIVE_MS * 10);
  const whileIdle = check.mock.calls.length;
  expect(whileIdle).toBe(IDLE_MS / LIVE_MS - 1);
  vi.advanceTimersByTime(LIVE_MS * 20);
  expect(check).toHaveBeenCalledTimes(whileIdle);
  page.fire("pointerdown");
  expect(check).toHaveBeenCalledTimes(whileIdle + 1);
  vi.advanceTimersByTime(LIVE_MS);
  expect(check).toHaveBeenCalledTimes(whileIdle + 2);
  stop();
  expect(page.count()).toBe(0);
});

it("doesn't check while the tab is hidden, and checks when it shows again", () => {
  const page = fakePage();
  const check = vi.fn();
  const stop = watchForChanges(check);
  page.hide();
  vi.advanceTimersByTime(LIVE_MS * 6);
  expect(check).not.toHaveBeenCalled();
  page.show();
  page.fire("visibilitychange");
  expect(check).toHaveBeenCalledTimes(1);
  stop();
});
