import fs from "node:fs";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: {}, crashReporter: {} }));

const { stopCrashHandler } = await import("./crashes");

function processes(running: Record<string, string>) {
  vi.spyOn(fs, "readdirSync").mockReturnValue(["self", ...Object.keys(running)] as never);
  vi.spyOn(fs, "readlinkSync").mockImplementation((file) => {
    const exe = running[String(file).split("/")[2]!];
    if (!exe) throw new Error("EACCES");
    return exe;
  });
  return vi.spyOn(process, "kill").mockReturnValue(true);
}

const { platform } = process;
beforeEach(() => {
  Object.defineProperty(process, "platform", { value: "linux" });
});
afterEach(() => {
  vi.restoreAllMocks();
  Object.defineProperty(process, "platform", { value: platform });
  vi.unstubAllEnvs();
});

const RUNNING = {
  "10": "/tmp/.mount_a/tuneperfect",
  "11": "/tmp/.mount_a/chrome_crashpad_handler",
  "12": "/tmp/.mount_b/chrome_crashpad_handler",
  "13": "",
};

it("only stops the handler of this AppImage", () => {
  vi.stubEnv("APPIMAGE", "/home/anna/tune.AppImage");
  const kill = processes(RUNNING);
  stopCrashHandler("/tmp/.mount_a");
  expect(kill.mock.calls).toEqual([[11, "SIGKILL"]]);
});

it("leaves it alone where its files stay", () => {
  vi.stubEnv("APPIMAGE", undefined);
  const kill = processes(RUNNING);
  stopCrashHandler("/tmp/.mount_a");
  expect(kill).not.toHaveBeenCalled();
});
