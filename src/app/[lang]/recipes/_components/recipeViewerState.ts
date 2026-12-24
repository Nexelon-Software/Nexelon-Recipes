import { useSyncExternalStore } from "react";

import type { authClient } from "~/server/better-auth/client";

const signedOutSessionKey = "nexelon-recipes:signed-out-session";
// A delayed session response must never revive a signed-out session.
const signedOutSessions = new Set<string>();
const listeners = new Set<() => void>();

export function markRecipeSessionSignedOut(sessionId: string) {
  signedOutSessions.add(sessionId);
  try {
    localStorage.setItem(signedOutSessionKey, sessionId);
  } catch {
    // The local tab can still hide the session when storage is unavailable.
  }
  listeners.forEach((listener) => listener());
}

export function isRecipeSessionSignedOut(sessionId: string | undefined) {
  if (!sessionId) return false;
  if (signedOutSessions.has(sessionId)) return true;
  try {
    return localStorage.getItem(signedOutSessionKey) === sessionId;
  } catch {
    return false;
  }
}

export function subscribeToRecipeSignOut(listener: () => void) {
  const target = window;
  const receive = (event: StorageEvent) => {
    if (event.key !== signedOutSessionKey || !event.newValue) return;
    signedOutSessions.add(event.newValue);
    listener();
  };
  target.addEventListener("storage", receive);
  listeners.add(listener);
  return () => {
    target.removeEventListener("storage", receive);
    listeners.delete(listener);
  };
}

export function useRecipeViewerState(
  routeViewerId: string | null,
  session: ReturnType<typeof authClient.useSession>,
) {
  const signedOut = useSyncExternalStore(
    subscribeToRecipeSignOut,
    () => isRecipeSessionSignedOut(session.data?.session.id),
    () => false,
  );
  return recipeViewerState(routeViewerId, session, signedOut);
}

export function recipeViewerState(
  routeViewerId: string | null,
  {
    data,
    isPending,
    isRefetching,
    error,
  }: Pick<
    ReturnType<typeof authClient.useSession>,
    "data" | "isPending" | "isRefetching" | "error"
  >,
  signedOut: boolean,
) {
  if (isPending || isRefetching || error) return "unconfirmed";
  if (signedOut) return "mismatch";
  return (data?.user.id ?? null) === routeViewerId ? "confirmed" : "mismatch";
}
