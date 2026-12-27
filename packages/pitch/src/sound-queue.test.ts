import { describe, expect, test } from "bun:test";

import { MAX_WAITING, SoundQueue } from "./sound-queue";

const SIZE = 512;
const sound = (index: number) => ({ start: index * SIZE, samples: new Float32Array(SIZE) });

/** Reports one frame at the end of everything it's given. */
function counting() {
  let total = 0;
  return {
    push: (samples: Float32Array, visit: (end: number, hz: number, level: number) => void) =>
      visit((total += samples.length), 220, 0.1),
  };
}

function next(queue: SoundQueue) {
  let end: number | undefined;
  queue.next((at) => (end = at));
  return end;
}

describe("SoundQueue", () => {
  test("analyses everything in order while the phone keeps up", () => {
    const queue = new SoundQueue(counting());
    for (let i = 0; i < MAX_WAITING; i++) queue.add(sound(i), i);
    for (let i = 0; i < MAX_WAITING; i++) expect(next(queue)).toBe((i + 1) * SIZE);
    expect(next(queue)).toBeUndefined();
  });

  test("skips to the newest sound when it's too far behind, with the right times", () => {
    const queue = new SoundQueue(counting());
    queue.add(sound(0), 0);
    expect(next(queue)).toBe(SIZE);
    for (let i = 1; i <= MAX_WAITING + 1; i++) queue.add(sound(i), i);
    expect(next(queue)).toBe((MAX_WAITING + 2) * SIZE);
    expect(queue.size).toBe(0);
  });

  test("keeps the times right when the audio context skipped something", () => {
    const queue = new SoundQueue(counting());
    queue.add(sound(0), 0);
    queue.add(sound(5), 1);
    expect(next(queue)).toBe(SIZE);
    expect(next(queue)).toBe(6 * SIZE);
  });

  test("never falls further behind on a phone at half speed", () => {
    const queue = new SoundQueue(counting());
    for (let i = 0; i < 1000; i++) {
      queue.add(sound(i), i);
      if (i % 2) next(queue);
      expect(queue.size).toBeLessThanOrEqual(MAX_WAITING + 1);
    }
  });
});
