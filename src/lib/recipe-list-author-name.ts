/** Author label for recipe lists: the trimmed name, never the e-mail. */
export function recipeListAuthorName(
  author: { name: string | null },
  fallback: string,
) {
  const name = author.name?.trim();
  if (name) return name;
  return fallback;
}
