"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Star } from "lucide-react";

import { Button } from "~/components/ui/button";
import useTranslation from "~/language/useTranslation";
import { api } from "~/trpc/react";

import { refreshRecipeListQueries } from "./recipeListQueries";

export function RecipeFavoriteButton({
  recipeId,
  viewerId,
}: {
  recipeId: number;
  viewerId: string;
}) {
  const { t, lang } = useTranslation();
  const utils = api.useUtils();
  const queryClient = useQueryClient();
  const favorite = api.recipe.getFavorite.useQuery({ id: recipeId });
  const saveFavorite = api.recipe.setFavorite.useMutation({
    onSuccess: async (result, { id }) => {
      await utils.recipe.getFavorite.cancel({ id });
      utils.recipe.getFavorite.setData({ id }, result);
      await refreshRecipeListQueries(queryClient, viewerId);
    },
  });

  const isFavorite = favorite.data?.isFavorite;
  const label = t(lang.recipes.actions.favorite);

  return (
    <div>
      <Button
        type="button"
        variant="outline"
        size="icon-sm"
        aria-label={label}
        title={label}
        aria-pressed={isFavorite}
        disabled={isFavorite === undefined}
        aria-disabled={saveFavorite.isPending || undefined}
        onClick={() => {
          if (isFavorite !== undefined && !saveFavorite.isPending) {
            saveFavorite.mutate({ id: recipeId, isFavorite: !isFavorite });
          }
        }}
      >
        <Star
          aria-hidden="true"
          className={isFavorite ? "text-golden-spice fill-current" : undefined}
        />
      </Button>
      {favorite.isError ? (
        <p role="alert" className="text-destructive text-sm">
          {t(lang.recipes.actions.favoriteLoadFailed)}
        </p>
      ) : null}
      {saveFavorite.isError ? (
        <p role="alert" className="text-destructive text-sm">
          {t(lang.recipes.actions.favoriteSaveFailed)}
        </p>
      ) : null}
    </div>
  );
}
