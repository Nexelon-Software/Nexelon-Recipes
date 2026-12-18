import assert from "node:assert/strict";
import { test } from "node:test";

import {
  prepareRecipeList,
  readRecipeListSort,
  writeRecipeListSort,
} from "./recipe-list-sort";

const newestFirst = [
  { id: 5, createdById: "owner" },
  { id: 4, createdById: "other" },
  { id: 3, createdById: "owner" },
  { id: 2, createdById: "other" },
  { id: 1, createdById: "owner" },
];

void test("favorites lead without dropping results or changing their recency within each group", () => {
  const favoriteIds = [1, 3];
  const latest = prepareRecipeList(newestFirst, "owner", favoriteIds, "latest");
  assert.deepEqual(latest.map(({ id }) => id), [5, 4, 3, 2, 1]);
  assert.deepEqual(latest.map(({ isFavorite }) => isFavorite), [false, false, true, false, true]);

  const favorites = prepareRecipeList(newestFirst, "owner", favoriteIds, "favorites");
  assert.deepEqual(favorites.map(({ id }) => id), [3, 1, 5, 4, 2]);
  const afterToggle = prepareRecipeList(newestFirst, "owner", [5, 3], "favorites");
  assert.deepEqual(afterToggle.map(({ id }) => id), [5, 3, 4, 2, 1]);
});

void test("favorite IDs cannot mark other accounts' recipes or change the anonymous list", () => {
  for (const viewer of ["other", null]) {
    const items = prepareRecipeList(newestFirst, viewer, [1, 3], "favorites");
    assert.deepEqual(items.map(({ id }) => id), [5, 4, 3, 2, 1]);
    assert.ok(items.every(({ isFavorite }) => !isFavorite));
  }
});

void test("sort preferences persist separately by account and default safely", (t) => {
  const values = new Map<string, string>();
  const browserStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  };
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: browserStorage,
  });
  t.after(() => {
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });

  assert.equal(readRecipeListSort("owner"), "latest");
  writeRecipeListSort("owner", "favorites");
  writeRecipeListSort("other", "latest");
  assert.equal(readRecipeListSort("owner"), "favorites");
  assert.equal(readRecipeListSort("other"), "latest");
  for (const key of values.keys()) values.set(key, "invalid");
  assert.equal(readRecipeListSort("owner"), "latest");

  Object.defineProperty(globalThis, "localStorage", {
    get: () => { throw new Error("storage blocked"); },
  });
  writeRecipeListSort("owner", "favorites");
  assert.equal(readRecipeListSort("owner"), "latest");
});
