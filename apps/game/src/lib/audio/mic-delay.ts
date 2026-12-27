import { frequencyToMidi } from "~/lib/utils/midi";

import { getAudioContext } from "./context";
import { DeliveryClock } from "./delivery-clock";
import { subscribePitchStream } from "./pitch-stream";

/** As far as the setting goes, in its steps. */
const MAX_DELAY_MS = 500;
const STEP_MS = 10;
/** Share of the melody that has to be heard on its notes. */
const MIN_HEARD = 0.6;

/** MIDI notes that fit only one way when shifted: no pitch comes back within the longest delay. */
const MELODY = [57, 64, 60, 67, 62, 69, 59, 65, 61, 68];
const NOTE_MS = 500;
/** A little less than its slot, so every note has a start and an end to line up. */
const TONE_MS = 450;
/** Time to bring the microphone to the speakers. */
const LEAD_MS = 2500;

interface MelodyNote {
  start: number;
  end: number;
  midi: number;
}

/** What the microphone heard: when each 10 ms frame was recorded and its pitch in Hz, -1 without one. */
interface HeardFrame {
  time: number;
  hz: number;
}

/** The melody's notes in time, from `startMs` on. */
export function melodyNotes(startMs: number): MelodyNote[] {
  return MELODY.map((midi, i) => ({
    start: startMs + i * NOTE_MS,
    end: startMs + i * NOTE_MS + TONE_MS,
    midi,
  }));
}

/** How much later than played the melody was heard, or `undefined` if it wasn't clearly there. */
export function findDelay(frames: readonly HeardFrame[], notes: readonly MelodyNote[]): number | undefined {
  const onNote = ({ time, hz }: HeardFrame, delay: number) => {
    const note = notes.find(({ start, end }) => start <= time - delay && time - delay < end);
    // Small speakers can swallow the lowest tone, so any octave counts.
    const off = note ? Math.abs(frequencyToMidi(hz) - note.midi) % 12 : 6;
    return Math.min(off, 12 - off) <= 0.5;
  };
  const voiced = frames.filter((frame) => frame.hz > 0);
  let best = { heard: 0, delays: [] as number[] };
  for (let delay = 0; delay <= MAX_DELAY_MS; delay += STEP_MS) {
    const heard = voiced.filter((frame) => onNote(frame, delay)).length;
    if (heard > best.heard) best = { heard, delays: [delay] };
    else if (heard === best.heard) best.delays.push(delay);
  }
  if (best.heard < (MIN_HEARD * MELODY.length * TONE_MS) / 10) return undefined;
  return best.delays[best.delays.length >> 1];
}

/**
 * How far the context's clock is ahead of `performance.now()`, in ms. It moves in steps of up to 20 ms, so it's only
 * right just after one: the furthest ahead it's seen.
 */
async function contextOffset(context: AudioContext): Promise<number> {
  let offset = -Infinity;
  for (let i = 0; i < 25; i++) {
    offset = Math.max(offset, context.currentTime * 1000 - performance.now());
    await new Promise((resolve) => setTimeout(resolve, 4));
  }
  return offset;
}

export interface MeasureOptions {
  /** 0 to 1. */
  volume: number;
  /** The game's sound delay setting: rounds run on the heard clock, so it's already accounted for there. */
  outputLatency: number;
  signal: AbortSignal;
}

/** Calls `hear` with every frame of a microphone, on `performance.now()` time, until the returned function is called. */
type Listen = (hear: (time: number, hz: number) => void) => () => void;

/** The running recording's first microphone. */
const listenToRecording: Listen = (hear) => {
  const clock = new DeliveryClock();
  return subscribePitchStream((batch, receivedAt) => {
    clock.observe(batch.sentAt, receivedAt);
    for (const frame of batch.frames) {
      const time = clock.toLocal(frame.time);
      if (frame.mic === 0 && time !== undefined) hear(time, frame.hz);
    }
  });
};

export async function measureMicDelay(options: MeasureOptions): Promise<number | undefined> {
  const [delay] = await measureDelays([listenToRecording], options);
  return delay;
}

/**
 * Plays a short melody and finds how much later each microphone hears it: the sound's way out of the speakers, into
 * the microphone and back. `undefined` for one that didn't clearly hear it.
 */
export async function measureDelays(
  microphones: readonly Listen[],
  { volume, outputLatency, signal }: MeasureOptions,
): Promise<(number | undefined)[]> {
  const context = getAudioContext();
  await context.resume();
  const contextAhead = await contextOffset(context);
  signal.throwIfAborted();

  const recordings = microphones.map((listen) => {
    const frames: HeardFrame[] = [];
    return { frames, stop: listen((time, hz) => frames.push({ time: time - outputLatency, hz })) };
  });

  const melodyStart = performance.now() + LEAD_MS;
  const notes = melodyNotes(melodyStart);
  const contextStart = (melodyStart + contextAhead) / 1000;
  const output = context.createGain();
  output.gain.value = volume * 0.5;
  output.connect(context.destination);
  // Overtones like a voice's: small speakers barely play the lowest one.
  const wave = context.createPeriodicWave(
    new Float32Array(7),
    Float32Array.from({ length: 7 }, (_, n) => (n === 0 ? 0 : 1 / n)),
  );
  const tones = notes.map((note, i) => {
    const tone = context.createOscillator();
    const envelope = context.createGain();
    const start = contextStart + (i * NOTE_MS) / 1000;
    const end = start + TONE_MS / 1000;
    tone.setPeriodicWave(wave);
    tone.frequency.value = 440 * 2 ** ((note.midi - 69) / 12);
    envelope.gain.setValueAtTime(0, start);
    envelope.gain.linearRampToValueAtTime(1, start + 0.01);
    envelope.gain.setValueAtTime(1, end - 0.02);
    envelope.gain.linearRampToValueAtTime(0, end);
    tone.connect(envelope).connect(output);
    tone.start(start);
    tone.stop(end);
    return tone;
  });

  try {
    const lastsMs = LEAD_MS + MELODY.length * NOTE_MS + MAX_DELAY_MS + Math.max(0, outputLatency) + 200;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, lastsMs);
      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          reject(signal.reason as Error);
        },
        { once: true },
      );
    });
  } finally {
    for (const { stop } of recordings) stop();
    for (const tone of tones) tone.stop();
    output.disconnect();
  }
  return recordings.map(({ frames }) => findDelay(frames, notes));
}
