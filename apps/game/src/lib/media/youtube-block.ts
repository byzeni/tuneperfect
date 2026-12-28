/** Different songs YouTube has to refuse in a row before it's more likely the connection than the songs. */
const BLOCKED_AFTER = 3;

/**
 * Tells a blocked connection from a video that can't be embedded. YouTube answers both with the same error: its
 * "Sign in to confirm you're not a bot" only shows inside the player, where the game can't read it.
 */
export class YoutubeBlock {
  private ipv4 = false;
  private readonly refused = new Set<string>();

  /** `useIpv4` switches YouTube's connection, and resolves with whether that changed anything. */
  constructor(private readonly useIpv4: (on: boolean) => Promise<boolean>) {}

  /** After a video failed before it played: whether to load it again, now over IPv4. */
  async retry(code: number | undefined): Promise<boolean> {
    if (this.ipv4) {
      // Not better, or not anymore. The next song starts with the normal connection again.
      this.ipv4 = false;
      await this.useIpv4(false).catch(() => {});
      return false;
    }
    if (!isRefusal(code)) return false;
    this.ipv4 = await this.useIpv4(true).catch(() => false);
    return this.ipv4;
  }

  /** A song failed for good. Returns whether YouTube probably blocks the connection. */
  failed(videoId: string, code: number | undefined): boolean {
    if (!isRefusal(code)) return false;
    this.refused.add(videoId);
    return this.refused.size >= BLOCKED_AFTER;
  }

  played() {
    this.refused.clear();
  }
}

/** Both mean "the owner doesn't allow embedding", or that YouTube wants a sign-in. */
const isRefusal = (code: number | undefined) => code === 101 || code === 150;
