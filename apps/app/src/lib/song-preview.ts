import { SONG_PREVIEW_FEATURE } from "@tuneperfect/webrtc/contracts/game";
import { type Accessor, createContext, createEffect, createSignal, onCleanup, untrack } from "solid-js";

import { t } from "~/lib/i18n";
import { notify } from "~/lib/toast";
import type { GameConnection } from "~/lib/webrtc/game-connection";
import { connectionStore } from "~/stores/connection";

/** An empty sound. Browsers only let a page start sound from a tap, and the preview arrives after it. */
const SILENCE = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";

interface CurrentPreview {
  songId: string;
  status: "loading" | "playing";
}

/** Safari doesn't play data URLs reliably. */
function toBlob(dataUrl: string) {
  const [head, data] = dataUrl.split(",", 2);
  const bytes = Uint8Array.from(atob(data!), (char) => char.charCodeAt(0));
  return new Blob([bytes], { type: head!.slice("data:".length).replace(/;base64$/, "") });
}

/**
 * Plays a few seconds of a song on this phone, one at a time. The game sends them (`songs.preview`), so the phone never
 * asks anyone else for them. Create it once per lobby. `micActive`: this phone is a microphone, which would hear it.
 */
export function createSongPreview(connection: GameConnection, micActive: Accessor<boolean>) {
  // Also cleared while a song's row is taken down, which Solid only allows for signals that opt in.
  const [current, setCurrent] = createSignal<CurrentPreview | undefined>(undefined, { ownedWrite: true });
  let audio: HTMLAudioElement | undefined;
  let objectUrl: string | undefined;
  /** The latest tap: an answer to an earlier one comes too late. */
  let turn = 0;

  const silence = () => {
    turn++;
    audio?.pause();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = undefined;
  };
  const stop = () => {
    silence();
    setCurrent(undefined);
  };

  const available = () => !!connection.features()?.includes(SONG_PREVIEW_FEATURE) && !micActive();

  async function start(songId: string) {
    const game = connection.client();
    if (!game || !available()) return;
    silence();
    const mine = turn;
    setCurrent({ songId, status: "loading" });
    // Before anything is awaited, and always the same element: it's the one the tap unlocks.
    if (!audio) {
      audio = new Audio();
      audio.addEventListener("ended", () => objectUrl && stop());
    }
    audio.src = SILENCE;
    void audio.play().catch(() => {});

    try {
      const { dataUrl } = await game.songs.preview({ songId });
      const clip = dataUrl && toBlob(dataUrl);
      if (mine !== turn) return;
      if (!clip) throw new Error("Nothing to play");
      objectUrl = URL.createObjectURL(clip);
      audio.src = objectUrl;
      await audio.play();
      if (mine === turn) setCurrent({ songId, status: "playing" });
    } catch (error) {
      if (mine !== turn) return;
      console.debug("[Preview] Nothing to hear:", error);
      stop();
      notify({ message: t("songs.noPreview"), intent: "info" });
    }
  }

  // The microphone would hear it, and nobody listens to a page in the background or without its game.
  createEffect(
    () => micActive() || !connectionStore.visible() || !connection.client(),
    (quiet) => {
      if (quiet && untrack(current)) stop();
    },
  );
  onCleanup(silence);

  return {
    available,
    current,
    toggle: (songId: string) => {
      if (untrack(current)?.songId === songId) stop();
      else void start(songId);
    },
    /** Stops `songId` when it's the one playing: its row is gone, and with it the button to stop it. */
    leave: (songId: string) => {
      if (untrack(current)?.songId === songId) stop();
    },
  };
}

export const SongPreviewContext = createContext<ReturnType<typeof createSongPreview>>();
