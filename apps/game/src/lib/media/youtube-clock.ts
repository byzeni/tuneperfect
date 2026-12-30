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
 * A paused video goes on right away, but its player calls that loading and reports the old position for another
 * quarter of a second. So the clock doesn't wait for it then. Where from depends on the sound, whose position
 * counts once it's heard: after a pause, what was on its way to the speakers has played out, and the video goes on
 * behind that. After a seek nothing was, so the video waits for its first sound.
 */
export class YoutubeClock {
  private readonly clock: PlaybackClock;
  private wanted = false;
  /** Seeked since it last played. */
  private seeked = false;
  private reported: number | null = null;
  /** Going on from a pause, not confirmed yet: from when the video moves, and until when to believe that. */
  private resuming: { from: number; until: number } | undefined;

  /** `resumeDelay`: how long the first sound after a seek takes to be heard right now, in s. */
  constructor(
    private readonly resumeDelay: () => number,
    private readonly now: () => number = () => performance.now(),
  ) {
    this.clock = new PlaybackClock(now);
  }

  get state(): number | null {
    return this.reported;
  }

  play() {
    if (!this.wanted && this.reported === YT_PAUSED) {
      const from = this.now() + (this.seeked ? this.resumeDelay() * 1000 : 0);
      this.resuming = { from, until: from + RESUME_REPORT_MS };
    }
    this.wanted = true;
    this.sync();
  }

  /** Freezes where the clock is: the last reported position can be a quarter of a second old. */
  pause() {
    this.wanted = false;
    this.resuming = undefined;
    this.sync();
  }

  seek(time: number) {
    this.seeked = true;
    this.clock.seek(time);
  }

  /** A position the player reported. */
  sample(time: number) {
    this.expire();
    if (!this.resuming) this.clock.sample(time);
  }

  /** The player's state changed, at `time`. */
  change(state: number | null, time: number | undefined) {
    this.reported = state;
    // Not while preloading: that report can come after going back to the start.
    if (state === YT_PLAYING && this.wanted) this.seeked = false;
    // Before the clock starts: from where YouTube began advancing.
    if (time !== undefined) this.sample(time);
    this.sync();
  }

  /** In s, smooth between the player's reports. */
  position(): number {
    this.sync();
    return this.clock.position();
  }

  private expire() {
    if (!this.resuming) return;
    const now = this.now();
    // Sometimes it says it's playing before the first sound is heard: the video doesn't move until then.
    const confirmed = this.reported === YT_PLAYING && now >= this.resuming.from;
    if (confirmed || now > this.resuming.until) this.resuming = undefined;
  }

  private sync() {
    this.expire();
    const moving = this.resuming ? this.now() >= this.resuming.from : this.reported === YT_PLAYING;
    this.clock.setRunning(this.wanted && moving);
  }
}
