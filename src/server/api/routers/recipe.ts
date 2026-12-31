import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";

import {
  createTRPCRouter,
  protectedProcedure,
  publicProcedure,
} from "~/server/api/trpc";
import type { db } from "~/server/db";
import {
  recipeFavorites,
  recipeIngredients,
  recipeNutrition,
  recipes,
  recipeSteps,
  user,
} from "~/server/db/schema";

import {
  listPublicRecipePage,
  normalizeForSearch,
  publicRecipePageInput,
} from "./recipe/public-page";
import {
  hasNutritionValues,
  RecipeInputSchema,
  RecipeUpdateSchema,
  type RecipeUpdate,
} from "./recipe/schemas";

type DbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

function withSortOrder<T extends { sortOrder?: number }>(
  items: T[],
): Array<T & { sortOrder: number }> {
  return items.map((item, index) => ({
    ...item,
    sortOrder: item.sortOrder ?? index,
  }));
}

async function insertChildRows(
  tx: DbTransaction,
  recipeId: number,
  input: RecipeUpdate,
) {
  if (input.ingredients?.length) {
    await tx.insert(recipeIngredients).values(
      withSortOrder(input.ingredients).map((ingredient) => ({
        recipeId,
        name: ingredient.name,
        amount: ingredient.amount,
        unit: ingredient.unit,
        sortOrder: ingredient.sortOrder,
      })),
    );
  }

  if (input.steps?.length) {
    await tx.insert(recipeSteps).values(
      withSortOrder(input.steps).map((step) => ({
        recipeId,
        instruction: step.instruction,
        sortOrder: step.sortOrder,
      })),
    );
  }

  if (hasNutritionValues(input.nutrition)) {
    await tx.insert(recipeNutrition).values({
      recipeId,
      caloriesKcal: input.nutrition?.caloriesKcal,
      proteinG: input.nutrition?.proteinG,
      carbsG: input.nutrition?.carbsG,
      fatG: input.nutrition?.fatG,
    });
  }
}

async function replaceChildRows(
  tx: DbTransaction,
  recipeId: number,
  input: RecipeUpdate,
) {
  if (input.ingredients !== undefined) {
    await tx
      .delete(recipeIngredients)
      .where(eq(recipeIngredients.recipeId, recipeId));
  }
  if (input.steps !== undefined) {
    await tx.delete(recipeSteps).where(eq(recipeSteps.recipeId, recipeId));
  }

  // Preserve existing nutrition when the client omits it (e.g. recipe form).
  if (input.nutrition !== undefined) {
    await tx
      .delete(recipeNutrition)
      .where(eq(recipeNutrition.recipeId, recipeId));
  }

  await insertChildRows(tx, recipeId, input);
}

async function assertUserExists(
  database: typeof db,
  userId: string,
): Promise<void> {
  const existing = await database.query.user.findFirst({
    where: eq(user.id, userId),
    columns: { id: true },
  });

  if (!existing) {
    throw new TRPCError({ code: "NOT_FOUND" });
  }
}

/** Insert one recipe + children inside an existing transaction. */
export async function createRecipeForUserInTx(
  tx: DbTransaction,
  userId: string,
  input: z.infer<typeof RecipeInputSchema>,
): Promise<number> {
  const [created] = await tx
    .insert(recipes)
    .values({
      name: input.name,
      description: input.description,
      category: input.category,
      cuisine: input.cuisine,
      difficulty: input.difficulty,
      prepTimeMinutes: input.prepTimeMinutes,
      cookTimeMinutes: input.cookTimeMinutes,
      servings: input.servings,
      imageUrl: input.imageUrl,
      notes: input.notes,
      sourceUrl: input.sourceUrl,
      visibility: input.visibility,
      createdById: userId,
    })
    .returning({ id: recipes.id });

  if (!created) {
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
  }

  await insertChildRows(tx, created.id, input);
  return created.id;
}

/** Shared create used by tRPC and the Bearer REST API. */
export async function createRecipeForUser(
  database: typeof db,
  userId: string,
  input: z.infer<typeof RecipeInputSchema>,
): Promise<number> {
  return database.transaction(async (tx) =>
    createRecipeForUserInTx(tx, userId, input),
  );
}

type OwnedRecipeLookup = {
  id: number;
  createdById: string;
  deleted: boolean;
};

async function findOwnedRecipe(
  database: typeof db,
  recipeId: number,
  userId: string,
): Promise<OwnedRecipeLookup | null> {
  const existing = await database.query.recipes.findFirst({
    where: and(eq(recipes.id, recipeId), eq(recipes.createdById, userId)),
    columns: { id: true, createdById: true, deleted: true },
  });
  return existing ?? null;
}

/** Shared update used by tRPC and the Bearer REST API. */
export async function updateRecipeForUser(
  database: typeof db,
  userId: string,
  recipeId: number,
  input: RecipeUpdate,
): Promise<"ok" | "not_found"> {
  return database.transaction(async (tx) => {
    const [updated] = await tx
      .update(recipes)
      .set({
        name: input.name,
        description: input.description === "" ? null : input.description,
        category: input.category,
        cuisine: input.cuisine === "" ? null : input.cuisine,
        difficulty: input.difficulty,
        prepTimeMinutes: input.prepTimeMinutes,
        cookTimeMinutes: input.cookTimeMinutes,
        servings: input.servings,
        imageUrl: input.imageUrl === "" ? null : input.imageUrl,
        notes: input.notes === "" ? null : input.notes,
        sourceUrl: input.sourceUrl === "" ? null : input.sourceUrl,
        visibility: input.visibility,
        updatedAt: new Date(),
      })
      .where(and(eq(recipes.id, recipeId), eq(recipes.createdById, userId), eq(recipes.deleted, false)))
      .returning({ id: recipes.id });

    if (!updated) return "not_found";

    await replaceChildRows(tx, recipeId, input);
    return "ok";
  });
}

/** Soft-delete: sets `deleted` flag. Does not remove the row. */
export async function softDeleteRecipeForUser(
  database: typeof db,
  userId: string,
  recipeId: number,
): Promise<"ok" | "not_found"> {
  const existing = await findOwnedRecipe(database, recipeId, userId);
  if (!existing || existing.deleted) {
    return "not_found";
  }

  await database
    .update(recipes)
    .set({ deleted: true })
    .where(eq(recipes.id, recipeId));

  return "ok";
}

/** Restore a soft-deleted recipe owned by the user. */
export async function restoreRecipeForUser(
  database: typeof db,
  userId: string,
  recipeId: number,
): Promise<"ok" | "not_found"> {
  const existing = await findOwnedRecipe(database, recipeId, userId);
  if (!existing?.deleted) {
    return "not_found";
  }

  await database
    .update(recipes)
    .set({ deleted: false })
    .where(eq(recipes.id, recipeId));

  return "ok";
}

/** Hard-delete the recipe row (cascades to children). UI / tRPC only. */
export async function permanentDeleteRecipeForUser(
  database: typeof db,
  userId: string,
  recipeId: number,
): Promise<"ok" | "not_found"> {
  const existing = await findOwnedRecipe(database, recipeId, userId);
  if (!existing?.deleted) {
    return "not_found";
  }

  await database.delete(recipes).where(eq(recipes.id, recipeId));
  return "ok";
}

export const recipeRouter = createTRPCRouter({
  list: publicProcedure
    .input(
      z
        .object({
          search: z.string().optional(),
          userId: z.string().min(1).optional(),
          expectedViewerId: z.string().min(1).nullable().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const viewerId = ctx.session?.user.id ?? null;
      if (
        input?.expectedViewerId !== undefined &&
        input.expectedViewerId !== viewerId
      ) {
        throw new TRPCError({ code: "PRECONDITION_FAILED" });
      }

      const search = input?.search?.trim();
      const profileUserId = input?.userId;

      if (profileUserId) {
        await assertUserExists(ctx.db, profileUserId);
      }

      const isOwner =
        Boolean(profileUserId) &&
        ctx.session?.user.id === profileUserId;

      const rows = await ctx.db.query.recipes.findMany({
        where: profileUserId
          ? isOwner
            ? and(
                eq(recipes.deleted, false),
                eq(recipes.createdById, profileUserId),
              )
            : and(
                eq(recipes.deleted, false),
                eq(recipes.createdById, profileUserId),
                eq(recipes.visibility, "public"),
              )
          : and(
              eq(recipes.deleted, false),
              eq(recipes.visibility, "public"),
            ),
        orderBy: [desc(recipes.updatedAt)],
        columns: {
          id: true,
          name: true,
          category: true,
          cuisine: true,
          difficulty: true,
          prepTimeMinutes: true,
          cookTimeMinutes: true,
          servings: true,
          imageUrl: true,
          visibility: true,
          createdById: true,
          createdAt: true,
          updatedAt: true,
        },
        with: {
          createdBy: {
            columns: { id: true, name: true, image: true, email: true },
          },
        },
      });

      if (!search || search.length < 3) {
        return rows;
      }

      const needle = normalizeForSearch(search);
      return rows.filter((recipe) =>
        normalizeForSearch(recipe.name).includes(needle),
      );
    }),

  listPublicPage: publicProcedure
    .input(publicRecipePageInput)
    .query(({ ctx, input }) =>
      listPublicRecipePage(ctx.db, input, ctx.session?.user.id ?? null),
    ),

  listForExport: publicProcedure
    .input(z.object({ userId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      await assertUserExists(ctx.db, input.userId);

      const isOwner = ctx.session?.user.id === input.userId;

      const rows = await ctx.db.query.recipes.findMany({
        where: isOwner
          ? and(
              eq(recipes.deleted, false),
              eq(recipes.createdById, input.userId),
            )
          : and(
              eq(recipes.deleted, false),
              eq(recipes.createdById, input.userId),
              eq(recipes.visibility, "public"),
            ),
        orderBy: [desc(recipes.updatedAt)],
        with: {
          ingredients: {
            orderBy: [asc(recipeIngredients.sortOrder)],
          },
          steps: {
            orderBy: [asc(recipeSteps.sortOrder)],
          },
          nutrition: true,
        },
      });

      return rows;
    }),

  getById: publicProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const recipe = await ctx.db.query.recipes.findFirst({
        where: and(eq(recipes.id, input.id), eq(recipes.deleted, false)),
        with: {
          createdBy: {
            columns: { id: true, name: true, image: true, email: true },
          },
          ingredients: {
            orderBy: [asc(recipeIngredients.sortOrder)],
          },
          steps: {
            orderBy: [asc(recipeSteps.sortOrder)],
          },
          nutrition: true,
        },
      });

      if (!recipe) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }

      const isOwner = ctx.session?.user.id === recipe.createdById;
      const isPublic = recipe.visibility === "public";
      if (!isPublic && !isOwner) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }

      return recipe;
    }),

  listFavoriteIds: protectedProcedure
    .input(z.object({ viewerId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      if (input.viewerId !== userId) {
        throw new TRPCError({ code: "FORBIDDEN" });
      }

      const rows = await ctx.db
        .select({ id: recipes.id })
        .from(recipeFavorites)
        .innerJoin(recipes, eq(recipes.id, recipeFavorites.recipeId))
        .where(
          and(
            eq(recipeFavorites.userId, userId),
            eq(recipes.createdById, userId),
            eq(recipes.deleted, false),
          ),
        );

      return rows.map(({ id }) => id);
    }),

  getFavorite: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const [recipe] = await ctx.db
        .select({
          isFavorite: sql<boolean>`${recipeFavorites.recipeId} is not null`,
        })
        .from(recipes)
        .leftJoin(
          recipeFavorites,
          and(
            eq(recipeFavorites.recipeId, recipes.id),
            eq(recipeFavorites.userId, userId),
          ),
        )
        .where(
          and(
            eq(recipes.id, input.id),
            eq(recipes.createdById, userId),
            eq(recipes.deleted, false),
          ),
        );

      if (!recipe) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }

      return recipe;
    }),

  setFavorite: protectedProcedure
    .input(z.object({ id: z.number().int().positive(), isFavorite: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      await ctx.db.transaction(async (tx) => {
        const [recipe] = await tx
          .select({ id: recipes.id })
          .from(recipes)
          .where(
            and(
              eq(recipes.id, input.id),
              eq(recipes.createdById, userId),
              eq(recipes.deleted, false),
            ),
          )
          .for("update");

        if (!recipe) {
          throw new TRPCError({ code: "NOT_FOUND" });
        }

        if (input.isFavorite) {
          await tx
            .insert(recipeFavorites)
            .values({ userId, recipeId: recipe.id })
            .onConflictDoNothing();
        } else {
          await tx
            .delete(recipeFavorites)
            .where(
              and(
                eq(recipeFavorites.userId, userId),
                eq(recipeFavorites.recipeId, recipe.id),
              ),
            );
        }
      });

      return { isFavorite: input.isFavorite };
    }),

  create: protectedProcedure
    .input(RecipeInputSchema)
    .mutation(async ({ ctx, input }) => {
      const recipeId = await createRecipeForUser(
        ctx.db,
        ctx.session.user.id,
        input,
      );
      return { id: recipeId };
    }),

  update: protectedProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        data: RecipeUpdateSchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const result = await updateRecipeForUser(
        ctx.db,
        ctx.session.user.id,
        input.id,
        input.data,
      );
      if (result === "not_found") {
        throw new TRPCError({ code: "NOT_FOUND" });
      }
      return { id: input.id };
    }),

  delete: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const result = await softDeleteRecipeForUser(
        ctx.db,
        ctx.session.user.id,
        input.id,
      );
      if (result === "not_found") {
        throw new TRPCError({ code: "NOT_FOUND" });
      }
      return { id: input.id };
    }),

  listDeleted: protectedProcedure.query(async ({ ctx }) => {
    return ctx.db.query.recipes.findMany({
      where: and(
        eq(recipes.deleted, true),
        eq(recipes.createdById, ctx.session.user.id),
      ),
      orderBy: [desc(recipes.updatedAt)],
      columns: {
        id: true,
        name: true,
        category: true,
        cuisine: true,
        difficulty: true,
        prepTimeMinutes: true,
        cookTimeMinutes: true,
        servings: true,
        imageUrl: true,
        visibility: true,
        createdById: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }),

  restore: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const result = await restoreRecipeForUser(
        ctx.db,
        ctx.session.user.id,
        input.id,
      );
      if (result === "not_found") {
        throw new TRPCError({ code: "NOT_FOUND" });
      }
      return { id: input.id };
    }),

  permanentDelete: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const result = await permanentDeleteRecipeForUser(
        ctx.db,
        ctx.session.user.id,
        input.id,
      );
      if (result === "not_found") {
        throw new TRPCError({ code: "NOT_FOUND" });
      }
      return { id: input.id };
    }),
});
