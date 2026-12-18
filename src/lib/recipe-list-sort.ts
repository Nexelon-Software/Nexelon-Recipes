export type RecipeListSort = "latest" | "favorites";

export function isRecipeListSort(value: unknown): value is RecipeListSort {
  return value === "latest" || value === "favorites";
}

export function readRecipeListSort(userId: string): RecipeListSort {
  try {
    const value = localStorage.getItem(`nexelon-recipes-list-sort:${userId}`);
    if (isRecipeListSort(value)) return value;
  } catch {
    // Storage can be unavailable in the browser.
  }
  return "latest";
}

export function writeRecipeListSort(userId: string, value: RecipeListSort): void {
  try {
    localStorage.setItem(`nexelon-recipes-list-sort:${userId}`, value);
  } catch {
    // Keep the current selection even if it cannot be saved.
  }
}

export function prepareRecipeList<
  T extends { id: number; createdById: string },
>(recipes: T[], viewerId: string | null, favoriteIds: number[], sort: RecipeListSort) {
  const favorites = new Set(favoriteIds);
  const items = recipes.map((recipe) => ({
    ...recipe,
    isFavorite: viewerId === recipe.createdById && favorites.has(recipe.id),
  }));
  // The list query already orders by updatedAt. Stable sorting preserves that
  // order within each group and keeps all search results.
  return sort === "favorites"
    ? items.sort((a, b) => Number(b.isFavorite) - Number(a.isFavorite))
    : items;
}
