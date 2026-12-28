import { beforeEach, expect, it, vi } from "vitest";

import type { LibraryEntry } from "~/lib/library/types";
import type { LocalSong } from "~/lib/ultrastar/song";

import type { SongPreviewRequest } from "./song-preview.worker";

const local = (audioUrl: string | null, videoUrl: string | null = null) =>
  ({ audioUrl, videoUrl, videoGap: 2000, previewStart: 30_000 }) as unknown as LocalSong;
const entry = (title: string, more: Partial<LibraryEntry>) => ({ title, artist: "Band", ...more }) as LibraryEntry;
const online = (sampleUrl: string | null) => ({ sampleUrl }) as LibraryEntry["online"];

const songs: Record<string, LibraryEntry> = {
  file: entry("File", { local: local("media://local/file") }),
  video: entry("Video", { local: local(null, "media://local/video") }),
  broken: entry("Both", { local: local("media://local/broken") }),
  silent: entry("Silent", { local: local(null) }),
  "usdb:1": entry(" both ", { online: online("sample") }),
  "usdb:2": entry("None", { online: online(null) }),
};
let offline = false;
vi.mock("~/lib/library/song-id", () => ({ resolveSongId: (id: string) => songs[id] }));
vi.mock("~/lib/remote/access", () => ({ isMember: (userId: string) => userId === "member" }));
vi.mock("~/lib/media/playback-controller", () => ({ previewStartMs: (song: LocalSong) => song.previewStart }));
vi.mock("~/stores/library", () => ({
  libraryStore: {
    entries: () => [songs["usdb:2"], songs["usdb:1"]],
    sampleUrl: (item?: LibraryEntry) => (item?.online?.sampleUrl && !offline ? "media://usdb-sample/both" : null),
  },
}));

const asked: SongPreviewRequest[] = [];
class FakeWorker extends EventTarget {
  terminate() {}
  postMessage(request: SongPreviewRequest) {
    asked.push(request);
    const dataUrl = request.url.includes("broken") ? null : `clip of ${request.url}`;
    queueMicrotask(() => this.dispatchEvent(new MessageEvent("message", { data: { id: request.id, dataUrl } })));
  }
}
vi.stubGlobal("Worker", FakeWorker);
const { songPreview } = await import("./song-preview");

beforeEach(() => {
  asked.length = 0;
  offline = false;
});

it("takes the local file from its preview position, or the video when it has the sound", async () => {
  expect(await songPreview("member", "file")).toBe("clip of media://local/file");
  expect(asked[0]!.startMs).toBe(30_000);
  expect(await songPreview("member", "video")).toBe("clip of media://local/video");
  expect(asked[1]!.startMs).toBe(32_000);
});

it("falls back to USDB's sample of the same song", async () => {
  expect(await songPreview("member", "broken")).toBe("clip of media://usdb-sample/both");
  offline = true;
  expect(await songPreview("member", "broken")).toBeNull();
});

it("plays USDB's sample for USDB songs, and nothing where there is none", async () => {
  expect(await songPreview("member", "usdb:1")).toBe("clip of media://usdb-sample/both");
  expect(await songPreview("member", "usdb:2")).toBeNull();
  expect(await songPreview("member", "silent")).toBeNull();
  expect(await songPreview("member", "unknown")).toBeNull();
});

it("copies a song once for everyone, but tries again what failed", async () => {
  await songPreview("member", "file");
  expect(asked).toHaveLength(0);
  await songPreview("member", "broken");
  await songPreview("member", "broken");
  expect(asked.filter(({ url }) => url.includes("broken"))).toHaveLength(2);
});

it("only answers phones in the lobby", async () => {
  expect(await songPreview("stranger", "file")).toBeNull();
  expect(asked).toHaveLength(0);
});
