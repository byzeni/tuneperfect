import fs from "node:fs";
import path from "node:path";

import { native } from "../native";

/** A player asks for its file again with every seek, and song select goes back and forth. About 60 KB each. */
const MAX_CACHED = 8;

const cache = new Map<string, Promise<Uint8Array | null>>();

/**
 * What to send before the MP3 at `filePath` so that players can seek in it exactly (see `mp3_index.rs`), or
 * `null` when the file is better sent as it is. That's also the answer when something goes wrong: a
 * song that starts a bit off is better than none.
 */
export async function mp3SeekHeader(filePath: string, warn: (message: string) => void): Promise<Uint8Array | null> {
  if (path.extname(filePath).toLowerCase() !== ".mp3") return null;
  const stat = await fs.promises.stat(filePath).catch(() => null);
  if (!stat?.isFile()) return null;

  // The header only fits the file it was made from.
  const key = `${stat.size}:${stat.mtimeMs}:${filePath}`;
  const header =
    cache.get(key) ??
    native.mp3SeekHeader(filePath).catch((error: unknown) => {
      warn(`Couldn't index ${filePath}: ${String(error)}`);
      return null;
    });

  // The most recently used one is last.
  cache.delete(key);
  cache.set(key, header);
  for (const oldest of cache.keys()) {
    if (cache.size <= MAX_CACHED) break;
    cache.delete(oldest);
  }
  return header;
}
