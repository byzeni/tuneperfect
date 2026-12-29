import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const handlers = vi.hoisted(() => new Map<string, (request: Request) => Response | Promise<Response>>());
const allowed = vi.hoisted(() => ({ root: "" }));
const mp3SeekHeader = vi.hoisted(() => vi.fn<(file: string) => Promise<Uint8Array | null>>());

vi.mock("electron", () => ({
  protocol: { handle: (scheme: string, handler: (request: Request) => Response) => handlers.set(scheme, handler) },
}));
vi.mock("../native", () => ({
  native: { isPathAllowed: (file: string) => file.startsWith(allowed.root + path.sep), mp3SeekHeader },
}));

const { SONG_FILES_BASE_URL, seekableUrl, usdbSampleUrl } = await import("../../src/lib/native/media");
const { handleMediaProtocol, mediaTarget } = await import("./media");

const urlFor = (file: string) => `${SONG_FILES_BASE_URL}/${encodeURIComponent(file)}`;

describe("mediaTarget", () => {
  it("decodes the song file path the addon encoded", () => {
    expect(mediaTarget(urlFor("/Music/Artist - Title/song (live).mp3"))).toEqual({
      kind: "song-file",
      path: "/Music/Artist - Title/song (live).mp3",
      seekable: false,
    });
    expect(mediaTarget(seekableUrl(urlFor("C:\\Songs\\Ärzte\\who?.mp3")))).toEqual({
      kind: "song-file",
      path: "C:\\Songs\\Ärzte\\who?.mp3",
      seekable: true,
    });
  });

  it("decodes the sample URL the renderer encoded", () => {
    expect(mediaTarget(usdbSampleUrl("\thttps://example.com/a.mp3?x=1&y=2"))).toEqual({
      kind: "usdb-sample",
      url: "https://example.com/a.mp3?x=1&y=2",
    });
  });

  it("rejects anything else", () => {
    expect(mediaTarget("media://other/%2Fsong.mp3")).toBeNull();
    expect(mediaTarget("app://tuneperfect/%2Fsong.mp3")).toBeNull();
    expect(mediaTarget(`${SONG_FILES_BASE_URL}/`)).toBeNull();
    expect(mediaTarget(`${SONG_FILES_BASE_URL}/%E0%A4%A`)).toBeNull();
  });
});

describe("media protocol", () => {
  let dir: string;
  let song: string;
  let outside: string;

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "tp-media-"));
    fs.mkdirSync(path.join(dir, "songs"));
    song = path.join(dir, "songs", "song.mp3");
    outside = path.join(dir, "secret.txt");
    fs.writeFileSync(song, "song");
    fs.writeFileSync(outside, "secret");
    allowed.root = path.join(dir, "songs");
    handleMediaProtocol("app://tuneperfect", () => {});
  });

  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const handle = (url: string, init?: RequestInit) => Promise.resolve(handlers.get("media")!(new Request(url, init)));

  it("serves files in granted folders, with CORS for the app", async () => {
    const response = await handle(urlFor(song), { headers: { Range: "bytes=1-" } });

    expect(response.status).toBe(206);
    expect(await response.text()).toBe("ong");
    expect(response.headers.get("access-control-allow-origin")).toBe("app://tuneperfect");
  });

  it("puts an MP4's header in front of an MP3 for players that seek", async () => {
    mp3SeekHeader.mockResolvedValue(new TextEncoder().encode("index-"));

    const response = await handle(seekableUrl(urlFor(song)));
    expect(response.headers.get("content-type")).toBe("audio/mp4");
    expect(await response.text()).toBe("index-song");

    // Indexed once per file, and only when asked for.
    expect(await (await handle(seekableUrl(urlFor(song)), { headers: { Range: "bytes=7-" } })).text()).toBe("ong");
    expect(await (await handle(urlFor(song))).text()).toBe("song");
    expect(mp3SeekHeader).toHaveBeenCalledTimes(1);

    // A changed file needs a new index. One that can't be made leaves the file as it is.
    fs.writeFileSync(song, "new song");
    mp3SeekHeader.mockRejectedValue(new Error("unreadable"));
    expect(await (await handle(seekableUrl(urlFor(song)))).text()).toBe("new song");
    expect(mp3SeekHeader).toHaveBeenCalledTimes(2);
    fs.writeFileSync(song, "song");
  });

  it("refuses files outside the granted folders", async () => {
    const response = await handle(urlFor(outside));

    expect(response.status).toBe(403);
    expect(response.headers.get("access-control-allow-origin")).toBe("app://tuneperfect");
  });

  it("refuses samples off the public internet", async () => {
    const response = await handle(usdbSampleUrl("https://192.168.178.1/a.mp3"));

    expect(response.status).toBe(403);
    expect(response.headers.get("access-control-allow-origin")).toBe("app://tuneperfect");
  });

  it("only reads", async () => {
    expect((await handle(urlFor(song), { method: "POST" })).status).toBe(405);
  });
});
