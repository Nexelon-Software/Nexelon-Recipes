import assert from "node:assert/strict";
import { test } from "node:test";

import { InfiniteQueryObserver, QueryClient } from "@tanstack/react-query";

import { recipeListAuthorName } from "~/lib/recipe-list-author-name";
import type { RouterInputs } from "~/trpc/react";

import { publicRecipePageOptions } from "./usePublicRecipePages";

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
      { listId: "test", revision, viewerId: "owner" },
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
      { listId: "test", revision: 0, viewerId },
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
