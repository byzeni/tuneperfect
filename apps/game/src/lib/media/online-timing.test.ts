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
  expect(timing.toSong(0)).toBeCloseTo(0.042);
  latency = 0.02;
  expect(timing.toSong(0)).toBeCloseTo(0.062);
  latency = 0.2;
  expect(timing.toSong(0)).toBeCloseTo(0.062);
  timing.refresh();
  expect(timing.toSong(0)).toBeCloseTo(0.242);
});
