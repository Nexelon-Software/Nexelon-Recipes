import { redirect } from "next/navigation";

import type { Locale } from "~/language/i18n.config";
import { getLanguage, ts } from "~/language/languages";
import { langMaps } from "~/language/langMaps";
import { localePath } from "~/lib/seo-url";

import { RecipesAppShell } from "../recipes/_components/RecipesAppShell";
import { RecipeViewerActions } from "../recipes/_components/RecipeViewerActions";
import { getRecipesPageContext } from "../recipes/_lib/page-data";
import { SavedRecipesContent } from "./_components/SavedRecipesContent";

export default async function SavedRecipesPage({
  params,
}: {
  params: Promise<{ lang: string }>;
}) {
  const { lang: langParam } = await params;
  const lang = langParam as Locale;
  const { session, loginPath, imageUrl } = await getRecipesPageContext(lang);

  if (!session?.user) {
    redirect(
      `${loginPath}?callback=${encodeURIComponent(localePath(lang, "/saved-recipes"))}`,
    );
  }
  const viewerId = session.user.id;
  const language = await getLanguage(lang);

  return (
    <RecipesAppShell lang={lang} imageUrl={imageUrl} userId={viewerId}>
      <section className="container mx-auto max-w-5xl space-y-6 px-3 py-6 sm:px-4">
        <h1 className="text-3xl font-semibold">
          {ts(language, langMaps.savedRecipes.title)}
        </h1>
        <RecipeViewerActions viewerId={viewerId}>
          <SavedRecipesContent key={viewerId} viewerId={viewerId} />
        </RecipeViewerActions>
      </section>
    </RecipesAppShell>
  );
}
