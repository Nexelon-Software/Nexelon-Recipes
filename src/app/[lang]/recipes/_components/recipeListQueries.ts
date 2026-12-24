import type { QueryClient } from "@tanstack/react-query";
import { getQueryKey } from "@trpc/react-query";

import {
  readRecipeListSort,
  type RecipeListSort,
} from "~/lib/recipe-list-sort";
import { api, type RouterInputs } from "~/trpc/react";

export const recipeListFreshness = {
  staleTime: 30_000,
  gcTime: 5 * 60_000,
};

export function collectionInput(
  expectedViewerId: string | null,
  userId: string | undefined,
  search?: string,
): NonNullable<RouterInputs["recipe"]["list"]> {
  return { expectedViewerId, userId, search };
}

export function publicFirstPageInput(
  expectedViewerId: string | null,
  sort: RecipeListSort,
  search?: string,
): RouterInputs["recipe"]["listPublicPage"] {
  return { expectedViewerId, sort, search, cursor: null };
}

export function prefetchOppositeRecipeList(
  { recipe }: Pick<ReturnType<typeof api.useUtils>, "recipe">,
  {
    viewerId,
    profileUserId,
    paginatePublic,
  }: {
    viewerId: string | null;
    profileUserId?: string;
    paginatePublic: boolean;
  },
) {
  if (!viewerId) return;

  if (paginatePublic) {
    return Promise.all([
      recipe.list.prefetch(
        collectionInput(viewerId, viewerId),
        recipeListFreshness,
      ),
      recipe.listFavoriteIds.prefetch({ viewerId }, recipeListFreshness),
    ]);
  }

  if (viewerId === profileUserId) {
    return recipe.listPublicPage.prefetch(
      publicFirstPageInput(viewerId, readRecipeListSort(viewerId)),
      recipeListFreshness,
    );
  }
}

// Discard inactive snapshots and in-flight prefetches that predate a write.
export async function refreshRecipeListQueries(
  queryClient: QueryClient,
  favoriteViewerId?: string,
) {
  const keys = favoriteViewerId
    ? [
        getQueryKey(api.recipe.listFavoriteIds, { viewerId: favoriteViewerId }),
        getQueryKey(api.recipe.listPublicPage, {
          expectedViewerId: favoriteViewerId,
        }),
      ]
    : [
        getQueryKey(api.recipe.list),
        getQueryKey(api.recipe.listPublicPage),
        getQueryKey(api.recipe.listFavoriteIds),
      ];
  await Promise.all(
    keys.map((queryKey) => {
      queryClient.removeQueries({ queryKey, type: "inactive" });
      return queryClient.cancelQueries({ queryKey });
    }),
  );

  if (favoriteViewerId) {
    await Promise.all(
      keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    );
  } else {
    await queryClient.invalidateQueries({ queryKey: getQueryKey(api.recipe) });
  }
}
