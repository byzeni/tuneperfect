import { PlaybackClock } from "./playback-clock";

/** `YT.PlayerState`: really advancing, not just asked to. */
export const YT_PLAYING = 1;
export const YT_PAUSED = 2;

/** YouTube says it's playing about 270 ms after a paused video went on. Much later than that, it hasn't. */
const RESUME_REPORT_MS = 400;

/**
 * A YouTube video's position, from what its player reports. The clock runs while the app wants playback and the
 * video really advances: one that still loads stands still.
 *
 * A paused video goes on within a few milliseconds, but its player calls that loading and reports the old position
 * for another quarter of a second. So the clock doesn't wait for it then.
 */
export class YoutubeClock {
  private readonly clock: PlaybackClock;
  private wanted = false;
  private reported: number | null = null;
  /** Going on from a pause, not confirmed yet: until when to believe that. */
  private resumingUntil: number | undefined;

  constructor(private readonly now: () => number = () => performance.now()) {
    this.clock = new PlaybackClock(now);
  }

  get state(): number | null {
    return this.reported;
  }

  play() {
    if (!this.wanted && this.reported === YT_PAUSED) this.resumingUntil = this.now() + RESUME_REPORT_MS;
    this.wanted = true;
    this.sync();
  }

  /** Freezes where the clock is: the last reported position can be a quarter of a second old. */
  pause() {
    this.wanted = false;
    this.resumingUntil = undefined;
    this.sync();
  }

  seek(time: number) {
    this.clock.seek(time);
  }

  /** A position the player reported. */
  sample(time: number) {
    if (!this.resuming()) this.clock.sample(time);
  }

  /** The player's state changed, at `time`. */
  change(state: number | null, time: number | undefined) {
    this.reported = state;
    if (state === YT_PLAYING) this.resumingUntil = undefined;
    // Before the clock starts: from where YouTube began advancing.
    if (time !== undefined) this.sample(time);
    this.sync();
  }

  /** In s, smooth between the player's reports. */
  position(): number {
    this.sync();
    return this.clock.position();
  }

  private resuming(): boolean {
    if (this.resumingUntil !== undefined && this.now() > this.resumingUntil) this.resumingUntil = undefined;
    return this.resumingUntil !== undefined;
  }

  private sync() {
    this.clock.setRunning(this.wanted && (this.reported === YT_PLAYING || this.resuming()));
  }
}
