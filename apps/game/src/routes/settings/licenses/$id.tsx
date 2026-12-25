import { createFileRoute } from "@tanstack/solid-router";

import LicenseScreen from "~/screens/settings/licenses/$id";

export const Route = createFileRoute("/settings/licenses/$id")({
  component: LicenseScreen,
});
