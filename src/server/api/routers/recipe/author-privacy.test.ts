import assert from "node:assert/strict";
import { test } from "node:test";
import { drizzle as drizzleProxy } from "drizzle-orm/pg-proxy";

import type { createTRPCContext } from "~/server/api/trpc";
import * as schema from "~/server/db/schema";

type Context = Awaited<ReturnType<typeof createTRPCContext>>;

void test("public recipe queries never select the author's e-mail", async () => {
  process.env.DATABASE_URL = "postgres://fixture:fixture@127.0.0.1:1/fixture";
  process.env.BETTER_AUTH_SECRET = "recipe-author-privacy-test-only-secret-1";
  process.env.GOOGLE_CLIENT_ID = "recipe-author-privacy-test";
  process.env.GOOGLE_CLIENT_SECRET = "recipe-author-privacy-test";
  process.env.NEXT_PUBLIC_SERVER_URL = "http://localhost:3000";
  const { recipeRouter } = await import("../recipe");

  const queries: string[] = [];
  // The proxy captures the generated SQL without a connection; no rows come back.
  const db = drizzleProxy(
    (query) => {
      queries.push(query);
      return Promise.resolve({ rows: [] });
    },
    { schema },
  );
  const anonymous = recipeRouter.createCaller({
    db: db as unknown as Context["db"],
    headers: new Headers(),
    session: null,
  });

  assert.deepEqual(await anonymous.list({}), []);
  await assert.rejects(anonymous.getById({ id: 1 }), { code: "NOT_FOUND" });

  assert.equal(queries.length, 2);
  for (const query of queries) {
    assert.match(query, /"name"/);
    assert.doesNotMatch(query, /email/i);
  }
});
