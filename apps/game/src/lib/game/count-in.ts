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
 * time. Usually 0: the song has an intro. Also 0 for online songs: YouTube takes its own time to start.
 */
export function countInMs(song: Song, voices: readonly number[]): number {
  if (!isLocalSong(song)) return 0;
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
