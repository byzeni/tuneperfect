import { describe, expect, it } from "vitest";

import { YoutubeClock, YT_PAUSED, YT_PLAYING } from "./youtube-clock";

const BUFFERING = 3;

function setup(resumeDelay = 0) {
  let now = 0;
  const clock = new YoutubeClock(
    () => resumeDelay,
    () => now,
  );
  /** Moves on in frames of 10 ms and returns the position after each. */
  const frames = (ms: number) =>
    Array.from({ length: ms / 10 }, () => {
      now += 10;
      return clock.position();
    });
  return { clock, frames };
}

const steps = (positions: number[]) => positions.slice(1).map((position, i) => position - positions[i]!);

describe("YoutubeClock", () => {
  it("goes on at once after a pause, though YouTube says it's loading", () => {
    const { clock, frames } = setup();
    clock.change(YT_PAUSED, 0);
    clock.play();

    // What the player really reported while the video already moved.
    const positions = [...frames(10)];
    clock.change(BUFFERING, 0.001);
    positions.push(...frames(20));
    clock.sample(0.001);
    positions.push(...frames(230));
    clock.change(YT_PLAYING, 0.216);
    positions.push(...frames(20));
    clock.sample(0.231);
    positions.push(...frames(1000));

    const moved = steps(positions);
    expect(Math.min(...moved)).toBeGreaterThan(0.007);
    expect(Math.max(...moved)).toBeLessThan(0.013);
  });

  it("waits for the first sound to be heard after a seek, as with Bluetooth", () => {
    const { clock, frames } = setup(0.28);
    clock.change(YT_PAUSED, 0.3);
    clock.seek(0);
    clock.play();
    expect(frames(270).at(-1)).toBe(0);

    const positions = frames(100);
    expect(positions.at(-1)).toBeCloseTo(0.09);
    clock.change(YT_PLAYING, 0.09);
    positions.push(...frames(500));
    expect(Math.max(...steps(positions))).toBeLessThan(0.013);
  });

  it("waits for the first sound also when YouTube says it's playing before that", () => {
    const { clock, frames } = setup(0.28);
    clock.change(YT_PAUSED, 0);
    clock.seek(0);
    clock.play();
    const positions = frames(80);
    clock.change(YT_PLAYING, 0);
    positions.push(...frames(190));
    expect(positions.at(-1)).toBe(0);

    positions.push(...frames(100));
    expect(positions.at(-1)).toBeCloseTo(0.09);
    clock.sample(0.09);
    positions.push(...frames(500));
    expect(Math.max(...steps(positions))).toBeLessThan(0.013);
  });

  it("waits for the first sound also when preloading was reported late", () => {
    const { clock, frames } = setup(0.28);
    clock.seek(0);
    clock.change(YT_PLAYING, 0.25);
    clock.change(YT_PAUSED, 0);
    clock.play();

    expect(frames(270).at(-1)).toBe(0);
    expect(frames(100).at(-1)).toBeCloseTo(0.09);
  });

  it("goes on behind the sound that played out after a pause", () => {
    const { clock, frames } = setup(0.28);
    clock.play();
    clock.change(YT_PLAYING, 6.8);
    frames(37);
    clock.pause();
    clock.change(YT_PAUSED, 6.837);
    frames(2000);

    // As reported with a sound device that late: the video stands at 7.18 s until that's heard.
    clock.play();
    const positions = frames(290);
    clock.sample(7.182);
    positions.push(...frames(90));
    clock.change(YT_PLAYING, 7.219);
    positions.push(...frames(1000));
    expect(Math.min(...steps(positions))).toBeGreaterThan(0.007);
    expect(Math.max(...steps(positions))).toBeLessThan(0.013);
  });

  it("stops again when the video doesn't go on after all", () => {
    const { clock, frames } = setup();
    clock.change(YT_PAUSED, 10);
    clock.play();
    clock.change(BUFFERING, 10);

    const positions = frames(2000);
    expect(positions.at(-1)).toBeLessThanOrEqual(10.42);
    expect(positions.at(-1)).toBe(positions.at(-100));

    clock.change(YT_PLAYING, 10.05);
    expect(clock.position()).toBeCloseTo(10.05);
  });

  it("waits for a video that hasn't loaded yet", () => {
    const { clock, frames } = setup();
    clock.play();
    clock.change(BUFFERING, 0);
    expect(frames(800).at(-1)).toBe(0);

    clock.change(YT_PLAYING, 0.03);
    expect(frames(100).at(-1)).toBeCloseTo(0.13);
  });

  it("stands still while it's paused, also when that comes right after going on", () => {
    const { clock, frames } = setup();
    clock.change(YT_PAUSED, 5);
    clock.play();
    const before = frames(100).at(-1)!;
    clock.pause();

    expect(frames(500).at(-1)).toBeCloseTo(before);
  });

  it("doesn't run for a video that plays unasked (preloading)", () => {
    const { clock, frames } = setup();
    clock.change(YT_PLAYING, 0.02);
    expect(frames(500).at(-1)).toBe(0.02);
  });

  it("stands still while a playing video loads", () => {
    const { clock, frames } = setup();
    clock.play();
    clock.change(YT_PLAYING, 1);
    frames(100);
    clock.change(BUFFERING, 1.1);

    expect(frames(1000).at(-1)).toBeCloseTo(1.1);
  });
});
