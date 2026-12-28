import type { JSX } from "@solidjs/web";
import { Match, onCleanup, Show, Switch, untrack, useContext } from "solid-js";
import IconCircleNotch from "~icons/ph/circle-notch-bold";
import IconPlay from "~icons/ph/play-fill";

import { t } from "~/lib/i18n";
import { SongPreviewContext } from "~/lib/song-preview";

/** Makes a song's cover the button that plays a few seconds of it on this phone. Just the cover for older games. */
export function PreviewCover(props: { songId: string; title: string; children: JSX.Element }) {
  const preview = useContext(SongPreviewContext);
  const status = () => {
    const current = preview.current();
    return current?.songId === props.songId ? current.status : undefined;
  };
  onCleanup(() => preview.leave(untrack(() => props.songId)));

  return (
    <Show when={preview.available()} fallback={props.children}>
      <button
        type="button"
        aria-label={t(status() ? "songs.stopPreview" : "songs.playPreview", { title: props.title })}
        class="relative shrink-0 cursor-pointer overflow-hidden rounded-[8px] transition-[scale] select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white active:scale-95"
        onClick={() => preview.toggle(props.songId)}
      >
        {props.children}
        <span
          class={[
            "absolute inset-0 flex items-center justify-center text-lg text-white transition-colors",
            status() ? "bg-black/60" : "bg-black/30",
          ]}
        >
          <Switch fallback={<IconPlay />}>
            <Match when={status() === "loading"}>
              <IconCircleNotch class="animate-spin" />
            </Match>
            <Match when={status() === "playing"}>
              <Equalizer />
            </Match>
          </Switch>
        </span>
      </button>
    </Show>
  );
}

/** Four bars that move while a preview plays, each at its own pace. */
function Equalizer() {
  return (
    <span class="flex h-5 items-end gap-[3px]" aria-hidden="true">
      <span class="h-full w-[3px] origin-bottom animate-equalizer rounded-[1px] bg-current [animation-duration:0.9s]" />
      <span class="h-full w-[3px] origin-bottom animate-equalizer rounded-[1px] bg-current [animation-delay:-0.5s] [animation-duration:0.7s]" />
      <span class="h-full w-[3px] origin-bottom animate-equalizer rounded-[1px] bg-current [animation-delay:-0.2s] [animation-duration:1.1s]" />
      <span class="h-full w-[3px] origin-bottom animate-equalizer rounded-[1px] bg-current [animation-delay:-0.7s] [animation-duration:0.8s]" />
    </span>
  );
}
