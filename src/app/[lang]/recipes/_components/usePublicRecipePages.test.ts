import assert from "node:assert/strict";
import { test } from "node:test";

import { InfiniteQueryObserver, QueryClient } from "@tanstack/react-query";
import { getQueryKey } from "@trpc/react-query";

import { recipeListAuthorName } from "~/lib/recipe-list-author-name";
import { api, type RouterInputs } from "~/trpc/react";

import { createQueryClient } from "~/trpc/query-client";

import {
  publicRecipePageOptions,
  removeOtherViewersPages,
} from "./usePublicRecipePages";

type Input = RouterInputs["recipe"]["listPublicPage"];

void test("isolates old requests and starts at the first page when search or sort changes", async () => {
  const client = new QueryClient();
  const inputs: Input[] = [];
  let finishOldPage: (() => void) | undefined;
  let oldSignal: AbortSignal | undefined;
  const cursor = {
    id: 24,
    updatedAt: null,
    isFavorite: false,
    viewerId: "owner",
  };
  const loadPage = async (input: Input, signal: AbortSignal) => {
    inputs.push(input);
    if (input.cursor) {
      oldSignal = signal;
      await new Promise<void>((resolve) => {
        finishOldPage = resolve;
      });
    }
    return { items: [], nextCursor: input.cursor ? undefined : cursor };
  };
  const options = (revision: number, sort: Input["sort"], search?: string) =>
    publicRecipePageOptions(
      { revision, viewerId: "owner" },
      { sort, search },
      loadPage,
    );

  const first = options(0, "latest");
  await client.fetchInfiniteQuery(first);
  const observer = new InfiniteQueryObserver(client, {
    ...first,
    refetchOnMount: false,
  });
  const unsubscribe = observer.subscribe(() => undefined);
  try {
    const oldPage = observer.fetchNextPage({ cancelRefetch: false });
    const concurrentCall = observer.fetchNextPage({ cancelRefetch: false });
    assert.equal(inputs.length, 2);
    const search = options(1, "latest", "creme");
    observer.setOptions(search);
    assert.equal(oldSignal?.aborted, true);
    finishOldPage?.();
    await Promise.all([
      oldPage,
      concurrentCall,
      client.fetchInfiniteQuery(search),
    ]);
    assert.deepEqual(client.getQueryData(search.queryKey)?.pageParams, [null]);

    const sort = options(2, "favorites", "creme");
    await client.fetchInfiniteQuery(sort);
    // A retry bumps the revision and must start over from the first page.
    const reset = options(3, "latest");
    await client.fetchInfiniteQuery(reset);
    assert.deepEqual(inputs, [
      {
        expectedViewerId: "owner",
        sort: "latest",
        search: undefined,
        cursor: null,
      },
      { expectedViewerId: "owner", sort: "latest", search: undefined, cursor },
      {
        expectedViewerId: "owner",
        sort: "latest",
        search: "creme",
        cursor: null,
      },
      {
        expectedViewerId: "owner",
        sort: "favorites",
        search: "creme",
        cursor: null,
      },
      {
        expectedViewerId: "owner",
        sort: "latest",
        search: undefined,
        cursor: null,
      },
    ]);
  } finally {
    unsubscribe();
    client.clear();
  }
});

void test("a session refresh cancels the previous account's page and uses a new first page", async () => {
  const client = new QueryClient();
  const inputs: Input[] = [];
  let releasePrevious: (() => void) | undefined;
  let previousSignal: AbortSignal | undefined;
  const cursor = {
    id: 24,
    updatedAt: null,
    isFavorite: true,
    viewerId: "owner",
  };
  const loadPage = async (input: Input, signal: AbortSignal) => {
    inputs.push(input);
    if (input.cursor) {
      previousSignal = signal;
      await new Promise<void>((resolve) => {
        releasePrevious = resolve;
      });
    }
    return {
      items: [],
      nextCursor: input.expectedViewerId === "owner" ? cursor : undefined,
    };
  };
  const options = (viewerId: string | null) =>
    publicRecipePageOptions(
      { revision: 0, viewerId },
      { sort: "favorites" },
      loadPage,
    );
  const first = options("owner");
  await client.fetchInfiniteQuery(first);
  const observer = new InfiniteQueryObserver(client, {
    ...first,
    refetchOnMount: false,
  });
  const unsubscribe = observer.subscribe(() => undefined);
  try {
    const previousPage = observer.fetchNextPage({ cancelRefetch: false });
    const refreshed = options("other");
    observer.setOptions(refreshed);
    assert.equal(previousSignal?.aborted, true);
    releasePrevious?.();
    await Promise.all([previousPage, client.fetchInfiniteQuery(refreshed)]);
    assert.deepEqual(client.getQueryData(refreshed.queryKey)?.pageParams, [
      null,
    ]);
    assert.deepEqual(inputs, [
      { sort: "favorites", expectedViewerId: "owner", cursor: null },
      { sort: "favorites", expectedViewerId: "owner", cursor },
      { sort: "favorites", expectedViewerId: "other", cursor: null },
    ]);
  } finally {
    unsubscribe();
    client.clear();
  }
});

void test("keeps the previous results while a changed search loads, but never across accounts or sorts", async () => {
  const client = createQueryClient();
  let finishSearch: (() => void) | undefined;
  const loadPage = async (input: Input) => {
    if (input.search) {
      await new Promise<void>((resolve) => {
        finishSearch = resolve;
      });
    }
    return { items: [], nextCursor: undefined };
  };
  const options = (
    viewerId: string | null,
    sort: Input["sort"],
    search?: string,
  ) =>
    publicRecipePageOptions(
      { revision: 0, viewerId },
      { sort, search },
      loadPage,
    );

  const initial = options("owner", "latest");
  await client.fetchInfiniteQuery(initial);
  const previousData = client.getQueryData(initial.queryKey);
  assert.ok(previousData);
  const observer = new InfiniteQueryObserver(client, initial);
  const unsubscribe = observer.subscribe(() => undefined);
  try {
    observer.setOptions(options("owner", "latest", "creme"));
    let result = observer.getCurrentResult();
    assert.equal(result.isPlaceholderData, true);
    assert.equal(result.data, previousData);

    // Same viewer, different sort: the old order would be misleading.
    observer.setOptions(options("owner", "favorites", "creme"));
    result = observer.getCurrentResult();
    assert.equal(result.data, undefined);
    assert.equal(result.isPending, true);

    // Another account, signed out, or signed in: nothing carries over.
    for (const viewerId of ["other", null]) {
      observer.setOptions(options(viewerId, "latest", "creme"));
      result = observer.getCurrentResult();
      assert.equal(result.data, undefined);
      assert.equal(result.isPending, true);
    }

    observer.setOptions(options(null, "latest"));
    await client.fetchInfiniteQuery(options(null, "latest"));
    observer.setOptions(options(null, "latest", "creme"));
    assert.equal(
      observer.getCurrentResult().data,
      client.getQueryData(options(null, "latest").queryKey),
    );
  } finally {
    unsubscribe();
    finishSearch?.();
    client.clear();
  }
});

void test("loaded pages survive the list unmounting and are not refetched while fresh", async () => {
  const client = createQueryClient();
  const inputs: Input[] = [];
  const cursor = {
    id: 24,
    updatedAt: null,
    isFavorite: false,
    viewerId: "owner",
  };
  const loadPage = (input: Input) => {
    inputs.push(input);
    return Promise.resolve({
      items: [],
      nextCursor: input.cursor ? undefined : cursor,
    });
  };
  const options = () =>
    publicRecipePageOptions(
      { revision: 0, viewerId: "owner" },
      { sort: "latest" },
      loadPage,
    );

  const first = new InfiniteQueryObserver(client, options());
  const unmount = first.subscribe(() => undefined);
  try {
    await first.refetch();
    await first.fetchNextPage();
    assert.equal(first.getCurrentResult().data?.pages.length, 2);
    unmount();
    // Navigating away and back takes longer than a zero-delay garbage collection.
    await new Promise((resolve) => setTimeout(resolve, 10));

    // Returning from a recipe mounts a new observer on the same entry.
    const second = new InfiniteQueryObserver(client, options());
    const remount = second.subscribe(() => undefined);
    try {
      assert.equal(second.getCurrentResult().data?.pages.length, 2);
      assert.equal(second.getCurrentResult().isFetching, false);
      assert.equal(inputs.length, 2);
    } finally {
      remount();
    }
  } finally {
    unmount();
    client.clear();
  }
});

void test("tRPC invalidation of the recipe router or the procedure reaches cached public pages", async () => {
  const client = createQueryClient();
  const pagesKey = publicRecipePageOptions(
    { revision: 0, viewerId: "owner" },
    { sort: "latest" },
    () => Promise.resolve({ items: [], nextCursor: undefined }),
  ).queryKey;
  const cached = { pages: [], pageParams: [] };
  const isInvalidated = () => client.getQueryState(pagesKey)?.isInvalidated;
  try {
    // `utils.recipe.invalidate()`, which every recipe mutation uses, and
    // `utils.recipe.listPublicPage.invalidate()` build these filters.
    for (const filterKey of [
      getQueryKey(api.recipe),
      getQueryKey(api.recipe.listPublicPage),
    ]) {
      client.setQueryData(pagesKey, cached);
      assert.equal(isInvalidated(), false);
      await client.invalidateQueries({ queryKey: filterKey });
      assert.equal(isInvalidated(), true);
    }

    client.setQueryData(pagesKey, cached);
    await client.invalidateQueries({
      queryKey: getQueryKey(api.recipe.listFavoriteIds),
    });
    await client.invalidateQueries({ queryKey: getQueryKey(api.post) });
    assert.equal(isInvalidated(), false);
  } finally {
    client.clear();
  }
});

void test("removeOtherViewersPages drops every other account's cached pages and nothing else", () => {
  const client = createQueryClient();
  const keyFor = (viewerId: string | null) =>
    publicRecipePageOptions(
      { revision: 0, viewerId },
      { sort: "favorites" },
      () => Promise.resolve({ items: [], nextCursor: undefined }),
    ).queryKey;
  const other = ["recipes", "owner"];
  try {
    for (const key of [keyFor("owner"), keyFor("other"), keyFor(null), other]) {
      client.setQueryData(key, "cached");
    }

    removeOtherViewersPages(client, "owner");
    assert.equal(client.getQueryData(keyFor("owner")), "cached");
    assert.equal(client.getQueryData(keyFor("other")), undefined);
    assert.equal(client.getQueryData(keyFor(null)), undefined);
    assert.equal(client.getQueryData(other), "cached");

    removeOtherViewersPages(client, null);
    assert.equal(client.getQueryData(keyFor("owner")), undefined);
    assert.equal(client.getQueryData(other), "cached");
  } finally {
    client.clear();
  }
});

void test("public author labels use the localized fallback and personal collections retain their email fallback", () => {
  assert.equal(
    recipeListAuthorName({ name: "  Owner  " }, "Unknown user"),
    "Owner",
  );
  assert.equal(
    recipeListAuthorName({ name: "   " }, "Unknown user"),
    "Unknown user",
  );
  assert.equal(
    recipeListAuthorName({ name: null }, "Neznámy používateľ"),
    "Neznámy používateľ",
  );
  assert.equal(
    recipeListAuthorName(
      { name: "  ", email: " owner@example.test " },
      "Unknown user",
    ),
    "owner@example.test",
  );
});
