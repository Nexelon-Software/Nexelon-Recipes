import assert from "node:assert/strict";
import { test } from "node:test";

import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { createTRPCClient } from "@trpc/client";
import { observable } from "@trpc/server/observable";
import { createTRPCQueryUtils } from "@trpc/react-query";

import type { AppRouter } from "~/server/api/root";

import {
  collectionInput,
  prefetchOppositeRecipeList,
  publicFirstPageInput,
  recipeListFreshness,
  refreshRecipeListQueries,
} from "./recipeListQueries";

void test("recipe tabs share prefetches, refresh stale snapshots, and isolate viewers", async (t) => {
  const localStorageDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    "localStorage",
  );
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) =>
        key === "nexelon-recipes-list-sort:owner" ? "favorites" : null,
    },
  });
  t.after(() => {
    if (localStorageDescriptor) {
      Object.defineProperty(globalThis, "localStorage", localStorageDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, "localStorage");
    }
  });
  const calls: { path: string; input: unknown }[] = [];
  const replies: (() => void)[] = [];
  const queryClient = new QueryClient();
  const client = createTRPCClient<AppRouter>({
    links: [
      () =>
        ({ op }) =>
          observable((observer) => {
            calls.push({ path: op.path, input: op.input });
            replies.push(() => {
              observer.next({
                result: {
                  data:
                    op.path === "recipe.listPublicPage"
                      ? { items: [], nextCursor: undefined }
                      : [],
                },
              });
              observer.complete();
            });
          }),
    ],
  });
  const utils = createTRPCQueryUtils({ client, queryClient });
  const publicView = { viewerId: "owner", paginatePublic: true };
  const ownView = {
    viewerId: "owner",
    profileUserId: "owner",
    paginatePublic: false,
  };
  const ownInput = collectionInput("owner", "owner");
  const ownFavorites = { viewerId: "owner" };
  const publicInput = publicFirstPageInput("owner", "favorites");
  const personal = utils.recipe.list.queryOptions(
    ownInput,
    recipeListFreshness,
  );
  const favorite = utils.recipe.listFavoriteIds.queryOptions(
    ownFavorites,
    recipeListFreshness,
  );
  const publicPage = utils.recipe.listPublicPage.queryOptions(
    publicInput,
    recipeListFreshness,
  );

  const subscriptions: (() => void)[] = [];
  const release = () => replies.splice(0).forEach((reply) => reply());
  try {
    await prefetchOppositeRecipeList(utils, { ...publicView, viewerId: null });
    await prefetchOppositeRecipeList(utils, {
      ...ownView,
      profileUserId: "other",
    });
    assert.equal(calls.length, 0);

    const warmOwn = prefetchOppositeRecipeList(utils, publicView);
    const ownObserver = new QueryObserver(queryClient, personal);
    const favoriteObserver = new QueryObserver(queryClient, favorite);
    subscriptions.push(ownObserver.subscribe(() => undefined));
    subscriptions.push(favoriteObserver.subscribe(() => undefined));
    assert.deepEqual(calls.splice(0), [
      { path: "recipe.list", input: ownInput },
      { path: "recipe.listFavoriteIds", input: ownFavorites },
    ]);
    release();
    await warmOwn;
    assert.deepEqual(ownObserver.getCurrentResult().data, []);
    assert.deepEqual(favoriteObserver.getCurrentResult().data, []);

    const warmPublic = prefetchOppositeRecipeList(utils, ownView);
    assert.deepEqual(calls.splice(0), [
      { path: "recipe.listPublicPage", input: publicInput },
    ]);
    release();
    await warmPublic;
    const publicObserver = new QueryObserver(queryClient, publicPage);
    subscriptions.push(publicObserver.subscribe(() => undefined));
    assert.deepEqual(publicObserver.getCurrentResult().data, {
      items: [],
      nextCursor: undefined,
    });
    assert.equal(calls.length, 0);

    subscriptions.splice(0).forEach((unsubscribe) => unsubscribe());
    const repeatedOwn = new QueryObserver(queryClient, personal);
    const repeatedFavorites = new QueryObserver(queryClient, favorite);
    const repeatedPublic = new QueryObserver(queryClient, publicPage);
    const unmount = [
      repeatedOwn.subscribe(() => undefined),
      repeatedFavorites.subscribe(() => undefined),
      repeatedPublic.subscribe(() => undefined),
    ];
    assert.deepEqual(repeatedOwn.getCurrentResult().data, []);
    assert.deepEqual(repeatedFavorites.getCurrentResult().data, []);
    assert.deepEqual(repeatedPublic.getCurrentResult().data, {
      items: [],
      nextCursor: undefined,
    });
    unmount.forEach((unsubscribe) => unsubscribe());
    assert.equal(calls.length, 0);

    for (const viewer of [null, "other"]) {
      const otherRecipes = utils.recipe.list.queryOptions(
        collectionInput(viewer, "owner"),
      );
      const otherPublic = utils.recipe.listPublicPage.queryOptions(
        publicFirstPageInput(viewer, "favorites"),
      );
      assert.notDeepEqual(otherRecipes.queryKey, personal.queryKey);
      assert.notDeepEqual(otherPublic.queryKey, publicPage.queryKey);
      assert.equal(queryClient.getQueryData(otherRecipes.queryKey), undefined);
      assert.equal(queryClient.getQueryData(otherPublic.queryKey), undefined);
    }

    queryClient.setQueryData(
      publicPage.queryKey,
      { items: [], nextCursor: undefined },
      {
        updatedAt: Date.now() - recipeListFreshness.staleTime - 1,
      },
    );
    const staleObserver = new QueryObserver(queryClient, publicPage);
    subscriptions.push(staleObserver.subscribe(() => undefined));
    assert.deepEqual(staleObserver.getCurrentResult().data, {
      items: [],
      nextCursor: undefined,
    });
    assert.equal(staleObserver.getCurrentResult().isFetching, true);
    assert.deepEqual(calls.splice(0), [
      { path: "recipe.listPublicPage", input: publicInput },
    ]);
    release();
    await staleObserver.refetch({ cancelRefetch: false });
    subscriptions.pop()?.();

    const inFlightPublic = queryClient
      .fetchQuery({ ...publicPage, staleTime: 0 })
      .catch(() => undefined);
    await refreshRecipeListQueries(queryClient, "owner");
    release();
    await inFlightPublic;
    assert.equal(queryClient.getQueryData(publicPage.queryKey), undefined);
    assert.equal(queryClient.getQueryData(favorite.queryKey), undefined);
    assert.deepEqual(queryClient.getQueryData(personal.queryKey), []);
    await refreshRecipeListQueries(queryClient);
    assert.equal(queryClient.getQueryData(personal.queryKey), undefined);
  } finally {
    subscriptions.forEach((unsubscribe) => unsubscribe());
    queryClient.clear();
  }
});
