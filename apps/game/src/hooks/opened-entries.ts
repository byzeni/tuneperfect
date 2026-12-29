import { useLocation } from "@tanstack/solid-router";
import { untrack } from "solid-js";

/**
 * The way to the current screen: which entry was opened on each screen before it. A screen that's on it already
 * was returned to, however that happened (back, saving, deleting), and what came after it is over.
 */
export function createTrail() {
  let trail: { screen: string; entry: number }[] = [];

  return {
    /** A screen shows: the entry that was opened on it, or undefined if it's new on the way. */
    arrive(screen: string): number | undefined {
      const index = trail.findIndex((step) => step.screen === screen);
      if (index < 0) return undefined;
      trail = trail.slice(0, index + 1);
      return trail[index]!.entry;
    },
    open(screen: string, entry: number) {
      const index = trail.findIndex((step) => step.screen === screen);
      trail = [...(index < 0 ? trail : trail.slice(0, index)), { screen, entry }];
    },
  };
}

const trail = createTrail();

/** For the list a screen consists of: where it starts when the player comes back to it. */
export function useOpenedEntry() {
  const location = useLocation();
  // Its own path, kept: while the screen leaves, the location is the next one's.
  const screen = untrack(() => location().pathname);
  return { start: trail.arrive(screen), open: (entry: number) => trail.open(screen, entry) };
}
