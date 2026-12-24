import { TRPCError } from "@trpc/server";
import { and, desc, eq, exists, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";

import type { db } from "~/server/db";
import { recipeFavorites, recipes, user } from "~/server/db/schema";

const PAGE_SIZE = 24;
const viewerIdSchema = z.string().min(1).nullable();

export const publicRecipePageInput = z.object({
  expectedViewerId: viewerIdSchema,
  search: z.string().trim().optional(),
  sort: z.enum(["latest", "favorites"]),
  cursor: z
    .object({
      viewerId: viewerIdSchema,
      id: z.number().int().positive(),
      updatedAt: z.string().datetime({ precision: 6 }).nullable(),
      isFavorite: z.boolean(),
    })
    .nullish(),
});

export function normalizeForSearch(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();
}

export async function listPublicRecipePage(
  database: typeof db,
  {
    search,
    sort,
    cursor,
    expectedViewerId,
  }: z.infer<typeof publicRecipePageInput>,
  viewerId: string | null,
) {
  if (
    expectedViewerId !== viewerId ||
    (cursor && cursor.viewerId !== viewerId)
  ) {
    throw new TRPCError({ code: "PRECONDITION_FAILED" });
  }

  // Built as a subquery so its columns stay table-qualified. A raw sql`` column
  // in a single-table select (the search candidates query) is rendered without
  // table names, and `"id"` would then bind to the favorites table, not recipes.
  const isFavorite = viewerId
    ? sql<boolean>`${exists(
        database
          .select({ one: sql`1` })
          .from(recipeFavorites)
          .where(
            and(
              eq(recipeFavorites.recipeId, recipes.id),
              eq(recipeFavorites.userId, viewerId),
              eq(recipes.createdById, viewerId),
            ),
          ),
      )}`
    : sql<boolean>`false`;
  const sortByFavorite = sort === "favorites" && Boolean(viewerId);
  const order = [
    ...(sortByFavorite ? [desc(isFavorite)] : []),
    desc(recipes.updatedAt),
    desc(recipes.id),
  ];

  const activePublic = and(
    eq(recipes.deleted, false),
    eq(recipes.visibility, "public"),
  );
  // PostgreSQL sorts NULL first in DESC order. Keep timestamp precision in the
  // cursor because the Date returned to the UI only carries milliseconds.
  const cursorTimestamp = sql<string | null>`to_char(
    ${recipes.updatedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
  )`;
  const afterTimestamp =
    cursor &&
    (cursor.updatedAt === null
      ? sql`(${recipes.updatedAt} is not null or
        (${recipes.updatedAt} is null and ${recipes.id} < ${cursor.id}))`
      : sql`(${recipes.updatedAt}, ${recipes.id}) <
        (${cursor.updatedAt}::timestamptz, ${cursor.id})`);
  const afterCursor =
    cursor && sortByFavorite
      ? or(
          cursor.isFavorite ? sql`not ${isFavorite}` : undefined,
          and(
            sql`${isFavorite} = ${cursor.isFavorite}`,
            afterTimestamp ?? undefined,
          ),
        )
      : (afterTimestamp ?? undefined);

  const details = database
    .select({
      id: recipes.id,
      name: recipes.name,
      category: recipes.category,
      cuisine: recipes.cuisine,
      difficulty: recipes.difficulty,
      prepTimeMinutes: recipes.prepTimeMinutes,
      cookTimeMinutes: recipes.cookTimeMinutes,
      servings: recipes.servings,
      imageUrl: recipes.imageUrl,
      visibility: recipes.visibility,
      createdById: recipes.createdById,
      createdAt: recipes.createdAt,
      updatedAt: recipes.updatedAt,
      cursorTimestamp,
      isFavorite,
      createdBy: {
        id: user.id,
        name: user.name,
        image: user.image,
      },
    })
    .from(recipes)
    .innerJoin(user, eq(user.id, recipes.createdById));

  if (search && search.length >= 3) {
    // The existing normalization runs in JS. Read only the titles and cursor
    // fields here, then fetch card data for the matches in this page.
    const candidates = await database
      .select({
        id: recipes.id,
        name: recipes.name,
        cursorTimestamp,
        isFavorite,
      })
      .from(recipes)
      .where(and(activePublic, afterCursor))
      .orderBy(...order);
    const needle = normalizeForSearch(search);
    const matches = [];
    for (const candidate of candidates) {
      if (normalizeForSearch(candidate.name).includes(needle)) {
        matches.push(candidate);
        if (matches.length > PAGE_SIZE) break;
      }
    }

    const page = matches.slice(0, PAGE_SIZE);
    const rows = page.length
      ? await details.where(
          and(
            activePublic,
            inArray(
              recipes.id,
              page.map(({ id }) => id),
            ),
          ),
        )
      : [];
    const byId = new Map(rows.map((row) => [row.id, row]));
    return {
      items: page.flatMap(({ id }) => {
        const row = byId.get(id);
        return row ? [toRecipeListItem(row)] : [];
      }),
      nextCursor: nextPageCursor(matches, viewerId),
    };
  }

  const rows = await details
    .where(and(activePublic, afterCursor))
    .orderBy(...order)
    .limit(PAGE_SIZE + 1);
  return {
    items: rows.slice(0, PAGE_SIZE).map(toRecipeListItem),
    nextCursor: nextPageCursor(rows, viewerId),
  };
}

function toRecipeListItem<T extends { cursorTimestamp: string | null }>({
  cursorTimestamp: _cursorTimestamp,
  ...item
}: T) {
  return item;
}

function nextPageCursor(
  rows: { id: number; cursorTimestamp: string | null; isFavorite: boolean }[],
  viewerId: string | null,
) {
  const last = rows.length > PAGE_SIZE ? rows[PAGE_SIZE - 1] : undefined;
  return (
    last && {
      viewerId,
      id: last.id,
      updatedAt: last.cursorTimestamp,
      isFavorite: last.isFavorite,
    }
  );
}
