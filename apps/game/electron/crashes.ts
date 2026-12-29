import fs from "node:fs";
import path from "node:path";

import { app, crashReporter } from "electron";

/**
 * Electron's crash reporter writes a dump when a process dies for real (not when it's closed or killed). Nothing is
 * uploaded and nobody reads the dumps: one that's still there at the next start means the game went down with it.
 */
export function watchCrashes() {
  crashReporter.start({ uploadToServer: false });
}

/** Deletes the dumps (they hold the process' memory) and says whether there were any. */
export function clearCrashDumps(dir = app.getPath("crashDumps")): boolean {
  let found = false;
  try {
    for (const entry of fs.readdirSync(dir, { recursive: true, encoding: "utf8" })) {
      if (!entry.endsWith(".dmp")) continue;
      fs.rmSync(path.join(dir, entry), { force: true });
      found = true;
    }
  } catch {
    // No folder: nothing ever crashed.
  }
  return found;
}

/**
 * Ends the process that writes the dumps, right before the game is gone. In an AppImage it would outlive the files it
 * runs from by a moment, crash itself, and the desktop would tell the player about it.
 */
export function stopCrashHandler(folder = path.dirname(process.execPath)) {
  if (process.platform !== "linux" || !process.env.APPIMAGE) return;
  const handler = path.join(folder, "chrome_crashpad_handler");
  for (const pid of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(pid)) continue;
    try {
      // The path has this start's own mount folder in it, so it's never another game's.
      if (fs.readlinkSync(`/proc/${pid}/exe`) === handler) process.kill(Number(pid), "SIGKILL");
    } catch {
      // Already gone, or someone else's process.
    }
  }
}
