import { describe, expect, it } from "vitest";

import type { Song } from "~/lib/ultrastar/song";
import { freestyle, note, song, voice } from "~/test/songs";

import { countInMs, mediaStartMs } from "./count-in";

/** 60 bars per minute: a beat is 250 ms. */
const local = (options: Parameters<typeof song>[0] & { start?: number }) =>
  ({ ...song(options), audioUrl: "song.mp3", start: options.start ?? null }) as Song;

describe("countInMs", () => {
  it("gives three seconds before a song that starts on its first note", () => {
    expect(countInMs(local({ gap: 63_000, start: 63_000, voices: [voice([note(0, 4)])] }), [0])).toBe(3000);
    expect(countInMs(local({ voices: [voice([note(0, 4)])] }), [0])).toBe(3000);
  });

  it("only adds what the song's intro lacks", () => {
    expect(countInMs(local({ gap: 1000, voices: [voice([note(0, 4)])] }), [0])).toBe(2000);
    expect(countInMs(local({ gap: 3000, voices: [voice([note(0, 4)])] }), [0])).toBe(0);
    expect(countInMs(local({ gap: 20_000, voices: [voice([note(0, 4)])] }), [0])).toBe(0);
  });

  it("counts lines that aren't scored: they're sung too", () => {
    expect(countInMs(local({ voices: [voice([freestyle(4, 4)], [note(40, 4)])] }), [0])).toBe(2000);
  });

  it("goes by the voices that are sung", () => {
    const duet = local({ voices: [voice([note(40, 4)]), voice([note(4, 4)])] });
    expect(countInMs(duet, [0])).toBe(0);
    expect(countInMs(duet, [1])).toBe(2000);
    expect(countInMs(duet, [0, 1])).toBe(2000);
    expect(countInMs(duet, [])).toBe(0);
  });

  it("doesn't bring back lines from before the start", () => {
    // The line before ends at 9 s, the song starts at 10 s.
    const voices = [voice([note(32, 4)], [note(40, 4)])];
    expect(countInMs(local({ start: 10_000, voices }), [0])).toBe(1000);
    // It starts in the middle of a line.
    expect(countInMs(local({ start: 10_000, voices: [voice([note(30, 4), note(40, 4)])] }), [0])).toBe(0);
  });

  it("counts in a start that's rounded to just after its first note", () => {
    const voices = [voice([note(0, 4)])];
    expect(countInMs(local({ gap: 62_950, start: 63_000, voices }), [0])).toBe(3000);
    expect(countInMs(local({ gap: 62_000, start: 63_000, voices }), [0])).toBe(0);
  });

  it("copes with notes before the file's start", () => {
    expect(countInMs(local({ gap: -200, voices: [voice([note(0, 4)])] }), [0])).toBe(3000);
    expect(countInMs(local({ gap: -5000, voices: [voice([note(0, 4)], [note(40, 4)])] }), [0])).toBe(0);
  });

  it("counts from the file's start when a medley would start before it", () => {
    const early = local({ gap: 1000, start: -2000, voices: [voice([note(0, 4)])] });
    expect(mediaStartMs(early)).toBe(0);
    expect(countInMs(early, [0])).toBe(2000);
  });

  it("leaves online songs alone", () => {
    expect(countInMs(song({ voices: [voice([note(0, 4)])] }), [0])).toBe(0);
  });
});
