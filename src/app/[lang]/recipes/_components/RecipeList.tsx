"use client";

import { keepPreviousData, skipToken } from "@tanstack/react-query";
import { ChefHat } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { buttonVariants } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import {
  isRecipeListSort,
  prepareRecipeList,
  readRecipeListSort,
  type RecipeListSort,
  writeRecipeListSort,
} from "~/lib/recipe-list-sort";
import { localePath } from "~/lib/seo-url";
import {
  DEFAULT_RECIPE_LIST_LAYOUT,
  readStoredRecipeListLayout,
  type RecipeListLayoutId,
  writeStoredRecipeListLayout,
} from "~/lib/recipe-list-layout";
import { cn } from "~/lib/utils";
import { format } from "~/language/lang";
import useTranslation from "~/language/useTranslation";
import { api } from "~/trpc/react";

import { RecipeListLayoutSwitcher } from "./RecipeListLayoutSwitcher";
import {
  RecipeListItemSkeleton,
  RecipeListItemView,
} from "./RecipeListTile";
import { RecipeListTable, RecipeListTableSkeleton } from "./RecipeListTable";
import { ExportUserRecipesButtons } from "./ExportUserRecipesButtons";

function listContainerClass(layout: RecipeListLayoutId): string {
  switch (layout) {
    case "list":
      return "flex flex-col gap-3";
    case "compact":
      return "flex flex-col gap-2";
    case "grid":
    default:
      return "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4";
  }
}

export function RecipeList({
  currentUserId,
  displayName,
  profileUserId,
  pageTitle,
  showCreate = false,
}: {
  currentUserId: string | null;
  displayName: string;
  profileUserId?: string;
  pageTitle?: string;
  /** Show New recipe (own collection only). */
  showCreate?: boolean;
}) {
  const { t, lang, locale } = useTranslation();
  const [search, setSearch] = useState("");
  const [querySearch, setQuerySearch] = useState<string | undefined>();
  const [layout, setLayout] = useState<RecipeListLayoutId>(
    DEFAULT_RECIPE_LIST_LAYOUT,
  );
  const [layoutMounted, setLayoutMounted] = useState(false);
  const [sortPreference, setSortPreference] = useState<{
    userId: string | null;
    value: RecipeListSort;
  }>();
  const sort =
    sortPreference?.userId === currentUserId ? sortPreference.value : "latest";

  useEffect(() => {
    setSortPreference({
      userId: currentUserId,
      value: currentUserId ? readRecipeListSort(currentUserId) : "latest",
    });
  }, [currentUserId]);

  useEffect(() => {
    const stored = readStoredRecipeListLayout();
    if (stored) {
      setLayout(stored);
    }
    setLayoutMounted(true);
  }, []);

  const handleLayoutChange = useCallback((id: RecipeListLayoutId) => {
    setLayout(id);
    writeStoredRecipeListLayout(id);
  }, []);

  useEffect(() => {
    const trimmed = search.trim();
    if (trimmed.length < 3) {
      setQuerySearch(undefined);
      return;
    }

    const timer = setTimeout(() => setQuerySearch(trimmed), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const { data: results = [], isLoading } = api.recipe.list.useQuery(
    profileUserId
      ? { search: querySearch, userId: profileUserId }
      : { search: querySearch },
    { placeholderData: keepPreviousData },
  );
  const { data: favoriteIds = [] } = api.recipe.listFavoriteIds.useQuery(
    currentUserId ? { viewerId: currentUserId } : skipToken,
    { refetchOnMount: "always" },
  );
  const recipes = prepareRecipeList(results, currentUserId, favoriteIds, sort);
  const sortLabels = {
    latest: t(lang.recipes.sort.latest),
    favorites: t(lang.recipes.sort.favorites),
  };

  const activeLayout = layoutMounted ? layout : DEFAULT_RECIPE_LIST_LAYOUT;
  const showVisibility = Boolean(
    profileUserId && profileUserId === currentUserId,
  );
  const showAuthor = !profileUserId;

  const renderContent = () => {
    if (isLoading && recipes.length === 0) {
      if (activeLayout === "table") {
        return <RecipeListTableSkeleton />;
      }
      return (
        <div className={listContainerClass(activeLayout)}>
          {Array.from({ length: activeLayout === "compact" ? 5 : 3 }, (_, index) => (
            <RecipeListItemSkeleton key={index} layout={activeLayout} />
          ))}
        </div>
      );
    }

    if (recipes.length === 0) {
      return (
        <p className="text-muted-foreground py-12 text-center text-sm">
          {t(lang.recipes.noResults)}
        </p>
      );
    }

    if (activeLayout === "table") {
      return (
        <RecipeListTable
          recipes={recipes}
          currentUserId={currentUserId}
          showVisibility={showVisibility}
          showAuthor={showAuthor}
        />
      );
    }

    return (
      <div className={listContainerClass(activeLayout)}>
        {recipes.map((recipe) => (
          <RecipeListItemView
            key={recipe.id}
            recipe={recipe}
            layout={activeLayout}
            currentUserId={currentUserId}
            showVisibility={showVisibility}
            showAuthor={showAuthor}
          />
        ))}
      </div>
    );
  };

  const headingTitle =
    pageTitle ??
    (profileUserId
      ? format(t(lang.recipes.collectionOf), { username: displayName })
      : t(lang.recipes.title));

  return (
    <div className="container mx-auto space-y-6 px-3 py-6 sm:px-4">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="inline-flex items-center gap-2 text-2xl font-semibold">
            <ChefHat className="size-6 shrink-0" aria-hidden />
            {headingTitle}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {profileUserId ? (
            <ExportUserRecipesButtons
              userId={profileUserId}
              displayName={displayName || headingTitle}
              collectionTitle={headingTitle}
            />
          ) : null}
          {showCreate && currentUserId && profileUserId === currentUserId ? (
            <Link
              href={localePath(locale, `/${currentUserId}/recipes/trash`)}
              className={cn(
                buttonVariants({ variant: "outline", size: "sm" }),
              )}
            >
              {t(lang.recipes.trash.link)}
            </Link>
          ) : null}
          {showCreate && currentUserId ? (
            <Link
              href={localePath(locale, "/recipes/new")}
              className={cn(buttonVariants())}
            >
              {t(lang.recipes.actions.create)}
            </Link>
          ) : null}
        </div>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="w-full max-w-md">
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t(lang.recipes.searchPlaceholder)}
            aria-label={t(lang.recipes.searchLabel)}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {currentUserId ? (
            <Select
              value={sort}
              onValueChange={(value) => {
                if (!isRecipeListSort(value)) return;
                setSortPreference({ userId: currentUserId, value });
                writeRecipeListSort(currentUserId, value);
              }}
            >
              <SelectTrigger aria-label={t(lang.recipes.sort.label)} className="w-auto">
                <SelectValue>{sortLabels[sort]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="latest">{sortLabels.latest}</SelectItem>
                <SelectItem value="favorites">{sortLabels.favorites}</SelectItem>
              </SelectContent>
            </Select>
          ) : null}
          <RecipeListLayoutSwitcher
            layout={layout}
            onLayoutChange={handleLayoutChange}
            mounted={layoutMounted}
          />
        </div>
      </div>

      {renderContent()}
    </div>
  );
}
