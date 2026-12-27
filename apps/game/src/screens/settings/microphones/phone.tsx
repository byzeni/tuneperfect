import { getRouteApi, useNavigate } from "@tanstack/solid-router";
import { createMemo, createSignal, onCleanup } from "solid-js";
import IconLoaderCircle from "~icons/ph/spinner-gap-bold";

import Layout from "~/components/layout";
import Menu, { select, type MenuItem } from "~/components/menu";
import SettingsFooter from "~/components/settings-footer";
import TitleBar from "~/components/title-bar";
import { t } from "~/lib/i18n";
import { measurePhoneDelays } from "~/lib/phone-mic/measure";
import { report } from "~/lib/report";
import { playSound } from "~/lib/sound";
import { notify } from "~/lib/toast";
import { getColorVar, MIC_COLORS } from "~/lib/utils/color";
import { queueStore } from "~/stores/queue-state";
import { settingsStore } from "~/stores/settings";

const route = getRouteApi("/settings/microphones/phone/$id");

/** A phone slot keeps its colour even when different singers use it. */
export default function PhoneSlotScreen() {
  const navigate = useNavigate();
  const onBack = () => {
    playSound("confirm");
    void navigate({ to: "/settings/microphones" });
  };

  const params = route.useParams();
  const id = () => {
    const id = Number.parseInt(params().id, 10);
    return Number.isNaN(id) ? -1 : id;
  };

  const existing = () => settingsStore.microphones()[id()]?.kind === "phone";
  const [color, setColor] = createSignal(() => {
    const slot = settingsStore.microphones()[id()];
    return slot?.kind === "phone" ? slot.color : settingsStore.freeMicColor(id());
  });

  const save = () => {
    settingsStore.saveMicrophone(id(), { kind: "phone", color: color() });
    onBack();
  };
  const remove = () => {
    settingsStore.deleteMicrophone(id());
    onBack();
  };

  const [measuring, setMeasuring] = createSignal(false);
  const leaving = new AbortController();
  onCleanup(() => leaving.abort());
  /** Every connected phone at once: a slot belongs to no phone in particular, and each keeps its own delay. */
  const measure = async () => {
    if (measuring()) return;
    setMeasuring(true);
    const results = await measurePhoneDelays({
      volume: settingsStore.getVolume("game"),
      outputLatency: settingsStore.general().outputLatency,
      signal: leaving.signal,
    }).catch((error: unknown) => {
      if (leaving.signal.aborted) return undefined;
      console.error("Failed to measure the phones' delay:", error);
      report("microphones.measure", error);
      return undefined;
    });
    if (leaving.signal.aborted) return;
    setMeasuring(false);
    if (!results) {
      notify({ message: t("settings.sections.microphones.delayNotMeasured"), intent: "warning" });
      return;
    }
    if (results.length === 0) notify({ message: t("settings.sections.microphones.noPhones"), intent: "warning" });
    for (const { userId, delay } of results) {
      const name = queueStore.users().find((user) => user.id === userId)?.username ?? t("lobby.unknownPlayer");
      if (delay === undefined) {
        notify({ message: t("settings.sections.microphones.phoneDelayNotMeasured", { name }), intent: "warning" });
      } else {
        notify({ message: t("settings.sections.microphones.phoneDelayMeasured", { name, delay }), intent: "success" });
      }
    }
  };

  const items = createMemo((): MenuItem[] => [
    {
      type: "custom",
      interactive: false,
      render: () => (
        <p class="mx-auto max-w-196 pb-5 text-center text-xl leading-relaxed font-bold text-white/85">
          {t("settings.sections.microphones.phoneHint")}
        </p>
      ),
    },
    select({
      label: t("settings.sections.microphones.color"),
      value: color,
      onChange: (color: string) => setColor(color),
      options: [...MIC_COLORS],
      renderValue: (color: string | null) => (
        <div
          class="h-8 w-8 rounded-full border-[0.2cqw] border-white"
          style={{ background: color ? getColorVar(color, 500) : "transparent" }}
        />
      ),
    }),
    {
      type: "button",
      label: (
        <span class="flex items-center gap-3">
          {t(
            measuring()
              ? "settings.sections.microphones.measuringPhones"
              : "settings.sections.microphones.measureDelay",
          )}
          {measuring() && <IconLoaderCircle class="animate-spin" />}
        </span>
      ),
      action: () => void measure(),
    },
    // A new slot isn't saved yet, so there's nothing to delete.
    ...(existing() ? [{ type: "button", label: t("settings.delete"), action: remove } satisfies MenuItem] : []),
    { type: "button", label: t("settings.save"), action: save },
  ]);

  return (
    <Layout
      intent="secondary"
      header={
        <TitleBar
          title={t("settings.title")}
          description={t("select.phoneLabel", { number: id() + 1 })}
          onBack={onBack}
        />
      }
      footer={<SettingsFooter />}
    >
      <Menu items={items()} onBack={onBack} />
    </Layout>
  );
}
