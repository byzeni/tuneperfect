import { measureMicDelay, type MeasureOptions } from "~/lib/audio/mic-delay";

import { phoneMics, type PhoneSinger } from "./index";

/** A phone may first have to ask for the microphone, or need a tap. */
const READY_MS = 12_000;
/** Phones call the clock every second and get their delay with it. */
const SAVED_MS = 3000;

async function until(condition: () => boolean, withinMs: number, signal: AbortSignal) {
  const end = performance.now() + withinMs;
  while (!condition() && performance.now() < end) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    signal.throwIfAborted();
  }
  return condition();
}

/**
 * Measures how late a singer's phone hears the speakers and has it keep that delay. Otherwise says whether the phone
 * didn't answer (no microphone, or gone) or didn't clearly hear the melody.
 */
export async function measurePhoneDelay(
  phone: PhoneSinger,
  options: MeasureOptions,
): Promise<number | "no-answer" | "not-heard"> {
  const { userId } = phone;
  const stop = phoneMics.setMeasuring(phone);
  try {
    if (!(await until(() => !phoneMics.problem(userId), READY_MS, options.signal))) return "no-answer";
    const delay = await measureMicDelay(options, (hear) => phoneMics.subscribe(userId, (time, hz) => hear(time, hz)));
    if (delay === undefined) return "not-heard";
    phoneMics.offerDelay(userId, delay);
    const isSaved = await until(() => phoneMics.delay(userId) === delay, SAVED_MS, options.signal);
    return isSaved ? delay : "no-answer";
  } finally {
    stop();
  }
}
