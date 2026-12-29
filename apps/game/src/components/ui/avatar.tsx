import { createMemo, createSignal, Show } from "solid-js";
import { joinURL } from "ufo";

import { type ClassValue, cn } from "~/lib/cn";

interface AvatarProps {
  user: {
    image?: string | null;
    username?: string | null;
  };
  class?: ClassValue;
  /** CSS classes for the fallback circle (when no image). Defaults to a per-player colour. */
  fallbackClass?: ClassValue;
}

const AVATAR_COLORS = ["sky", "red", "blue", "green", "pink", "purple", "yellow", "orange"];

export default function Avatar(props: AvatarProps) {
  // A memo: the user is often a new object with the same picture, which won't load again.
  const image = createMemo(() => props.user?.image);
  // A new picture gets a new chance to load.
  const [picture, setPicture] = createSignal((): "loading" | "loaded" | "failed" => {
    image();
    return "loading";
  });

  const fallback = () => props.user?.username?.at(0) || "?";

  // A stable colour per player, from the same palette as the microphones.
  const fallbackColor = () => {
    const name = props.user?.username ?? "";
    let hash = 0;
    for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
    return AVATAR_COLORS[hash % AVATAR_COLORS.length]!;
  };

  const pictureUrl = () => {
    if (props.user?.image?.startsWith("/")) {
      return joinURL(import.meta.env.VITE_API_URL ?? "", props.user.image);
    }

    return props.user?.image || undefined;
  };

  return (
    // The picture lies on the fallback, both pinned to the avatar's own size. A one-cell grid
    // stacked them before, but in a centred column flexbox it sized the cell from the 256px
    // picture and the picture never painted.
    <div class={cn("relative h-10 w-10 shrink-0 rounded-full", props.class)}>
      <div
        class={cn(
          "[container-type:size] absolute inset-0 flex items-center justify-center rounded-full leading-none text-white",
          props.fallbackClass,
        )}
        style={
          props.fallbackClass
            ? undefined
            : {
                background: `linear-gradient(135deg, var(--color-${fallbackColor()}-400), var(--color-${fallbackColor()}-600))`,
              }
        }
      >
        {/* Pictures can be see-through: only the colour stays behind them. */}
        <Show when={picture() !== "loaded"}>
          <span class="text-[50cqh] font-black uppercase">{fallback()}</span>
        </Show>
      </div>
      <Show when={picture() !== "failed" && props.user?.image}>
        <img
          onLoad={() => setPicture("loaded")}
          onError={() => setPicture("failed")}
          src={pictureUrl()}
          alt={props.user?.username || "Avatar"}
          class="absolute inset-0 block h-full w-full rounded-full object-cover"
          referrerpolicy="no-referrer"
        />
      </Show>
    </div>
  );
}
