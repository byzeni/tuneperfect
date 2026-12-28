import { getRouteApi, useNavigate } from "@tanstack/solid-router";
import { createMemo, Errored, Loading, Show } from "solid-js";

import KeyHints from "~/components/key-hints";
import Layout from "~/components/layout";
import TitleBar from "~/components/title-bar";
import { useNavigation } from "~/hooks/navigation";
import { t } from "~/lib/i18n";
import { loadLicenses } from "~/lib/licenses";

const route = getRouteApi("/settings/licenses/$id");

export default function LicenseScreen() {
  const navigate = useNavigate();
  const params = route.useParams();
  const onBack = () => void navigate({ to: "/settings/licenses" });
  const licenses = createMemo(() => loadLicenses());
  const license = () => licenses()[Number(params().id)];

  let page: HTMLDivElement | undefined;
  const scroll = (pages: number, behavior: ScrollBehavior = "smooth") =>
    page?.scrollBy({ top: page.clientHeight * pages, behavior });
  /** Held, it keeps going in small steps: smooth ones would restart before they get anywhere. */
  const step = (direction: 1 | -1) => ({
    down: () => scroll(direction * 0.3),
    repeat: () => scroll(direction * 0.05, "instant"),
  });
  useNavigation(() => ({
    actions: {
      back: onBack,
      up: step(-1),
      down: step(1),
      "page-up": () => scroll(-0.9),
      "page-down": () => scroll(0.9),
    },
  }));

  return (
    <Layout
      intent="secondary"
      header={
        <TitleBar title={t("settings.title")} description={t("settings.sections.licenses.title")} onBack={onBack} />
      }
      footer={<KeyHints hints={["back", "navigate"]} />}
    >
      <Errored fallback={<p class="m-auto text-2xl text-white/70">{t("settings.sections.licenses.unavailable")}</p>}>
        <Loading>
          <Show when={license()}>
            {(license) => (
              <div ref={page} class="styled-scrollbars scroll-fade min-h-0 grow overflow-y-auto">
                <div class="mx-auto max-w-280 px-12 py-[2cqw]">
                  <h2 class="text-3xl font-bold">{license().name}</h2>
                  <p class="mb-8 text-lg text-white/70">{license().license}</p>
                  <p class="text-base leading-relaxed break-words whitespace-pre-wrap text-white/90">
                    {license().text}
                  </p>
                </div>
              </div>
            )}
          </Show>
        </Loading>
      </Errored>
    </Layout>
  );
}
