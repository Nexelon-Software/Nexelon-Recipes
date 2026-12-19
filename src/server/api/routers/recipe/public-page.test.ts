import assert from "node:assert/strict";
import { test } from "node:test";

import { drizzle } from "drizzle-orm/pg-proxy";

import type { createTRPCContext } from "~/server/api/trpc";
import type { db } from "~/server/db";

import { listPublicRecipePage } from "./public-page";

const timestamp = "2026-01-03T08:00:00.123456Z";

function recipeRow(id: number, isFavorite = false, updatedAt = timestamp) {
  return [
    id,
    `Recipe ${id}`,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    "public",
    "owner",
    timestamp,
    updatedAt,
    updatedAt,
    isFavorite,
    "owner",
    "Owner",
    null,
  ];
}

void test("bounds the ordinary first page, preserves cursor precision, and stops on a short page", async () => {
  let queries = 0;
  const proxy = drizzle((query, params) => {
    queries++;
    assert.match(
      query,
      /"deleted" = \$\d+ and "drizzle_recipe"\."visibility" = \$\d+/,
    );
    assert.match(
      query,
      /order by "drizzle_recipe"\."updatedAt" desc, "drizzle_recipe"\."id" desc limit \$\d+/,
    );
    if (queries === 1) {
      assert.deepEqual(params, [false, "public", 25]);
      return Promise.resolve({
        rows: Array.from({ length: 25 }, (_, i) => recipeRow(25 - i)),
      });
    }
    assert.match(
      query,
      /\("drizzle_recipe"\."updatedAt", "drizzle_recipe"\."id"\) </,
    );
    assert.deepEqual(params, [false, "public", timestamp, 2, 25]);
    return Promise.resolve({ rows: [recipeRow(1)] });
  }) as unknown as typeof db;

  const first = await listPublicRecipePage(
    proxy,
    { sort: "latest", expectedViewerId: null },
    null,
  );
  assert.deepEqual(
    first.items.map(({ id }) => id),
    Array.from({ length: 24 }, (_, i) => 25 - i),
  );
  assert.deepEqual(first.nextCursor, {
    viewerId: null,
    id: 2,
    updatedAt: timestamp,
    isFavorite: false,
  });
  assert.equal(
    first.items[0]?.updatedAt?.toISOString(),
    "2026-01-03T08:00:00.123Z",
  );
  const second = await listPublicRecipePage(
    proxy,
    { sort: "latest", cursor: first.nextCursor, expectedViewerId: null },
    null,
  );
  assert.deepEqual(
    second.items.map(({ id }) => id),
    [1],
  );
  assert.equal(second.nextCursor, undefined);
  assert.equal(queries, 2);
});

void test("orders owned favorites globally and continues past a null timestamp cursor", async () => {
  const proxy = drizzle((query, params) => {
    assert.match(query, /"drizzle_recipe_favorites"\."userId" = \$\d+/);
    assert.match(query, /"drizzle_recipe"\."createdById" = \$\d+/);
    assert.match(query, /or \(exists/);
    assert.match(
      query,
      /"updatedAt" is not null or\s+\("drizzle_recipe"\."updatedAt" is null and "drizzle_recipe"\."id" </,
    );
    assert.match(
      query,
      /order by exists \([\s\S]+\) desc, "drizzle_recipe"\."updatedAt" desc, "drizzle_recipe"\."id" desc limit/,
    );
    assert.equal(params.filter((value) => value === "owner").length, 8);
    assert.ok(params.includes(11));
    return Promise.resolve({ rows: [recipeRow(3, true), recipeRow(10)] });
  }) as unknown as typeof db;
  const page = await listPublicRecipePage(
    proxy,
    {
      sort: "favorites",
      expectedViewerId: "owner",
      cursor: { id: 11, updatedAt: null, isFavorite: true, viewerId: "owner" },
    },
    "owner",
  );
  assert.deepEqual(
    page.items.map(({ id, isFavorite }) => [id, isFavorite]),
    [
      [3, true],
      [10, false],
    ],
  );
});

void test("searches beyond the ordinary page and hydrates only matching cards in cursor order", async () => {
  let queries = 0;
  const proxy = drizzle((query, params) => {
    queries++;
    if (queries === 1) {
      assert.doesNotMatch(query, /join|limit|"imageUrl"/);
      return Promise.resolve({
        rows: [
          ...Array.from({ length: 30 }, (_, i) => [
            55 - i,
            "Soup",
            timestamp,
            false,
          ]),
          ...Array.from({ length: 25 }, (_, i) => [
            25 - i,
            i % 2 ? "CRE\u0300ME" : "cr\u00e8me",
            timestamp,
            false,
          ]),
        ],
      });
    }

    assert.match(query, /"drizzle_recipe"\."id" in \(/);
    assert.deepEqual(params, [
      false,
      "public",
      ...Array.from({ length: 24 }, (_, i) => 25 - i),
    ]);
    return Promise.resolve({
      rows: Array.from({ length: 24 }, (_, i) => recipeRow(2 + i)),
    });
  }) as unknown as typeof db;
  const page = await listPublicRecipePage(
    proxy,
    { sort: "latest", search: "cREmE", expectedViewerId: null },
    null,
  );
  assert.deepEqual(
    page.items.map(({ id }) => id),
    Array.from({ length: 24 }, (_, i) => 25 - i),
  );
  assert.deepEqual(page.nextCursor, {
    viewerId: null,
    id: 2,
    updatedAt: timestamp,
    isFavorite: false,
  });
  assert.equal(queries, 2);
});

void test("exactly 24 recipes do not trigger another page and short searches use the bounded query", async () => {
  const proxy = drizzle((query) => {
    assert.match(query, / limit \$\d+$/);
    return Promise.resolve({
      rows: Array.from({ length: 24 }, (_, i) => recipeRow(24 - i)),
    });
  }) as unknown as typeof db;
  const page = await listPublicRecipePage(
    proxy,
    { sort: "favorites", search: "ab", expectedViewerId: null },
    null,
  );
  assert.equal(page.items.length, 24);
  assert.equal(page.nextCursor, undefined);
});

void test("the public procedure binds expected identity and the cursor to the server session", async () => {
  process.env.DATABASE_URL = "postgres://fixture:fixture@127.0.0.1:1/fixture";
  process.env.BETTER_AUTH_SECRET = "public-recipe-page-test-only-secret";
  process.env.GOOGLE_CLIENT_ID = "fixture";
  process.env.GOOGLE_CLIENT_SECRET = "fixture";
  process.env.NEXT_PUBLIC_SERVER_URL = "http://localhost:3000";
  const { recipeRouter } = await import("../recipe");
  type Context = Awaited<ReturnType<typeof createTRPCContext>>;

  let queries = 0;
  const proxy = drizzle((query, params) => {
    queries++;
    assert.doesNotMatch(query, /"email"/);
    if (queries === 1) {
      assert.deepEqual(params, [false, "public", 25]);
      const rows = Array.from({ length: 25 }, (_, i) => recipeRow(25 - i));
      const firstRow = rows[0];
      assert.ok(firstRow);
      firstRow[16] = "   ";
      return Promise.resolve({ rows });
    }

    assert.ok(params.includes("owner"));
    assert.doesNotMatch(query, /\) </);
    return Promise.resolve({ rows: [recipeRow(25, true), recipeRow(24)] });
  }) as unknown as typeof db;
  const caller = (id: string | null) =>
    recipeRouter.createCaller({
      db: proxy,
      headers: new Headers(),
      session: id === null ? null : ({ user: { id } } as Context["session"]),
    });

  const sort = "favorites";
  const guestPage = await caller(null).listPublicPage({
    sort,
    expectedViewerId: null,
  });
  const guestCursor = guestPage.nextCursor;
  assert.ok(guestCursor);
  assert.deepEqual(guestPage.items[0]?.createdBy, {
    id: "owner",
    name: "   ",
    image: null,
  });
  assert.equal(guestPage.items[0]?.isFavorite, false);

  for (const [actual, expected] of [
    [null, "owner"],
    ["owner", null],
    ["other", "owner"],
  ] as const) {
    await assert.rejects(
      caller(actual).listPublicPage({
        sort,
        expectedViewerId: expected,
        cursor: guestCursor,
      }),
      { code: "PRECONDITION_FAILED" },
    );
  }
  await assert.rejects(
    caller("owner").listPublicPage({
      sort,
      expectedViewerId: "owner",
      cursor: guestCursor,
    }),
    { code: "PRECONDITION_FAILED" },
  );
  assert.equal(queries, 1);

  const ownerPage = await caller("owner").listPublicPage({
    sort,
    expectedViewerId: "owner",
    cursor: null,
  });
  assert.deepEqual(ownerPage.items[0]?.createdBy, {
    id: "owner",
    name: "Owner",
    image: null,
  });
  assert.equal(ownerPage.items[0]?.isFavorite, true);
  assert.equal(queries, 2);
});

void test("search with favorites qualifies the favorite lookup in the candidate query and keeps owned favorites first", async () => {
  const qualifiedLookup =
    /exists \(select 1 from "drizzle_recipe_favorites" where \("drizzle_recipe_favorites"\."recipeId" = "drizzle_recipe"\."id" and "drizzle_recipe_favorites"\."userId" = \$\d+ and "drizzle_recipe"\."createdById" = \$\d+\)\)/g;
  let queries = 0;
  const proxy = drizzle((query, params) => {
    queries++;
    // Without table names `"recipeId" = "id"` would bind `id` to the favorites
    // table in a single-table select and silently match nothing.
    assert.doesNotMatch(query, /"recipeId" = "id"|where "recipeId"/);
    if (queries === 1) {
      assert.doesNotMatch(query, /join/);
      // Once in the select list and once in the order by.
      assert.equal(query.match(qualifiedLookup)?.length, 2);
      assert.match(
        query,
        /order by exists \([\s\S]+\) desc, "drizzle_recipe"\."updatedAt" desc/,
      );
      assert.equal(params.filter((value) => value === "owner").length, 4);
      return Promise.resolve({
        rows: [
          [7, "Crème brûlée", timestamp, true],
          [9, "Crème fraîche", timestamp, false],
          [4, "Soup", timestamp, false],
        ],
      });
    }

    assert.match(query, /"drizzle_recipe"\."id" in \(\$\d+, \$\d+\)/);
    assert.equal(query.match(qualifiedLookup)?.length, 1);
    return Promise.resolve({ rows: [recipeRow(9), recipeRow(7, true)] });
  }) as unknown as typeof db;

  const page = await listPublicRecipePage(
    proxy,
    { sort: "favorites", search: "CREME", expectedViewerId: "owner" },
    "owner",
  );
  assert.deepEqual(
    page.items.map(({ id, isFavorite }) => [id, isFavorite]),
    [
      [7, true],
      [9, false],
    ],
  );
  assert.equal(page.nextCursor, undefined);
  assert.equal(queries, 2);
});
