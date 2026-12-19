"use client";

import { infiniteQueryOptions, useInfiniteQuery } from "@tanstack/react-query";
import { isTRPCClientError } from "@trpc/client";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";

import type { RecipeListSort } from "~/lib/recipe-list-sort";
import type { AppRouter } from "~/server/api/root";
import { api, type RouterInputs, type RouterOutputs } from "~/trpc/react";

type Cursor = RouterInputs["recipe"]["listPublicPage"]["cursor"];

type Input = RouterInputs["recipe"]["listPublicPage"];
type Page = RouterOutputs["recipe"]["listPublicPage"];

export function publicRecipePageOptions(
  view: { listId: string; revision: number; viewerId: string | null },
  criteria: Pick<Input, "search" | "sort">,
  loadPage: (input: Input, signal: AbortSignal) => Promise<Page>,
) {
  return infiniteQueryOptions({
    queryKey: ["public-recipe-pages", view, criteria],
    queryFn: ({ pageParam, signal }) =>
      loadPage(
        { ...criteria, cursor: pageParam, expectedViewerId: view.viewerId },
        signal,
      ),
    initialPageParam: null as Cursor,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

export function usePublicRecipePages({
  enabled,
  searchPending,
  search,
  sort,
  viewerId,
}: {
  enabled: boolean;
  searchPending: boolean;
  search: string | undefined;
  sort: RecipeListSort;
  viewerId: string | null;
}) {
  const { client } = api.useUtils();
  const router = useRouter();
  const listId = useId();
  const [blockedViewer, setBlockedViewer] = useState<{ id: string | null }>();
  const refreshedViewer = useRef<{ id: string | null }>(undefined);
  const blocked = blockedViewer?.id === viewerId;
  const active = enabled && !searchPending && !blocked;
  const criteria = JSON.stringify([viewerId, sort, search]);
  const [view, setView] = useState({ criteria, revision: 0 });
  if (view.criteria !== criteria) {
    // Revisiting past criteria must also start at the first page.
    setView({ criteria, revision: view.revision + 1 });
  }
  const pages = useInfiniteQuery({
    ...publicRecipePageOptions(
      { listId, revision: view.revision, viewerId },
      { search, sort },
      (input, signal) => client.recipe.listPublicPage.query(input, { signal }),
    ),
    enabled: active,
  });

  const {
    fetchNextPage,
    hasNextPage,
    error,
    isError,
    isFetching,
    isFetchNextPageError,
    refetch,
  } = pages;
  const sessionMismatch =
    isTRPCClientError<AppRouter>(error) &&
    error.data?.code === "PRECONDITION_FAILED";

  useEffect(() => {
    setBlockedViewer(undefined);
    refreshedViewer.current = undefined;
  }, [viewerId]);

  useEffect(() => {
    if (!sessionMismatch) return;
    setBlockedViewer({ id: viewerId });
    if (refreshedViewer.current?.id !== viewerId) {
      refreshedViewer.current = { id: viewerId };
      router.refresh();
    }
  }, [router, sessionMismatch, viewerId]);

  const pageCount = pages.data?.pages.length;
  const sentinelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!active || !sentinel || !hasNextPage || isFetching || isError) return;

    let observing = true;
    const observer = new IntersectionObserver(
      (entries) => {
        if (observing && entries.some((entry) => entry.isIntersecting)) {
          observing = false;
          observer.disconnect();
          void fetchNextPage({ cancelRefetch: false });
        }
      },
      { rootMargin: "0px 0px 400px 0px" },
    );
    observer.observe(sentinel);
    return () => {
      observing = false;
      observer.disconnect();
    };
  }, [
    active,
    fetchNextPage,
    hasNextPage,
    isFetching,
    isError,
    pageCount,
    criteria,
    view.revision,
  ]);

  const seen = new Set<number>();
  const recipes =
    active && !sessionMismatch
      ? (pages.data?.pages.flatMap(({ items }) =>
          items.filter(({ id }) => {
            if (seen.has(id)) return false;
            seen.add(id);
            return true;
          }),
        ) ?? [])
      : [];

  return {
    ...pages,
    recipes,
    isError: isError || blocked,
    isPending: pages.isPending && !blocked,
    hasNextPage: hasNextPage && !blocked && !sessionMismatch,
    sentinelRef,
    retry: () => {
      if (blocked || sessionMismatch) {
        refreshedViewer.current = undefined;
        setBlockedViewer(undefined);
        setView((previous) => ({
          ...previous,
          revision: previous.revision + 1,
        }));
      } else if (isFetchNextPageError) {
        void fetchNextPage({ cancelRefetch: false });
      } else {
        void refetch({ cancelRefetch: false });
      }
    },
  };
}
