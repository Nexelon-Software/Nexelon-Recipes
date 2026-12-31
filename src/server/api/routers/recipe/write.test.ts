import assert from "node:assert/strict";
import { test } from "node:test";
import { getTableColumns } from "drizzle-orm";

import { validateRecipeForm } from "~/app/[lang]/recipes/_components/recipeFormInput";
import {
  acknowledgeRecipeSave,
  consumeRecipeSave,
  submitRecipeSave,
} from "~/app/[lang]/recipes/_components/recipeSave";
import { recipes } from "~/server/db/schema";
import type { createTRPCContext } from "~/server/api/trpc";
import { recipeFormatDocument } from "./format-example";
import { RecipeJsonEnvelopeSchema, recipeDetailToRecipeInput } from "./schemas";

const validRecipe = {
  name: " Soup ",
  ingredients: [{ name: " Carrots " }],
  steps: [{ instruction: " Boil " }],
  visibility: "public" as const,
};

void test("save blocks duplicate submissions and only acknowledges a confirmed retry", async () => {
  const submitting = { current: false };
  let rejectWrite!: (reason: Error) => void;
  const firstWrite = new Promise<{ id: number }>((_, reject) => {
    rejectWrite = reject;
  });
  const draft = structuredClone(validRecipe);
  const events: string[] = [];
  let writes = 0;
  const submit = () =>
    submitRecipeSave(
      submitting,
      () => {
        assert.deepEqual(draft, validRecipe);
        return ++writes === 1 ? firstWrite : Promise.resolve({ id: 1 });
      },
      () => events.push("pending"),
      () => events.push("failed"),
      (id) => acknowledgeRecipeSave(id),
    );
  const pending = submit();
  await submit();
  assert.equal(writes, 1);
  assert.deepEqual(events, ["pending"]);
  rejectWrite(new Error("Disconnection before acknowledgement"));
  await pending;
  assert.deepEqual(events, ["pending", "failed"]);
  assert.equal(consumeRecipeSave(1), false);
  await submit();
  await submit();
  assert.equal(writes, 2);
  assert.equal(consumeRecipeSave(2), false);
  assert.equal(consumeRecipeSave(1), true);
  assert.equal(consumeRecipeSave(1), false);
});

void test("form marks saved legacy blanks and allows the owner to repair them", () => {
  const legacy = recipeDetailToRecipeInput({
    name: " ",
    ingredients: [{ name: " ", amount: null, unit: null, sortOrder: 0 }],
    steps: [{ instruction: " ", sortOrder: 0 }],
    visibility: "private",
    category: null,
    cuisine: null,
    description: null,
    difficulty: null,
    prepTimeMinutes: null,
    cookTimeMinutes: null,
    servings: null,
    imageUrl: null,
    sourceUrl: null,
    notes: null,
    nutrition: null,
  });
  assert.deepEqual(
    [...validateRecipeForm(legacy).errors],
    ["name", "ingredients", "ingredients.0", "steps", "steps.0"],
  );
  const repaired = {
    ...legacy,
    name: validRecipe.name,
    ingredients: [...validRecipe.ingredients, { name: " " }],
    steps: [...validRecipe.steps, { instruction: " " }],
  };
  const { result } = validateRecipeForm(repaired);
  assert.ok(result.success);
  assert.equal(result.data.name, "Soup");
  assert.deepEqual(result.data.ingredients, [
    { name: "Carrots", amount: undefined, sortOrder: 0 },
  ]);
  assert.deepEqual(result.data.steps, [{ instruction: "Boil", sortOrder: 0 }]);
  assert.ok(
    validateRecipeForm({
      ...repaired,
      ingredients: [...repaired.ingredients, { name: "", amount: "2" }],
    }).errors.has("ingredients.2"),
  );
  assert.ok(
    RecipeJsonEnvelopeSchema.safeParse(recipeFormatDocument.single).success,
  );
});

void test("web and REST write recipes through Drizzle and preserve omitted update fields", async (t) => {
  t.mock.method(console, "log", () => undefined);
  process.env.DATABASE_URL = "postgres://fixture:fixture@127.0.0.1:1/fixture";
  process.env.BETTER_AUTH_SECRET = "recipe-write-test-only-secret-123456";
  process.env.GOOGLE_CLIENT_ID = "recipe-write-test";
  process.env.GOOGLE_CLIENT_SECRET = "recipe-write-test";
  process.env.NEXT_PUBLIC_SERVER_URL = "http://localhost:3000";

  const statements: { sql: string; params: unknown[] }[] = [];
  let owned = true;
  const connection = {
    options: { parsers: {}, serializers: {} },
    async begin<T>(work: (tx: unknown) => Promise<T>): Promise<T> {
      return work(this);
    },
    unsafe(sql: string, params: unknown[]) {
      statements.push({ sql, params });
      if (sql.startsWith("select")) {
        const fields: Record<string, unknown> = {
          id: 1,
          name: "Soup",
          visibility: "public",
          createdById: "owner",
        };
        const row = Object.keys(getTableColumns(recipes)).map(
          (key) => fields[key] ?? null,
        );
        return {
          values: () =>
            Promise.resolve([
              [
                ...row,
                [[1, 1, "Carrots", null, null, 0]],
                [[1, 1, "Boil", 0]],
                null,
              ],
            ]),
        };
      }
      const rows = sql.includes("returning") && owned ? [[1]] : [];
      return Object.assign(Promise.resolve(rows), {
        values: () => Promise.resolve(rows),
      });
    },
  };
  Object.assign(globalThis, { conn: connection });
  const { db } = await import("~/server/db");
  const { recipeRouter } = await import("../recipe");
  const {
    createRecipeFromApiBody,
    importRecipesFromApiBody,
    updateRecipeFromApiBody,
  } = await import("~/server/api/v1/recipes");
  const caller = recipeRouter.createCaller({
    db,
    headers: new Headers(),
    session: { user: { id: "owner" } } as Awaited<
      ReturnType<typeof createTRPCContext>
    >["session"],
  });

  const validForm = validateRecipeForm(validRecipe).result;
  assert.ok(validForm.success);
  assert.deepEqual(await caller.create(validForm.data), { id: 1 });
  assert.ok(statements[0]?.params.includes("Soup"));
  assert.ok(statements[1]?.params.includes("Carrots"));
  assert.ok(statements[2]?.params.includes("Boil"));

  const created = await createRecipeFromApiBody(
    "owner",
    JSON.stringify(validRecipe),
  );
  assert.equal(created.response?.status, 201);
  assert.match(JSON.stringify(await created.response?.json()), /"name":"Soup"/);

  const beforeInvalid = statements.length;
  for (const [invalid, field] of [
    [{ ...validRecipe, name: " " }, "name"],
    [{ ...validRecipe, ingredients: [{ name: " " }] }, "ingredients.0.name"],
    [{ ...validRecipe, steps: [{ instruction: " " }] }, "steps.0.instruction"],
  ] as const) {
    const body = JSON.stringify(invalid);
    const rejected = await createRecipeFromApiBody("owner", body);
    assert.equal(rejected.error?.status, 400);
    assert.deepEqual(await rejected.error?.json(), {
      error: `${field}: Enter text`,
    });
    const bulk = await importRecipesFromApiBody(
      "owner",
      JSON.stringify({
        format: "nexelon-recipes",
        version: 1,
        recipes: [invalid],
      }),
    );
    assert.equal(bulk.error?.status, 400);
    assert.deepEqual(await bulk.error?.json(), {
      error: `recipes.0.${field}: Enter text`,
    });
  }
  assert.equal(statements.length, beforeInvalid);

  const beforeUpdate = statements.length;
  assert.deepEqual(
    await caller.update({
      id: 1,
      data: {
        ...validForm.data,
        description: "",
        cuisine: "",
        notes: " ",
        imageUrl: "",
        sourceUrl: "",
      },
    }),
    { id: 1 },
  );
  const update = statements[beforeUpdate];
  assert.ok(update);
  for (const field of [
    "description",
    "cuisine",
    "notes",
    "imageUrl",
    "sourceUrl",
  ]) {
    const position: string | undefined = new RegExp(
      `"${field}" = \\$(\\d+)`,
    ).exec(update.sql)?.[1];
    assert.ok(position);
    assert.equal(update.params[Number(position) - 1], null);
  }

  const beforePartial = statements.length;
  const partial = await updateRecipeFromApiBody(
    "owner",
    1,
    JSON.stringify({ notes: " " }),
  );
  assert.equal(partial.response?.status, 200);
  const partialWrite = statements[beforePartial];
  assert.ok(partialWrite);
  assert.match(partialWrite.sql, /set "notes" = \$1, "updatedAt" = \$2 where/);
  assert.equal(partialWrite.params[0], null);
  assert.equal(statements.length - beforePartial, 2);

  owned = false;
  const beforeDenied = statements.length;
  await assert.rejects(caller.update({ id: 1, data: validForm.data }), {
    code: "NOT_FOUND",
  });
  const denied = statements[beforeDenied];
  assert.ok(denied);
  assert.match(denied.sql, /where .*"createdById".*"deleted"/);
  assert.deepEqual(denied.params.slice(-3), [1, "owner", false]);
  assert.equal(statements.length - beforeDenied, 1);
});
