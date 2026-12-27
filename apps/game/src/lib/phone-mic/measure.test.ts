import { encodeMicFrames } from "@tuneperfect/webrtc/contracts/game";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { setReportSink } from "~/lib/report";

const measureMicDelay = vi.fn<(...args: unknown[]) => Promise<number | undefined>>();
vi.mock("~/lib/audio/mic-delay", () => ({ measureMicDelay: (...args: unknown[]) => measureMicDelay(...args) }));

const { phoneMics, watchPhoneMic } = await import("./index");
const { measurePhoneDelay } = await import("./measure");
phoneMics.setConnectedSource(() => true);

const phone = { userId: "a", color: "sky" };
const options = () => ({ volume: 1, outputLatency: 0, signal: new AbortController().signal });
let phones: { id: string; watch: ReturnType<typeof watchPhoneMic>; timer: ReturnType<typeof setInterval> }[] = [];

/** A phone that opens its microphone when asked, and keeps the delay it's given (unless it's an old one). */
async function connect(id: string, { hears = true, keeps = true } = {}) {
  const watch = watchPhoneMic(id);
  await watch.next();
  let delayMs = 200;
  const timer = setInterval(() => {
    if (phoneMics.state(id).status !== "singing") return;
    if (hears) phoneMics.receive(id, encodeMicFrames([{ time: 1, hz: 220, level: 0.1 }]), performance.now());
    const response = phoneMics.sync(id, { status: hears ? "running" : "denied", delayMs });
    if (keeps && response.delayMs !== undefined) delayMs = response.delayMs;
  }, 200);
  phones.push({ id, watch, timer });
}

beforeEach(() => void vi.useFakeTimers());
afterEach(async () => {
  for (const { watch, timer } of phones) {
    clearInterval(timer);
    await watch.return(undefined);
  }
  phones = [];
  measureMicDelay.mockReset();
  vi.useRealTimers();
});

it("measures one singer's phone, which keeps the delay", async () => {
  await connect("a");
  await connect("b");
  const counted = vi.fn();
  setReportSink({ count: counted });
  measureMicDelay.mockImplementation(async () => {
    expect(phoneMics.state("a")).toMatchObject({ status: "singing", measuring: true });
    expect(phoneMics.state("b").status).toBe("off");
    return 230;
  });
  const done = measurePhoneDelay(phone, options());
  await vi.advanceTimersByTimeAsync(5000);
  expect(await done).toBe(230);
  expect(measureMicDelay).toHaveBeenCalledOnce();
  expect(phoneMics.delay("a")).toBe(230);
  expect(phoneMics.delay("b")).toBe(200);
  expect(phoneMics.state("a").status).toBe("off");
  // It's no song, so it says nothing about how phones do in one.
  expect(counted).not.toHaveBeenCalled();
});

it("plays nothing when the phone's microphone doesn't start", async () => {
  await connect("a", { hears: false });
  const done = measurePhoneDelay(phone, options());
  await vi.advanceTimersByTimeAsync(13_000);
  expect(await done).toBe("no-answer");
  expect(measureMicDelay).not.toHaveBeenCalled();
});

it("doesn't claim a delay the phone never took over", async () => {
  await connect("a", { keeps: false });
  measureMicDelay.mockResolvedValue(230);
  const done = measurePhoneDelay(phone, options());
  await vi.advanceTimersByTimeAsync(5000);
  expect(await done).toBe("no-answer");
});

it("says when the phone listened but didn't hear the melody", async () => {
  await connect("a");
  measureMicDelay.mockResolvedValue(undefined);
  const done = measurePhoneDelay(phone, options());
  await vi.advanceTimersByTimeAsync(5000);
  expect(await done).toBe("not-heard");
  expect(phoneMics.delay("a")).toBe(200);
});

it("turns the phones off again when the screen is left", async () => {
  await connect("a", { hears: false });
  const leaving = new AbortController();
  const done = measurePhoneDelay(phone, { ...options(), signal: leaving.signal }).catch(() => "stopped");
  await vi.advanceTimersByTimeAsync(500);
  leaving.abort();
  await vi.advanceTimersByTimeAsync(200);
  expect(await done).toBe("stopped");
  expect(phoneMics.state("a").status).toBe("off");
});
