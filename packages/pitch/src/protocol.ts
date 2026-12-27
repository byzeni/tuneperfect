/** What the page, the audio worklet and the analysis worker tell each other. */

export const PROCESSOR_NAME = "tuneperfect-pitch";

/** Numbers per frame in a posted batch: the source's time (s), Hz, level. */
export const FRAME_STRIDE = 3;

/** Page → worklet: where the sound goes. Transfers the port. */
export interface WorkletSetup {
  port: MessagePort;
}

/** Page → worker, once. Transfers where the sound comes from. */
export interface WorkerSetup {
  /** The worklet's port, or the microphone itself. */
  sound: { port: MessagePort; sampleRate: number } | { microphone: ReadableStream<AudioData> };
  /** The bytes of `pitch.wasm`; the worker compiles them itself. */
  wasm: ArrayBuffer;
  /** Multiplies the sound. */
  gain: number;
  /** Percent of full scale a window must exceed to have a pitch. */
  threshold: number;
}

/** A few milliseconds of sound without a gap. */
export interface SoundMessage {
  /** The source's sample count at the first sample. */
  start: number;
  samples: Float32Array;
}

/** Worker → page. */
export interface FramesMessage {
  /** The source's time (s) just after the last sample of the sound these came from. */
  sentAt: number;
  /** When that sound reached the worker, in ms since the epoch: the worker's `performance.now()` starts elsewhere. */
  receivedAt: number;
  /** `[source's time (s), hz, level] × n`, oldest first. */
  frames: Float64Array;
}
