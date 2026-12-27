import { describe, expect, it, vi } from "vitest";

vi.mock("./pitch-stream", () => ({ subscribePitchStream: () => () => {} }));

const { findDelay, melodyNotes } = await import("./mic-delay");

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
const notes = melodyNotes(1000);

/** What a microphone hears of the melody `delay` ms later. */
function heard(delay: number, pitch: (midi: number, time: number) => number = (midi) => hz(midi)) {
  return Array.from({ length: 700 }, (_, i) => {
    const time = i * 10 + 3;
    const note = notes.find(({ start, end }) => start <= time - delay && time - delay < end);
    return { time, hz: note ? pitch(note.midi, time) : -1 };
  });
}

describe("findDelay", () => {
  it("finds how late the melody arrives", () => {
    for (const delay of [0, 40, 130, 275, 490]) {
      expect(Math.abs(findDelay(heard(delay), notes)! - delay)).toBeLessThanOrEqual(10);
    }
  });

  it("copes with a wrong octave, a slightly wrong pitch, dropouts and a noisy room", () => {
    const frames = heard(180, (midi, time) => (time % 100 < 20 ? -1 : hz(midi + 0.3 + (time % 200 < 60 ? 12 : 0))));
    const noisy = frames.map((frame, i) => (frame.hz < 0 && i % 7 === 0 ? { ...frame, hz: 150 } : frame));
    expect(Math.abs(findDelay(noisy, notes)! - 180)).toBeLessThanOrEqual(10);
  });

  it("says nothing when the melody isn't clearly there", () => {
    expect(findDelay([], notes)).toBeUndefined();
    expect(
      findDelay(
        heard(100, () => -1),
        notes,
      ),
    ).toBeUndefined();
    expect(
      findDelay(
        heard(100, () => 220),
        notes,
      ),
    ).toBeUndefined();
    expect(findDelay(heard(900), notes)).toBeUndefined();
  });
});
