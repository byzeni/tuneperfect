import { describe, expect, it } from "vitest";

import { preload, type PreloadablePlayer } from "./preload";
import { YT_PAUSED, YT_PLAYING } from "./youtube-clock";

function setup(outcomes: Partial<Record<number, "reached" | "failed" | "timeout">> = {}) {
  const calls: string[] = [];
  const names: Record<number, string> = { [YT_PLAYING]: "playing", [YT_PAUSED]: "paused" };
  const player: PreloadablePlayer = {
    warmUp: () => calls.push("play"),
    pause: () => calls.push("pause"),
    seekTo: (time) => calls.push(`seek ${time}`),
    setMuted: (muted) => calls.push(muted ? "mute" : "unmute"),
    waitFor: async (state) => {
      calls.push(`wait for ${names[state]}`);
      return outcomes[state] ?? "reached";
    },
  };
  return { calls, player };
}

describe("preload", () => {
  it("plays unheard, goes back and only then is heard again", async () => {
    const { calls, player } = setup();

    expect(await preload(player, { position: 0, audible: true })).toBe(true);
    expect(calls).toEqual(["mute", "play", "wait for playing", "pause", "wait for paused", "seek 0", "unmute"]);
  });

  it("goes back to where the song goes on, after YouTube refused once", async () => {
    const { calls, player } = setup();

    await preload(player, { position: 42, audible: true });
    expect(calls).toContain("seek 42");
  });

  it("leaves a muted video muted", async () => {
    const { calls, player } = setup();

    await preload(player, { position: 0, audible: false });
    expect(calls).not.toContain("mute");
    expect(calls).not.toContain("unmute");
  });

  it("lets the song start anyway when YouTube takes too long, stopped and heard", async () => {
    const { calls, player } = setup({ [YT_PLAYING]: "timeout" });

    expect(await preload(player, { position: 0, audible: true })).toBe(true);
    expect(calls.slice(-3)).toEqual(["pause", "seek 0", "unmute"]);
  });

  it("says when the player failed", async () => {
    expect(await preload(setup({ [YT_PLAYING]: "failed" }).player, { position: 0, audible: true })).toBe(false);
    expect(await preload(setup({ [YT_PAUSED]: "failed" }).player, { position: 0, audible: true })).toBe(false);
  });
});
