import { createFileRoute } from "@tanstack/solid-router";

import { native } from "~/lib/native/client";
import UsdbSettingsScreen from "~/screens/settings/usdb";

export const Route = createFileRoute("/settings/usdb")({
  component: UsdbSettingsScreen,
  // Whether YouTube is signed in.
  loader: () => native.youtube.isSignedIn().catch(() => false),
});
