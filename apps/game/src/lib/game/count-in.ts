import { beatToMs } from "~/lib/ultrastar/bpm";
import { isLocalSong, type Song } from "~/lib/ultrastar/song";

/** How long singers see the first line before they have to sing it. */
const COUNT_IN_MS = 3000;
/** A `#START` this little after a note is meant to be on it: it's often rounded. */
const START_TOLERANCE_MS = 500;

/** Where the song's media starts to play, in ms. A medley's start can lie before the file's. */
export const mediaStartMs = (song: Song) => Math.max(0, (isLocalSong(song) && song.start) || 0);

/**
 * How long the notes move before the media starts, in ms, for the first note of the sung `voices` to come up in
 * time. Usually 0: the song has an intro.
 */
export function countInMs(song: Song, voices: readonly number[]): number {
  const start = mediaStartMs(song);
  let first = Infinity;
  /** Lines from before a `#START` in the middle of the song mustn't come up again. */
  let previousEnd = -Infinity;
  for (const voice of voices) {
    for (const phrase of song.voices[voice]?.phrases ?? []) {
      const note = phrase.notes.find((note) => beatToMs(song, note.startBeat) >= start - START_TOLERANCE_MS);
      if (note) first = Math.min(first, beatToMs(song, note.startBeat));
      if (note !== phrase.notes[0]) previousEnd = Math.max(previousEnd, beatToMs(song, phrase.disappearBeat));
    }
  }
  if (first === Infinity) return 0;
  return Math.max(0, Math.min(COUNT_IN_MS, COUNT_IN_MS - (first - start), start - previousEnd));
}

/** A slow frame or a hidden window: nothing plays yet, so there's nothing to catch up with. */
const MAX_STEP_MS = 100;

/**
 * The round's clock from its first frame on: runs on its own while the song is counted in, then follows the
 * media. Goes by the media's time, in ms.
 */
export class CountInClock {
  readonly startMs: number;
  #left: number;
  #lastFrame: number | undefined;

  constructor(song: Song, voices: readonly number[]) {
    this.startMs = mediaStartMs(song);
    this.#left = countInMs(song, voices);
  }

  /** Whether the song is still counted in. */
  get running(): boolean {
    return this.#left > 0;
  }

  /**
   * Whether the media has to be asked to play now, when it only moves `delayMs` later (YouTube). It then does right
   * when the count-in is over.
   */
  mediaDue(delayMs: number): boolean {
    return this.#left <= delayMs;
  }

  /** The position at `now`, a frame's time, with the media at `mediaMs`. */
  frame(now: number, mediaMs: number): number {
    // Until it has got to its start, the media reports 0. An online song's starts a little later than that.
    const position = Math.max(this.startMs, mediaMs);
    if (this.#left > 0) {
      this.#left -= Math.min(now - (this.#lastFrame ?? now), MAX_STEP_MS);
      this.#lastFrame = now;
      if (this.#left > 0) return position - this.#left;
    }
    return position;
  }

  /** The frames stop: the time until the next one doesn't count. */
  pause() {
    this.#lastFrame = undefined;
  }
}
