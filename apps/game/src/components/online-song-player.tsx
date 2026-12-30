import { createEffect, createSignal, onSettled, type Ref, untrack } from "solid-js";

import type { SongPlayerRef } from "~/components/song-player";
import { getAudioContext } from "~/lib/audio/context";
import { type ClassValue, cn } from "~/lib/cn";
import { OnlineTiming } from "~/lib/media/online-timing";
import { preload, type PreloadablePlayer } from "~/lib/media/preload";
import { YoutubeBlock } from "~/lib/media/youtube-block";
import { YoutubeClock, YT_PLAYING } from "~/lib/media/youtube-clock";
import { native } from "~/lib/native/client";
import { report } from "~/lib/report";
import { createRefContent } from "~/lib/utils/ref";

interface OnlineSongPlayerProps {
  ref?: Ref<SongPlayerRef>;
  audioYoutubeId: string | null;
  videoYoutubeId?: string | null;
  playing?: boolean;
  volume?: number;
  class?: ClassValue;
  onCanPlayThrough?: () => void;
  onEnded?: () => void;
  /** `blocked`: YouTube probably refuses the connection, not just this song. */
  onError?: (blocked: boolean) => void;
}

/** For all songs: what one learns about the connection helps the next. */
const youtubeBlock = new YoutubeBlock((on) => native.youtube.useIpv4(on));

class YoutubeError extends Error {
  constructor(
    readonly code: number,
    videoId: string,
  ) {
    super(`YouTube player error ${code} for video ${videoId}`);
  }
}

interface HostMessage {
  type: string;
  [key: string]: unknown;
}

/**
 * Remote-controls a YouTube embed that lives inside an HTTP-hosted child frame.
 *
 * The app document is served from `app://tuneperfect`. A subframe whose parent uses a
 * non-HTTP scheme gets no usable `Referer`, so YouTube rejects the embed with error 153.
 * Hosting the embed on a loopback page (`electron/youtube-embed`) gives it an HTTP parent,
 * at the cost of every command crossing a postMessage boundary.
 */
class RemoteYTPlayer implements PreloadablePlayer {
  private frame: HTMLIFrameElement;
  private origin: string;
  private onMessage: (event: MessageEvent) => void;

  /** Latest values pushed by the host page. */
  duration = 0;
  destroyed = false;
  /** Whether it ever really played. */
  played = false;

  onEnded?: () => void;
  onPlayed?: () => void;

  private failureHandler?: (code: number) => void;
  private pendingFailure: number | null = null;
  private waiting = new Set<{ state: number; settle: (outcome: "reached" | "failed") => void }>();

  /**
   * Fired when the player fails after it was ready (removed, region-blocked, embed disabled).
   *
   * A failure can arrive in the same tick as `ready`, so one that lands before a handler is
   * attached is buffered and replayed on assignment.
   */
  set onFailure(handler: ((code: number) => void) | undefined) {
    this.failureHandler = handler;
    if (handler && this.pendingFailure !== null) {
      const code = this.pendingFailure;
      this.pendingFailure = null;
      handler(code);
    }
  }

  reportFailure(code: number) {
    this.clock.pause();
    this.failWaiting();
    if (this.failureHandler) {
      this.failureHandler(code);
    } else {
      this.pendingFailure = code;
    }
  }

  waitFor(state: number, timeoutMs: number): Promise<"reached" | "failed" | "timeout"> {
    if (this.destroyed || this.pendingFailure !== null) return Promise.resolve("failed");
    return new Promise((resolve) => {
      const settle = (outcome: "reached" | "failed" | "timeout") => {
        clearTimeout(timer);
        this.waiting.delete(waiter);
        resolve(outcome);
      };
      const waiter = { state, settle };
      const timer = setTimeout(() => settle("timeout"), timeoutMs);
      this.waiting.add(waiter);
    });
  }

  private failWaiting() {
    for (const waiter of this.waiting) waiter.settle("failed");
  }

  private readonly clock: YoutubeClock;

  changeState(state: number | null, time: number | undefined) {
    this.clock.change(state, time);
    for (const waiter of this.waiting) if (waiter.state === state) waiter.settle("reached");
  }

  /** Interpolated playback position, smooth between the host's ~4Hz updates. */
  currentTime(): number {
    return this.clock.position();
  }

  sample(time: number) {
    this.clock.sample(time);
  }

  updateDuration(data: HostMessage) {
    if (typeof data.duration === "number" && data.duration > 0) {
      this.duration = data.duration;
    }
  }

  private constructor(
    frame: HTMLIFrameElement,
    origin: string,
    onMessage: (event: MessageEvent) => void,
    resumeDelay: () => number,
  ) {
    this.clock = new YoutubeClock(resumeDelay);
    this.frame = frame;
    this.origin = origin;
    this.onMessage = onMessage;
  }

  static create(
    container: HTMLElement,
    playerUrl: string,
    videoId: string,
    opts: { muted?: boolean; signedIn?: boolean; signal?: AbortSignal; resumeDelay: () => number },
  ): Promise<RemoteYTPlayer> {
    return new Promise((resolve, reject) => {
      const signal = opts.signal;
      if (signal?.aborted) {
        reject(signal.reason);
        return;
      }
      const origin = new URL(playerUrl).origin;
      const frame = document.createElement("iframe");
      frame.allow = "autoplay; encrypted-media";
      frame.style.cssText = "border:none;display:block;width:100%;height:100%";
      // The host page addresses its replies to this origin instead of broadcasting them.
      frame.src = `${playerUrl}?parentOrigin=${encodeURIComponent(window.location.origin)}`;
      container.appendChild(frame);

      const timeout = setTimeout(() => {
        cleanup();
        reject(new Error("YouTube player timed out"));
      }, 15000);

      // Given up on before it was ready (the screen is gone): the frame, timer and listener go with it.
      const onAbort = () => {
        clearTimeout(timeout);
        cleanup();
        reject(signal?.reason);
      };
      signal?.addEventListener("abort", onAbort, { once: true });

      let player: RemoteYTPlayer | null = null;

      const onMessage = (event: MessageEvent) => {
        if (event.source !== frame.contentWindow) return;
        if (event.origin !== origin) return;
        const data = event.data as HostMessage | null;
        if (!data || data.source !== "tp-yt") return;

        switch (data.type) {
          case "boot": {
            frame.contentWindow?.postMessage(
              { source: "tp-host", type: "init", videoId, muted: !!opts.muted, signedIn: !!opts.signedIn },
              origin,
            );
            break;
          }
          case "ready": {
            clearTimeout(timeout);
            // From now on the caller owns the player (and destroys it).
            signal?.removeEventListener("abort", onAbort);
            player = new RemoteYTPlayer(frame, origin, onMessage, opts.resumeDelay);
            player.duration = (data.duration as number) ?? 0;
            resolve(player);
            break;
          }
          case "error": {
            clearTimeout(timeout);
            if (player) {
              // Already resolved, so the caller owns the player: report instead of rejecting.
              player.reportFailure(data.code as number);
            } else {
              cleanup();
              reject(new YoutubeError(data.code as number, videoId));
            }
            break;
          }
          case "time": {
            player?.updateDuration(data);
            if (typeof data.time === "number") player?.sample(data.time);
            break;
          }
          case "state": {
            if (!player) break;
            const state = (data.state as number) ?? null;
            player.updateDuration(data);
            // Before the clock: the round may read it from here on.
            if (state === 0) player.stop();
            player.changeState(state, typeof data.time === "number" ? data.time : undefined);
            if (state === YT_PLAYING && !player.played) {
              player.played = true;
              player.onPlayed?.();
            }
            // YT.PlayerState.ENDED === 0
            if (state === 0) player.onEnded?.();
            break;
          }
        }
      };

      function cleanup() {
        signal?.removeEventListener("abort", onAbort);
        window.removeEventListener("message", onMessage);
        frame.remove();
      }

      window.addEventListener("message", onMessage);
    });
  }

  private send(message: Record<string, unknown>) {
    if (this.destroyed) return;
    this.frame.contentWindow?.postMessage({ source: "tp-host", ...message }, this.origin);
  }

  /** The song's clock stays where it is: nothing asked for playback yet. */
  warmUp() {
    this.send({ type: "play" });
  }

  setMuted(muted: boolean) {
    this.send({ type: muted ? "mute" : "unmute" });
  }

  play() {
    this.clock.play();
    this.send({ type: "play" });
  }

  /** The video ended by itself. */
  stop() {
    this.clock.pause();
  }

  pause() {
    this.clock.pause();
    this.send({ type: "pause" });
  }

  seekTo(time: number) {
    this.clock.seek(time);
    this.send({ type: "seek", time });
  }

  setVolume(value: number) {
    this.send({ type: "volume", value });
  }

  destroy() {
    this.send({ type: "destroy" });
    this.destroyed = true;
    this.failWaiting();
    this.clock.pause();
    window.removeEventListener("message", this.onMessage);
    this.frame.remove();
  }
}

export default function OnlineSongPlayer(props: OnlineSongPlayerProps) {
  let containerRef!: HTMLDivElement;
  let audioPlayer: RemoteYTPlayer | null = null;
  let videoPlayer: RemoteYTPlayer | null = null;
  let hasSeparateVideo = false;

  let duration = 0;
  /** Where to start, and the position for as long as no player is ready. */
  let position = 0;
  const timing = new OnlineTiming(() => getAudioContext().outputLatency);
  const resumeDelay = () => timing.resumeDelay();

  const [ready, setReady] = createSignal(false);

  const syncVideoToAudio = () => {
    if (!audioPlayer || !videoPlayer || !hasSeparateVideo) return;
    const audioTime = audioPlayer.currentTime();
    if (Math.abs(audioTime - videoPlayer.currentTime()) > 1) {
      videoPlayer.seekTo(audioTime);
    }
  };

  const destroyPlayers = () => {
    for (const player of [audioPlayer, videoPlayer]) {
      try {
        player?.destroy();
      } catch {
        /* Ignore */
      }
    }
    audioPlayer = null;
    videoPlayer = null;
  };

  /** Creates the players. Each one is kept (and destroyed on unmount) as soon as it's there. */
  const initialize = async (audioId: string | null, videoId: string | null, signal: AbortSignal) => {
    const [playerUrl, signedIn] = await Promise.all([
      native.youtube.playerUrl(),
      // Without an answer, the private player is fine.
      native.youtube.isSignedIn().catch(() => false),
    ]);
    signal.throwIfAborted();
    if (!playerUrl) throw new Error("YouTube player page unavailable");

    /** Keeps a created player, unless the screen went away meanwhile. */
    const own = (player: RemoteYTPlayer) => {
      if (signal.aborted) {
        player.destroy();
        throw signal.reason;
      }
      return player;
    };

    if (audioId && videoId && audioId !== videoId) {
      // Two players: hidden audio (timing source) + visible muted video
      const audioContainer = document.createElement("div");
      audioContainer.style.cssText = "position:absolute;width:1px;height:1px;overflow:hidden;opacity:0";
      containerRef.appendChild(audioContainer);

      // Both settle before going on, so a player that came after the other one failed is still destroyed.
      const [audio, video] = await Promise.allSettled([
        RemoteYTPlayer.create(audioContainer, playerUrl, audioId, { muted: false, signedIn, signal, resumeDelay }).then(
          (player) => {
            audioPlayer = own(player);
          },
        ),
        RemoteYTPlayer.create(containerRef, playerUrl, videoId, { muted: true, signedIn, signal, resumeDelay }).then(
          (player) => {
            videoPlayer = own(player);
          },
        ),
      ]);
      if (audio.status === "rejected") throw audio.reason;
      // The muted video failing shouldn't keep the audio from playing (like a late failure, below).
      if (video.status === "rejected" && !signal.aborted) {
        console.warn("YouTube video track failed; continuing with audio:", video.reason);
      }
      hasSeparateVideo = !!videoPlayer;
    } else {
      // Single player: audio-only or same ID for both
      const id = audioId || videoId;
      if (!id) throw new Error("No YouTube video to play");
      audioPlayer = own(await RemoteYTPlayer.create(containerRef, playerUrl, id, { signedIn, signal, resumeDelay }));
    }

    signal.throwIfAborted();
    const player = audioPlayer!;
    // Invoked from the message handler, i.e. an event context.
    // oxlint-disable-next-line solid/reactivity
    player.onEnded = () => {
      videoPlayer?.pause();
      props.onEnded?.();
    };

    player.onPlayed = () => youtubeBlock.played();

    // Surface late failures the same way local songs surface media errors.
    // oxlint-disable-next-line solid/reactivity
    player.onFailure = (code) => {
      // Only the first one counts: it may already be loading again.
      player.onFailure = undefined;
      videoPlayer?.pause();
      void handleFailure(code, { name: `YouTubeError ${code}` }, signal, !player.played);
    };

    // The muted video track failing shouldn't kill the round while audio still plays.
    if (videoPlayer) {
      videoPlayer.onFailure = (code) => {
        console.warn(`YouTube video track failed with error ${code}; continuing with audio`);
      };
    }

    duration = player.duration;
    // While the song's title shows. A failure goes through `onFailure`, a failed video track is left out.
    const [loaded] = await Promise.all([
      preload(player, { position, audible: true }),
      videoPlayer && preload(videoPlayer, { position, audible: false }),
    ]);
    signal.throwIfAborted();
    if (!loaded) return;
    setReady(true);
    props.onCanPlayThrough?.();
  };

  /** Loads the song, and once more if YouTube may only refuse this connection. The round waits: its clock stands still. */
  const open = async (signal: AbortSignal) => {
    // The players are made for the videos the component was mounted with.
    const audioId = untrack(() => props.audioYoutubeId);
    const videoId = untrack(() => props.videoYoutubeId) ?? null;
    try {
      await initialize(audioId, videoId, signal);
    } catch (error) {
      await handleFailure(error instanceof YoutubeError ? error.code : undefined, error, signal, true);
    }
  };

  const handleFailure = async (code: number | undefined, error: unknown, signal: AbortSignal, mayRetry: boolean) => {
    if (signal.aborted) return;
    const again = mayRetry && (await youtubeBlock.retry(code));
    if (signal.aborted) return;

    // Not half set up: a player that did start goes too.
    if (audioPlayer && untrack(ready)) position = audioPlayer.currentTime();
    destroyPlayers();
    containerRef.replaceChildren();
    setReady(false);
    if (again) {
      console.warn(`YouTube refused to play (error ${code}), trying again over IPv4`);
      await open(signal);
      return;
    }

    if (code === undefined) console.error("Failed to initialize YouTube player:", error);
    else console.error(`YouTube playback failed with error ${code}`);
    report("youtube.play", code === undefined ? error : { name: `YouTubeError ${code}` });
    const songId = untrack(() => props.audioYoutubeId ?? props.videoYoutubeId) ?? "";
    const blocked = youtubeBlock.failed(songId, code);
    untrack(() => props.onError?.(blocked));
  };

  onSettled(() => {
    const controller = new AbortController();

    if (untrack(() => !props.audioYoutubeId && !props.videoYoutubeId)) {
      props.onError?.(false);
    } else {
      void open(controller.signal);
    }

    return () => {
      controller.abort();
      destroyPlayers();
    };
  });

  createEffect(
    () => [props.playing, ready()] as const,
    ([shouldPlay, isReady]) => {
      if (!audioPlayer || !isReady) return;
      if (shouldPlay) {
        timing.refresh();
        audioPlayer.play();
        videoPlayer?.play();
      } else {
        audioPlayer.pause();
        videoPlayer?.pause();
      }
    },
  );

  // Periodically sync video to audio when both are playing
  createEffect(
    () => ready() && hasSeparateVideo,
    (syncing) => {
      if (!syncing) return;
      const syncInterval = setInterval(syncVideoToAudio, 3000);
      return () => clearInterval(syncInterval);
    },
  );

  createEffect(
    () => ({ volume: props.volume ?? 1, ready: ready() }),
    ({ volume, ready }) => {
      if (audioPlayer && ready) audioPlayer.setVolume(volume);
    },
  );

  createRefContent(
    () => props.ref,
    () => ({
      getCurrentTime: () => timing.toSong(audioPlayer && ready() ? audioPlayer.currentTime() : position),
      getStartDelay: () => timing.resumeDelay() * 1000,
      getDuration: () => {
        if (audioPlayer && ready()) {
          return audioPlayer.duration || duration;
        }
        return duration;
      },
      setCurrentTime: (time: number) => {
        position = timing.toVideo(time);
        // It's there already at the start of a round. YouTube would load again.
        if (audioPlayer && ready() && Math.abs(audioPlayer.currentTime() - position) > 0.01) {
          audioPlayer.seekTo(position);
          videoPlayer?.seekTo(position);
        }
      },
    }),
  );

  return <div ref={containerRef} class={cn("h-full w-full bg-black", props.class)} />;
}
