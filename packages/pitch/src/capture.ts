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

/**
 * Firefox on Android records from a far quieter source than Chrome, about this much on the same phone. Its automatic
 * gain would even that out too, but it also turns up the speakers whenever nobody sings.
 */
const QUIET_FIREFOX_GAIN = 32;
export const isAndroidFirefox = (userAgent: string) => /Android.*Firefox\//.test(userAgent);
export const microphoneGain = (userAgent: string) => (isAndroidFirefox(userAgent) ? QUIET_FIREFOX_GAIN : 1);

/** How long a fast delivery keeps counting as the reference. */
const CLOCK_WINDOW_MS = 5000;

/**
 * Maps the sound's own time to `performance.now()`. It takes a little
 * while to reach the worker, more when it's busy; the fastest delivery of the last few seconds is
 * the best guess of the clocks' offset (the same idea as the game's `DeliveryClock`).
 */
export class ContextClock {
  private deliveries: { receivedAt: number; offset: number }[] = [];
  private offset: number | undefined;

  /** Sound that ended at its own time `sentAtMs` arrived at `receivedAt`. */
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
  stream: MediaStream;
  /**
   * Only needed where `readsMicrophoneDirectly()` is false. Create it in the tap that starts the microphone,
   * before awaiting anything: iOS only lets a context start from a user gesture.
   */
  context?: AudioContext;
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

/** Chromium's, not in TypeScript's types: the standard only has it in workers. */
type TrackProcessor = new (init: { track: MediaStreamTrack }) => { readable: ReadableStream<AudioData> };
const trackProcessor = () => (globalThis as { MediaStreamTrackProcessor?: TrackProcessor }).MediaStreamTrackProcessor;

/**
 * Whether the browser hands out the microphone's sound itself. Going through an AudioContext instead takes about
 * 90 ms longer on an Android phone, and a different time after every start.
 */
export const readsMicrophoneDirectly = () => trackProcessor() !== undefined;

/** Analyses a microphone stream with the game's pitch analysis, in a worker. */
export async function startPitchCapture(options: PitchCaptureOptions): Promise<PitchCapture> {
  const clock = new ContextClock();
  const source = await openSource(options, clock);
  const worker = new Worker(options.workerUrl, { type: "module" });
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
  worker.addEventListener("error", options.onError);
  const setup: WorkerSetup = {
    sound: source.sound,
    wasm: options.wasm,
    threshold: options.threshold ?? 1,
    gain: microphoneGain(navigator.userAgent),
  };
  worker.postMessage(setup, [source.transfer]);

  return {
    stop: () => {
      worker.onmessage = null;
      worker.terminate();
      source.close();
    },
  };
}

interface Source {
  sound: WorkerSetup["sound"];
  transfer: Transferable;
  close: () => void;
}

async function openSource(options: PitchCaptureOptions, clock: ContextClock): Promise<Source> {
  const Processor = trackProcessor();
  const [track] = options.stream.getAudioTracks();
  if (Processor && track) {
    const { readable } = new Processor({ track });
    // TypeScript doesn't list streams as transferable.
    return { sound: { microphone: readable }, transfer: readable as unknown as Transferable, close: () => {} };
  }
  if (!options.context) throw new Error("This browser needs an AudioContext to hear the microphone");
  return openWorklet(options.context, options, clock);
}

const loadedContexts = new WeakSet<BaseAudioContext>();

async function openWorklet(context: AudioContext, options: PitchCaptureOptions, clock: ContextClock): Promise<Source> {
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
  // Only reset on a context state change. A busy page can receive a backlog while audio time keeps advancing.
  const onStateChange = () => clock.reset();
  context.addEventListener("statechange", onStateChange);
  // Only the caller can prompt for a tap when resume() needs a user gesture.
  node.addEventListener("processorerror", options.onError);

  // The sound goes straight from the audio thread to the worker, past a page that may be busy.
  const { port1, port2 } = new MessageChannel();
  const setup: WorkletSetup = { port: port2 };
  node.port.postMessage(setup, [port2]);

  const microphone = context.createMediaStreamSource(options.stream);
  // Some browsers only run nodes that lead to the speakers; a muted gain keeps it silent.
  const sink = context.createGain();
  sink.gain.value = 0;
  microphone.connect(node);
  node.connect(sink);
  sink.connect(context.destination);

  return {
    sound: { port: port1, sampleRate: context.sampleRate },
    transfer: port1,
    close: () => {
      context.removeEventListener("statechange", onStateChange);
      node.removeEventListener("processorerror", options.onError);
      microphone.disconnect();
      node.disconnect();
      sink.disconnect();
    },
  };
}
