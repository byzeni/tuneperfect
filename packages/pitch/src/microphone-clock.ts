/** A longer step isn't lost sound: Android can give the first piece a timestamp that has nothing to do with the rest. */
const MAX_LOST_US = 1_000_000;

/** Counts a microphone's samples, including the ones the browser dropped, which only its timestamps tell about. */
export class MicrophoneClock {
  private start = 0;
  private last: { timestamp: number; samples: number } | undefined;

  /** The sample count at the start of the next piece, whose `timestamp` is in microseconds. */
  next(timestamp: number, samples: number, sampleRate: number): number {
    if (this.last) {
      const step = timestamp - this.last.timestamp;
      const heard = (this.last.samples * 1e6) / sampleRate;
      // Timestamps jitter a little: only a missing piece counts.
      const isLost = step > heard * 1.5 && step - heard <= MAX_LOST_US;
      this.start += isLost ? Math.round((step * sampleRate) / 1e6) : this.last.samples;
    }
    this.last = { timestamp, samples };
    return this.start;
  }
}
