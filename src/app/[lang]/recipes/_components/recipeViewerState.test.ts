import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { QueryClient } from "@tanstack/react-query";
import { createAuthClient } from "better-auth/react";

import {
  isRecipeSessionSignedOut,
  recipeViewerState,
  subscribeToRecipeSignOut,
} from "./recipeViewerState";

void test(
  "sign-out from Settings blocks a warm list on the stale account route",
  { timeout: 5000 },
  async (t) => {
    const page = new EventTarget();
    let notification: { key: string; newValue: string } | undefined;
    for (const [key, value] of Object.entries({
      window: page,
      navigator: { onLine: true },
      localStorage: {
        getItem: () => null,
        setItem(key: string, newValue: string) {
          notification = { key, newValue };
        },
      },
    })) {
      const original = Object.getOwnPropertyDescriptor(globalThis, key);
      Object.defineProperty(globalThis, key, { configurable: true, value });
      t.after(() => {
        if (original) Object.defineProperty(globalThis, key, original);
        else Reflect.deleteProperty(globalThis, key);
      });
    }

    let viewer: string | null = "owner";
    let releaseRefresh: (() => void) | undefined;
    const refresh = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    let holdOwnerResponse = false;
    let releaseOwner: (() => void) | undefined;
    const ownerResponse = new Promise<void>((resolve) => {
      releaseOwner = resolve;
    });
    const sessionPayload = (id: string) => ({
      user: { id },
      session: { id: `session-${id}` },
    });
    const clients = Array.from({ length: 2 }, () =>
      createAuthClient({
        baseURL: "http://localhost:3000",
        fetchOptions: {
          customFetchImpl: async (url) => {
            const href =
              typeof url === "string"
                ? url
                : url instanceof URL
                  ? url.href
                  : url.url;
            if (href.endsWith("/sign-out")) {
              viewer = null;
              return Response.json({ success: true });
            }
            if (holdOwnerResponse && viewer === "owner") {
              holdOwnerResponse = false;
              await ownerResponse;
              return Response.json(sessionPayload("owner"));
            }
            if (!viewer) await refresh;
            return Response.json(viewer ? sessionPayload(viewer) : null);
          },
        },
      }),
    );
    const [settings, recipes] = clients;
    assert.ok(settings && recipes);

    // The Settings header and Recipes both attach this Better Auth subscription.
    const settingsSession = settings.$store.atoms.session;
    const recipeSession = recipes.$store.atoms.session;
    assert.ok(settingsSession && recipeSession);
    const stopSettings = settingsSession.subscribe(() => undefined);
    const stopRecipes = recipeSession.subscribe(() => undefined);
    t.after(() => {
      releaseRefresh?.();
      releaseOwner?.();
      stopSettings();
      stopRecipes();
    });
    const snapshot = () =>
      recipeSession.get() as ReturnType<typeof recipes.useSession>;
    const until = async (check: () => boolean) => {
      for (let attempt = 0; attempt < 100 && !check(); attempt++)
        await delay(10);
      assert.ok(check());
    };

    const cache = new QueryClient();
    t.after(() => cache.clear());
    const cacheKey = ["recipes", "owner"];
    cache.setQueryData(cacheKey, [
      { id: 1, visibility: "private", isFavorite: true },
    ]);
    let signOutUpdates = 0;
    t.after(
      subscribeToRecipeSignOut(() => {
        signOutUpdates++;
      }),
    );
    const viewerState = (routeViewerId: string | null) => {
      const current = snapshot();
      return recipeViewerState(
        routeViewerId,
        current,
        isRecipeSessionSignedOut(current.data?.session.id),
      );
    };
    const visibleRecipes = () =>
      viewerState("owner") === "confirmed"
        ? cache.getQueryData(cacheKey)
        : undefined;

    await until(() => viewerState("owner") === "confirmed");
    assert.deepEqual(visibleRecipes(), [
      { id: 1, visibility: "private", isFavorite: true },
    ]);

    holdOwnerResponse = true;
    const olderRefresh = snapshot().refetch();
    await until(() => !holdOwnerResponse);

    const { error } = await settings.signOut();
    assert.equal(error, null);
    assert.ok(notification, "Settings publishes the event before it redirects");
    page.dispatchEvent(
      Object.assign(new Event("storage"), {
        key: "nexelon-recipes:signed-out-session",
        newValue: "session-owner",
      }),
    );
    assert.equal(signOutUpdates, 1);
    assert.equal(visibleRecipes(), undefined);
    page.dispatchEvent(Object.assign(new Event("storage"), notification));
    await until(() => snapshot().isRefetching);
    assert.equal(snapshot().data?.user.id, "owner");
    assert.equal(viewerState("owner"), "unconfirmed");
    assert.equal(visibleRecipes(), undefined);

    releaseRefresh?.();
    await until(() => viewerState(null) === "confirmed");
    assert.equal(visibleRecipes(), undefined);
    assert.equal(viewerState("owner"), "mismatch");

    releaseOwner?.();
    await olderRefresh;
    assert.equal(snapshot().data?.user.id, "owner");
    assert.equal(snapshot().isRefetching, false);
    assert.equal(viewerState("owner"), "mismatch");
    assert.equal(visibleRecipes(), undefined);

    viewer = "other";
    await snapshot().refetch();
    assert.equal(viewerState("owner"), "mismatch");
    assert.equal(viewerState("other"), "confirmed");
    assert.equal(visibleRecipes(), undefined);
  },
);
