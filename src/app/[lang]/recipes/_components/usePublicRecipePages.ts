"use client";

import {
  infiniteQueryOptions,
  skipToken,
  useInfiniteQuery,
} from "@tanstack/react-query";
import { isTRPCClientError } from "@trpc/client";
import { useEffect, useId, useState } from "react";

import type { RecipeListSort } from "~/lib/recipe-list-sort";
import type { AppRouter } from "~/server/api/root";
import { api, type RouterInputs, type RouterOutputs } from "~/trpc/react";

import { publicFirstPageInput, recipeListFreshness } from "./recipeListQueries";

type Cursor = RouterInputs["recipe"]["listPublicPage"]["cursor"];

type Input = RouterInputs["recipe"]["listPublicPage"];
type Page = RouterOutputs["recipe"]["listPublicPage"];

export function publicRecipePageOptions(
  view: { listId: string; revision: number; viewerId: string | null },
  criteria: Pick<Input, "search" | "sort">,
  loadPage: (input: Input, signal: AbortSignal) => Promise<Page>,
  start?: { cursor: Cursor; firstUpdatedAt: number; active: boolean },
) {
  return infiniteQueryOptions({
    queryKey: ["public-recipe-pages", view, criteria, start],
    queryFn: ({ pageParam, signal }) =>
      loadPage(
        { ...criteria, cursor: pageParam, expectedViewerId: view.viewerId },
        signal,
      ),
    initialPageParam: start?.cursor ?? null,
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
  const listId = useId();
  const active = enabled && !searchPending;
  const criteria = JSON.stringify([viewerId, sort, search]);
  const [view, setView] = useState({ criteria, revision: 0 });
  if (view.criteria !== criteria) {
    // Each filter change discards the previous cursor chain.
    setView({ criteria, revision: view.revision + 1 });
  }
  const first = api.recipe.listPublicPage.useQuery(
    active ? publicFirstPageInput(viewerId, sort, search) : skipToken,
    {
      ...recipeListFreshness,
      gcTime: search ? 0 : recipeListFreshness.gcTime,
      retry: false,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      trpc: { abortOnUnmount: true },
    },
  );
  const firstCursor = first.data?.nextCursor;
  const pages = useInfiniteQuery({
    ...publicRecipePageOptions(
      { listId, revision: view.revision, viewerId },
      { search, sort },
      (input, signal) => client.recipe.listPublicPage.query(input, { signal }),
      {
        cursor: firstCursor,
        firstUpdatedAt: first.dataUpdatedAt,
        active,
      },
    ),
    enabled: false,
  });

  const error = first.error ?? pages.error;
  const sessionMismatch =
    isTRPCClientError<AppRouter>(error) &&
    error.data?.code === "PRECONDITION_FAILED";
  const isError = first.isError || pages.isError;
  const isFetching = first.isFetching || pages.isFetching;
  const hasNextPage = pages.data ? pages.hasNextPage : Boolean(firstCursor);
  const { fetchNextPage } = pages;
  const pageCount = pages.data?.pages.length;
  const [sentinel, sentinelRef] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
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
    sentinel,
    fetchNextPage,
    hasNextPage,
    isFetching,
    isError,
    pageCount,
    criteria,
    view.revision,
    first.dataUpdatedAt,
  ]);

  const seen = new Set<number>();
  const recipes =
    active && !sessionMismatch && first.data
      ? [first.data, ...(pages.data?.pages ?? [])].flatMap(({ items }) =>
          items.filter(({ id }) => {
            if (seen.has(id)) return false;
            seen.add(id);
            return true;
          }),
        )
      : [];

  return {
    recipes,
    firstReady: first.isSuccess,
    sessionMismatch,
    isError: isError && !sessionMismatch,
    isPending: first.isPending,
    isFetching,
    isFetchingNextPage: pages.isFetching,
    hasNextPage: hasNextPage && !sessionMismatch,
    sentinelRef,
    retry: () => {
      if (first.isError) {
        void first.refetch({ cancelRefetch: false });
      } else {
        void fetchNextPage({ cancelRefetch: false });
      }
    },
  };
}
