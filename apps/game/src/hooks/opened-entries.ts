import { useLocation } from "@tanstack/solid-router";
import { untrack } from "solid-js";

export interface OpenedEntry {
  index: number;
  /** For lists that change while the player is away. */
  id?: string;
}

/**
 * The way to the current screen: which entry was opened on each screen before it. A screen that's on it already
 * was returned to, however that happened (back, saving, deleting), and what came after it is over.
 */
export function createTrail() {
  let trail: { screen: string; entry: OpenedEntry }[] = [];

  return {
    /** A screen shows: the entry that was opened on it, or undefined if it's new on the way. */
    arrive(screen: string): OpenedEntry | undefined {
      const index = trail.findIndex((step) => step.screen === screen);
      if (index < 0) return undefined;
      trail = trail.slice(0, index + 1);
      return trail[index]!.entry;
    },
    open(screen: string, entry: OpenedEntry) {
      const index = trail.findIndex((step) => step.screen === screen);
      trail = [...(index < 0 ? trail : trail.slice(0, index)), { screen, entry }];
    },
  };
}

/** Where a list of cards starts for a player who comes back: on the opened card, or on what took its place if it's gone. */
export function returnIndex(cards: { id: string }[], opened: OpenedEntry): number {
  const index = cards.findIndex((card) => card.id === opened.id);
  return index < 0 ? opened.index : index;
}

/**
 * Where a menu starts for a player who comes back: on the opened entry, or at the top if it's gone. Not on what took
 * its place: that's "Restart" where "Start" was, once a party game is running.
 */
export function returnPosition(labels: (string | undefined)[], opened: OpenedEntry): number | undefined {
  if (opened.id === undefined) return opened.index;
  const position = labels.indexOf(opened.id);
  return position < 0 ? undefined : position;
}

const trail = createTrail();

/** For the list a screen consists of: where it starts when the player comes back to it. */
export function useOpenedEntry() {
  const location = useLocation();
  // Its own path, kept: while the screen leaves, the location is the next one's.
  const screen = untrack(() => location().pathname);
  return { start: trail.arrive(screen), open: (entry: OpenedEntry) => trail.open(screen, entry) };
}
