"use client";

import { authClient } from "~/server/better-auth/client";

import { useRecipeViewerState } from "./recipeViewerState";

export function RecipeViewerActions({
  viewerId,
  children,
}: {
  viewerId: string | null;
  children: React.ReactNode;
}) {
  // Keep Better Auth's cross-tab session subscription active on Settings too.
  const session = authClient.useSession();
  return useRecipeViewerState(viewerId, session) === "confirmed" ? children : null;
}
