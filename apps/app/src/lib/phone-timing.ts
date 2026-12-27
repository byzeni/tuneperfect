import { isAndroidFirefox, readsMicrophoneDirectly } from "@tuneperfect/pitch/capture";
import { phoneDelaySchema } from "@tuneperfect/webrtc/contracts/game";
import { createSignal } from "solid-js";
import * as v from "valibot";

/** Where a phone's delay starts. Measured on one Android phone next to the speakers, only a guess for Safari. */
const INITIAL_DELAY_MS = 130;
const FIREFOX_DELAY_MS = 60;

/**
 * Where a phone's delay starts, and where the browser keeps it. Reading the microphone directly has a key of its own:
 * a delay set before that is about 90 ms too long.
 */
const profile = () => ({
  initial: isAndroidFirefox(navigator.userAgent) ? FIREFOX_DELAY_MS : INITIAL_DELAY_MS,
  key: readsMicrophoneDirectly() ? "phone-mic-delay-direct-ms" : "phone-mic-delay-ms",
});

function readDelay({ initial, key }: ReturnType<typeof profile>) {
  try {
    const saved = localStorage.getItem(key);
    if (saved !== null) return v.parse(phoneDelaySchema, JSON.parse(saved));
  } catch {
    // Storage can be blocked or hold an invalid value from an older app.
  }
  return initial;
}

export function createPhoneTiming() {
  const current = profile();
  const [delay, setDelay] = createSignal(readDelay(current));
  const change = (ms: number) => {
    if (!v.is(phoneDelaySchema, ms)) return;
    setDelay(ms);
    try {
      localStorage.setItem(current.key, String(ms));
    } catch {
      // The in-memory adjustment still works for the rest of this visit.
    }
  };
  return { delay, change, initial: current.initial };
}

export const phoneTiming = createPhoneTiming();
