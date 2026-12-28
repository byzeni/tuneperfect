/**
 * Copies a short piece out of a song for the companion app. The compressed sound goes into a small file of its own as
 * it is, nothing is decoded: a few milliseconds, off the main thread, so it never costs a running round a frame.
 */
import {
  ALL_FORMATS,
  type AudioCodec,
  BufferTarget,
  EncodedAudioPacketSource,
  EncodedPacketSink,
  FlacOutputFormat,
  Input,
  Mp3OutputFormat,
  Mp4OutputFormat,
  Output,
  UrlSource,
  WavOutputFormat,
  WebMOutputFormat,
} from "mediabunny";

/** How much phones hear. */
const CLIP_S = 15;
/** Uncompressed or lossless sound gets this big: no preview then, a phone's connection has other things to carry. */
const MAX_CLIP_BYTES = 1_500_000;
/** A USDB sample's host may answer slowly or never. */
const TIMEOUT_MS = 8000;

export interface SongPreviewRequest {
  id: number;
  url: string;
  startMs: number;
}

export interface SongPreviewResponse {
  id: number;
  dataUrl: string | null;
}

function outputFormat(codec: AudioCodec) {
  if (codec === "mp3") return new Mp3OutputFormat();
  if (codec === "flac") return new FlacOutputFormat();
  if (codec === "vorbis") return new WebMOutputFormat();
  if (codec.startsWith("pcm-")) return new WavOutputFormat();
  return new Mp4OutputFormat({ fastStart: "in-memory" });
}

async function copyClip(input: Input, startS: number): Promise<Blob | null> {
  const track = await input.getPrimaryAudioTrack();
  const codec = await track?.getCodec();
  const decoderConfig = await track?.getDecoderConfig();
  if (!track || !codec || !decoderConfig) return null;

  const format = outputFormat(codec);
  const target = new BufferTarget();
  const output = new Output({ format, target });
  const source = new EncodedAudioPacketSource(codec);
  output.addAudioTrack(source);
  await output.start();

  const sink = new EncodedPacketSink(track);
  // A set start may lie past the end of a shorter file.
  const start = Math.max(0, Math.min(startS, (await track.computeDuration()) - CLIP_S));
  const first = (await sink.getPacket(start)) ?? (await sink.getFirstPacket());
  let bytes = 0;
  for (let packet = first; packet && packet.timestamp < first!.timestamp + CLIP_S;) {
    bytes += packet.byteLength;
    if (bytes > MAX_CLIP_BYTES) {
      await output.cancel();
      return null;
    }
    await source.add(packet.clone({ timestamp: packet.timestamp - first!.timestamp }), { decoderConfig });
    packet = await sink.getNextPacket(packet);
  }
  await output.finalize();
  return bytes && target.buffer
    ? new Blob([target.buffer], { type: format.mimeType.replace("video/", "audio/") })
    : null;
}

async function createClip({ url, startMs }: SongPreviewRequest): Promise<string | null> {
  const input = new Input({
    formats: ALL_FORMATS,
    // One try is enough: a phone is waiting, and dead links are routine in USDB's catalog.
    source: new UrlSource(url, { getRetryDelay: () => null, handleUnhandledError: () => {} }),
  });
  // Ends the reads that are still waiting, too.
  const timeout = setTimeout(() => input.dispose(), TIMEOUT_MS);
  try {
    const clip = await copyClip(input, startMs / 1000);
    return clip && (await toDataUrl(clip));
  } finally {
    clearTimeout(timeout);
    input.dispose();
  }
}

function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

// The project's types are the DOM's (Window.postMessage wants a target origin); a worker posts without one.
// oxlint-disable-next-line unicorn/require-post-message-target-origin -- worker messages have no target origin
const post = (message: SongPreviewResponse) => (self as unknown as Worker).postMessage(message);

self.addEventListener("message", (event: MessageEvent<SongPreviewRequest>) => {
  const { id } = event.data;
  void createClip(event.data).then(
    (dataUrl) => post({ id, dataUrl }),
    (error: unknown) => {
      console.debug("[WebRTC] No preview:", error);
      post({ id, dataUrl: null });
    },
  );
});
