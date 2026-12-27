/** What the page, the audio worklet and the analysis worker tell each other. */

export const PROCESSOR_NAME = "tuneperfect-pitch";

/** Numbers per frame in a posted batch: context time (s), Hz, level. */
export const FRAME_STRIDE = 3;

/** Page → worklet: where the sound goes. Transfers the port. */
export interface WorkletSetup {
  port: MessagePort;
}

/** Page → worker, once. Transfers the port the sound comes from. */
export interface WorkerSetup {
  port: MessagePort;
  /** The bytes of `pitch.wasm`; the worker compiles them itself. */
  wasm: ArrayBuffer;
  sampleRate: number;
  /** Percent of full scale a window must exceed to have a pitch. */
  threshold: number;
}

/** Worklet → worker: a few milliseconds of sound without a gap. */
export interface SoundMessage {
  /** The context's sample count at the first sample. */
  start: number;
  samples: Float32Array;
}

/** Worker → page. */
export interface FramesMessage {
  /** Context time (s) just after the last sample of the sound these came from. */
  sentAt: number;
  /** When that sound reached the worker, in ms since the epoch: the worker's `performance.now()` starts elsewhere. */
  receivedAt: number;
  /** `[contextTime (s), hz, level] × n`, oldest first. */
  frames: Float64Array;
}
