import { useLocation } from "@tanstack/solid-router";
import { untrack } from "solid-js";

export interface OpenedEntry {
  index: number;
  /** For lists that change while the player is away (see `returnIndex`). */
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

/**
 * Where a list of cards starts for a player who comes back: on the opened card, on the new one if they added it, or
 * on the one that took its place if it's gone.
 */
export function returnIndex(cards: { id: string; add?: boolean }[], opened: OpenedEntry): number {
  const index = cards.findIndex((card) => card.id === opened.id);
  if (index < 0) return opened.index;
  // New cards go before the "add" cards and push them back.
  if (cards[index]!.add && index > opened.index) return cards.findIndex((card) => card.add) - 1;
  return index;
}

const trail = createTrail();

/** For the list a screen consists of: where it starts when the player comes back to it. */
export function useOpenedEntry() {
  const location = useLocation();
  // Its own path, kept: while the screen leaves, the location is the next one's.
  const screen = untrack(() => location().pathname);
  return { start: trail.arrive(screen), open: (entry: OpenedEntry) => trail.open(screen, entry) };
}
