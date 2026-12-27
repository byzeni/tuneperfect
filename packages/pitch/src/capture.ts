import { FRAME_STRIDE, type FramesMessage, PROCESSOR_NAME, type WorkerSetup, type WorkletSetup } from "./protocol";

/** A frame on the page's clock: `time` is `performance.now()` time. */
export interface CapturedFrame {
  time: number;
  /** Hz, or -1 without a pitch. */
  hz: number;
  /** Peak level of the frame's window, 0–1. */
  level: number;
}

/**
 * What a phone asks the browser for: the raw microphone. Echo cancellation and noise suppression
 * flatten held notes, and automatic gain moves the level the threshold is compared with. The latency
 * is a wish: browsers that know it use the smallest buffer the device has.
 */
export function microphoneConstraints(deviceId?: string): MediaTrackConstraints & { latency: number } {
  return {
    deviceId: deviceId ? { exact: deviceId } : undefined,
    channelCount: 1,
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    latency: 0,
  };
}

/** How long a fast delivery keeps counting as the reference. */
const CLOCK_WINDOW_MS = 5000;

/**
 * Maps the audio context's time to `performance.now()`. The worklet's sound takes a little
 * while to reach the worker, more when it's busy; the fastest delivery of the last few seconds is
 * the best guess of the clocks' offset (the same idea as the game's `DeliveryClock`).
 */
export class ContextClock {
  private deliveries: { receivedAt: number; offset: number }[] = [];
  private offset: number | undefined;

  /** A message sent at context time `sentAtMs` arrived at `receivedAt`. */
  observe(sentAtMs: number, receivedAt: number) {
    const offset = receivedAt - sentAtMs;
    this.deliveries.push({ receivedAt, offset });
    while (this.deliveries.length > 1 && this.deliveries[0]!.receivedAt < receivedAt - CLOCK_WINDOW_MS) {
      this.deliveries.shift();
    }
    let min = Infinity;
    for (const delivery of this.deliveries) min = Math.min(min, delivery.offset);
    this.offset = min;
  }

  toLocal(contextMs: number): number | undefined {
    return this.offset === undefined ? undefined : contextMs + this.offset;
  }

  reset() {
    this.deliveries = [];
    this.offset = undefined;
  }
}

export interface PitchCaptureOptions {
  /**
   * Create it in the tap that starts the microphone, before awaiting anything: iOS only lets a
   * context start from a user gesture.
   */
  context: AudioContext;
  stream: MediaStream;
  /** Where the bundled worklet (`@tuneperfect/pitch/worklet`) is served. */
  workletUrl: string;
  /** Where the bundled worker (`@tuneperfect/pitch/worker`) is served. */
  workerUrl: string;
  /** The bytes of `@tuneperfect/pitch/pitch.wasm`. */
  wasm: ArrayBuffer;
  /** Percent of full scale; default 1, like a new microphone in the game. */
  threshold?: number;
  /** Frames as they're analysed, about every 10 ms. */
  onFrames: (frames: CapturedFrame[]) => void;
  /** The worklet or the worker failed; both stay silent until replaced. */
  onError: () => void;
}

export interface PitchCapture {
  /** Stops analysing. The stream and the context stay the caller's. */
  stop: () => void;
}

const loadedContexts = new WeakSet<BaseAudioContext>();

/** Analyses a microphone stream with the game's pitch analysis, in a worker fed by an AudioWorklet. */
export async function startPitchCapture(options: PitchCaptureOptions): Promise<PitchCapture> {
  const { context } = options;
  if (!loadedContexts.has(context)) {
    await context.audioWorklet.addModule(options.workletUrl);
    loadedContexts.add(context);
  }

  const node = new AudioWorkletNode(context, PROCESSOR_NAME, {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    channelCount: 1,
    channelCountMode: "explicit",
  });
  const worker = new Worker(options.workerUrl, { type: "module" });

  const clock = new ContextClock();
  // Only reset on a context state change. A busy page can receive a backlog while audio time keeps advancing.
  const onStateChange = () => clock.reset();
  context.addEventListener("statechange", onStateChange);
  worker.onmessage = (event: MessageEvent<FramesMessage>) => {
    const { sentAt, receivedAt, frames } = event.data;
    clock.observe(sentAt * 1000, receivedAt - performance.timeOrigin);

    const out: CapturedFrame[] = [];
    for (let i = 0; i + FRAME_STRIDE <= frames.length; i += FRAME_STRIDE) {
      const time = clock.toLocal(frames[i]! * 1000);
      if (time !== undefined) out.push({ time, hz: frames[i + 1]!, level: frames[i + 2]! });
    }
    if (out.length > 0) options.onFrames(out);
  };

  // Only the caller can prompt for a tap when resume() needs a user gesture.
  node.addEventListener("processorerror", options.onError);
  worker.addEventListener("error", options.onError);

  // The sound goes straight from the audio thread to the worker, past a page that may be busy.
  const sound = new MessageChannel();
  const workerSetup: WorkerSetup = {
    port: sound.port1,
    wasm: options.wasm,
    sampleRate: context.sampleRate,
    threshold: options.threshold ?? 1,
  };
  worker.postMessage(workerSetup, [sound.port1]);
  const workletSetup: WorkletSetup = { port: sound.port2 };
  node.port.postMessage(workletSetup, [sound.port2]);

  const source = context.createMediaStreamSource(options.stream);
  // Some browsers only run nodes that lead to the speakers; a muted gain keeps it silent.
  const sink = context.createGain();
  sink.gain.value = 0;
  source.connect(node);
  node.connect(sink);
  sink.connect(context.destination);

  return {
    stop: () => {
      context.removeEventListener("statechange", onStateChange);
      node.removeEventListener("processorerror", options.onError);
      worker.onmessage = null;
      worker.terminate();
      source.disconnect();
      node.disconnect();
      sink.disconnect();
    },
  };
}
