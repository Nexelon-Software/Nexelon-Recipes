"use client";

import { Dialog } from "@base-ui/react/dialog";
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
import { toast } from "~/lib/toast";
import { cn } from "~/lib/utils";
import { api } from "~/trpc/react";

import { CollectionNameForm } from "../../saved-recipes/_components/CollectionNameForm";

function fitVisibleViewport(element: HTMLDivElement | null) {
  const viewport = window.visualViewport;
  if (!element || !viewport) return;

  // The keyboard can shrink or pan the visual viewport without resizing the page.
  function update() {
    if (!element || !viewport) return;
    element.style.top = `${viewport.offsetTop}px`;
    element.style.left = `${viewport.offsetLeft}px`;
    element.style.width = `${viewport.width}px`;
    element.style.height = `${viewport.height}px`;
  }

  update();
  viewport.addEventListener("resize", update);
  viewport.addEventListener("scroll", update);
  return () => {
    viewport.removeEventListener("resize", update);
    viewport.removeEventListener("scroll", update);
  };
}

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
  const [creating, setCreating] = useState(false);
  const status = api.savedRecipe.status.useQuery({ viewerId, recipeId });
  const collections = api.savedRecipe.collections.useQuery({ viewerId });
  const save = api.savedRecipe.save.useMutation({
    onMutate: ({ destination }) => ({
      form: "newName" in destination ? activeForm.current : null,
      moved:
        "collectionId" in destination &&
        !!status.data &&
        status.data.collectionId !== destination.collectionId,
    }),
    onSuccess: async (_, { destination }, submitted) => {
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
    onError: (_, __, submitted) => {
      if (!submitted?.form || submitted.form !== activeForm.current) {
        toast.error(t(labels.changeFailed));
      }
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
  const label = t(item ? labels.savedBookmark : labels.saveBookmark);
  const busy = save.isPending || remove.isPending;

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
              onSelect={() => remove.mutate({ viewerId, id: item.id })}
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
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/50" />
          <Dialog.Viewport
            ref={fitVisibleViewport}
            className="fixed inset-0 z-50 overflow-y-auto overscroll-contain"
          >
            <div className="grid min-h-full place-items-center p-4">
              <Dialog.Popup
                finalFocus={trigger}
                className="bg-popover text-popover-foreground w-full max-w-sm rounded-lg border p-4 shadow-lg"
              >
                <Dialog.Title className="mb-3 text-lg font-semibold">
                  {t(labels.create)}
                </Dialog.Title>
                <CollectionNameForm
                  pending={busy}
                  onSubmit={(newName) =>
                    save.mutate({ viewerId, recipeId, destination: { newName } })
                  }
                />
                {save.isError && (
                  <p role="alert" className="text-destructive mt-2 text-sm">
                    {t(labels.changeFailed)}
                  </p>
                )}
              </Dialog.Popup>
            </div>
          </Dialog.Viewport>
        </Dialog.Portal>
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
            : item
              ? labels.savedBookmark
              : labels.saveBookmark,
        )}
      </span>
    </div>
  );
}
