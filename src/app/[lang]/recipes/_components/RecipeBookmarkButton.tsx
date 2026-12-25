"use client";

import { Popover } from "@base-ui/react/popover";
import { Bookmark } from "lucide-react";
import { useRef, useState } from "react";

import { buttonVariants } from "~/components/ui/button";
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
import { cn } from "~/lib/utils";
import { api } from "~/trpc/react";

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
  const [creating, setCreating] = useState(false);
  const status = api.savedRecipe.status.useQuery({ viewerId, recipeId });
  const collections = api.savedRecipe.collections.useQuery({ viewerId });
  const save = api.savedRecipe.save.useMutation({
    onSuccess: async () => {
      await utils.savedRecipe.invalidate();
      if (creating) closeForm();
    },
  });
  const remove = api.savedRecipe.remove.useMutation({
    onSuccess: async () => {
      await utils.savedRecipe.invalidate();
    },
  });
  const item = status.data;
  const label = t(item ? labels.savedBookmark : labels.saveBookmark);
  const busy = save.isPending || remove.isPending;

  function closeForm() {
    setCreating(false);
    trigger.current?.focus();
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
              aria-disabled={status.isPending || busy || creating || undefined}
              onPointerDown={(event) => {
                if (status.isPending || busy || creating)
                  event.preventDefault();
              }}
              onKeyDown={(event) => {
                if (
                  (status.isPending || busy || creating) &&
                  ["Enter", " ", "ArrowDown"].includes(event.key)
                )
                  event.preventDefault();
              }}
            >
              <Bookmark
                aria-hidden="true"
                className={cn(item && "fill-current")}
              />
            </button>
          </DropdownMenuTrigger>
          <span
            role="tooltip"
            className="bg-popover text-popover-foreground pointer-events-none absolute top-full right-0 z-10 mt-1 hidden w-max max-w-48 rounded border px-2 py-1 text-xs group-focus-within:block group-hover:block"
          >
            {label}
          </span>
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
            value={item ? String(item.collectionId ?? "none") : ""}
          >
            <DropdownMenuRadioItem
              value="none"
              onSelect={() =>
                save.mutate({
                  viewerId,
                  recipeId,
                  destination: { collectionId: null },
                })
              }
            >
              {t(labels.uncategorized)}
            </DropdownMenuRadioItem>
            {collections.data?.map((collection) => (
              <DropdownMenuRadioItem
                key={collection.id}
                value={String(collection.id)}
                onSelect={() =>
                  save.mutate({
                    viewerId,
                    recipeId,
                    destination: { collectionId: collection.id },
                  })
                }
              >
                {collection.name}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => {
              openingForm.current = true;
              setCreating(true);
            }}
          >
            {t(labels.create)}
          </DropdownMenuItem>
          {item && (
            <DropdownMenuItem
              variant="destructive"
              onSelect={() => remove.mutate({ viewerId, id: item.id })}
            >
              {t(labels.remove)}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <Popover.Root open={creating}>
        <Popover.Portal>
          <Popover.Positioner
            anchor={trigger}
            align="end"
            sideOffset={8}
            collisionPadding={8}
            collisionAvoidance={{ side: "flip", align: "shift" }}
            className="z-20 w-52 max-w-(--available-width)"
          >
            <Popover.Popup
              aria-label={t(labels.create)}
              initialFocus={false}
              finalFocus={false}
              className="bg-popover text-popover-foreground max-h-(--available-height) overflow-auto rounded-md border p-3 shadow-md"
            >
              <CollectionNameForm
                pending={busy}
                onCancel={closeForm}
                onSubmit={(newName) =>
                  save.mutate({ viewerId, recipeId, destination: { newName } })
                }
              />
              {save.isError && (
                <p role="alert" className="text-destructive mt-2 text-sm">
                  {t(labels.changeFailed)}
                </p>
              )}
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      {(status.isError ||
        collections.isError ||
        (!creating && (save.isError || remove.isError))) && (
        <p role="alert" className="text-destructive text-sm">
          {t(
            status.isError || collections.isError
              ? labels.loadFailed
              : labels.changeFailed,
          )}
        </p>
      )}
      <span className="sr-only" role="status">
        {t(
          busy
            ? labels.saving
            : item
              ? labels.savedBookmark
              : labels.saveBookmark,
        )}
      </span>
    </div>
  );
}
