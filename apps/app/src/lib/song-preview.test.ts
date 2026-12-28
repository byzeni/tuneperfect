import type { GameClient } from "@tuneperfect/webrtc/contracts/game";
import { createMemo, createRoot, createSignal, flush, onCleanup } from "solid-js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createSongPreview } from "./song-preview";

const [visible, setVisible] = createSignal(true);
vi.mock("~/stores/connection", () => ({ connectionStore: { visible: () => visible() } }));
const notify = vi.hoisted(() => vi.fn());
vi.mock("~/lib/toast", () => ({ notify }));

const CLIP = `data:audio/mp4;base64,${btoa("clip")}`;
let players: FakeAudio[];
let dispose: () => void;

class FakeAudio extends EventTarget {
  src = "";
  play = vi.fn(async () => {});
  pause = vi.fn();
  constructor() {
    super();
    players.push(this);
  }
}

function setup(features = ["song-preview"]) {
  const answers = new Map<string, (dataUrl: string | null) => void>();
  const ask = vi.fn(
    ({ songId }: { songId: string }) =>
      new Promise((resolve) => answers.set(songId, (dataUrl) => resolve({ dataUrl }))),
  );
  const game = { songs: { preview: ask } } as unknown as GameClient;
  const [micActive, setMicActive] = createSignal(false);
  const preview = createRoot((cleanup) => {
    dispose = cleanup;
    return createSongPreview({ client: () => game, features: () => features }, micActive);
  });
  const answer = async (songId: string, dataUrl: string | null) => {
    answers.get(songId)!(dataUrl);
    await new Promise((resolve) => setTimeout(resolve));
    flush();
  };
  const tap = (songId: string) => {
    preview.toggle(songId);
    flush();
  };
  return { preview, ask, answer, tap, setMicActive };
}

beforeEach(() => {
  players = [];
  vi.stubGlobal("Audio", FakeAudio);
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:clip");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});
afterEach(() => {
  dispose();
  setVisible(true);
  flush();
  notify.mockReset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("unlocks its one player within the tap, then plays what the game sends", async () => {
  const { preview, answer, tap } = setup();
  tap("a");
  expect(players[0]!.play).toHaveBeenCalledOnce();
  expect(preview.current()).toEqual({ songId: "a", status: "loading" });
  await answer("a", CLIP);
  expect(players[0]!.src).toBe("blob:clip");
  expect(preview.current()).toEqual({ songId: "a", status: "playing" });
  players[0]!.dispatchEvent(new Event("ended"));
  flush();
  expect(preview.current()).toBeUndefined();
  tap("b");
  expect(players).toHaveLength(1);
});

it("only plays the song tapped last, and a second tap stops it", async () => {
  const { preview, answer, tap } = setup();
  tap("a");
  tap("b");
  await answer("a", CLIP);
  expect(preview.current()).toEqual({ songId: "b", status: "loading" });
  await answer("b", CLIP);
  expect(preview.current()?.status).toBe("playing");
  tap("b");
  expect(preview.current()).toBeUndefined();
  expect(players[0]!.pause).toHaveBeenCalled();
});

it("says when there's nothing to hear, and also when the phone can't play it", async () => {
  const { preview, answer, tap } = setup();
  tap("a");
  await answer("a", null);
  expect(preview.current()).toBeUndefined();
  expect(notify).toHaveBeenCalledOnce();
  tap("b");
  players[0]!.play.mockRejectedValue(new DOMException("", "NotSupportedError"));
  await answer("b", CLIP);
  expect(preview.current()).toBeUndefined();
  expect(notify).toHaveBeenCalledTimes(2);
});

it("stops when this phone becomes a microphone, goes to the background or loses the song's row", async () => {
  const { preview, answer, tap, setMicActive } = setup();
  for (const quiet of [() => setMicActive(true), () => setVisible(false), () => preview.leave("a")]) {
    tap("a");
    await answer("a", CLIP);
    expect(preview.current()).toBeDefined();
    preview.leave("another");
    quiet();
    flush();
    flush();
    expect(preview.current()).toBeUndefined();
    setMicActive(false);
    setVisible(true);
    flush();
  }
});

it("stops when the row of its song is taken down", async () => {
  const { preview, answer, tap } = setup();
  tap("a");
  await answer("a", CLIP);
  const [shown, setShown] = createSignal(true);
  const removeRow = createRoot((cleanup) => {
    createMemo(() => {
      if (shown()) onCleanup(() => preview.leave("a"));
    });
    return cleanup;
  });
  flush();
  setShown(false);
  flush();
  expect(preview.current()).toBeUndefined();
  removeRow();
});

it("isn't offered by older games or while singing", () => {
  const old = setup([]);
  expect(old.preview.available()).toBe(false);
  old.tap("a");
  expect(old.ask).not.toHaveBeenCalled();
  dispose();
  const { preview, ask, tap, setMicActive } = setup();
  expect(preview.available()).toBe(true);
  setMicActive(true);
  flush();
  tap("a");
  expect(ask).not.toHaveBeenCalled();
});
