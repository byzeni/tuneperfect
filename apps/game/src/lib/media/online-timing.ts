/**
 * How much later the same song is heard from a local file than from YouTube, at the same position of either player and
 * besides Web Audio's own latency. YouTube plays Opus, while files made from its AAC version start with the padding
 * that format adds (about 25 ms of this). Measured with a microphone on five songs
 * whose files were made from the same videos.
 */
const FILE_DELAY_S = 0.042;
/** From asking a paused video to go on until its sound is on its way to the speakers. */
const PLAYER_DELAY_S = 0.02;

/**
 * Puts YouTube's position on the clock of local songs, which players set their microphones' delay by. A local song goes
 * through Web Audio, whose latency its position doesn't include, YouTube's sound doesn't.
 */
export class OnlineTiming {
  private latency = 0;
  private playing = false;

  /** `outputLatency`: Web Audio's right now, in s. 0 until it has played something. */
  constructor(private readonly outputLatency: () => number) {}

  /** Reads the latency again, when playback starts: in between, a small change would make the notes jump. */
  refresh() {
    this.playing = true;
    this.latency = 0;
  }

  /** How long a paused video takes to go on, in s: YouTube's position counts what's heard. */
  resumeDelay(): number {
    return this.outputLatency() + PLAYER_DELAY_S;
  }

  private lead() {
    // Before the first time, it's still settling.
    if (!this.playing) return this.outputLatency() + FILE_DELAY_S;
    this.latency ||= this.outputLatency();
    return this.latency + FILE_DELAY_S;
  }

  toSong(position: number): number {
    return position + this.lead();
  }

  toVideo(time: number): number {
    return Math.max(0, time - this.lead());
  }
}
