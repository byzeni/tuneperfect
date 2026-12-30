/** `YT.PlayerState`: really advancing, not just asked to. */
export const YT_PLAYING = 1;
export const YT_PAUSED = 2;

/** Longer than YouTube usually takes to start. After this the song goes on without: it then starts with a delay. */
const START_TIMEOUT_MS = 5000;
const PAUSE_TIMEOUT_MS = 500;

export interface PreloadablePlayer {
  /** Asks the video to play without the song starting. */
  warmUp(): void;
  pause(): void;
  seekTo(time: number): void;
  setMuted(muted: boolean): void;
  /** Resolves once the player is in `state`, has failed (or is gone), or `timeoutMs` have passed. */
  waitFor(state: number, timeoutMs: number): Promise<"reached" | "failed" | "timeout">;
}

/**
 * Plays a YouTube video unheard for a moment and puts it back to `position`. It then starts within a few
 * milliseconds instead of more than half a second, so the song begins when the round does. `false` if the player failed.
 */
export async function preload(
  player: PreloadablePlayer,
  { position, audible }: { position: number; audible: boolean },
): Promise<boolean> {
  if (audible) player.setMuted(true);
  player.warmUp();
  const started = await player.waitFor(YT_PLAYING, START_TIMEOUT_MS);
  if (started === "failed") return false;

  player.pause();
  // Still playing on for a moment: a position from then mustn't come after the one set here.
  if (started === "reached" && (await player.waitFor(YT_PAUSED, PAUSE_TIMEOUT_MS)) === "failed") return false;
  player.seekTo(position);
  if (audible) player.setMuted(false);
  return true;
}
