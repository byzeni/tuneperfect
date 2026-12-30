import { describe, expect, it } from "vitest";

import type { Song } from "~/lib/ultrastar/song";
import { freestyle, note, song, voice } from "~/test/songs";

import { CountInClock, countInMs, mediaStartMs } from "./count-in";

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

  it("counts in online songs, too", () => {
    expect(countInMs(song({ gap: 1000, voices: [voice([note(0, 4)])] }), [0])).toBe(2000);
  });
});

describe("CountInClock", () => {
  /** Starts at 63 s, right on its first note. */
  const clock = () => new CountInClock(local({ gap: 63_000, start: 63_000, voices: [voice([note(0, 4)])] }), [0]);
  /** Frames every 10 ms from `from` for `ms`, the media still at 0. Returns the last position and time. */
  const run = (clock: CountInClock, from: number, ms: number) => {
    let position = 0;
    let now = from;
    for (; now <= from + ms; now += 10) position = clock.frame(now, 0);
    return { position, now: now - 10 };
  };

  it("runs up to the media's start in real time, then follows the media", () => {
    const countIn = clock();
    expect(countIn.frame(5000, 0)).toBe(60_000);
    expect(run(countIn, 5010, 1490).position).toBe(61_500);
    expect(countIn.running).toBe(true);
    const { now } = run(countIn, 6510, 1490);
    expect(countIn.running).toBe(false);

    // The media takes a moment to get going: the clock waits at its start, and never goes back.
    expect(countIn.frame(now + 10, 0)).toBe(63_000);
    expect(countIn.frame(now + 20, 63_000)).toBe(63_000);
    expect(countIn.frame(now + 40, 63_020)).toBe(63_020);
  });

  it("ends where an online song starts, without a jump", () => {
    // YouTube's sound counts as a little ahead of its position (see `OnlineTiming`).
    const countIn = new CountInClock(song({ voices: [voice([note(0, 4)])] }), [0]);
    expect(countIn.frame(0, 60)).toBe(-2940);
    let position = 0;
    for (let now = 10; now <= 3000; now += 10) position = countIn.frame(now, 60);
    expect(position).toBe(60);
    expect(countIn.frame(3010, 65)).toBe(65);
  });

  it("asks for media that starts late ahead of time", () => {
    const countIn = clock();
    countIn.frame(0, 0);
    expect(countIn.mediaDue(0)).toBe(false);
    run(countIn, 10, 2690);
    expect(countIn.mediaDue(280)).toBe(false);
    run(countIn, 2710, 10);
    expect(countIn.mediaDue(280)).toBe(true);
    expect(countIn.mediaDue(0)).toBe(false);
    expect(countIn.running).toBe(true);
    run(countIn, 2730, 270);
    expect(countIn.mediaDue(0)).toBe(true);
  });

  it("goes on where it was after a pause", () => {
    const countIn = clock();
    const { now, position } = run(countIn, 0, 1000);
    expect(position).toBe(61_000);
    countIn.pause();

    expect(countIn.frame(now + 60_000, 0)).toBe(61_000);
    expect(countIn.frame(now + 60_010, 0)).toBe(61_010);
  });

  it("doesn't jump ahead after frames that took long", () => {
    const countIn = clock();
    countIn.frame(0, 0);
    expect(countIn.frame(10_000, 0)).toBe(60_100);
    expect(countIn.running).toBe(true);
  });

  it("follows the media right away in a song with an intro", () => {
    const countIn = new CountInClock(local({ gap: 20_000, voices: [voice([note(0, 4)])] }), [0]);
    expect(countIn.running).toBe(false);
    expect(countIn.frame(0, 0)).toBe(0);
    expect(countIn.frame(16, 16)).toBe(16);
  });

  it("starts at a later start without a count-in, too", () => {
    const countIn = new CountInClock(local({ gap: 20_000, start: 10_000, voices: [voice([note(0, 4)])] }), [0]);
    expect(countIn.running).toBe(false);
    // Not at 0 for the first frames: that would score every line before the start as missed.
    expect(countIn.frame(0, 0)).toBe(10_000);
    expect(countIn.frame(16, 10_016)).toBe(10_016);
  });
});
