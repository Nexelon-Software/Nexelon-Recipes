"use client";

import { useQuery } from "@tanstack/react-query";
import { getQueryKey } from "@trpc/react-query";
import Link from "next/link";
import { useId, useState } from "react";

import { Button, buttonVariants } from "~/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import useTranslation from "~/language/useTranslation";
import { localePath } from "~/lib/seo-url";
import { api } from "~/trpc/react";

import { CollectionNameForm } from "./CollectionNameForm";
import {
  savedRecipeListOptions,
  verifiedSavedRecipeData,
} from "./savedRecipeListQuery";

export function SavedRecipesContent({ viewerId }: { viewerId: string }) {
  const { t, lang, locale } = useTranslation();
  const labels = lang.savedRecipes;
  const utils = api.useUtils();
  const openingId = useId();
  const [filter, setFilter] = useState<number | "all" | null>("all");
  const [editing, setEditing] = useState<"create" | "rename" | "delete" | null>(
    null,
  );
  const collections = api.savedRecipe.collections.useQuery({ viewerId });
  const saved = useQuery({
    ...savedRecipeListOptions(
      getQueryKey(api.savedRecipe.list, { viewerId }, "query"),
      openingId,
    ),
    queryFn: ({ signal }) =>
      utils.client.savedRecipe.list.query({ viewerId }, { signal }),
  });
  const selected = collections.data?.find(({ id }) => id === filter);
  const refresh = async () => {
    await utils.savedRecipe.invalidate();
  };
  const create = api.savedRecipe.createCollection.useMutation({
    onSuccess: async ({ id }) => {
      await refresh();
      setFilter(id);
      setEditing(null);
    },
  });
  const rename = api.savedRecipe.renameCollection.useMutation({
    onSuccess: async () => {
      await refresh();
      setEditing(null);
    },
  });
  const deleteCollection = api.savedRecipe.deleteCollection.useMutation({
    onSuccess: async () => {
      await refresh();
      setFilter(null);
      setEditing(null);
    },
  });
  const move = api.savedRecipe.move.useMutation({ onSuccess: refresh });
  const remove = api.savedRecipe.remove.useMutation({ onSuccess: refresh });
  const busy = [create, rename, deleteCollection, move, remove].some(
    (mutation) => mutation.isPending,
  );
  const failed = [create, rename, deleteCollection, move, remove].some(
    (mutation) => mutation.isError,
  );

  function chooseFilter(next: typeof filter) {
    setFilter(next);
    setEditing(null);
  }

  if (saved.isError || collections.isError) {
    return (
      <p role="alert" className="text-destructive">
        {t(labels.loadFailed)}
      </p>
    );
  }
  const verifiedItems = verifiedSavedRecipeData(saved);
  if (!verifiedItems || collections.isPending) {
    return <p role="status">{t(lang.recipes.pageLoading)}</p>;
  }

  const items = verifiedItems.filter(
    (item) => filter === "all" || item.collectionId === filter,
  );

  return (
    <>
      <div
        role="group"
        aria-label={t(labels.filters)}
        className="flex flex-wrap gap-2"
      >
        {[
          { id: "all" as const, name: t(labels.all) },
          { id: null, name: t(labels.uncategorized) },
          ...collections.data,
        ].map((entry) => (
          <Button
            key={entry.id ?? "none"}
            size="sm"
            variant={filter === entry.id ? "secondary" : "outline"}
            aria-pressed={filter === entry.id}
            disabled={busy}
            onClick={() => chooseFilter(entry.id)}
          >
            {entry.name}
          </Button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy} onClick={() => setEditing("create")}>
          {t(labels.create)}
        </Button>
        {selected && (
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setEditing("rename")}
            >
              {t(labels.rename)}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setEditing("delete")}
            >
              {t(labels.delete)}
            </Button>
          </>
        )}
      </div>
      {(editing === "create" || (editing === "rename" && selected)) && (
        <CollectionNameForm
          key={editing}
          initialName={editing === "rename" ? selected?.name : undefined}
          pending={busy}
          onCancel={() => setEditing(null)}
          onSubmit={(name) => {
            if (editing === "rename" && selected)
              rename.mutate({ viewerId, id: selected.id, name });
            else create.mutate({ viewerId, name });
          }}
        />
      )}
      {editing === "delete" && selected && (
        <div className="space-y-2 rounded-md border p-3">
          <p>{t(labels.deleteConfirm)}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="destructive"
              size="sm"
              disabled={busy}
              onClick={() =>
                deleteCollection.mutate({ viewerId, id: selected.id })
              }
            >
              {t(labels.delete)}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => setEditing(null)}
            >
              {t(lang.recipes.actions.cancel)}
            </Button>
          </div>
        </div>
      )}
      {failed && (
        <p role="alert" className="text-destructive">
          {t(labels.changeFailed)}
        </p>
      )}
      {items.length === 0 ? (
        <p className="text-muted-foreground">{t(labels.empty)}</p>
      ) : (
        <ul className="divide-y rounded-md border">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-2 p-3"
            >
              <div className="min-w-0 break-words">
                {item.recipeId !== null ? (
                  <Link
                    prefetch={false}
                    href={localePath(locale, `/recipes/${item.recipeId}`)}
                    className="font-medium hover:underline"
                  >
                    {item.name}
                  </Link>
                ) : (
                  <>
                    <p className="font-medium">{item.name}</p>
                    <p className="text-muted-foreground text-sm">
                      {t(labels.unavailable)}
                    </p>
                  </>
                )}
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger
                  className={buttonVariants({ size: "sm", variant: "outline" })}
                  disabled={busy}
                  aria-label={`${t(labels.manage)} · ${item.name}`}
                >
                  {t(labels.manage)}
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>{t(labels.moveTo)}</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={String(item.collectionId ?? "none")}
                    onValueChange={(value) =>
                      move.mutate({
                        viewerId,
                        id: item.id,
                        collectionId: value === "none" ? null : Number(value),
                      })
                    }
                  >
                    <DropdownMenuRadioItem value="none">
                      {t(labels.uncategorized)}
                    </DropdownMenuRadioItem>
                    {collections.data.map((collection) => (
                      <DropdownMenuRadioItem
                        key={collection.id}
                        value={String(collection.id)}
                      >
                        {collection.name}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => remove.mutate({ viewerId, id: item.id })}
                  >
                    {t(labels.remove)}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
