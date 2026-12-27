import type { FrameVisitor } from "./analyzer";
import type { SoundMessage } from "./protocol";

/** Sound waiting beyond this (about 85 ms) means the phone can't keep up. */
export const MAX_WAITING = 8;

interface Analyzer {
  push(samples: Float32Array, visit: FrameVisitor): void;
}

/**
 * The sound a phone still has to analyse. One that's too slow skips to the newest sound: missing a
 * moment costs a few frames, falling further and further behind would cost the rest of the song.
 */
export class SoundQueue {
  private waiting: { sound: SoundMessage; receivedAt: number }[] = [];
  /** Samples analysed so far: the analysis counts its frames' ends in these. */
  private analysed = 0;

  constructor(private readonly analyzer: Analyzer) {}

  get size() {
    return this.waiting.length;
  }

  add(sound: SoundMessage, receivedAt: number) {
    this.waiting.push({ sound, receivedAt });
  }

  /** Analyses the next sound. `visit` gets the context's sample count at each frame's end. */
  next(visit: FrameVisitor) {
    if (this.waiting.length > MAX_WAITING) this.waiting.splice(0, this.waiting.length - 1);
    const next = this.waiting.shift();
    if (!next) return;
    const { start, samples } = next.sound;
    const offset = start - this.analysed;
    this.analyzer.push(samples, (endSample, hz, level) => visit(offset + endSample, hz, level));
    this.analysed += samples.length;
    return { end: start + samples.length, receivedAt: next.receivedAt };
  }
}
