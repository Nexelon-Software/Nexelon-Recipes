"use client";

import { Dialog } from "@base-ui/react/dialog";
import { useQuery } from "@tanstack/react-query";
import { getQueryKey } from "@trpc/react-query";
import Link from "next/link";
import { useId, useRef, useState } from "react";

import { Button, buttonVariants } from "~/components/ui/button";
import { DialogContent } from "~/components/ui/dialog";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { format } from "~/language/lang";
import useTranslation from "~/language/useTranslation";
import { localePath } from "~/lib/seo-url";
import { toast } from "~/lib/toast";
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
  const createButton = useRef<HTMLButtonElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const [deleteAction, setDeleteAction] = useState<"move" | "remove">("move");
  const [deleteTarget, setDeleteTarget] = useState("none");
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
  const notifyFailure = () => {
    toast.error(t(labels.changeFailed));
  };
  const create = api.savedRecipe.createCollection.useMutation({
    onSuccess: async ({ id }) => {
      toast.success(t(labels.collectionCreated));
      await refresh();
      setFilter(id);
      setEditing(null);
    },
  });
  const rename = api.savedRecipe.renameCollection.useMutation({
    onSuccess: async () => {
      toast.success(t(labels.collectionRenamed));
      await refresh();
      setEditing(null);
    },
    onError: notifyFailure,
  });
  const deleteCollection = api.savedRecipe.deleteCollection.useMutation({
    onSuccess: async (_, { action }) => {
      toast.success(t(labels.collectionDeleted));
      await refresh();
      setFilter(action.type === "move" ? action.collectionId : "all");
      setEditing(null);
    },
    onError: async (error, { id }) => {
      if (error.data?.code !== "NOT_FOUND") {
        notifyFailure();
        return;
      }

      // NOT_FOUND can mean that either the source or the move target vanished.
      await utils.savedRecipe.collections.invalidate({ viewerId });
      const currentCollections = utils.savedRecipe.collections.getData({
        viewerId,
      });
      if (
        currentCollections &&
        !currentCollections.some((entry) => entry.id === id)
      ) {
        setFilter("all");
        setEditing(null);
        notifyFailure();
        await utils.savedRecipe.list.invalidate({ viewerId });
      }
    },
  });
  const move = api.savedRecipe.move.useMutation({
    onSuccess: () => {
      toast.success(t(labels.recipeMoved));
      return refresh();
    },
    onError: notifyFailure,
  });
  const remove = api.savedRecipe.remove.useMutation({
    onSuccess: () => {
      toast.success(t(labels.recipeRemoved));
      return refresh();
    },
    onError: notifyFailure,
  });
  const busy = [create, rename, deleteCollection, move, remove].some(
    (mutation) => mutation.isPending,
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

  const deleteTargets = [
    { value: "none", label: t(labels.uncategorized) },
    ...collections.data
      .filter(({ id }) => id !== selected?.id)
      .map(({ id, name }) => ({ value: String(id), label: name })),
  ];
  const currentTarget = deleteTargets.find(
    ({ value }) => value === deleteTarget,
  );
  const removingItems = items.length > 0 && deleteAction === "remove";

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
            className="max-w-full"
            aria-pressed={filter === entry.id}
            disabled={busy}
            onClick={() => chooseFilter(entry.id)}
          >
            <span className="truncate">{entry.name}</span>
          </Button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          ref={createButton}
          size="sm"
          aria-disabled={busy || undefined}
          onClick={() => {
            if (busy) return;
            create.reset();
            setEditing("create");
          }}
        >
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
              ref={deleteButton}
              onClick={() => {
                deleteCollection.reset();
                setDeleteAction("move");
                setDeleteTarget("none");
                setEditing("delete");
              }}
            >
              {t(labels.delete)}
            </Button>
          </>
        )}
      </div>
      <Dialog.Root
        open={editing === "create"}
        disablePointerDismissal
        onOpenChange={(open) => {
          if (!open && !busy) setEditing(null);
        }}
      >
        <DialogContent title={t(labels.create)} finalFocus={createButton}>
          <CollectionNameForm
            pending={busy}
            cancelDisabled={busy}
            onSubmit={(name) => create.mutate({ viewerId, name })}
          />
          {create.isError && (
            <p role="alert" className="text-destructive mt-2 text-sm">
              {t(labels.changeFailed)}
            </p>
          )}
        </DialogContent>
      </Dialog.Root>
      {editing === "rename" && selected && (
        <CollectionNameForm
          initialName={selected.name}
          pending={busy}
          onCancel={() => setEditing(null)}
          onSubmit={(name) =>
            rename.mutate({ viewerId, id: selected.id, name })
          }
        />
      )}
      {editing === "delete" && selected && (
        <fieldset className="min-w-0 space-y-3 rounded-md border p-3">
          <legend className="max-w-full px-1 font-medium wrap-anywhere">
            {format(t(labels.deleteConfirm), { name: selected.name })}
          </legend>
          <p>
            {format(t(labels.deleteItemCount), {
              count: items.length.toLocaleString(locale),
            })}
          </p>
          {items.length > 0 && (
            <>
              <Select
                disabled={busy}
                value={deleteAction}
                onValueChange={(value) => {
                  if (value !== "move" && value !== "remove") return;
                  deleteCollection.reset();
                  setDeleteAction(value);
                }}
              >
                <SelectTrigger aria-label={t(labels.deleteAction)}>
                  <SelectValue>
                    {t(removingItems ? labels.deleteItems : labels.moveItems)}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="move">{t(labels.moveItems)}</SelectItem>
                  <SelectItem value="remove">
                    {t(labels.deleteItems)}
                  </SelectItem>
                </SelectContent>
              </Select>
              {removingItems ? (
                <p className="text-muted-foreground text-sm">
                  {t(labels.keepOriginals)}
                </p>
              ) : (
                <Select
                  items={deleteTargets}
                  disabled={busy}
                  value={currentTarget?.value ?? null}
                  onValueChange={(value) => {
                    if (value === null) return;
                    deleteCollection.reset();
                    setDeleteTarget(value);
                  }}
                >
                  <SelectTrigger aria-label={t(labels.moveTo)}>
                    <SelectValue placeholder={t(labels.chooseTarget)} />
                  </SelectTrigger>
                  <SelectContent>
                    {deleteTargets.map(({ value, label }) => (
                      <SelectItem key={value} value={value}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </>
          )}
          {deleteCollection.error?.data?.code === "NOT_FOUND" && (
            <p role="alert" className="text-destructive">
              {t(
                !currentTarget && !removingItems
                  ? labels.targetMissing
                  : labels.changeFailed,
              )}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="destructive"
              size="sm"
              disabled={
                busy || (items.length > 0 && !removingItems && !currentTarget)
              }
              onClick={() =>
                deleteCollection.mutate({
                  viewerId,
                  id: selected.id,
                  action: removingItems
                    ? { type: "remove" }
                    : {
                        type: "move",
                        collectionId:
                          items.length === 0 || deleteTarget === "none"
                            ? null
                            : Number(deleteTarget),
                      },
                })
              }
            >
              {t(labels.delete)}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => {
                setEditing(null);
                deleteButton.current?.focus();
              }}
            >
              {t(lang.recipes.actions.cancel)}
            </Button>
          </div>
        </fieldset>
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
