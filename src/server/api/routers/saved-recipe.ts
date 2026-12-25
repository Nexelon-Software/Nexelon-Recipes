import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq, or, sql } from "drizzle-orm";
import { z } from "zod";

import {
  type createTRPCContext,
  createTRPCRouter,
  protectedProcedure,
} from "~/server/api/trpc";
import { recipeCollections, recipes, savedRecipes } from "~/server/db/schema";

type Database = Awaited<ReturnType<typeof createTRPCContext>>["db"];
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

const id = z.number().int().positive().max(2147483647);
const name = z.string().trim().min(1).max(100);
const collectionId = id.nullable();

const savedRecipeProcedure = protectedProcedure
  .input(z.object({ viewerId: z.string().min(1) }))
  .use(({ ctx, input, next }) => {
    if (input.viewerId !== ctx.session.user.id) {
      throw new TRPCError({ code: "FORBIDDEN" });
    }
    return next({ ctx: { userId: ctx.session.user.id } });
  });

function availableRecipe(userId: string) {
  return and(
    eq(recipes.deleted, false),
    or(eq(recipes.createdById, userId), eq(recipes.visibility, "public")),
  );
}

function ownedCollection(userId: string, id: number) {
  return and(
    eq(recipeCollections.userId, userId),
    eq(recipeCollections.id, id),
  );
}

function ownedItem(userId: string, id: number) {
  return and(eq(savedRecipes.userId, userId), eq(savedRecipes.id, id));
}

// Acquire the same lock before assigning or releasing a collection.
async function lockCollection(tx: Transaction, userId: string, id: number) {
  const [collection] = await tx
    .select({ id: recipeCollections.id })
    .from(recipeCollections)
    .where(ownedCollection(userId, id))
    .for("update");
  if (!collection) throw new TRPCError({ code: "NOT_FOUND" });
}

async function createCollection(
  db: Database | Transaction,
  userId: string,
  name: string,
) {
  const [collection] = await db
    .insert(recipeCollections)
    .values({ userId, name })
    .returning({ id: recipeCollections.id });
  if (!collection) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
  return collection;
}

export const savedRecipeRouter = createTRPCRouter({
  collections: savedRecipeProcedure.query(({ ctx }) =>
    ctx.db
      .select({ id: recipeCollections.id, name: recipeCollections.name })
      .from(recipeCollections)
      .where(eq(recipeCollections.userId, ctx.userId))
      .orderBy(asc(recipeCollections.name), asc(recipeCollections.id)),
  ),

  list: savedRecipeProcedure.query(({ ctx }) =>
    ctx.db
      .select({
        id: savedRecipes.id,
        collectionId: savedRecipes.collectionId,
        recipeId: recipes.id,
        name: sql<string>`coalesce(${recipes.name}, ${savedRecipes.savedName})`,
      })
      .from(savedRecipes)
      .leftJoin(
        recipes,
        and(eq(recipes.id, savedRecipes.recipeId), availableRecipe(ctx.userId)),
      )
      .where(eq(savedRecipes.userId, ctx.userId))
      .orderBy(desc(savedRecipes.createdAt), desc(savedRecipes.id)),
  ),

  status: savedRecipeProcedure
    .input(z.object({ recipeId: id }))
    .query(async ({ ctx, input }) => {
      const [item] = await ctx.db
        .select({
          id: savedRecipes.id,
          collectionId: savedRecipes.collectionId,
        })
        .from(savedRecipes)
        .where(
          and(
            eq(savedRecipes.userId, ctx.userId),
            eq(savedRecipes.recipeId, input.recipeId),
          ),
        );
      return item ?? null;
    }),

  save: savedRecipeProcedure
    .input(
      z.object({
        recipeId: id,
        destination: z.union([
          z.object({ collectionId }),
          z.object({ newName: name }),
        ]),
      }),
    )
    .mutation(({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        let target: number | null = null;
        if ("collectionId" in input.destination) {
          target = input.destination.collectionId;
          if (target !== null) await lockCollection(tx, ctx.userId, target);
        }

        // Keep visibility, deletion status and the title stable through the insert.
        const [recipe] = await tx
          .select({ name: recipes.name })
          .from(recipes)
          .where(
            and(eq(recipes.id, input.recipeId), availableRecipe(ctx.userId)),
          )
          .for("share");
        if (!recipe) throw new TRPCError({ code: "NOT_FOUND" });

        if ("newName" in input.destination) {
          target = (
            await createCollection(tx, ctx.userId, input.destination.newName)
          ).id;
        }

        const [item] = await tx
          .insert(savedRecipes)
          .values({
            userId: ctx.userId,
            recipeId: input.recipeId,
            collectionId: target,
            savedName: recipe.name,
          })
          .onConflictDoUpdate({
            target: [savedRecipes.userId, savedRecipes.recipeId],
            set: { collectionId: target },
          })
          .returning({
            id: savedRecipes.id,
            collectionId: savedRecipes.collectionId,
          });
        if (!item) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        return item;
      }),
    ),

  createCollection: savedRecipeProcedure
    .input(z.object({ name }))
    .mutation(({ ctx, input }) =>
      createCollection(ctx.db, ctx.userId, input.name),
    ),

  renameCollection: savedRecipeProcedure
    .input(z.object({ id, name }))
    .mutation(async ({ ctx, input }) => {
      const [collection] = await ctx.db
        .update(recipeCollections)
        .set({ name: input.name })
        .where(ownedCollection(ctx.userId, input.id))
        .returning({ id: recipeCollections.id });
      if (!collection) throw new TRPCError({ code: "NOT_FOUND" });
    }),

  deleteCollection: savedRecipeProcedure
    .input(
      z.object({
        id,
        action: z.discriminatedUnion("type", [
          z.object({ type: z.literal("move"), collectionId }),
          z.object({ type: z.literal("remove") }),
        ]),
      }),
    )
    .mutation(({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        const { id, action } = input;
        const target = action.type === "move" ? action.collectionId : null;
        if (target === id) throw new TRPCError({ code: "BAD_REQUEST" });

        // Opposite transfers must acquire their collection locks in the same order.
        const lockIds =
          target === null ? [id] : [id, target].sort((a, b) => a - b);
        for (const lockId of lockIds) {
          await lockCollection(tx, ctx.userId, lockId);
        }

        const sourceItems = and(
          eq(savedRecipes.userId, ctx.userId),
          eq(savedRecipes.collectionId, id),
        );
        if (action.type === "move") {
          await tx
            .update(savedRecipes)
            .set({ collectionId: action.collectionId })
            .where(sourceItems);
        } else {
          await tx.delete(savedRecipes).where(sourceItems);
        }

        await tx
          .delete(recipeCollections)
          .where(ownedCollection(ctx.userId, id));
      }),
    ),

  move: savedRecipeProcedure
    .input(z.object({ id, collectionId }))
    .mutation(({ ctx, input }) =>
      ctx.db.transaction(async (tx) => {
        if (input.collectionId !== null)
          await lockCollection(tx, ctx.userId, input.collectionId);
        const [item] = await tx
          .update(savedRecipes)
          .set({ collectionId: input.collectionId })
          .where(ownedItem(ctx.userId, input.id))
          .returning({ id: savedRecipes.id });
        if (!item) throw new TRPCError({ code: "NOT_FOUND" });
      }),
    ),

  remove: savedRecipeProcedure
    .input(z.object({ id }))
    .mutation(async ({ ctx, input }) => {
      const [item] = await ctx.db
        .delete(savedRecipes)
        .where(ownedItem(ctx.userId, input.id))
        .returning({ id: savedRecipes.id });
      if (!item) throw new TRPCError({ code: "NOT_FOUND" });
    }),
});
