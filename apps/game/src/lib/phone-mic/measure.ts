import { measureDelays, type MeasureOptions } from "~/lib/audio/mic-delay";
import { MIC_COLORS } from "~/lib/utils/color";

import { phoneMics } from "./index";

/** Phones may first have to ask for the microphone, or need a tap. */
const READY_MS = 12_000;
/** Phones call the clock every second and get their delay with it. */
const SAVED_MS = 3000;

async function until(condition: () => boolean, withinMs: number, signal: AbortSignal) {
  const end = performance.now() + withinMs;
  while (!condition() && performance.now() < end) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    signal.throwIfAborted();
  }
}

/**
 * Measures how late the connected phones hear the speakers, all with one melody, and has each keep its delay.
 * `delay` is missing for a phone that didn't hear it clearly.
 */
export async function measurePhoneDelays(options: MeasureOptions): Promise<{ userId: string; delay?: number }[]> {
  const ids = phoneMics.phones();
  if (ids.length === 0) return [];

  const stop = phoneMics.setMeasuring(ids.map((userId, i) => ({ userId, color: MIC_COLORS[i % MIC_COLORS.length]! })));
  try {
    const heard = () => ids.filter((id) => !phoneMics.problem(id));
    await until(() => heard().length === ids.length, READY_MS, options.signal);
    if (heard().length === 0) return ids.map((userId) => ({ userId }));

    const delays = await measureDelays(
      ids.map((id) => (hear) => phoneMics.subscribe(id, (time, hz) => hear(time, hz))),
      options,
    );
    const results = ids.map((userId, i) => ({ userId, delay: delays[i] }));
    for (const { userId, delay } of results) if (delay !== undefined) phoneMics.offerDelay(userId, delay);
    const isSaved = ({ userId, delay }: (typeof results)[number]) =>
      delay === undefined || phoneMics.delay(userId) === delay;
    await until(() => results.every(isSaved), SAVED_MS, options.signal);
    return results.map((result) => (isSaved(result) ? result : { userId: result.userId }));
  } finally {
    stop();
  }
}
