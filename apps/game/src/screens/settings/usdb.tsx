import { useNavigate } from "@tanstack/solid-router";
import { createMemo, createSignal, Show } from "solid-js";

import Layout from "~/components/layout";
import Menu, { type MenuItem } from "~/components/menu";
import SettingsFooter from "~/components/settings-footer";
import TitleBar from "~/components/title-bar";
import { t } from "~/lib/i18n";
import { native } from "~/lib/native/client";
import { playSound } from "~/lib/sound";
import { notify } from "~/lib/toast";
import { usdbStore } from "~/stores/usdb";

/**
 * Shared across screen instances so a settings screen reopened during a sign-in still shows the
 * result once it finishes. The route loader refreshes it on every entry.
 */
const [youtubeSignedIn, setYoutubeSignedIn] = createSignal(false);
export { setYoutubeSignedIn };

export default function UsdbSettingsScreen() {
  const navigate = useNavigate();
  const [loggingIn, setLoggingIn] = createSignal(false);
  const [youtubeBusy, setYoutubeBusy] = createSignal(false);

  const onBack = () => {
    playSound("confirm");
    void navigate({ to: "/settings" });
  };

  const handleLogin = async () => {
    if (loggingIn()) return;

    const { username, password } = usdbStore.credentials();
    if (!username.trim() || !password) {
      notify({ message: t("settings.sections.usdb.loginFailed"), intent: "error" });
      return;
    }

    setLoggingIn(true);
    try {
      const success = await usdbStore.login();
      if (success) {
        playSound("confirm");
        notify({ message: t("settings.sections.usdb.loggedInAs"), intent: "success" });
      } else {
        notify({ message: t("settings.sections.usdb.loginFailed"), intent: "error" });
      }
    } catch {
      notify({ message: t("settings.sections.usdb.loginFailed"), intent: "error" });
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    try {
      await usdbStore.logout();
      playSound("confirm");
    } catch (error) {
      console.error("Failed to log out of USDB:", error);
    }
  };

  const toggleYoutube = async () => {
    if (youtubeBusy()) return;
    const signOut = youtubeSignedIn();
    setYoutubeBusy(true);
    try {
      if (signOut) await native.youtube.signOut();
      const signedIn = !signOut && (await native.youtube.signIn());
      setYoutubeSignedIn(signedIn);
      if (signedIn) notify({ message: t("settings.sections.usdb.youtube.signedIn"), intent: "success" });
      playSound("confirm");
    } catch (error) {
      console.error("YouTube account:", error);
      notify({ message: t("settings.sections.usdb.youtube.failed"), intent: "error" });
    } finally {
      setYoutubeBusy(false);
    }
  };

  const youtubeLabel = () => {
    if (youtubeSignedIn()) return t("settings.sections.usdb.youtube.signOut");
    return youtubeBusy() ? t("settings.sections.usdb.youtube.signingIn") : t("settings.sections.usdb.youtube.signIn");
  };

  const menuItems = createMemo((): MenuItem[] => {
    const items: MenuItem[] = [
      {
        type: "input",
        label: t("settings.sections.usdb.username"),
        value: () => usdbStore.credentials().username,
        onInput: (value) => usdbStore.setCredentials(value, usdbStore.credentials().password),
        placeholder: t("settings.sections.usdb.username"),
      },
      {
        type: "input",
        label: t("settings.sections.usdb.password"),
        value: () => usdbStore.credentials().password,
        onInput: (value) => usdbStore.setCredentials(usdbStore.credentials().username, value),
        placeholder: t("settings.sections.usdb.password"),
        inputType: "password",
      },
    ];

    if (usdbStore.loggedIn()) {
      items.push({
        type: "button",
        label: t("settings.sections.usdb.logout"),
        action: handleLogout,
      });
    } else {
      items.push({
        type: "button",
        label: loggingIn() ? t("settings.sections.usdb.loggingIn") : t("settings.sections.usdb.login"),
        action: handleLogin,
      });
    }

    if (usdbStore.catalogCount() > 0) {
      items.push({
        type: "button",
        label: `${t("settings.sections.usdb.clearIndex")} (${usdbStore.catalogCount()})`,
        action: async () => {
          await usdbStore.clearCatalog();
          playSound("confirm");
          notify({ message: t("settings.sections.usdb.indexCleared"), intent: "success" });
        },
      });
    }

    items.push({ type: "button", label: youtubeLabel(), action: toggleYoutube });

    return items;
  });

  return (
    <Layout
      intent="secondary"
      header={
        <div class="flex items-center justify-between">
          <TitleBar title={t("settings.sections.usdb.title")} onBack={onBack} />
          <div class="flex items-center gap-2 text-sm">
            <Show
              when={usdbStore.loggedIn()}
              fallback={
                <>
                  <div class="h-2 w-2 rounded-full bg-white/30" />
                  <span class="opacity-40">{t("settings.sections.usdb.notLoggedIn")}</span>
                </>
              }
            >
              <div class="h-2 w-2 rounded-full bg-green-400" />
              <span class="opacity-60">{t("settings.sections.usdb.loggedInAs")}</span>
              <Show when={usdbStore.catalogCount() > 0}>
                <span class="opacity-40">— {t("online.songsCached", { count: usdbStore.catalogCount() })}</span>
              </Show>
            </Show>
          </div>
        </div>
      }
      footer={<SettingsFooter />}
    >
      <div class="flex w-full grow flex-col justify-center gap-[3cqh]">
        <Menu items={menuItems()} onBack={onBack} class="h-min grow-0" />
        <p class="mx-auto max-w-[64cqw] text-center text-base text-white/60">
          {t("settings.sections.usdb.youtube.why")}
        </p>
      </div>
    </Layout>
  );
}
