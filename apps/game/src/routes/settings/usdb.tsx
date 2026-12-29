import { createFileRoute } from "@tanstack/solid-router";

import { native } from "~/lib/native/client";
import UsdbSettingsScreen, { setYoutubeSignedIn } from "~/screens/settings/usdb";

export const Route = createFileRoute("/settings/usdb")({
  component: UsdbSettingsScreen,
  // Refresh the shared YouTube sign-in state on every entry.
  loader: async () => {
    setYoutubeSignedIn(await native.youtube.isSignedIn().catch(() => false));
  },
});
