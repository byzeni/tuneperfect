import { createFileRoute } from "@tanstack/solid-router";

import UsdbSettingsScreen from "~/screens/settings/usdb";
import { youtubeStore } from "~/stores/youtube";

export const Route = createFileRoute("/settings/usdb")({
  component: UsdbSettingsScreen,
  loader: () => youtubeStore.refresh(),
});
