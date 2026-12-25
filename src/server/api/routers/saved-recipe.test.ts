import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";

import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { drizzle as drizzleProxy } from "drizzle-orm/pg-proxy";
import { drizzle } from "drizzle-orm/postgres-js";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import postgres from "postgres";

import type { createTRPCContext } from "~/server/api/trpc";
import * as schema from "~/server/db/schema";

type Context = Awaited<ReturnType<typeof createTRPCContext>>;

function configureFixtureEnvironment() {
  process.env.DATABASE_URL = "postgres://fixture:fixture@127.0.0.1:1/fixture";
  process.env.BETTER_AUTH_SECRET = "saved-recipes-test-only-secret-123456";
  process.env.GOOGLE_CLIENT_ID = "saved-recipes-test";
  process.env.GOOGLE_CLIENT_SECRET = "saved-recipes-test";
  process.env.NEXT_PUBLIC_SERVER_URL = "http://localhost:3000";
}

function context(db: Context["db"], viewerId?: string): Context {
  return {
    db,
    headers: new Headers(),
    session: viewerId
      ? ({ user: { id: viewerId } } as Context["session"])
      : null,
  };
}

void test("saved data is queried for the authenticated viewer and uses an access-filtered join", async () => {
  configureFixtureEnvironment();
  const { savedRecipeRouter } = await import("./saved-recipe");
  const calls: unknown[][] = [];
  const db = drizzleProxy((query, params) => {
    calls.push(params);
    assert.match(
      query,
      /left join "drizzle_recipe" on .*"deleted" = \$1.*"createdById" = \$2.*"visibility" = \$3/,
    );
    assert.match(
      query,
      /coalesce\("drizzle_recipe"\."name", "drizzle_saved_recipe"\."savedName"\)/,
    );
    assert.match(query, /where "drizzle_saved_recipe"\."userId" = \$4/);
    return Promise.resolve({ rows: [[7, null, null, "Snapshot"]] });
  }) as unknown as Context["db"];
  const anonymous = savedRecipeRouter.createCaller(context(db));
  const owner = savedRecipeRouter.createCaller(context(db, "owner"));
  const other = savedRecipeRouter.createCaller(context(db, "other"));

  await assert.rejects(anonymous.list({ viewerId: "owner" }), {
    code: "UNAUTHORIZED",
  });
  await assert.rejects(other.list({ viewerId: "owner" }), {
    code: "FORBIDDEN",
  });
  assert.equal(calls.length, 0);
  assert.deepEqual(await owner.list({ viewerId: "owner" }), [
    { id: 7, collectionId: null, recipeId: null, name: "Snapshot" },
  ]);
  await other.list({ viewerId: "other" });
  assert.deepEqual(calls, [
    [false, "owner", "public", "owner"],
    [false, "other", "public", "other"],
  ]);
});

const testUrl = process.env.SAVED_RECIPE_TEST_URL;
const testDirectory = process.env.SAVED_RECIPE_TEST_DIRECTORY;

// Provision an empty disposable cluster only, using the declared schema.
void test(
  "saved recipe lifecycle and write races on isolated PostgreSQL",
  {
    skip: !testUrl || !testDirectory,
  },
  async () => {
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
      assert.equal(
        resolve(instance.data_directory).toLowerCase(),
        resolve(testDirectory).toLowerCase(),
      );
      const tables =
        await client`select tablename from pg_tables where schemaname = 'public'`;
      assert.equal(tables.length, 0, "The fixture database must be empty");

      const db = drizzle(client, { schema });
      const statements = await generateMigration(
        generateDrizzleJson({}),
        generateDrizzleJson({
          user: schema.user,
          recipes: schema.recipes,
          recipeIngredients: schema.recipeIngredients,
          recipeSteps: schema.recipeSteps,
          recipeNutrition: schema.recipeNutrition,
          recipeCollections: schema.recipeCollections,
          savedRecipes: schema.savedRecipes,
        }),
      );
      await client.begin(async (tx) => {
        for (const statement of statements) await tx.unsafe(statement);
      });

      configureFixtureEnvironment();
      const { savedRecipeRouter } = await import("./saved-recipe");
      const { recipeRouter } = await import("./recipe");
      const owner = savedRecipeRouter.createCaller(context(db, "owner"));
      const other = savedRecipeRouter.createCaller(context(db, "other"));
      const ownerRecipes = recipeRouter.createCaller(context(db, "owner"));
      const otherRecipes = recipeRouter.createCaller(context(db, "other"));
      const a = { viewerId: "owner" };
      const b = { viewerId: "other" };
      const uncategorized = { collectionId: null };
      const moveToUncategorized = { type: "move", ...uncategorized } as const;

      await db.insert(schema.user).values([
        { id: "owner", name: "Owner", email: "owner@example.test" },
        { id: "other", name: "Other", email: "other@example.test" },
      ]);
      await db.insert(schema.recipes).values([
        { id: 1, createdById: "owner", name: "Original private title" },
        {
          id: 2,
          createdById: "owner",
          name: "Original public title",
          visibility: "public",
        },
      ]);

      const privateItem = await owner.save({
        ...a,
        recipeId: 1,
        destination: { newName: "Owner collection" },
      });
      assert.ok(privateItem.collectionId !== null);
      await assert.rejects(
        other.save({ ...b, recipeId: 1, destination: uncategorized }),
        { code: "NOT_FOUND" },
      );
      await assert.rejects(otherRecipes.getById({ id: 1 }), {
        code: "NOT_FOUND",
      });
      assert.equal(
        (await ownerRecipes.getById({ id: 1 })).name,
        "Original private title",
      );

      const publicInput = { ...b, recipeId: 2, destination: uncategorized };
      const [first, repeated] = await Promise.all([
        other.save(publicInput),
        other.save(publicInput),
      ]);
      assert.deepEqual(first, repeated);
      const ownPublic = await owner.save({
        ...a,
        recipeId: 2,
        destination: uncategorized,
      });
      assert.notEqual(ownPublic.id, first.id);
      assert.deepEqual(await other.status(publicInput), first);
      assert.equal((await other.list(b)).length, 1);
      assert.equal((await owner.list(a)).length, 2);

      const otherCollection = await other.createCollection({
        ...b,
        name: "Other collection",
      });
      await other.renameCollection({
        ...b,
        id: otherCollection.id,
        name: "Renamed",
      });
      assert.deepEqual(await other.collections(b), [
        { id: otherCollection.id, name: "Renamed" },
      ]);
      await assert.rejects(
        owner.renameCollection({
          ...a,
          id: otherCollection.id,
          name: "Forbidden",
        }),
        { code: "NOT_FOUND" },
      );
      await assert.rejects(
        owner.deleteCollection({
          ...a,
          id: otherCollection.id,
          action: moveToUncategorized,
        }),
        { code: "NOT_FOUND" },
      );
      await assert.rejects(
        owner.save({
          ...a,
          recipeId: 2,
          destination: { collectionId: otherCollection.id },
        }),
        { code: "NOT_FOUND" },
      );
      await assert.rejects(
        owner.move({
          ...a,
          id: ownPublic.id,
          collectionId: otherCollection.id,
        }),
        { code: "NOT_FOUND" },
      );
      await assert.rejects(
        owner.move({ ...a, id: first.id, collectionId: null }),
        { code: "NOT_FOUND" },
      );
      await assert.rejects(owner.remove({ ...a, id: first.id }), {
        code: "NOT_FOUND",
      });
      await assert.rejects(
        db
          .update(schema.savedRecipes)
          .set({ collectionId: otherCollection.id })
          .where(
            and(
              eq(schema.savedRecipes.userId, a.viewerId),
              eq(schema.savedRecipes.id, ownPublic.id),
            ),
          ),
        (error: unknown) =>
          error instanceof Error &&
          error.cause instanceof postgres.PostgresError &&
          error.cause.code === "23503",
      );

      await other.move({
        ...b,
        id: first.id,
        collectionId: otherCollection.id,
      });
      await db
        .update(schema.recipes)
        .set({ name: "Live public title" })
        .where(eq(schema.recipes.id, 2));
      assert.deepEqual(await other.list(b), [
        {
          id: first.id,
          recipeId: 2,
          collectionId: otherCollection.id,
          name: "Live public title",
        },
      ]);
      await other.save({
        ...publicInput,
        destination: { collectionId: otherCollection.id },
      });
      await db
        .update(schema.recipes)
        .set({
          visibility: "private",
          name: "Private replacement title",
          imageUrl: "https://example.test/hidden",
        })
        .where(eq(schema.recipes.id, 2));
      const unavailable = {
        id: first.id,
        recipeId: null,
        name: "Original public title",
      };
      assert.deepEqual(await other.list(b), [
        { ...unavailable, collectionId: otherCollection.id },
      ]);
      assert.equal(
        (await ownerRecipes.getById({ id: 2 })).name,
        "Private replacement title",
      );
      await assert.rejects(other.save(publicInput), { code: "NOT_FOUND" });
      await assert.rejects(otherRecipes.getById({ id: 2 }), {
        code: "NOT_FOUND",
      });
      const destination = await other.createCollection({
        ...b,
        name: "Destination",
      });
      const missing = await other.createCollection({ ...b, name: "Empty" });
      const removeItems = { type: "remove" } as const;
      await other.deleteCollection({
        ...b,
        id: missing.id,
        action: removeItems,
      });
      assert.ok(
        !(await other.collections(b)).some(({ id }) => id === missing.id),
      );
      for (const [collectionId, code] of [
        [missing.id, "NOT_FOUND"],
        [privateItem.collectionId, "NOT_FOUND"],
        [otherCollection.id, "BAD_REQUEST"],
      ] as const) {
        await assert.rejects(
          other.deleteCollection({
            ...b,
            id: otherCollection.id,
            action: { type: "move", collectionId },
          }),
          { code },
        );
        assert.ok(
          (await other.collections(b)).some(
            ({ id }) => id === otherCollection.id,
          ),
        );
        assert.deepEqual(await other.list(b), [
          { ...unavailable, collectionId: otherCollection.id },
        ]);
      }

      await other.deleteCollection({
        ...b,
        id: otherCollection.id,
        action: { type: "move", collectionId: destination.id },
      });
      assert.deepEqual(await other.list(b), [
        { ...unavailable, collectionId: destination.id },
      ]);
      assert.deepEqual(await other.collections(b), [
        { id: destination.id, name: "Destination" },
      ]);
      await other.deleteCollection({
        ...b,
        id: destination.id,
        action: moveToUncategorized,
      });
      assert.deepEqual(await other.collections(b), []);
      assert.deepEqual(await other.list(b), [
        { ...unavailable, collectionId: null },
      ]);

      await db
        .update(schema.recipes)
        .set({ visibility: "public" })
        .where(eq(schema.recipes.id, 2));
      assert.deepEqual(await other.list(b), [
        {
          id: first.id,
          recipeId: 2,
          collectionId: null,
          name: "Private replacement title",
        },
      ]);
      const incoming = await other.createCollection({
        ...b,
        name: "Incoming save",
      });
      const [save, deleteDuringSave] = await Promise.allSettled([
        other.save({
          ...publicInput,
          destination: { collectionId: incoming.id },
        }),
        other.deleteCollection({
          ...b,
          id: incoming.id,
          action: moveToUncategorized,
        }),
      ]);
      assert.equal(deleteDuringSave.status, "fulfilled");
      if (save.status === "rejected") {
        assert.ok(save.reason instanceof TRPCError);
        assert.equal(save.reason.code, "NOT_FOUND");
      }
      assert.equal((await other.status(publicInput))?.collectionId, null);

      await ownerRecipes.delete({ id: 2 });
      assert.deepEqual(await other.list(b), [
        { ...unavailable, collectionId: null },
      ]);
      await assert.rejects(otherRecipes.getById({ id: 2 }), {
        code: "NOT_FOUND",
      });
      await ownerRecipes.restore({ id: 2 });
      assert.equal((await other.list(b))[0]?.recipeId, 2);
      await ownerRecipes.delete({ id: 2 });
      await ownerRecipes.permanentDelete({ id: 2 });
      assert.deepEqual(await other.list(b), [
        { ...unavailable, collectionId: null },
      ]);
      assert.ok(
        (await owner.list(a)).some(
          (item) => item.id === ownPublic.id && item.recipeId === null,
        ),
      );

      const raceCollection = await other.createCollection({
        ...b,
        name: "Race collection",
      });
      const [move, deletion] = await Promise.allSettled([
        other.move({ ...b, id: first.id, collectionId: raceCollection.id }),
        other.deleteCollection({
          ...b,
          id: raceCollection.id,
          action: moveToUncategorized,
        }),
      ]);
      assert.equal(deletion.status, "fulfilled");
      if (move.status === "rejected") {
        assert.ok(move.reason instanceof TRPCError);
        assert.equal(move.reason.code, "NOT_FOUND");
      }
      assert.deepEqual(await other.list(b), [
        { ...unavailable, collectionId: null },
      ]);

      const finalCollection = await other.createCollection({
        ...b,
        name: "After permanent deletion",
      });
      await other.move({
        ...b,
        id: first.id,
        collectionId: finalCollection.id,
      });
      assert.deepEqual(await other.list(b), [
        { ...unavailable, collectionId: finalCollection.id },
      ]);
      const reverse = await other.createCollection({
        ...b,
        name: "Reverse target",
      });
      const oppositeTransfers = await Promise.allSettled([
        other.deleteCollection({
          ...b,
          id: finalCollection.id,
          action: { type: "move", collectionId: reverse.id },
        }),
        other.deleteCollection({
          ...b,
          id: reverse.id,
          action: { type: "move", collectionId: finalCollection.id },
        }),
      ]);
      assert.equal(
        oppositeTransfers.filter(({ status }) => status === "fulfilled").length,
        1,
      );
      const rejectedTransfer = oppositeTransfers.find(
        ({ status }) => status === "rejected",
      );
      assert.ok(rejectedTransfer?.status === "rejected");
      const transferError: unknown = rejectedTransfer.reason;
      assert.ok(transferError instanceof TRPCError);
      assert.equal(transferError.code, "NOT_FOUND");
      const [remaining] = await other.collections(b);
      assert.ok(remaining);
      assert.deepEqual(await other.list(b), [
        { ...unavailable, collectionId: remaining.id },
      ]);
      await other.deleteCollection({
        ...b,
        id: remaining.id,
        action: removeItems,
      });
      assert.deepEqual(await other.collections(b), []);
      assert.deepEqual(await other.list(b), []);

      await ownerRecipes.delete({ id: 1 });
      await db
        .update(schema.recipes)
        .set({ name: "Edited in fixture" })
        .where(eq(schema.recipes.id, 1));
      assert.ok(
        (await owner.list(a)).some(
          ({ id, recipeId, name }) =>
            id === privateItem.id &&
            recipeId === null &&
            name === "Original private title",
        ),
      );
      await ownerRecipes.restore({ id: 1 });
      assert.ok(
        (await owner.list(a)).some(
          ({ id, recipeId, name }) =>
            id === privateItem.id &&
            recipeId === 1 &&
            name === "Edited in fixture",
        ),
      );
      await owner.deleteCollection({
        ...a,
        id: privateItem.collectionId,
        action: removeItems,
      });
      assert.deepEqual(await owner.collections(a), []);
      assert.deepEqual(await owner.list(a), [
        {
          id: ownPublic.id,
          recipeId: null,
          collectionId: null,
          name: "Original public title",
        },
      ]);
      assert.equal(
        (await ownerRecipes.getById({ id: 1 })).name,
        "Edited in fixture",
      );
    } finally {
      await client.end({ timeout: 1 });
    }
  },
);
