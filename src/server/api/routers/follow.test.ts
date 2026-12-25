import assert from "node:assert/strict";
import { test } from "node:test";
import { drizzle as drizzleProxy } from "drizzle-orm/pg-proxy";

import type { createTRPCContext } from "~/server/api/trpc";

type Context = Awaited<ReturnType<typeof createTRPCContext>>;

function configureFixtureEnvironment() {
  process.env.DATABASE_URL = "postgres://fixture:fixture@127.0.0.1:1/fixture";
  process.env.BETTER_AUTH_SECRET = "follow-search-test-only-secret-1234567";
  process.env.GOOGLE_CLIENT_ID = "follow-search-test";
  process.env.GOOGLE_CLIENT_SECRET = "follow-search-test";
  process.env.NEXT_PUBLIC_SERVER_URL = "http://localhost:3000";
}

void test("searchPeople matches e-mail only as a whole address and treats wildcards literally", async () => {
  configureFixtureEnvironment();
  const { followRouter } = await import("./follow");
  const seen: { query: string; params: unknown[] }[] = [];
  // The proxy exercises Drizzle query generation without a connection.
  const db = drizzleProxy((query, params) => {
    seen.push({ query, params });
    return Promise.resolve({ rows: [] });
  });
  const caller = followRouter.createCaller({
    db: db as unknown as Context["db"],
    headers: new Headers(),
    session: { user: { id: "me" } } as Context["session"],
  });

  const search = async (value: string) => {
    seen.length = 0;
    await caller.searchPeople({ search: value });
    assert.equal(seen.length, 1);
    const [only] = seen;
    assert.ok(only);
    assert.match(
      only.query,
      /"user"\."name" ilike \$2 or "user"\."email" ilike \$3/,
    );
    return only.params;
  };

  // A part of an address only reaches the name filter; e-mail needs all of it.
  assert.deepEqual(await search("  ann@exa  "), [
    "me",
    "%ann@exa%",
    "ann@exa",
    20,
  ]);
  assert.deepEqual(await search("%_\\@x"), [
    "me",
    "%\\%\\_\\\\@x%",
    "\\%\\_\\\\@x",
    20,
  ]);
});
