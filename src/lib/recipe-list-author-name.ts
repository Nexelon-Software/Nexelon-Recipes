export function recipeListAuthorName(
  author: { name: string | null; email?: string | null },
  fallback: string,
) {
  const name = author.name?.trim();
  if (name) return name;
  const email = author.email?.trim();
  if (email) return email;
  return fallback;
}
