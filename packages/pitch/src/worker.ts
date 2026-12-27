/**
 * The worker that analyses a phone's microphone: it runs the WebAssembly analysis on the sound the
 * worklet sends and posts the frames to the page (see `startPitchCapture`). Bundle it on its own
 * (Vite: `import url from "@tuneperfect/pitch/worker?worker&url"`).
 */
import { PitchAnalyzer } from "./analyzer";
import type { FramesMessage, SoundMessage, WorkerSetup } from "./protocol";
import { SoundQueue } from "./sound-queue";

// The worker's global scope; the package's types are the page's.
declare const self: {
  onmessage: ((event: MessageEvent<WorkerSetup>) => void) | null;
  postMessage(message: FramesMessage, transfer: Transferable[]): void;
};

self.onmessage = ({ data: { port, wasm, sampleRate, threshold } }) => {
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

  port.onmessage = (event: MessageEvent<SoundMessage>) => {
    queue.add(event.data, performance.timeOrigin + performance.now());
    schedule();
  };
};
