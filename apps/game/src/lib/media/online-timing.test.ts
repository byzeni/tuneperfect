import { expect, it } from "vitest";

import { OnlineTiming } from "./online-timing";

it("is as far ahead of the video as a local song is of its sound", () => {
  const timing = new OnlineTiming(() => 0.024);
  expect(timing.toSong(60)).toBeCloseTo(60.066);
  expect(timing.toVideo(timing.toSong(60))).toBeCloseTo(60);
  expect(timing.toVideo(0)).toBe(0);
});

it("keeps one latency while playing, and only reads it again when playback starts", () => {
  let latency = 0;
  const timing = new OnlineTiming(() => latency);
  // Not playing yet: nothing to keep steady, and the latency is still settling.
  expect(timing.toSong(0)).toBeCloseTo(0.042);
  latency = 0.15;
  expect(timing.toSong(0)).toBeCloseTo(0.192);

  latency = 0.02;
  timing.refresh();
  expect(timing.toSong(0)).toBeCloseTo(0.062);
  latency = 0.2;
  expect(timing.toSong(0)).toBeCloseTo(0.062);
  timing.refresh();
  expect(timing.toSong(0)).toBeCloseTo(0.242);
});

it("says how long a paused video takes to be heard again", () => {
  expect(new OnlineTiming(() => 0.28).resumeDelay()).toBeCloseTo(0.3);
});

it("keeps the last latency when the sound device is asleep after a pause", () => {
  let latency = 0.28;
  const timing = new OnlineTiming(() => latency);
  timing.refresh();
  expect(timing.toSong(0)).toBeCloseTo(0.322);
  latency = 0;
  timing.refresh();
  expect(timing.toSong(0)).toBeCloseTo(0.322);
  expect(timing.resumeDelay()).toBeCloseTo(0.3);
});
