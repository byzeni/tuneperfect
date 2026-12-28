import type { ErrorComponentProps } from "@tanstack/solid-router";
import { createEffect } from "solid-js";
import IconWarning from "~icons/ph/warning-bold";

import { ConnectionState } from "~/components/connection-state";
import ShareReportsCard from "~/components/share-reports-card";
import Button from "~/components/ui/button";
import { t } from "~/lib/i18n";
import { report } from "~/lib/reports";

/** A page that broke. The navigation around it stays. */
export default function ErrorScreen(props: ErrorComponentProps) {
  createEffect(
    () => props.error,
    (error) => {
      console.error(error);
      report("screen.failed", error);
    },
  );

  return (
    <main class="mx-auto flex w-full max-w-md grow flex-col items-center justify-center gap-8 px-6 py-4">
      <ConnectionState
        icon={IconWarning}
        failed
        title={t("error.screenFailed")}
        action={
          <Button intent="gradient" class="w-full" onClick={() => props.reset()}>
            {t("error.retry")}
          </Button>
        }
      />
      <ShareReportsCard />
    </main>
  );
}
