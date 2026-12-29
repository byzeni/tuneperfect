import { BrowserWindow, type Cookie, type CookiesSetDetails, session, shell } from "electron";

/** In memory only: what Google stores while signing in is gone once the window closes. */
const SIGN_IN_PARTITION = "youtube-sign-in";
const SIGN_IN_URL =
  "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2F";
/** Only there when someone is signed in. */
const ACCOUNT_COOKIE = "LOGIN_INFO";

export function isYoutubeCookie(cookie: Pick<Cookie, "domain">) {
  return /(^|\.)youtube\.com$/.test(cookie.domain ?? "");
}

const urlOf = (cookie: Cookie) => `https://${(cookie.domain ?? "").replace(/^\./, "")}${cookie.path ?? "/"}`;

/** What `cookies.set` needs to make the same cookie again. */
export function copyOf(cookie: Cookie): CookiesSetDetails {
  return {
    url: urlOf(cookie),
    name: cookie.name,
    value: cookie.value,
    // With a domain, it would also count for the subdomains.
    ...(cookie.hostOnly ? {} : { domain: cookie.domain }),
    path: cookie.path,
    secure: cookie.secure,
    httpOnly: cookie.httpOnly,
    sameSite: cookie.sameSite,
    expirationDate: cookie.expirationDate,
  };
}

const youtubeCookies = async (from: Electron.Session) => (await from.cookies.get({})).filter(isYoutubeCookie);

const hasAccount = (cookies: Cookie[]) => cookies.some((cookie) => cookie.name === ACCOUNT_COOKIE);

/** Whether the YouTube player is signed in, as far as the game can tell without asking YouTube. */
export async function isSignedIn() {
  return hasAccount(await youtubeCookies(session.defaultSession));
}

export async function signOut() {
  const { cookies } = session.defaultSession;
  for (const cookie of await youtubeCookies(session.defaultSession)) await cookies.remove(urlOf(cookie), cookie.name);
  await cookies.flushStore();
}

/** YouTube sets it shortly after Google sent the player there. */
const ACCOUNT_COOKIE_WAIT_MS = 10_000;

/** Chromium can't sandbox as root (e.g. Batocera), where the app itself runs with --no-sandbox. */
const isRoot = process.getuid?.() === 0;

let signInWindow: BrowserWindow | undefined;
let signingIn: Promise<boolean> | undefined;

/**
 * Lets the player sign in on Google's own page. Only YouTube's cookies are kept, the player needs no
 * others. Resolves to whether they're signed in. Called again while a window is open, it focuses that
 * one and resolves with the same result, so a reopened settings screen can't start a second sign-in.
 */
export function signIn(parent: BrowserWindow | null): Promise<boolean> {
  if (signingIn) {
    signInWindow?.focus();
    return signingIn;
  }
  signingIn = runSignIn(parent).finally(() => {
    signingIn = undefined;
  });
  return signingIn;
}

async function runSignIn(parent: BrowserWindow | null): Promise<boolean> {
  const temporary = session.fromPartition(SIGN_IN_PARTITION);
  temporary.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  temporary.setPermissionCheckHandler(() => false);

  const window = new BrowserWindow({
    ...(parent ? { parent } : {}),
    width: 520,
    height: 720,
    title: "YouTube",
    autoHideMenuBar: true,
    fullscreenable: false,
    webPreferences: { session: temporary, sandbox: !isRoot, contextIsolation: true, nodeIntegration: false },
  });
  signInWindow = window;

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) void shell.openExternal(url);
    return { action: "deny" };
  });
  window.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || input.key !== "Escape") return;
    event.preventDefault();
    window.close();
  });

  let reachedYoutube = false;
  let loadFailed = false;
  let timeout: NodeJS.Timeout | undefined;
  const close = () => {
    if (!window.isDestroyed()) window.close();
  };
  const onCookie = (_event: Electron.Event, cookie: Cookie, _cause: string, removed: boolean) => {
    if (!removed && isYoutubeCookie(cookie) && hasAccount([cookie])) close();
  };

  try {
    await new Promise<void>((resolve) => {
      window.once("closed", resolve);
      temporary.cookies.on("changed", onCookie);
      // Google sends them on to YouTube once they're signed in.
      window.webContents.on("did-navigate", (_event, url) => {
        if (URL.parse(url)?.hostname !== "www.youtube.com") return;
        reachedYoutube = true;
        timeout ??= setTimeout(close, ACCOUNT_COOKIE_WAIT_MS);
      });
      // The page itself couldn't load (offline), as opposed to a navigation we aborted by
      // closing the window (ERR_ABORTED, -3). Then the sign-in failed rather than being cancelled.
      window.webContents.on("did-fail-load", (_event, errorCode, _description, _url, isMainFrame) => {
        if (isMainFrame && errorCode !== -3) {
          loadFailed = true;
          close();
        }
      });
      void window.loadURL(SIGN_IN_URL).catch(() => {});
    });

    const cookies = await youtubeCookies(temporary);
    if (!hasAccount(cookies)) {
      // Reached YouTube without the login cookie, or the page never loaded: that's a failure to
      // report. Just closing the window without signing in is a silent cancel instead.
      if (reachedYoutube || loadFailed) throw new Error("YouTube sign-in didn't complete");
      return false;
    }
    await signOut();
    for (const cookie of cookies) await session.defaultSession.cookies.set(copyOf(cookie));
    await session.defaultSession.cookies.flushStore();
    return await isSignedIn();
  } finally {
    clearTimeout(timeout);
    temporary.cookies.off("changed", onCookie);
    signInWindow = undefined;
    await temporary.clearStorageData();
  }
}
