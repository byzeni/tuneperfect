import { getRouteApi, useNavigate } from "@tanstack/solid-router";
import { createMemo, createSignal } from "solid-js";

import Layout from "~/components/layout";
import Menu, { type MenuItem } from "~/components/menu";
import SettingsFooter from "~/components/settings-footer";
import TitleBar from "~/components/title-bar";
import { t } from "~/lib/i18n";
import { native } from "~/lib/native/client";
import { playSound } from "~/lib/sound";
import { notify } from "~/lib/toast";

const route = getRouteApi("/settings/youtube");

/** Optional: online songs also play without it, until YouTube wants to know that nobody is a bot. */
export default function YoutubeSettingsScreen() {
  const navigate = useNavigate();
  const initiallySignedIn = route.useLoaderData();
  const [signedIn, setSignedIn] = createSignal(() => initiallySignedIn());
  const [busy, setBusy] = createSignal(false);

  const onBack = () => {
    playSound("confirm");
    void navigate({ to: "/settings" });
  };

  const run = async (action: () => Promise<boolean>, failed: string) => {
    if (busy()) return;
    setBusy(true);
    try {
      setSignedIn(await action());
      playSound("confirm");
    } catch (error) {
      console.error("YouTube account:", error);
      notify({ message: failed, intent: "error" });
    } finally {
      setBusy(false);
    }
  };

  const signIn = () => run(() => native.youtube.signIn(), t("settings.sections.youtube.signInFailed"));
  const signOut = () =>
    run(async () => {
      await native.youtube.signOut();
      return false;
    }, t("settings.sections.youtube.signOutFailed"));

  const menuItems = createMemo((): MenuItem[] => [
    signedIn()
      ? { type: "button", label: t("settings.sections.youtube.signOut"), action: signOut }
      : {
          type: "button",
          label: busy() ? t("settings.sections.youtube.signingIn") : t("settings.sections.youtube.signIn"),
          action: signIn,
        },
  ]);

  return (
    <Layout
      intent="secondary"
      header={
        <div class="flex items-center justify-between">
          <TitleBar title={t("settings.sections.youtube.title")} onBack={onBack} />
          <div class="flex items-center gap-2 text-sm">
            <div class={signedIn() ? "h-2 w-2 rounded-full bg-green-400" : "h-2 w-2 rounded-full bg-white/30"} />
            <span class={signedIn() ? "opacity-60" : "opacity-40"}>
              {signedIn() ? t("settings.sections.youtube.signedIn") : t("settings.sections.youtube.notSignedIn")}
            </span>
          </div>
        </div>
      }
      footer={<SettingsFooter />}
    >
      <div class="flex w-full grow flex-col justify-center">
        <div class="mx-auto mb-[6cqh] flex max-w-[64cqw] flex-col gap-[1cqh] text-center text-xl text-white/80">
          <p>{t("settings.sections.youtube.why")}</p>
          <p>{t("settings.sections.youtube.what")}</p>
        </div>
        <Menu items={menuItems()} onBack={onBack} class="h-min grow-0" />
      </div>
    </Layout>
  );
}
