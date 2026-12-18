import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { drizzle as drizzleProxy } from "drizzle-orm/pg-proxy";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import type { createTRPCContext } from "~/server/api/trpc";
import * as schema from "~/server/db/schema";

type Context = Awaited<ReturnType<typeof createTRPCContext>>;

function configureFixtureEnvironment() {
  process.env.DATABASE_URL = "postgres://fixture:fixture@127.0.0.1:1/fixture";
  process.env.BETTER_AUTH_SECRET = "recipe-favorites-test-only-secret-123456";
  process.env.GOOGLE_CLIENT_ID = "recipe-favorites-test";
  process.env.GOOGLE_CLIENT_SECRET = "recipe-favorites-test";
  process.env.NEXT_PUBLIC_SERVER_URL = "http://localhost:3000";
}

void test("favorite IDs require a matching session and query only active recipes owned by it", async () => {
  configureFixtureEnvironment();
  const { recipeRouter } = await import("../recipe");
  let queries = 0;
  const db = drizzleProxy((query, params) => {
    queries++;
    assert.match(query, /"drizzle_recipe"\."id" = "drizzle_recipe_favorites"\."recipeId"/);
    assert.match(query, /"drizzle_recipe_favorites"\."userId" = \$1/);
    assert.match(query, /"drizzle_recipe"\."createdById" = \$2/);
    assert.match(query, /"drizzle_recipe"\."deleted" = \$3/);
    assert.deepEqual(params, ["owner", "owner", false]);
    return Promise.resolve({ rows: [[1], [3]] });
  });
  const caller = (userId?: string) =>
    recipeRouter.createCaller({
      // The proxy exercises Drizzle query generation without a connection.
      db: db as unknown as Context["db"],
      headers: new Headers(),
      session: userId ? ({ user: { id: userId } } as Context["session"]) : null,
    });
  const input = { viewerId: "owner" };

  await assert.rejects(caller().listFavoriteIds(input), { code: "UNAUTHORIZED" });
  await assert.rejects(caller("other").listFavoriteIds(input), { code: "FORBIDDEN" });
  assert.equal(queries, 0);
  assert.deepEqual(await caller("owner").listFavoriteIds(input), [1, 3]);
  assert.equal(queries, 1);
});

// Use a disposable loopback database named recipe_fixture. Before applying the
// favorites migration, seed accounts owner and other, public recipe 1 owned by
// owner (name and update date below), and soft-deleted recipe 2 owned by owner.
const testUrl = process.env.RECIPE_FAVORITE_TEST_URL;
const testDirectory = process.env.RECIPE_FAVORITE_TEST_DIRECTORY;

void test(
  "recipe favorites on an isolated PostgreSQL cluster",
  {
    skip: !testUrl || !testDirectory,
  },
  async (t) => {
    assert.ok(testUrl && testDirectory);
    const url = new URL(testUrl);
    assert.equal(url.hostname, "127.0.0.1");
    assert.equal(url.username, "recipe_fixture");
    assert.equal(url.pathname, "/recipe_fixture");
    assert.ok(Number(url.port) > 1024 && !["5432", "5433"].includes(url.port));

    const client = postgres(testUrl, { connect_timeout: 5 });
    try {
      const [instance] = await client<
        { data_directory: string }[]
      >`show data_directory`;
      assert.ok(instance);
      assert.equal(resolve(instance.data_directory), resolve(testDirectory));

      // The application singleton is unused. All calls below receive the fixture DB.
      configureFixtureEnvironment();
      const { recipeRouter } = await import("../recipe");
      const db = drizzle(client, { schema });
      const caller = (userId?: string) =>
        recipeRouter.createCaller({
          db,
          headers: new Headers(),
          session: userId
            ? ({ user: { id: userId } } as Context["session"])
            : null,
        });

      const input = { id: 1 };
      const add = { ...input, isFavorite: true };
      const owner = caller("owner");
      const other = caller("other");
      const anonymous = caller();
      const [original] = await db
        .select()
        .from(schema.recipes)
        .where(eq(schema.recipes.id, 1));
      assert.ok(original);
      assert.equal(original.name, "Fixture recipe before migration");
      assert.equal(
        original.updatedAt?.toISOString(),
        "2026-01-02T03:04:05.000Z",
      );

      await t.test(
        "add, persist across requests, and keep concurrent adds unique",
        async () => {
          assert.deepEqual(await owner.getFavorite(input), {
            isFavorite: false,
          });
          assert.deepEqual(
            await Promise.all([owner.setFavorite(add), owner.setFavorite(add)]),
            [{ isFavorite: true }, { isFavorite: true }],
          );
          assert.deepEqual(await caller("owner").getFavorite(input), {
            isFavorite: true,
          });
          const rows = await db.select().from(schema.recipeFavorites);
          assert.equal(rows.length, 1);
          assert.ok(rows[0]?.createdAt instanceof Date);
        },
      );

      await t.test(
        "restrict private reads and writes to the owner of an active recipe",
        async () => {
          await assert.rejects(anonymous.getFavorite(input), {
            code: "UNAUTHORIZED",
          });
          await assert.rejects(anonymous.setFavorite(add), {
            code: "UNAUTHORIZED",
          });
          await assert.rejects(other.getFavorite(input), { code: "NOT_FOUND" });
          await assert.rejects(other.setFavorite(add), { code: "NOT_FOUND" });
          await assert.rejects(owner.getFavorite({ id: 2 }), {
            code: "NOT_FOUND",
          });
          await assert.rejects(owner.setFavorite({ ...add, id: 2 }), {
            code: "NOT_FOUND",
          });
        },
      );

      await t.test(
        "keep favorites out of public and owner recipe payloads",
        async () => {
          for (const api of [anonymous, other, owner]) {
            const [listed] = await api.list({ userId: "owner" });
            const detail = await api.getById(input);
            const [exported] = await api.listForExport({ userId: "owner" });
            for (const payload of [listed, detail, exported]) {
              assert.ok(payload);
              assert.equal(payload.id, input.id);
              assert.doesNotMatch(JSON.stringify(payload), /favorite/i);
            }
          }
        },
      );

      await t.test(
        "remove repeatedly without changing the existing recipe",
        async () => {
          for (let attempt = 0; attempt < 2; attempt++) {
            assert.deepEqual(
              await owner.setFavorite({ ...input, isFavorite: false }),
              {
                isFavorite: false,
              },
            );
          }
          assert.deepEqual(await caller("owner").getFavorite(input), {
            isFavorite: false,
          });
          assert.deepEqual(await db.select().from(schema.recipeFavorites), []);
          const [after] = await db
            .select()
            .from(schema.recipes)
            .where(eq(schema.recipes.id, 1));
          assert.deepEqual(after, original);
        },
      );
    } finally {
      await client.end();
    }
  },
);
