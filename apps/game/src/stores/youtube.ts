import { createSignal } from "solid-js";

import { native } from "~/lib/native/client";

/** Shared, so settings reopened during a sign-in show its result too. */
const [signedIn, setSignedIn] = createSignal(false);

export const youtubeStore = {
  signedIn,
  async refresh() {
    setSignedIn(await native.youtube.isSignedIn().catch(() => false));
  },
  /** Whether they're signed in once the window is closed. */
  async signIn() {
    const result = await native.youtube.signIn();
    setSignedIn(result);
    return result;
  },
  async signOut() {
    await native.youtube.signOut();
    setSignedIn(false);
  },
};
