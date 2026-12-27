/**
 * The worker that analyses a phone's microphone: it runs the WebAssembly analysis on the sound it
 * reads from the microphone or gets from the worklet, and posts the frames to the page (see `startPitchCapture`). Bundle it on its own
 * (Vite: `import url from "@tuneperfect/pitch/worker?worker&url"`).
 */
import { PitchAnalyzer } from "./analyzer";
import { MicrophoneClock } from "./microphone-clock";
import type { FramesMessage, SoundMessage, WorkerSetup } from "./protocol";
import { SoundQueue } from "./sound-queue";

// The worker's global scope; the package's types are the page's.
declare const self: {
  onmessage: ((event: MessageEvent<WorkerSetup>) => void) | null;
  postMessage(message: FramesMessage, transfer: Transferable[]): void;
};

self.onmessage = ({ data: { sound, wasm, threshold, gain } }) => {
  if ("port" in sound) {
    const hear = createAnalysis(wasm, sound.sampleRate, threshold, gain);
    sound.port.onmessage = (event: MessageEvent<SoundMessage>) => hear(event.data);
    return;
  }
  // A rejection stays inside the worker, a thrown error reaches the page.
  readMicrophone(sound.microphone, wasm, threshold, gain).catch((error: unknown) => {
    setTimeout(() => {
      throw error;
    });
  });
};

async function readMicrophone(
  microphone: ReadableStream<AudioData>,
  wasm: ArrayBuffer,
  threshold: number,
  gain: number,
) {
  const reader = microphone.getReader();
  const clock = new MicrophoneClock();
  let hear: ((sound: SoundMessage) => void) | undefined;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    const { timestamp, numberOfFrames, sampleRate } = value;
    hear ??= createAnalysis(wasm, sampleRate, threshold, gain);
    const samples = new Float32Array(numberOfFrames);
    value.copyTo(samples, { planeIndex: 0, format: "f32-planar" });
    value.close();
    hear({ start: clock.next(timestamp, numberOfFrames, sampleRate), samples });
  }
}

/** Posts the frames of the sound it's given, in order. */
function createAnalysis(wasm: ArrayBuffer, sampleRate: number, threshold: number, gain: number) {
  const queue = new SoundQueue(PitchAnalyzer.create(new WebAssembly.Module(wasm), sampleRate, threshold));

  // One sound per task: what arrived in the meantime gets in line first, so the queue knows how far behind it is.
  const tasks = new MessageChannel();
  let scheduled = false;
  const schedule = () => {
    if (scheduled || queue.size === 0) return;
    scheduled = true;
    tasks.port2.postMessage(null);
  };
  tasks.port1.onmessage = () => {
    scheduled = false;
    const frames: number[] = [];
    const done = queue.next((end, hz, level) => frames.push(end / sampleRate, hz, level));
    if (done && frames.length > 0) {
      const out = Float64Array.from(frames);
      self.postMessage({ sentAt: done.end / sampleRate, receivedAt: done.receivedAt, frames: out }, [out.buffer]);
    }
    schedule();
  };

  return (sound: SoundMessage) => {
    if (gain !== 1) for (let i = 0; i < sound.samples.length; i++) sound.samples[i]! *= gain;
    queue.add(sound, performance.timeOrigin + performance.now());
    schedule();
  };
}
