import assert from "node:assert/strict";
import { test } from "node:test";

import { QueryClient, QueryObserver } from "@tanstack/react-query";

import {
  savedRecipeListOptions,
  verifiedSavedRecipeData,
} from "./savedRecipeListQuery";

type SavedItem = { id: number; recipeId: number | null; name: string };
const viewerListKey = [
  ["savedRecipe", "list"],
  { input: { viewerId: "viewer" }, type: "query" },
];

void test("hides a cached live name and link until the remounted list verifies access", async (t) => {
  const client = new QueryClient();
  t.after(() => client.clear());

  const options = savedRecipeListOptions(viewerListKey, "opening");
  const cached: SavedItem[] = [
    { id: 1, recipeId: 7, name: "Latest public title" },
  ];
  const inactive: SavedItem[] = [
    { id: 1, recipeId: null, name: "Original saved title" },
  ];
  client.setQueryData(options.queryKey, cached);

  let finishRequest!: (items: SavedItem[]) => void;
  const response = new Promise<SavedItem[]>((resolve) => {
    finishRequest = resolve;
  });
  const observer = new QueryObserver(client, {
    ...options,
    queryFn: () => response,
    staleTime: 30_000,
  });

  // Even the first render, before the observer subscribes, must hide the cache.
  assert.deepEqual(observer.getCurrentResult().data, cached);
  assert.equal(verifiedSavedRecipeData(observer.getCurrentResult()), undefined);

  const unsubscribe = observer.subscribe(() => undefined);
  t.after(unsubscribe);
  const fetching = observer.getCurrentResult();
  assert.equal(fetching.isFetching, true);
  assert.equal(fetching.isPending, false);
  assert.deepEqual(fetching.data, cached);
  assert.equal(verifiedSavedRecipeData(fetching), undefined);

  finishRequest(inactive);
  const refreshed = await observer.refetch({ cancelRefetch: false });
  assert.deepEqual(verifiedSavedRecipeData(refreshed), inactive);
});

void test(
  "a reopened list ignores the last opening's in-flight response",
  { timeout: 5_000 },
  async (t) => {
    const client = new QueryClient();
    t.after(() => client.clear());

    const stillPublic: SavedItem = { id: 2, recipeId: 8, name: "Still public" };
    const live: SavedItem = { id: 1, recipeId: 7, name: "Latest public title" };
    const inactive: SavedItem = {
      id: live.id,
      recipeId: null,
      name: "Original saved title",
    };
    let serverItems = [live, stillPublic];
    const pending: (() => void)[] = [];
    function fetchList() {
      const snapshot = serverItems;
      return new Promise<SavedItem[]>((resolve) => {
        pending.push(() => resolve(snapshot));
      });
    }

    const openingA = new QueryObserver(client, {
      ...savedRecipeListOptions(viewerListKey, "A"),
      queryFn: fetchList,
    });
    const closeA = openingA.subscribe(() => undefined);
    const responseA = openingA.refetch({ cancelRefetch: false });
    assert.equal(pending.length, 1);
    closeA();

    serverItems = [inactive, stillPublic];
    const openingB = new QueryObserver(client, {
      ...savedRecipeListOptions(viewerListKey, "B"),
      queryFn: fetchList,
    });
    const displayed: (SavedItem[] | undefined)[] = [
      verifiedSavedRecipeData(openingB.getCurrentResult()),
    ];
    const closeB = openingB.subscribe((result) => {
      displayed.push(verifiedSavedRecipeData(result));
    });
    t.after(closeB);
    const responseB = openingB.refetch({ cancelRefetch: false });
    assert.equal(pending.length, 2);

    // The old request still completes, even though its observer has left.
    pending[0]!();
    assert.deepEqual((await responseA).data, [live, stillPublic]);
    assert.equal(
      verifiedSavedRecipeData(openingB.getCurrentResult()),
      undefined,
    );

    pending[1]!();
    assert.deepEqual(verifiedSavedRecipeData(await responseB), [
      inactive,
      stillPublic,
    ]);
    assert.deepEqual(
      displayed.filter((items) => items !== undefined),
      [[inactive, stillPublic]],
    );
  },
);
