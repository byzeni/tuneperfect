/**
 * The AudioWorklet that hands a microphone's sound to the analysis worker (see `startPitchCapture`).
 * It does nothing else: one analysis can take a phone longer than the 3 ms between two blocks, and
 * whatever doesn't fit in there costs sound. Load it with `audioWorklet.addModule`, bundled on its own
 * (Vite: `import url from "@tuneperfect/pitch/worklet?worker&url"`).
 */
import { PROCESSOR_NAME, type SoundMessage, type WorkletSetup } from "./protocol";

// The AudioWorklet global scope, which TypeScript's DOM types don't describe.
declare const currentFrame: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor): void;

/** Samples per message: about one frame's worth. */
const CHUNK = 512;

class SoundSender extends AudioWorkletProcessor {
  private output: MessagePort | undefined;
  private chunk = new Float32Array(CHUNK);
  private start = 0;
  private filled = 0;

  constructor() {
    super();
    this.port.onmessage = (event: MessageEvent<WorkletSetup>) => (this.output = event.data.port);
  }

  process(inputs: Float32Array[][]): boolean {
    // Mono: the first channel. A phone's microphone has one; a missing input (not started yet) is skipped.
    const channel = inputs[0]?.[0];
    if (!this.output || !channel || channel.length === 0) return true;

    // Sound is timed by where it is in the context: after a skipped block, a new chunk starts.
    if (currentFrame !== this.start + this.filled || this.filled + channel.length > CHUNK) this.send();
    if (this.filled === 0) this.start = currentFrame;
    this.chunk.set(channel, this.filled);
    this.filled += channel.length;
    if (this.filled === CHUNK) this.send();
    return true;
  }

  private send() {
    if (this.filled === 0) return;
    const samples = this.chunk.slice(0, this.filled);
    this.filled = 0;
    const message: SoundMessage = { start: this.start, samples };
    this.output?.postMessage(message, [samples.buffer]);
  }
}

registerProcessor(PROCESSOR_NAME, SoundSender);
