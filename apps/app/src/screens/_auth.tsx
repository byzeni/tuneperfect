import { createEventListener } from "@solid-primitives/event-listener";
import { useQueryClient } from "@tanstack/solid-query";
import { Outlet, useNavigate, useRouter } from "@tanstack/solid-router";
import { createEffect, createMemo, onCleanup, untrack } from "solid-js";

import { sessionQueryOptions, useSessionQuery } from "~/lib/auth";
import { t } from "~/lib/i18n";
import { notify } from "~/lib/toast";
import { connectionStore, startConnection, stopConnection } from "~/stores/connection";

export default function AuthLayout() {
  const navigate = useNavigate();
  const router = useRouter();
  const queryClient = useQueryClient();
  const session = useSessionQuery();

  createEventListener(window, "session:expired", () => {
    // Otherwise sign-in finds the cached session and sends us straight back
    queryClient.setQueryData(sessionQueryOptions().queryKey, null);
    void navigate({ to: "/sign-in", search: { redirect: location.pathname } });
  });

  // Only a different user or lobby changes the connection, not every session refetch.
  const lobbyMember = createMemo(
    () => {
      const user = session.data;
      return user?.id && user.lobbyId ? { userId: user.id, lobbyId: user.lobbyId } : null;
    },
    { equals: (a, b) => a?.userId === b?.userId && a?.lobbyId === b?.lobbyId },
  );
  const onRemoved = () => {
    notify({ message: t("lobby.removed"), intent: "warning" });
    // The lobby pages' guard sends us to the join page, other pages stay open.
    void router.invalidate();
  };
  createEffect(lobbyMember, (member, previous) => {
    // Leaving stops the connection first. If it's still wanted, the game removed this player or closed the lobby.
    const removed = previous && untrack(() => session.data?.lobbyId === null && connectionStore.status() !== "idle");
    // A different lobby is a different game: start over (the first run continues `beforeLoad`'s start).
    if (previous || !member) stopConnection();
    if (member) startConnection(member.userId);
    // After this update: navigating changes the router's state, which the same pages are just being updated from.
    if (removed) queueMicrotask(onRemoved);
  });

  // Nobody tells a phone that it was removed, its connection just ends. So ask with every failed attempt.
  const trouble = createMemo(() => {
    const status = connectionStore.status();
    return status === "reconnecting" || status === "failed" ? connectionStore.reconnectAttempts() + 1 : 0;
  });
  createEffect(trouble, (trouble) => {
    if (trouble) void queryClient.invalidateQueries(sessionQueryOptions());
  });

  onCleanup(() => {
    stopConnection();
  });

  return <Outlet />;
}
