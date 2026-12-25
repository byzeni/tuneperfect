import { useNavigate } from "@tanstack/solid-router";
import { createMemo, Errored, Loading } from "solid-js";
import IconLoaderCircle from "~icons/ph/spinner-gap-bold";

import Layout from "~/components/layout";
import Menu, { type MenuItem } from "~/components/menu";
import SettingsFooter from "~/components/settings-footer";
import TitleBar from "~/components/title-bar";
import { t } from "~/lib/i18n";
import { loadLicenses } from "~/lib/licenses";

/** The one last opened: the list is long, so coming back starts there. */
let opened = 0;

export default function LicensesScreen() {
  const navigate = useNavigate();
  const onBack = () => navigate({ to: "/settings" });
  const licenses = createMemo(() => loadLicenses());

  const menuItems = createMemo((): MenuItem[] =>
    licenses().map(({ name, license }, index) => ({
      type: "button",
      label: (
        <span class="flex w-full items-center justify-between gap-8 px-6">
          <span class="truncate">{name}</span>
          <span class="shrink-0 text-base font-normal text-white/70">{license}</span>
        </span>
      ),
      action: () => {
        opened = index;
        void navigate({ to: "/settings/licenses/$id", params: { id: String(index) } });
      },
    })),
  );

  return (
    <Layout
      intent="secondary"
      header={
        <TitleBar
          title={t("settings.title")}
          description={t("settings.sections.licenses.title")}
          onBack={() => void onBack()}
        />
      }
      footer={<SettingsFooter />}
    >
      <Errored
        fallback={
          <div class="flex grow flex-col items-center justify-center gap-6">
            <p class="text-2xl text-white/70">{t("settings.sections.licenses.unavailable")}</p>
            <Menu class="h-auto! grow-0" items={[]} onBack={() => void onBack()} />
          </div>
        }
      >
        <Loading
          fallback={
            <div class="flex grow items-center justify-center">
              <IconLoaderCircle class="animate-spin text-6xl" />
            </div>
          }
        >
          <Menu items={menuItems()} onBack={() => void onBack()} initialIndex={opened} />
        </Loading>
      </Errored>
    </Layout>
  );
}
