import { type Client, createORPCClient, ORPCError } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import { makePersisted, storageSync } from "@solid-primitives/storage";
import { type AppErrorCode, type AppErrorReport, createReportQueue, describeBundled } from "@tuneperfect/telemetry";
import { createSignal } from "solid-js";
import { joinURL } from "ufo";

import { config } from "./config";
import { describeUserAgent } from "./user-agent";

const STORAGE_KEY = "share-reports";

/** Whether this phone sends error reports. Null until its player answered. */
const [sharing, setSharingSignal] = makePersisted(createSignal<boolean | null>(null), {
  name: STORAGE_KEY,
  sync: storageSync,
});
export { sharing };

/** The route pattern the player is on, kept current from the router in `main.tsx`. */
let currentScreen: string | undefined;
export function setReportScreen(screen: string | undefined) {
  currentScreen = screen || undefined;
}

/** An error is waiting for an answer. Also set by a screen that breaks while Solid builds it. */
const [failed, setFailed] = createSignal(false, { ownedWrite: true });
/** Only asked once something went wrong: most players never have anything to report. */
export const shouldAsk = () => sharing() === null && failed();

/** Its own client: without the session cookie, a report doesn't say who sent it. */
const api: { telemetry: { reportAppError: Client<object, AppErrorReport, void, Error> } } = createORPCClient(
  new RPCLink({
    url: joinURL(config.API_URL, "/rpc"),
    fetch: (request, init) => fetch(request, { ...init, credentials: "omit" }),
  }),
);

/** Straight from the storage: another tab may have changed the answer. */
function currentAnswer(): boolean | undefined {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    return typeof stored === "boolean" ? stored : undefined;
  } catch {
    // Without storage there's nothing to remember an answer with, so nothing is sent.
    return undefined;
  }
}

const queue = createReportQueue<AppErrorReport>({
  sharing: currentAnswer,
  send: (report) => api.telemetry.reportAppError(report),
});

export async function setSharing(next: boolean) {
  setSharingSignal(next);
  // The signal is stored with the next update.
  await Promise.resolve();
  await queue.flush();
}

const seen = new Set<string>();

/** Tells us about an error, if the player shares them. The same one only once until the page is loaded again. */
export function report(code: AppErrorCode, error: unknown) {
  if (isExpected(error)) return;
  const description = describeBundled(error);
  const key = JSON.stringify([code, description.name, description.message, description.frames[0]]);
  if (seen.has(key)) return;
  seen.add(key);
  const os = describeUserAgent(navigator.userAgent).os;
  const system = os === "Android" ? "android" : os === "iOS" || os === "iPadOS" ? "ios" : "other";
  if (currentAnswer() === undefined) setFailed(true);
  void queue.add({ ...description, code, system, ...(currentScreen && { screen: currentScreen }) });
}

/** Cancelled, offline, or an answer of the API or the game, which count their own errors. */
function isExpected(error: unknown) {
  if (error instanceof ORPCError) return true;
  if (error instanceof DOMException) return ["AbortError", "TimeoutError", "NetworkError"].includes(error.name);
  // Chrome, Safari and Firefox.
  return (
    error instanceof TypeError &&
    ["Failed to fetch", "network error", "Load failed", "NetworkError when attempting to fetch resource."].includes(
      error.message,
    )
  );
}
