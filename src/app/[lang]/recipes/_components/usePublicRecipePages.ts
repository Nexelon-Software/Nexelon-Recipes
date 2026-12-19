"use client";

import {
  hashKey,
  infiniteQueryOptions,
  partialMatchKey,
  useInfiniteQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { isTRPCClientError } from "@trpc/client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import type { RecipeListSort } from "~/lib/recipe-list-sort";
import type { AppRouter } from "~/server/api/root";
import { api, type RouterInputs, type RouterOutputs } from "~/trpc/react";

type Cursor = RouterInputs["recipe"]["listPublicPage"]["cursor"];

type Input = RouterInputs["recipe"]["listPublicPage"];
type Page = RouterOutputs["recipe"]["listPublicPage"];

// The key starts with this procedure's tRPC path, so `utils.recipe.invalidate()`
// and `utils.recipe.listPublicPage.invalidate()` also reach the cached pages
// and no mutation has to know about this hook.
const QUERY_PATH = ["recipe", "listPublicPage"] as const;

/**
 * Query options for the public list. Every key carries the viewer, so one
 * account's pages are never read for another. The cache outlives the list
 * component (default gcTime), so loaded pages come back after opening a recipe.
 */
export function publicRecipePageOptions(
  view: { revision: number; viewerId: string | null },
  criteria: Pick<Input, "search" | "sort">,
  loadPage: (input: Input, signal: AbortSignal) => Promise<Page>,
) {
  return infiniteQueryOptions({
    queryKey: [QUERY_PATH, { view, criteria }] as const,
    queryFn: ({ pageParam, signal }) =>
      loadPage(
        { ...criteria, cursor: pageParam, expectedViewerId: view.viewerId },
        signal,
      ),
    initialPageParam: null as Cursor,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    // Keep the previous results on screen while a changed search loads, but
    // never across accounts, and not across sorts (the order would be wrong).
    placeholderData: (previousData, previousQuery) => {
      const previous = previousQuery?.queryKey;
      return previous?.[1].view.viewerId === view.viewerId &&
        previous[1].criteria.sort === criteria.sort
        ? previousData
        : undefined;
    },
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

/** Drops cached public pages that belong to any account but `viewerId`. */
export function removeOtherViewersPages(
  client: QueryClient,
  viewerId: string | null,
) {
  client.removeQueries({
    queryKey: [QUERY_PATH],
    predicate: ({ queryKey }) =>
      !partialMatchKey(queryKey, [QUERY_PATH, { view: { viewerId } }]),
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
  const queryClient = useQueryClient();
  const router = useRouter();
  const [blockedViewer, setBlockedViewer] = useState<{ id: string | null }>();
  const refreshedViewer = useRef<{ id: string | null }>(undefined);
  const blocked = blockedViewer?.id === viewerId;
  const active = enabled && !searchPending && !blocked;
  // Bumped by retry to start over from a fresh first page.
  const [revision, setRevision] = useState(0);
  const options = publicRecipePageOptions(
    { revision, viewerId },
    { search, sort },
    (input, signal) => client.recipe.listPublicPage.query(input, { signal }),
  );
  const queryHash = hashKey(options.queryKey);
  const pages = useInfiniteQuery({ ...options, enabled: active });

  const {
    fetchNextPage,
    hasNextPage,
    error,
    isError,
    isFetching,
    isFetchNextPageError,
    isPlaceholderData,
    refetch,
  } = pages;
  const sessionMismatch =
    isTRPCClientError<AppRouter>(error) &&
    error.data?.code === "PRECONDITION_FAILED";

  useEffect(() => {
    setBlockedViewer(undefined);
    refreshedViewer.current = undefined;
    removeOtherViewersPages(queryClient, viewerId);
  }, [queryClient, viewerId]);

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
    queryHash,
  ]);

  const seen = new Set<number>();
  // The debounce window of a changing search still shows the current list.
  const recipes =
    enabled && !blocked && !sessionMismatch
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
    // Placeholder results are not an answer yet: an empty one must not read
    // as "no results" while the new search loads.
    isPending: (pages.isPending || isPlaceholderData) && !blocked,
    hasNextPage:
      hasNextPage && !isPlaceholderData && !blocked && !sessionMismatch,
    sentinelRef,
    retry: () => {
      if (blocked || sessionMismatch) {
        refreshedViewer.current = undefined;
        setBlockedViewer(undefined);
        setRevision((previous) => previous + 1);
      } else if (isFetchNextPageError) {
        void fetchNextPage({ cancelRefetch: false });
      } else {
        void refetch({ cancelRefetch: false });
      }
    },
  };
}
