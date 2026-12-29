import { createFileRoute } from "@tanstack/solid-router";

import { native } from "~/lib/native/client";
import YoutubeSettingsScreen from "~/screens/settings/youtube";

export const Route = createFileRoute("/settings/youtube")({
  component: YoutubeSettingsScreen,
  loader: () => native.youtube.isSignedIn(),
});
