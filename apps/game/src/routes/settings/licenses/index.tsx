import { createFileRoute } from "@tanstack/solid-router";

import LicensesScreen from "~/screens/settings/licenses";

export const Route = createFileRoute("/settings/licenses/")({
  component: LicensesScreen,
});
