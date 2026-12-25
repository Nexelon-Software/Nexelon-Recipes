"use client";

import { Dialog } from "@base-ui/react/dialog";
import { Bookmark } from "lucide-react";
import { useRef, useState } from "react";

import { buttonVariants } from "~/components/ui/button";
import { DialogContent } from "~/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import useTranslation from "~/language/useTranslation";
import { toast } from "~/lib/toast";
import { cn } from "~/lib/utils";
import { api, type RouterInputs } from "~/trpc/react";

import { CollectionNameForm } from "../../saved-recipes/_components/CollectionNameForm";

export function RecipeBookmarkButton({
  recipeId,
  viewerId,
}: {
  recipeId: number;
  viewerId: string;
}) {
  const { t, lang } = useTranslation();
  const labels = lang.savedRecipes;
  const utils = api.useUtils();
  const trigger = useRef<HTMLButtonElement>(null);
  const openingForm = useRef(false);
  const activeForm = useRef<symbol | null>(null);
  const saving = useRef(false);
  const [creating, setCreating] = useState(false);
  const [optimisticCollection, setOptimisticCollection] = useState<number>();
  const status = api.savedRecipe.status.useQuery({ viewerId, recipeId });
  const collections = api.savedRecipe.collections.useQuery({ viewerId });
  const save = api.savedRecipe.save.useMutation({
    onMutate: async ({ destination, viewerId, recipeId }) => {
      const input = { viewerId, recipeId };
      const previous = utils.savedRecipe.status.getData(input) ?? null;
      const form = "newName" in destination ? activeForm.current : null;
      const moved =
        "collectionId" in destination &&
        !!previous &&
        previous.collectionId !== destination.collectionId;
      const collectionId =
        "collectionId" in destination ? destination.collectionId : null;

      if (collectionId !== null) {
        // Keep the selection visible even if another status refresh starts.
        setOptimisticCollection(collectionId);
        await utils.savedRecipe.status.cancel(input);
      }

      return { form, moved, optimistic: collectionId !== null, previous };
    },
    onSuccess: async (item, { destination, viewerId, recipeId }, submitted) => {
      if (submitted?.optimistic) {
        const input = { viewerId, recipeId };
        await utils.savedRecipe.status.cancel(input);
        utils.savedRecipe.status.setData(input, item);
        setOptimisticCollection(undefined);
      }
      if (submitted?.form && submitted.form === activeForm.current) closeForm();
      toast.success(
        t(
          "newName" in destination
            ? labels.collectionCreatedWithRecipe
            : submitted?.moved
              ? labels.recipeMoved
              : labels.recipeSaved,
        ),
      );
      await utils.savedRecipe.invalidate();
    },
    onError: async (_, { viewerId, recipeId }, submitted) => {
      if (submitted?.optimistic) {
        const input = { viewerId, recipeId };
        await utils.savedRecipe.status.cancel(input);
        utils.savedRecipe.status.setData(input, submitted.previous);
        setOptimisticCollection(undefined);
        // The server may have changed since the user made this selection.
        void utils.savedRecipe.status.invalidate(input);
      }
      if (!submitted?.form || submitted.form !== activeForm.current) {
        toast.error(t(labels.changeFailed));
      }
    },
    onSettled: () => {
      saving.current = false;
    },
  });
  const remove = api.savedRecipe.remove.useMutation({
    onSuccess: async () => {
      toast.success(t(labels.recipeRemoved));
      await utils.savedRecipe.invalidate();
    },
    onError: () => toast.error(t(labels.changeFailed)),
  });
  const item = status.data;
  const saved = optimisticCollection !== undefined || !!item;
  const label = t(saved ? labels.savedBookmark : labels.saveBookmark);
  const busy = save.isPending || remove.isPending;
  const menuDisabled =
    status.isPending || creating || (busy && optimisticCollection === undefined);

  function submitSave(
    destination: RouterInputs["savedRecipe"]["save"]["destination"],
  ) {
    if (saving.current || busy) return;
    saving.current = true;
    save.mutate({ viewerId, recipeId, destination });
  }

  function closeForm() {
    activeForm.current = null;
    setCreating(false);
  }

  return (
    <div className="relative">
      <DropdownMenu modal={false}>
        <span className="group relative inline-flex">
          <DropdownMenuTrigger asChild>
            <button
              ref={trigger}
              type="button"
              className={buttonVariants({
                variant: "outline",
                size: "icon-sm",
              })}
              aria-label={label}
              aria-disabled={menuDisabled || undefined}
              onPointerDown={(event) => {
                if (menuDisabled) event.preventDefault();
              }}
              onKeyDown={(event) => {
                if (
                  menuDisabled &&
                  ["Enter", " ", "ArrowDown"].includes(event.key)
                )
                  event.preventDefault();
              }}
            >
              <Bookmark
                aria-hidden="true"
                className={cn(saved && "fill-current")}
              />
            </button>
          </DropdownMenuTrigger>
          {!saved && (
            <span
              role="tooltip"
              className="bg-popover text-popover-foreground pointer-events-none absolute top-full right-0 z-10 mt-1 hidden w-max max-w-48 rounded border px-2 py-1 text-xs group-focus-within:block group-hover:block"
            >
              {label}
            </span>
          )}
        </span>
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={(event) => {
            if (openingForm.current) {
              openingForm.current = false;
              event.preventDefault();
            }
          }}
        >
          <DropdownMenuRadioGroup
            value={
              saved
                ? String(optimisticCollection ?? item?.collectionId ?? "none")
                : ""
            }
          >
            <DropdownMenuRadioItem
              value="none"
              disabled={busy}
              onSelect={() => submitSave({ collectionId: null })}
            >
              {t(labels.uncategorized)}
            </DropdownMenuRadioItem>
            {collections.data?.map((collection) => (
              <DropdownMenuRadioItem
                key={collection.id}
                value={String(collection.id)}
                disabled={busy}
                onSelect={() => submitSave({ collectionId: collection.id })}
              >
                {collection.name}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={busy}
            onSelect={() => {
              if (saving.current) return;
              openingForm.current = true;
              save.reset();
              activeForm.current = Symbol();
              setCreating(true);
            }}
          >
            {t(labels.create)}
          </DropdownMenuItem>
          {item && (
            <DropdownMenuItem
              variant="destructive"
              disabled={busy}
              onSelect={() => {
                if (!saving.current) remove.mutate({ viewerId, id: item.id });
              }}
            >
              {t(labels.remove)}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog.Root
        open={creating}
        disablePointerDismissal
        onOpenChange={(open) => {
          if (!open) closeForm();
        }}
      >
        <DialogContent title={t(labels.create)} finalFocus={trigger}>
          <CollectionNameForm
            pending={busy}
            onSubmit={(newName) => submitSave({ newName })}
          />
          {save.isError && (
            <p role="alert" className="text-destructive mt-2 text-sm">
              {t(labels.changeFailed)}
            </p>
          )}
        </DialogContent>
      </Dialog.Root>
      {(status.isError || collections.isError) && (
        <p role="alert" className="text-destructive text-sm">
          {t(labels.loadFailed)}
        </p>
      )}
      <span className="sr-only" role="status">
        {t(
          busy
            ? labels.saving
            : saved
              ? labels.savedBookmark
              : labels.saveBookmark,
        )}
      </span>
    </div>
  );
}
