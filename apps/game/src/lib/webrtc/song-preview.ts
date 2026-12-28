import { versionKey } from "~/lib/library/catalog";
import { resolveSongId } from "~/lib/library/song-id";
import type { LibraryEntry } from "~/lib/library/types";
import { previewStartMs } from "~/lib/media/playback-controller";
import { isMember } from "~/lib/remote/access";
import type { LocalSong } from "~/lib/ultrastar/song";
import { libraryStore } from "~/stores/library";

import type { SongPreviewRequest, SongPreviewResponse } from "./song-preview.worker";

/** Clips kept in memory (a few hundred KB each), for people going back and forth between songs. */
const CACHE_LIMIT = 20;

// A Map keeps insertion order, so re-inserting on use makes the first entry the least recently used.
const cache = new Map<string, Promise<string | null>>();

let worker: Worker | undefined;
let nextId = 0;
const pending = new Map<number, (dataUrl: string | null) => void>();

/** The worker failed to load or crashed: its requests would never be answered. The next one starts a new worker. */
function resetWorker() {
  worker?.terminate();
  worker = undefined;
  for (const resolve of pending.values()) resolve(null);
  pending.clear();
}

/** Started on the first request, so the game pays nothing until a phone previews a song. */
function getWorker() {
  if (!worker) {
    worker = new Worker(new URL("./song-preview.worker.ts", import.meta.url), { type: "module" });
    worker.addEventListener("message", ({ data }: MessageEvent<SongPreviewResponse>) => {
      pending.get(data.id)?.(data.dataUrl);
      pending.delete(data.id);
    });
    worker.addEventListener("error", (event) => {
      console.error("[WebRTC] Song preview worker failed:", event.message);
      resetWorker();
    });
    worker.addEventListener("messageerror", resetWorker);
  }
  return worker;
}

function clip(url: string, startMs: number): Promise<string | null> {
  const key = `${startMs} ${url}`;
  const cached = cache.get(key);
  const result =
    cached ??
    new Promise<string | null>((resolve) => {
      const id = nextId++;
      pending.set(id, resolve);
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- worker messages have no target origin
      getWorker().postMessage({ id, url, startMs } satisfies SongPreviewRequest);
    });
  cache.delete(key);
  cache.set(key, result);
  if (!cached) {
    // Only what worked: a sample's host or a drive may be back for the next try.
    void result.then((dataUrl) => {
      if (!dataUrl && cache.get(key) === result) cache.delete(key);
    });
  }
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  return result;
}

/** USDB's sample of the same song, for a local one that can't be previewed. */
function onlineVersion(entry: LibraryEntry) {
  const key = versionKey(entry);
  return libraryStore.entries("usdb").find((other) => !!other.online?.sampleUrl && versionKey(other) === key);
}

function localPreview(song: LocalSong) {
  const startMs = previewStartMs(song);
  if (song.audioUrl) return clip(song.audioUrl, startMs);
  // Without an audio file the video has the sound, shifted by its gap like on the TV.
  return song.videoUrl ? clip(song.videoUrl, startMs && Math.max(0, startMs + (song.videoGap ?? 0))) : null;
}

/**
 * A few seconds of a song as a data URL, for the companion app: from the local file, where the song select's own preview
 * starts, else USDB's sample. Phones only name songs, they never see a path or an address.
 */
export async function songPreview(userId: string, songId: string): Promise<string | null> {
  const entry = isMember(userId) ? resolveSongId(songId) : undefined;
  if (!entry) return null;
  const { local } = entry;
  const preview = local && (await localPreview(local));
  if (preview) return preview;
  const sample = libraryStore.sampleUrl(local ? onlineVersion(entry) : entry);
  return sample ? clip(sample, 0) : null;
}
