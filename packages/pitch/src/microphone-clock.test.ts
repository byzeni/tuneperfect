import { describe, expect, test } from "bun:test";

import { MicrophoneClock } from "./microphone-clock";

const RATE = 48_000;
/** 10 ms of sound at `ms`. */
const next = (clock: MicrophoneClock, ms: number) => clock.next(ms * 1000, 480, RATE);

describe("MicrophoneClock", () => {
  test("counts samples, whatever small steps the timestamps take", () => {
    const clock = new MicrophoneClock();
    expect([5000, 5010, 5021, 5029, 5040].map((ms) => next(clock, ms))).toEqual([0, 480, 960, 1440, 1920]);
  });

  test("leaves room for sound the browser dropped", () => {
    const clock = new MicrophoneClock();
    next(clock, 0);
    expect(next(clock, 100)).toBe(4800);
    expect(next(clock, 110)).toBe(5280);
  });

  test("leaves room for a long stall in the middle of a song too", () => {
    const clock = new MicrophoneClock();
    expect([0, 10, 3010, 3020].map((ms) => next(clock, ms))).toEqual([0, 480, 144_480, 144_960]);
  });

  test("ignores a first timestamp from another clock, like Android's", () => {
    for (const first of [42_000, -42_000]) {
      const clock = new MicrophoneClock();
      expect([first, 0, 10, 20].map((ms) => next(clock, ms))).toEqual([0, 480, 960, 1440]);
    }
  });
});
